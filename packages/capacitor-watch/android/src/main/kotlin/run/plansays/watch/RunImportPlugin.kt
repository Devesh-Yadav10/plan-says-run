package run.plansays.watch

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.Instant
import java.time.format.DateTimeParseException

// Finished runs from Health Connect, for the same calls as on the iPhone. What only Apple has, such as an
// effort, a date of birth or a workout of the plan, is never there. Open for the tests, which run it
// without an activity
@CapacitorPlugin(name = "RunImport")
open class RunImportPlugin : Plugin() {
    @PluginMethod
    fun status(call: PluginCall) = HealthWork.start(context, call) { status().toImportJson() }

    // HealthConnect asks for the permissions
    @PluginMethod
    fun requestAuthorization(call: PluginCall) = status(call)

    @PluginMethod
    fun requestHistoryAuthorization(call: PluginCall) = status(call)

    @PluginMethod
    fun setEnabled(call: PluginCall) = call.resolve()

    @PluginMethod
    fun reset(call: PluginCall) {
        stopRunCheck(context, CheckSource.HEALTH)
        HealthWork.stopAll()
        HealthWork.start(context, call) {
            reset()
            JSObject()
        }
    }

    @PluginMethod
    fun foundRuns(call: PluginCall) = HealthWork.start(context, call) {
        val found = foundRuns()
        JSObject()
            .put("runs", JSArray(found.runs.map { it.toJson(nameOf(it.session.packageName)) }))
            .put("failed", found.failed)
            .put("unreadable", JSArray())
            .put("late", JSArray(found.late.map { it.toJson(nameOf(it.session.packageName)) }))
    }

    @PluginMethod
    fun foundActivities(call: PluginCall) = HealthWork.start(context, call) {
        val activities = foundActivities().map { it.toJson(nameOf(it.session.packageName)) }
        JSObject().put("activities", JSArray(activities))
    }

    @PluginMethod
    fun historyCount(call: PluginCall) = HealthWork.start(context, call) {
        val count = pastCount()
        JSObject().put("total", count.total).put("before", count.before.toString())
    }

    @PluginMethod
    fun historyRuns(call: PluginCall) {
        val before = call.getString("before")?.let(::instantOf)
            ?: return call.reject("before must be a time", "failed")
        val limit = call.getInt("limit")?.takeIf { it > 0 }
            ?: return call.reject("limit must be a number above 0", "failed")
        val excluding = idsOf(call, "excluding") ?: return
        HealthWork.start(context, call) {
            val runs = pastRuns(before, excluding.toSet(), limit)
            JSObject().put("runs", JSArray(runs.map { it.toJson(nameOf(it.session.packageName)) }))
        }
    }

    @PluginMethod
    fun markHandled(call: PluginCall) {
        val ids = idsOf(call) ?: return
        HealthWork.start(context, call) {
            if (markHandled(ids)) notifyListeners("runsChanged", JSObject())
            JSObject()
        }
    }

    @PluginMethod
    fun deletedRuns(call: PluginCall) = HealthWork.start(context, call) {
        val deleted = deletedRuns()
        JSObject().put("workoutIds", JSArray(deleted.ids)).put("anchor", deleted.anchor)
    }

    @PluginMethod
    fun confirmDeleted(call: PluginCall) {
        val anchor = call.getString("anchor")
            ?: return call.reject("anchor must be an anchor returned by deletedRuns", "failed")
        HealthWork.start(context, call) {
            confirmDeleted(anchor)
            JSObject()
        }
    }

    @PluginMethod
    fun efforts(call: PluginCall) = call.resolve(JSObject().put("efforts", JSArray()))

    @PluginMethod
    fun birthDate(call: PluginCall) = call.resolve(JSObject())

    // The notification of Android is that of RunChecks
    @PluginMethod
    fun notify(call: PluginCall) = call.resolve()

    @PluginMethod
    fun finished(call: PluginCall) = call.resolve()
}

// Rejects the call when they are no texts
internal fun idsOf(call: PluginCall, name: String = "workoutIds"): List<String>? {
    val list = call.data.optJSONArray(name)
    val ids = list?.let { List(it.length(), it::opt).filterIsInstance<String>() }
    if (ids != null && ids.size == list.length()) return ids
    call.reject("$name must be an array of workout ids", "failed")
    return null
}

private fun instantOf(text: String): Instant? = try {
    Instant.parse(text)
} catch (_: DateTimeParseException) {
    null
}

private fun HealthStatus.toImportJson() = JSObject()
    .put("available", phone == PhoneHealth.READY)
    .put("asked", isConnected)
    .put("historyAsked", isConnected)

// put leaves out what is null
private fun HealthRun.toJson(appName: String) = JSObject()
    .put("workoutId", session.id)
    .put("start", session.span.start.toString())
    .put("end", session.span.end.toString())
    .put("date", day.toString())
    .put("indoor", isIndoor)
    .put("distanceM", distanceM)
    .put("movingS", movingS)
    .put("elapsedS", elapsedS)
    .put("ascentM", ascentM)
    .put("avgHr", avgHr)
    .put("steps", JSArray(steps.map { JSObject().put("durationS", it.durationS).put("distanceM", it.distanceM) }))
    .put("track", JSArray(track.map { JSObject().put("t", it.t).put("d", it.d).put("hr", it.hr) }))
    .put("source", sourceJson(session, appName))

private fun HealthActivity.toJson(appName: String) = JSObject()
    .put("workoutId", session.id)
    .put("start", session.span.start.toString())
    .put("end", session.span.end.toString())
    .put("type", type)
    .put("durationS", durationS)
    .put("distanceM", distanceM)
    .put("avgHr", avgHr)
    .put("maxHr", maxHr)
    .put("ascentM", ascentM)
    .put("source", sourceJson(session, appName))

private fun sourceJson(session: HealthSession, appName: String) =
    JSObject().put("bundleId", session.packageName).put("name", appName)
