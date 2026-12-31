package run.plansays.watch

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

// An openGym or https link as Android matches it, with the scheme in small letters; null for any other
internal fun openableLink(url: String?): String? {
    if (url == null) return null
    val scheme = url.substringBefore(':', "").lowercase()
    return if (scheme == "opengym" || scheme == "https") scheme + url.substring(scheme.length) else null
}

// false when nothing on the phone can open it
internal fun isOpened(start: () -> Unit): Boolean = try {
    start()
    true
} catch (_: ActivityNotFoundException) {
    false
}

// Open for the tests, which start nothing
@CapacitorPlugin(name = "OpenLink")
open class OpenLinkPlugin : Plugin() {
    @PluginMethod
    fun open(call: PluginCall) {
        val link = openableLink(call.getString("url"))
            ?: return call.reject("url must be an opengym or https link", "invalidLink")
        // In a task of its own, so that the other app doesn't lie over ours and ours stays as it is
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        call.resolve(JSObject().put("opened", isOpened { context.startActivity(intent) }))
    }
}
