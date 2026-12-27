package run.plansays.watch

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.util.TypedValue
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.WebViewListener
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.util.Locale
import kotlin.concurrent.thread
import org.json.JSONException

private val BARS = Type.systemBars() or Type.displayCutout()

internal enum class StatusBarStyle(val word: String) {
    DEFAULT("default"),
    LIGHT("light"),
    DARK("dark");

    // Of the clock and the icons beside it
    fun isLightText(isNight: Boolean) = when (this) {
        DEFAULT -> isNight
        LIGHT -> true
        DARK -> false
    }

    companion object {
        fun of(word: String?) = entries.find { it.word == word }
    }
}

// Open for the tests, which run it without an activity. Capacitor calls its methods on a thread of
// their own, one at a time. It takes the place of Capacitor's SystemBars, which keeps the page off the
// bars before version 140 of the web view and sets the status bar's style by itself
@CapacitorPlugin(name = "AppSettings")
open class AppSettingsPlugin : Plugin() {
    private var statusBar = StatusBarStyle.DEFAULT
    private var safeArea = SafeArea(0f, 0f)
    private var startScript: ScriptHandler? = null
    private val save = SaveFile { work -> thread(name = "SaveFile") { work() } }
    private lateinit var saveDialog: ActivityResultLauncher<Intent>

    // While the activity is created, before the page loads
    override fun load() {
        saveDialog = activity.registerForActivityResult(StartActivityForResult()) { result ->
            val uri = result.data?.data
            save.picked(uri?.let { PickedDocument(context.contentResolver, it) })
        }
        colourBehindPage()
        styleBars()
        // The page for an old web view follows the text size by the web view's own zoom
        if (!bridge.isMinimumWebViewInstalled) return
        bridge.webView.settings.textZoom = 100
        followBars()
        setStartScript()
        bridge.addWebViewListener(object : WebViewListener() {
            // What changed since the page was asked for
            override fun onPageStarted(webView: WebView) = tellPage()
        })
    }

    override fun handleOnConfigurationChanged(newConfig: Configuration) {
        colourBehindPage()
        if (!bridge.isMinimumWebViewInstalled) return
        ViewCompat.requestApplyInsets(bridge.webView)
        setStartScript()
        tellPage()
        // Below Android 12 the web view may have read the theme before AppCompat changed it, and the
        // page would keep the old one
        bridge.webView.post {
            bridge.webView.dispatchConfigurationChanged(bridge.webView.resources.configuration)
        }
    }

    private fun setStartScript() {
        val languages = activity.resources.configuration.locales
        val script = startScript(
            List(languages.size()) { languages[it].toLanguageTag() },
            LanguageStore(context).words?.chosen,
            activity.resources.configuration.fontScale,
            safeArea,
        )
        startScript?.remove()
        // Every web view the app runs on has the feature
        startScript = WebViewCompat.addDocumentStartJavaScript(bridge.webView, script, setOf(bridge.localUrl))
    }

    private fun tellPage() {
        val script = changeScript(activity.resources.configuration.fontScale, safeArea)
        bridge.webView.evaluateJavascript(script, null)
    }

    // Shows until the page draws, where a web view is white by itself
    private fun colourBehindPage() {
        val colour = TypedValue().also {
            activity.theme.resolveAttribute(android.R.attr.windowBackground, it, true)
        }.data
        bridge.webView.setBackgroundColor(colour)
        activity.window.setBackgroundDrawable(ColorDrawable(colour))
    }

    // Also runs by itself when the theme changes, so the style is read then
    private fun styleBars() = activity.enableEdgeToEdge(
        SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { resources ->
            val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
            statusBar.isLightText(night == Configuration.UI_MODE_NIGHT_YES)
        },
    )

    // The page runs under the bars and ends above the keyboard. The web view hears of neither, as what
    // it does with them differs from version to version
    private fun followBars() {
        val around = bridge.webView.parent as View
        ViewCompat.setOnApplyWindowInsetsListener(around) { view, insets ->
            val bars = insets.getInsets(BARS)
            val keyboard = insets.getInsets(Type.ime()).bottom
            view.setPadding(0, 0, 0, keyboard)
            val area = safeArea(bars.top, bars.bottom, keyboard, view.resources.displayMetrics.density)
            if (area != safeArea) {
                safeArea = area
                setStartScript()
                tellPage()
            }
            WindowInsetsCompat.Builder(insets).setInsets(BARS or Type.ime(), Insets.NONE).build()
        }
    }

    @PluginMethod
    fun setTheme(call: PluginCall) {
        val theme = AppTheme.of(call.getString("theme"))
            ?: return call.reject("theme must be system, light or dark", "invalidTheme")
        val store = ThemeStore(context)
        store.theme = theme
        onMain {
            store.apply()
            call.resolve()
        }
    }

    @PluginMethod
    fun setLanguage(call: PluginCall) {
        val words = try {
            NativeLanguage.of(call.data)
        } catch (_: JSONException) {
            return call.reject("language and missedRuns must be the words of a language", "invalidLanguage")
        }
        LanguageStore(context).words = words
        activity?.runOnUiThread { if (startScript != null) setStartScript() }
        call.resolve()
    }

    @PluginMethod
    fun setStatusBar(call: PluginCall) {
        val style = StatusBarStyle.of(call.getString("style"))
            ?: return call.reject("style must be default, light or dark", "invalidStyle")
        if (activity == null) return call.reject("There is no screen whose status bar can change", "failed")
        onMain {
            statusBar = style
            styleBars()
            call.resolve()
        }
    }

    // Android leaves it out when the runner has turned the vibration of touches off
    @PluginMethod
    fun tap(call: PluginCall) = onMain {
        bridge.webView.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK)
        call.resolve()
    }

    @PluginMethod
    fun region(call: PluginCall) {
        val region = Locale.getDefault().country
        call.resolve(JSObject().apply { if (region.isNotEmpty()) put("region", region) })
    }

    // Android's share sheet doesn't say whether anything was saved, so this is the dialog that saves a
    // file. Resolves once it has closed and the file is whole; completed is whether the runner saved it
    @PluginMethod
    fun shareFile(call: PluginCall) {
        val file = sharedFile(call.getString("path"), context.cacheDir)
            ?: return call.reject("path must be a file in the app's cache", "invalidFile")
        if (activity == null) return call.reject("There is no screen to save from", "failed")
        onMain {
            save.start(file, { saveDialog.launch(createDocument(file)) }) { answer ->
                when (answer) {
                    is SaveFile.Answer.Closed -> call.resolve(JSObject().put("completed", answer.completed))
                    is SaveFile.Answer.Failed -> call.reject(answer.message, "failed")
                }
            }
        }
    }

    // The type as this Android knows it: another one for the same ending would get an ending of its own
    private fun createDocument(file: File) = Intent(Intent.ACTION_CREATE_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType(MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension) ?: "application/octet-stream")
        .putExtra(Intent.EXTRA_TITLE, file.name)

    private fun onMain(work: () -> Unit) = context.mainExecutor.execute(work)
}
