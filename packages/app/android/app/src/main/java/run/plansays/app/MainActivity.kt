package run.plansays.app

import android.content.Context
import com.getcapacitor.BridgeActivity
import run.plansays.watch.ThemeStore
import run.plansays.watch.askPageOnBack

class MainActivity : BridgeActivity() {
    override fun attachBaseContext(base: Context) {
        ThemeStore(base).apply()
        super.attachBaseContext(base)
    }

    override fun load() {
        super.load()
        askPageOnBack(this, bridge.webView)
        // Not with Capacitor's server.errorPath, which also takes the place of any page that fails to
        // load, and on the iPhone too
        if (!bridge.isMinimumWebViewInstalled) {
            bridge.webView.loadUrl("${bridge.localUrl}/old-webview.html")
        }
    }
}
