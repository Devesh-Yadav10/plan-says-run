package run.plansays.watch

import android.Manifest
import android.app.job.JobScheduler
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.lifecycle.Lifecycle
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZonedDateTime
import org.json.JSONException

private const val NOTIFICATIONS = "notifications"

// Looks for a finished run while the app is closed. Open for the tests, which run it without an
// activity. Capacitor calls its methods on a thread of their own, one at a time
@CapacitorPlugin(
    name = "RunChecks",
    permissions = [Permission(alias = NOTIFICATIONS, strings = [Manifest.permission.POST_NOTIFICATIONS])],
)
open class RunChecksPlugin(private val sdk: Int = Build.VERSION.SDK_INT) : Plugin() {
    // Below Android 13 notifications are on without a question
    private val phoneAsks get() = sdk >= Build.VERSION_CODES.TIRAMISU

    private val store by lazy { RunCheckStore(context) }
    private val notice by lazy { RunNotice(context) }

    @PluginMethod
    fun status(call: PluginCall) = call.resolve(statusNow())

    private fun statusNow(): JSObject {
        val state = store.read()
        return JSObject()
            .put("notifications", notifications(state))
            .put("offered", state.isOffered)
            .put("found", state.isRunWaiting(LocalDate.now(), readHandledRuns(context.filesDir)))
            .put("phoneAsks", phoneAsks)
    }

    private fun notifications(state: CheckState) = notificationsOf(notice.isAllowed, phoneAsks, state.wasAsked)

    @PluginMethod
    fun setOffered(call: PluginCall) = saving(call) {
        store.change { it.copy(isOffered = true) }
        call.resolve()
    }

    @PluginMethod
    fun requestNotifications(call: PluginCall) {
        if (notifications(store.read()) != "ask") return call.resolve(statusNow())
        if (!phoneAsks) return agreed(call)
        val screen = bridge?.activity ?: return call.reject("There is no screen to ask from", "failed")
        screen.runOnUiThread {
            // Android asks nothing for an app the runner has left
            if (!screen.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                return@runOnUiThread call.reject("There is no screen to ask from", "failed")
            }
            requestPermissionForAlias(NOTIFICATIONS, call, "notificationsAnswered")
        }
    }

    // Without a call when Android ended the app meanwhile
    @PermissionCallback
    private fun notificationsAnswered(call: PluginCall?) = agreed(call)

    private fun agreed(call: PluginCall?) {
        try {
            store.locked {
                store.change { it.copy(wasAsked = true) }
                scheduleAfterApp()
            }
        } catch (e: IOException) {
            call?.reject("Could not save (${e.javaClass.simpleName})", "failed")
            return
        }
        call?.resolve(statusNow())
    }

    @PluginMethod
    fun openNotificationSettings(call: PluginCall) {
        context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        call.resolve()
    }

    @PluginMethod
    fun setDays(call: PluginCall) {
        val plan = try {
            checkPlanOf(call.data)
        } catch (_: JSONException) {
            return call.reject("since, days and words must be the days of the checks", "invalidDays")
        }
        saving(call) {
            store.locked {
                if (plan.days.isEmpty()) {
                    stopAll()
                    store.change { it.withPlan(null) }
                } else {
                    RunCheckJob.stopRunning()
                    store.change { it.withPlan(plan) }
                    notice.nameChannel(plan.words.channel)
                    scheduleAfterApp()
                }
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun pausedUntil(call: PluginCall) {
        val until = store.read().pauseEnd(Instant.now())?.toEpochMilli() ?: 0
        call.resolve(JSObject().put("until", until))
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        val until = (call.data.opt("until") as? Number)?.toLong()
            ?: return call.reject("until must be a time in milliseconds", "invalidTime")
        saving(call) {
            store.change { it.paused(Instant.ofEpochMilli(until), Instant.now()) }
            call.resolve()
        }
    }

    @PluginMethod
    fun reset(call: PluginCall) = saving(call) {
        store.locked {
            stopAll()
            store.change(CheckState::reset)
        }
        call.resolve()
    }

    // Before anything is saved, so that it stops also when that fails
    private fun stopAll() {
        RunCheckJob.stopRunning()
        context.getSystemService(JobScheduler::class.java).cancel(RUN_CHECK_JOB)
        notice.remove()
    }

    private fun scheduleAfterApp() {
        val state = store.read()
        val isWanted = notice.isAllowed && state.wasAsked
        scheduleRunCheck(context, if (isWanted) state.afterApp(ZonedDateTime.now()) else Outcome.None)
    }

    private fun saving(call: PluginCall, save: () -> Unit) = try {
        save()
    } catch (e: IOException) {
        call.reject("Could not save (${e.javaClass.simpleName})", "failed")
    }

    // The app shows what the notification says, and finds a run itself
    override fun handleOnStart() = store.locked {
        RunNotice.isOnScreen = true
        notice.remove()
        // Such as after the runner turned notifications on again in Android's settings
        val scheduler = context.getSystemService(JobScheduler::class.java)
        if (scheduler.getPendingJob(RUN_CHECK_JOB) == null) scheduleAfterApp()
    }

    override fun handleOnStop() {
        RunNotice.isOnScreen = false
    }

    // Also gets the intent that launched the app, and again each time Android restores the app from it, so
    // a notification is tapped only once
    override fun handleOnNewIntent(intent: Intent) {
        val day = dayOf(intent) ?: return
        val isNew = store.locked {
            val isUntapped = store.read().untapped == day
            if (isUntapped) forgetTap()
            isUntapped
        }
        if (isNew) notifyListeners("noticeTap", JSObject().put("date", day.toString()), true)
    }

    // On the main thread, where an error would end the app
    private fun forgetTap() = try {
        store.change { it.copy(untapped = null) }
    } catch (e: IOException) {
        Log.w("RunChecks", "The tap was not saved (${e.javaClass.simpleName})")
    }
}
