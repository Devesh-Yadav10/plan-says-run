package run.plansays.watch

import android.content.Context
import androidx.appcompat.app.AppCompatActivity
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import java.io.File
import java.util.Locale
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AppSettingsPluginTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext

    // Without a screen
    private val plugin = object : AppSettingsPlugin() {
        override fun getContext(): Context = app
        override fun getActivity(): AppCompatActivity? = null
    }

    private fun call(method: AppSettingsPlugin.(TestCall) -> Unit, options: String = "{}") =
        TestCall(JSObject(options)).also { plugin.method(it) }

    @After
    fun empty() {
        app.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test
    fun rejectsAnUnknownTheme() {
        for (options in listOf("{}", """{"theme":"pink"}""", """{"theme":"DARK"}""", """{"theme":1}""")) {
            assertEquals(options, "invalidTheme", call({ setTheme(it) }, options).outcome())
        }
        assertEquals(AppTheme.SYSTEM, ThemeStore(app).theme)
    }

    @Test
    fun keepsTheTheme() {
        assertEquals("resolved", call({ setTheme(it) }, """{"theme":"dark"}""").outcome())
        assertEquals(AppTheme.DARK, ThemeStore(app).theme)
        call({ setTheme(it) }, """{"theme":"system"}""").outcome()
    }

    @Test
    fun rejectsAnUnknownStatusBarStyle() {
        for (options in listOf("{}", """{"style":"pink"}""")) {
            assertEquals(options, "invalidStyle", call({ setStatusBar(it) }, options).outcome())
        }
    }

    @Test
    fun rejectsAStatusBarStyleWithoutAScreen() {
        assertEquals("failed", call({ setStatusBar(it) }, """{"style":"dark"}""").outcome())
    }

    @Test
    fun rejectsWordsThatAreNotWhole() {
        for (options in listOf(
            "{}",
            """{"language":"hu"}""",
            """{"language":"hu","missedRuns":{"title":"T"}}""",
            """{"language":1,"missedRuns":{"title":"T","body":"B","dayFormat":"E","timeFormat":"H"}}""",
            """{"language":"hu","chosen":1,"missedRuns":{"title":"T","body":"B","dayFormat":"E","timeFormat":"H"}}""",
        )) assertEquals(options, "invalidLanguage", call({ setLanguage(it) }, options).outcome())
    }

    @Test
    fun keepsTheLanguage() {
        val words = """"missedRuns":{"title":"T","body":"B","dayFormat":"E","timeFormat":"H"}"""
        assertEquals("resolved", call({ setLanguage(it) }, """{"language":"hu","chosen":"hu",$words}""").outcome())
        assertEquals("hu", LanguageStore(app).words?.chosen)
        assertEquals("resolved", call({ setLanguage(it) }, """{"language":"hu",$words}""").outcome())
        assertEquals(null, LanguageStore(app).words?.chosen)
    }

    @Test
    fun saysTheRegionOfThePhone() {
        val call = call({ region(it) })
        assertEquals("resolved", call.outcome())
        assertEquals("""{"region":"${Locale.getDefault().country}"}""", call.answer.toString())
    }

    @Test
    fun rejectsAFileOutsideTheCache() {
        val file = File(app.filesDir, "plan.json").apply { writeText("{}") }
        for (path in listOf(file.path, "file://$file", "${app.cacheDir}/../files/plan.json", "https://a.b/c")) {
            assertEquals(path, "invalidFile", call({ shareFile(it) }, """{"path":"$path"}""").outcome())
        }
        assertEquals("invalidFile", call({ shareFile(it) }).outcome())
    }

    @Test
    fun rejectsASaveWithoutAScreen() {
        val file = File(app.cacheDir, "plan.json").apply { writeText("{}") }
        assertEquals("failed", call({ shareFile(it) }, """{"path":"file://$file"}""").outcome())
    }
}
