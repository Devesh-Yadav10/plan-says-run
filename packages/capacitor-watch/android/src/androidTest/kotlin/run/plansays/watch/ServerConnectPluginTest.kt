package run.plansays.watch

import android.content.Context
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ServerConnectPluginTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val plugin = object : ServerConnectPlugin() {
        override fun getContext(): Context = app
    }

    private fun call(method: ServerConnectPlugin.(TestCall) -> Unit, vararg options: Pair<String, String>) =
        TestCall(JSObject().apply { options.forEach { (k, v) -> put(k, v) } }).also { plugin.method(it) }

    @After
    fun empty() {
        KeyStore(app, "server").delete()
        KeyStore(app, "intervals").delete()
    }

    @Test
    fun keepsTheServersKeyWhenTheCallDoesNotSayWhose() {
        assertEquals("{}", call({ getKey(it) }).answer.toString())
        assertEquals("resolved", call({ setKey(it) }, "key" to "one").outcome())
        assertEquals("""{"key":"one"}""", call({ getKey(it) }, "of" to "server").answer.toString())
        assertEquals("{}", call({ getKey(it) }, "of" to "intervals").answer.toString())
        assertEquals("resolved", call({ deleteKey(it) }).outcome())
        assertEquals("{}", call({ getKey(it) }).answer.toString())
    }

    @Test
    fun rejectsAMissingOrEmptyKey() {
        assertEquals("invalidKey", call({ setKey(it) }).outcome())
        assertEquals("invalidKey", call({ setKey(it) }, "key" to "").outcome())
    }

    @Test
    fun rejectsAnUnknownStore() {
        assertEquals("invalidStore", call({ getKey(it) }, "of" to "other").outcome())
        assertEquals("invalidStore", call({ setKey(it) }, "of" to "other", "key" to "one").outcome())
        assertEquals("invalidStore", call({ deleteKey(it) }, "of" to "other").outcome())
    }

    @Test
    fun rejectsWithoutTheErrorsOwnTextWhenTheKeyCannotBeRead() {
        call({ setKey(it) }, "key" to "one")
        val preferences = app.getSharedPreferences("plansays.keys", Context.MODE_PRIVATE)
        preferences.edit().putString("server", "secret!").commit()
        val call = call({ getKey(it) })
        assertEquals("failed", call.outcome())
        assertEquals("The Keystore failed (IllegalArgumentException)", call.message)
    }

    @Test
    fun rejectsAnAddressItCannotUse() {
        val scheme = "callbackScheme" to "run.plansays.app"
        for (options in listOf(
            arrayOf(scheme),
            arrayOf("url" to "javascript:secret", scheme),
            arrayOf("url" to "https://example.com/?secret"),
            arrayOf("url" to "https://example.com/?secret", "callbackScheme" to ""),
        )) {
            val call = call({ signIn(it) }, *options)
            assertEquals("invalidUrl", call.outcome())
            assertFalse(call.message!!.contains("secret"))
        }
    }

    @Test
    fun saysWithoutAskingThatThePhoneItselfNeedsNoPermission() {
        val call = call({ allowLocalNetwork(it) }, "url" to "https://127.0.0.1:8443")
        assertEquals("resolved", call.outcome())
        assertEquals("""{"access":"notNeeded"}""", call.answer.toString())
    }

    @Test
    fun checksNoAddressThatItCannotUse() {
        for (options in listOf(emptyArray(), arrayOf("url" to "javascript:secret"))) {
            val call = call({ allowLocalNetwork(it) }, *options)
            assertEquals("invalidUrl", call.outcome())
            assertFalse(call.message!!.contains("secret"))
        }
    }

    // With the way Android itself finds to the address
    @Test
    fun knowsAnAddressOfTheHomeNetworkFromAndroid17On() {
        val expected = if (Build.VERSION.SDK_INT < 37) LocalNetwork.Access.NOT_NEEDED else null
        assertEquals(expected, LocalNetwork().access("https://192.168.1.20", isAllowed = false))
        assertEquals(LocalNetwork.Access.NOT_NEEDED, LocalNetwork().access("https://8.8.8.8", isAllowed = false))
    }
}
