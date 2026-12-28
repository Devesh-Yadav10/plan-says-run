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
    private lateinit var question: ActivityResultLauncher<Set<String>>

    // The one that Android asks for now. Used only on the main thread
    private var asking: PluginCall? = null

    // While the activity is created
    override fun load() {
        question = activity.registerForActivityResult(PermissionController.createRequestPermissionResultContract()) {
            // Without a call when Android ended the app meanwhile
            val call = asking
            asking = null
            finishConnect(call)
        }
    }

    @PluginMethod
    fun status(call: PluginCall) = HealthWork.start(context, call) { status().toJson() }

    // Its 30 s begin again once the runner has answered
    @PluginMethod
    fun connect(call: PluginCall) = HealthWork.start(context, call) {
        val missing = missing()
        if (missing.isEmpty()) return@start connect().toJson()
        ask(call, missing.map { it.permission }.toSet())
        null
    }

    private fun ask(call: PluginCall, permissions: Set<String>) {
        val screen = bridge?.activity ?: return notAsked(call)
        screen.runOnUiThread {
            // Android asks nothing for an app the runner has left
            if (!screen.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return@runOnUiThread notAsked(call)
            // The question before goes on
            if (asking != null) return@runOnUiThread call.reject("Android asks already", "failed")
            try {
                question.launch(permissions)
                asking = call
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

    private fun finishConnect(call: PluginCall?) = HealthWork.start(context, call) { connect().toJson() }

    @PluginMethod
    fun disconnect(call: PluginCall) {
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
