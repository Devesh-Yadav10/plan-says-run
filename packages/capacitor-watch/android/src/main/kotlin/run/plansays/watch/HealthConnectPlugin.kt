package run.plansays.watch

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResultLauncher
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.Lifecycle
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

// The connection with Health Connect. Open for the tests, which run it without an activity
@CapacitorPlugin(name = "HealthConnect")
open class HealthConnectPlugin : Plugin() {
    // answer: what follows it, whatever the runner allowed
    private class Question(val call: PluginCall, val answer: HealthImport.() -> HealthStatus)

    private lateinit var launcher: ActivityResultLauncher<Set<String>>

    // The one that Android asks for now. Used only on the main thread
    private var asking: Question? = null

    // While the activity is created
    override fun load() {
        launcher = activity.registerForActivityResult(PermissionController.createRequestPermissionResultContract()) {
            // Without a call when Android ended the app meanwhile. Connecting changes nothing then, if
            // it was another question
            val question = asking
            asking = null
            val answer = question?.answer ?: HealthImport::connect
            HealthWork.start(context, question?.call) { answer().startingChecks().toJson() }
        }
    }

    @PluginMethod
    fun status(call: PluginCall) = HealthWork.start(context, call) { status().toJson() }

    @PluginMethod
    fun connect(call: PluginCall) = askFor(Question(call, HealthImport::connect)) { missing() }

    @PluginMethod
    fun addPastRuns(call: PluginCall) = askFor(Question(call, HealthImport::status)) { wantPast() }

    @PluginMethod
    fun allowBackground(call: PluginCall) = askFor(Question(call, HealthImport::status)) { missingForBackground() }

    // Its 30 s begin again once the runner has answered
    private fun askFor(question: Question, missingNow: HealthImport.() -> Set<HealthGrant>) =
        HealthWork.start(context, question.call) {
            val missing = missingNow()
            if (missing.isEmpty()) return@start (question.answer)().startingChecks().toJson()
            ask(question, missing)
            null
        }

    // What the runner allowed can be what the checks for new runs waited for
    private fun HealthStatus.startingChecks() = also { scheduleMissingChecks(context) }

    private fun ask(question: Question, missing: Set<HealthGrant>) {
        val call = question.call
        val screen = bridge?.activity ?: return notAsked(call)
        screen.runOnUiThread {
            // Android asks nothing for an app the runner has left
            if (!screen.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return@runOnUiThread notAsked(call)
            // The question before goes on
            if (asking != null) return@runOnUiThread call.reject("Android asks already", "failed")
            try {
                launcher.launch(missing.map { it.permission }.toSet())
                asking = question
            } catch (_: ActivityNotFoundException) {
                notAsked(call)
            }
        }
    }

    private fun notAsked(call: PluginCall) {
        call.reject("Android could not ask", "failed")
        HealthWork.start(context, null) {
            stopAsking()
            null
        }
    }

    @PluginMethod
    fun disconnect(call: PluginCall) {
        stopRunCheck(context, CheckSource.HEALTH)
        HealthWork.stopAll()
        HealthWork.start(context, call) { disconnect().toJson() }
    }

    override fun handleOnStop() = HealthWork.start(context, null) {
        leave()
        null
    }

    @PluginMethod
    fun openStore(call: PluginCall) {
        val isOpen = open("market://details?id=$HEALTH_APP&url=healthconnect%3A%2F%2Fonboarding") ||
            open("https://play.google.com/store/apps/details?id=$HEALTH_APP")
        if (isOpen) call.resolve() else call.reject("Nothing can open the store", "failed")
    }

    private fun open(address: String) = open(Intent(Intent.ACTION_VIEW, Uri.parse(address)))

    private fun open(intent: Intent): Boolean = try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        if (open(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS))) call.resolve()
        else call.reject("Nothing can open the settings", "failed")
    }

    @PluginMethod
    fun forget(call: PluginCall) {
        val ids = idsOf(call) ?: return
        HealthWork.start(context, call) {
            forget(ids)
            JSObject()
        }
    }
}

private fun HealthStatus.toJson() = JSObject()
    .put("phone", phone.word)
    .put("connected", isConnected)
    .put("granted", JSArray(granted.map { it.word }))
    .put("since", since?.toString())
    .put("waiting", waiting)
    .put("past", past)
    .put("offersHistory", offersHistory)
    .put("background", background.word)
