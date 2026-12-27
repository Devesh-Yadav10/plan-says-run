package run.plansays.watch

import java.net.MalformedURLException
import java.net.URL

internal fun isWebAddress(address: String): Boolean = try {
    val url = URL(address)
    url.protocol.lowercase() in listOf("http", "https") && url.host.isNotEmpty()
} catch (_: MalformedURLException) {
    false
}

// Decides how a sign-in in the browser ends, from what the activity sees of it. Main thread only.
// Its messages never include a URL: the query holds the sign-in code
internal class SignIn {
    sealed interface Answer {
        class Returned(val url: String) : Answer
        data object Cancelled : Answer
        class Failed(val message: String) : Answer
    }

    private class Waiting(val scheme: String, val answer: (Answer) -> Unit) {
        // Whether the browser has covered the app: a resume before that is no return
        var left = false
    }

    private var waiting: Waiting? = null

    fun start(scheme: String, open: () -> Unit, answer: (Answer) -> Unit) {
        if (waiting != null) return answer(Answer.Failed("A sign-in is already open"))
        waiting = Waiting(scheme, answer)
        try {
            open()
        } catch (e: RuntimeException) {
            finish(Answer.Failed("The sign-in page could not open (${e.javaClass.simpleName})"))
        }
    }

    fun paused() {
        waiting?.left = true
    }

    // Android delivers a new intent and the result of the sign-in tab before it resumes the activity,
    // so whoever still waits here came back without an answer
    fun resumed() {
        if (waiting?.left == true) finish(Answer.Cancelled)
    }

    fun returned(url: String) {
        val scheme = waiting?.scheme ?: return
        if (url.startsWith("$scheme:", ignoreCase = true)) finish(Answer.Returned(url))
    }

    // The sign-in tab closed with neither an address nor a cancel
    fun ended(result: Int) = finish(Answer.Failed("The sign-in did not finish (result $result)"))

    private fun finish(answer: Answer) {
        val done = waiting ?: return
        waiting = null
        done.answer(answer)
    }
}
