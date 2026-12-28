package run.plansays.watch

import android.Manifest
import androidx.lifecycle.Lifecycle
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.json.JSONObject

private const val CALENDAR = "calendar"

// Keeps the sessions in a calendar of the app's own. Open for the tests, which run it without an activity
@CapacitorPlugin(
    name = "CalendarSync",
    permissions = [
        Permission(
            alias = CALENDAR,
            strings = [Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR],
        ),
    ],
)
open class CalendarSyncPlugin : Plugin() {
    private val sync by lazy { CalendarSync(context) }

    // Never notDetermined: with that the app asks at a launch, and here only the switch may ask
    @PluginMethod
    fun status(call: PluginCall) =
        call.resolve(JSObject().put("authorization", if (sync.isAllowed) "authorized" else "denied"))

    @PluginMethod
    fun requestAuthorization(call: PluginCall) {
        if (sync.isAllowed) return status(call)
        val screen = bridge?.activity ?: return call.reject("There is no screen to ask from", "failed")
        screen.runOnUiThread {
            // Android asks nothing for an app the runner has left
            if (!screen.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                return@runOnUiThread call.reject("There is no screen to ask from", "failed")
            }
            requestPermissionForAlias(CALENDAR, call, "answered")
        }
    }

    // Without a call when Android ended the app meanwhile
    @PermissionCallback
    private fun answered(call: PluginCall?) {
        call?.let(::status)
    }

    @PluginMethod
    fun replaceAll(call: PluginCall) = CalendarWork.start(call) { sync.replaceAll(wantedEventsOf(call.data)) }

    @PluginMethod
    fun remove(call: PluginCall) = CalendarWork.start(call, sync::remove)
}

// A value of another type is refused, where org.json would turn it into the asked one
private fun wantedEventsOf(json: JSONObject): List<WantedEvent> {
    val list = json.optJSONArray("events") ?: throw CalendarFailure.Invalid("events is no list")
    return List(list.length()) { index ->
        try {
            wantedEventOf(list.optJSONObject(index) ?: throw InvalidEvent("not an object"))
        } catch (e: InvalidEvent) {
            throw CalendarFailure.Invalid(e.rule, index)
        }
    }
}

private fun wantedEventOf(json: JSONObject) = WantedEvent(
    id = json.text("id"),
    title = json.text("title"),
    notes = if (json.has("notes")) json.text("notes") else null,
    time = timeOf(json.optJSONObject("when") ?: throw InvalidEvent("when is missing")),
)

private fun timeOf(json: JSONObject): WantedTime = when (json.text("kind")) {
    "day" -> WantedTime.Day(json.text("date"))
    "local" -> WantedTime.Local(json.text("date"), json.text("time"), json.whole("durationS"))
    "exact" -> WantedTime.Exact(json.text("start"), json.text("end"))
    else -> throw InvalidEvent("an unknown kind of time")
}

private fun JSONObject.text(name: String) = opt(name) as? String ?: throw InvalidEvent("$name is no text")

private fun JSONObject.whole(name: String): Long = when (val value = opt(name)) {
    is Int, is Long -> (value as Number).toLong()
    else -> throw InvalidEvent("$name is no whole number")
}
