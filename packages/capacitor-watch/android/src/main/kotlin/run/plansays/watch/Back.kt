package run.plansays.watch

import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.addCallback

private const val LIMIT_MS = 1000L

// A page that is stuck runs the script once it is free. The app has left by then, so the page must not
// go back as well. It gets half the time, so that what it does for Back is done and answered in time
private const val PAGE_LIMIT_MS = 500L

internal fun backScript(now: Long) =
    "Date.now() > ${now + PAGE_LIMIT_MS} || !window.plansaysBack ? 'leave' : window.plansaysBack()"

// Android's Back: the page does what it has to do for it, or the app leaves. Main thread only
internal class Back(
    private val ask: ((String?) -> Unit) -> Unit,
    private val later: (Long, () -> Unit) -> Unit,
    private val leave: () -> Unit,
) {
    // The press that has no answer yet
    private var waiting: Any? = null

    fun pressed() {
        if (waiting != null) return
        val press = Any()
        waiting = press
        fun answered(handled: Boolean) {
            if (waiting !== press) return
            waiting = null
            if (!handled) leave()
        }
        // As JSON; null for a page without an answer
        ask { answered(handled = it == "\"handled\"") }
        later(LIMIT_MS) { answered(handled = false) }
    }
}

// The app goes to the background and stays open, as with the launcher's own Back
fun askPageOnBack(activity: ComponentActivity, page: WebView) {
    val back = Back(
        ask = { answer -> page.evaluateJavascript(backScript(System.currentTimeMillis()), answer) },
        later = { ms, act -> page.postDelayed(act, ms) },
        leave = { activity.moveTaskToBack(true) },
    )
    activity.onBackPressedDispatcher.addCallback(activity) { back.pressed() }
}
