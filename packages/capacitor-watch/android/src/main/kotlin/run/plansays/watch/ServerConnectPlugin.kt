package run.plansays.watch

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.result.ActivityResultLauncher
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.lifecycle.Lifecycle
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import kotlin.concurrent.thread
import run.plansays.watch.LocalNetwork.Access

private const val LOCAL_NETWORK = "localNetwork"

// Open for the tests, which run it without an activity. Capacitor calls its methods on a thread of
// their own, one at a time
@CapacitorPlugin(
    name = "ServerConnect",
    permissions = [Permission(alias = LOCAL_NETWORK, strings = [Manifest.permission.ACCESS_LOCAL_NETWORK])],
)
open class ServerConnectPlugin : Plugin() {
    private val signIn = SignIn()
    private lateinit var authTab: ActivityResultLauncher<Intent>

    // While the activity is created: a result is only given to a launcher registered before it starts
    override fun load() {
        authTab = AuthTabIntent.registerActivityResultLauncher(activity) { result ->
            when (result.resultCode) {
                AuthTabIntent.RESULT_OK -> result.resultUri?.let { signIn.returned(it.toString()) }
                AuthTabIntent.RESULT_CANCELED -> Unit
                else -> signIn.ended(result.resultCode)
            }
        }
    }

    // Opens the server's sign-in page in the runner's browser and resolves with the URL the server
    // redirects to. Error messages never include the URL: its query holds the sign-in code
    @PluginMethod
    fun signIn(call: PluginCall) {
        val address = call.getString("url")
        val scheme = call.getString("callbackScheme")
        if (address == null || !isWebAddress(address) || scheme.isNullOrEmpty()) {
            return call.reject("url must be an http(s) address and callbackScheme a scheme", "invalidUrl")
        }
        activity.runOnUiThread {
            // Android opens no browser for an app the runner has left
            if (!activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                return@runOnUiThread call.reject("There is no screen to sign in from", "failed")
            }
            signIn.start(scheme, { openBrowser(Uri.parse(address), scheme) }) { answer ->
                when (answer) {
                    is SignIn.Answer.Returned -> call.resolve(JSObject().put("url", answer.url))
                    SignIn.Answer.Cancelled -> call.reject("The sign-in page was closed", "cancelled")
                    is SignIn.Answer.Failed -> call.reject(answer.message, "failed")
                }
            }
        }
    }

    private fun openBrowser(address: Uri, scheme: String) {
        val browser = CustomTabsClient.getPackageName(context, null)
        if (browser != null && CustomTabsClient.isAuthTabSupported(context, browser)) {
            val tab = AuthTabIntent.Builder().build()
            tab.intent.setPackage(browser)
            tab.launch(authTab, address, scheme)
        } else {
            // Not the sign-in tab's own fallback: that asks for a result, and a browser that opens in
            // a task of its own gives an empty one at once, which looks like a return
            val tab = CustomTabsIntent.Builder().build()
            // Else an app that opens the server's links could take the address
            tab.intent.setPackage(browser)
            tab.launchUrl(activity, address)
        }
    }

    // Also gets the intent that launched the app, such as the answer to a sign-in Android ended
    override fun handleOnNewIntent(intent: Intent) {
        intent.data?.let { signIn.returned(it.toString()) }
    }

    override fun handleOnPause() = signIn.paused()

    override fun handleOnResume() = signIn.resumed()

    // Asks the runner when Android keeps the address from the app until they allow it
    @PluginMethod
    fun allowLocalNetwork(call: PluginCall) {
        val address = call.getString("url")
        if (address == null || !isWebAddress(address)) {
            return call.reject("url must be an http(s) address", "invalidUrl")
        }
        // The lookup of a name can take seconds, in which every other call would wait
        thread {
            val access = try {
                LocalNetwork().access(address, mayUseLocalNetwork())
            } catch (e: Exception) {
                return@thread call.reject("The address could not be checked (${e.javaClass.simpleName})", "failed")
            }
            if (access == null) askForLocalNetwork(call) else answer(call, access)
        }
    }

    private fun askForLocalNetwork(call: PluginCall) = activity.runOnUiThread {
        // Android asks nothing for an app the runner has left
        if (!activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
            return@runOnUiThread call.reject("There is no screen to ask from", "failed")
        }
        requestPermissionForAlias(LOCAL_NETWORK, call, "localNetworkAnswered")
    }

    // Without a call when Android ended the app meanwhile
    @PermissionCallback
    private fun localNetworkAnswered(call: PluginCall?) {
        if (call != null) answer(call, if (mayUseLocalNetwork()) Access.GRANTED else Access.DENIED)
    }

    private fun mayUseLocalNetwork() =
        context.checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED

    private fun answer(call: PluginCall, access: Access) = call.resolve(JSObject().put("access", access.code))

    @PluginMethod
    fun getKey(call: PluginCall) = withKeys(call) { keys ->
        val answer = JSObject()
        keys.get()?.let { answer.put("key", it) }
        call.resolve(answer)
    }

    @PluginMethod
    fun setKey(call: PluginCall) {
        val key = call.getString("key")
        if (key.isNullOrEmpty()) return call.reject("key must be a non-empty string", "invalidKey")
        withKeys(call) { keys ->
            keys.set(key)
            call.resolve()
        }
    }

    @PluginMethod
    fun deleteKey(call: PluginCall) = withKeys(call) { keys ->
        keys.delete()
        call.resolve()
    }

    // What the key is for; the runner's server when the call doesn't say. Rejects an unknown one
    private fun withKeys(call: PluginCall, use: (KeyStore) -> Unit) {
        val name = call.getString("of", "server")!!
        if (name !in listOf("server", "intervals")) {
            return call.reject("of must be server or intervals", "invalidStore")
        }
        try {
            use(KeyStore(context, name))
        } catch (e: Exception) {
            call.reject("The Keystore failed (${e.javaClass.simpleName})", "failed")
        }
    }
}
