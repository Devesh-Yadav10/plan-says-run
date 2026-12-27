package run.plansays.watch

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LanguageStoreTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val missedRuns = NativeLanguage.MissedRuns(
        title = "Nézd át a naplódat",
        body = "Ellenőrizd a naplódat eddig: {day}, {time}.",
        dayFormat = "MMMM d., EEEE",
        timeFormat = "H:mm",
    )
    private val hungarian = NativeLanguage("hu", "hu", missedRuns)

    @After
    fun empty() {
        app.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test
    fun hasNoWordsUntilTheAppHandsThemOver() {
        assertNull(LanguageStore(app).words)
    }

    @Test
    fun keepsTheWordsAcrossLaunches() {
        LanguageStore(app).words = hungarian
        assertEquals(hungarian, LanguageStore(app).words)
        LanguageStore(app).words = hungarian.copy(chosen = null)
        assertEquals(hungarian.copy(chosen = null), LanguageStore(app).words)
    }

    @Test
    fun hasNoWordsWhenTheStoredOnesCannotBeRead() {
        for (stored in listOf("""{"language":"hu"}""", "{")) {
            app.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE).edit().putString("language", stored).commit()
            assertNull(LanguageStore(app).words)
        }
    }

    @Test
    fun readsTheWordsOfTheApp() {
        val sent = JSObject(
            """{"language":"hu","chosen":null,"missedRuns":{"title":"T","body":"B {day} {time}",
            "dayFormat":"EEEE","timeFormat":"H:mm"}}""",
        )
        val words = NativeLanguage.MissedRuns("T", "B {day} {time}", "EEEE", "H:mm")
        assertEquals(NativeLanguage("hu", null, words), NativeLanguage.of(sent))
    }
}
