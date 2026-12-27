package run.plansays.watch

import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

// A call from the page, which some methods answer later on another thread
internal class TestCall(options: JSObject) : PluginCall(null, "Test", "1", "", options) {
    private val answered = CountDownLatch(1)
    private var code: String? = null
    var answer: JSObject? = null
        private set
    var message: String? = null
        private set

    // The code of a rejection, or "resolved"
    fun outcome(): String? {
        check(answered.await(5, TimeUnit.SECONDS)) { "The call got no answer" }
        return code
    }

    private fun end(outcome: String?) {
        code = outcome
        answered.countDown()
    }

    override fun resolve() = end("resolved")

    override fun resolve(data: JSObject?) {
        answer = data
        end("resolved")
    }

    override fun reject(msg: String?, code: String?) {
        message = msg
        end(code)
    }
}
