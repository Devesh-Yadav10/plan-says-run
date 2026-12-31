package run.plansays.watch

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OpenLinkPluginTest {
    private val started = mutableListOf<Intent>()
    private var isInstalled = true

    // Starts nothing
    private val phone = object : ContextWrapper(InstrumentationRegistry.getInstrumentation().targetContext) {
        override fun startActivity(intent: Intent) {
            if (!isInstalled) throw ActivityNotFoundException()
            started += intent
        }
    }
    private val plugin = object : OpenLinkPlugin() {
        override fun getContext(): Context = phone
    }

    private fun call(options: String) = TestCall(JSObject(options)).also { plugin.open(it) }

    @Test
    fun opensALinkInATaskOfItsOwn() {
        val call = call("""{"url":"OPENGYM://home"}""")
        assertEquals("resolved", call.outcome())
        assertEquals("""{"opened":true}""", call.answer.toString())
        val intent = started.single()
        assertEquals(Intent.ACTION_VIEW, intent.action)
        assertEquals("opengym://home", intent.dataString)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, intent.flags)
    }

    @Test
    fun saysWhenNothingCanOpenTheLink() {
        isInstalled = false
        val call = call("""{"url":"opengym://home"}""")
        assertEquals("resolved", call.outcome())
        assertEquals("""{"opened":false}""", call.answer.toString())
    }

    @Test
    fun refusesAnyOtherLinkWithoutOpeningIt() {
        for (options in listOf("{}", """{"url":1}""", """{"url":""}""", """{"url":"tel:1"}""")) {
            assertEquals(options, "invalidLink", call(options).outcome())
        }
        assertEquals(emptyList<Intent>(), started)
    }
}
