package run.plansays.watch

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.time.LocalDate
import java.time.ZoneOffset
import org.json.JSONException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class IntervalsListReadTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext

    @After
    fun empty() = KeyStore(app, "intervals").delete()

    @Test
    fun readsTheEntriesOfTheList() {
        val text = """[{"id":"i1","start_date_local":"2026-12-28T12:00:00","start_date":"2026-12-28T11:00:00Z",
            "type":"Run","source":"COROS","elapsed_time":1900,"moving_time":1800,"distance":6000.5,
            "analyzed":"2026-12-28T12:00:00Z","other":{}}]"""
        val entry = ListedActivity(
            id = "i1", source = "COROS", type = "Run", start = "2026-12-28T11:00:00Z",
            startLocal = "2026-12-28T12:00:00", elapsedS = 1900.0, movingS = 1800.0, distanceM = 6000.5,
            analyzed = "2026-12-28T12:00:00Z",
        )
        assertEquals(listOf(entry), readActivities(text))
        assertEquals(emptyList<ListedActivity>(), readActivities("[]"))
    }

    @Test
    fun aValueOfAnotherTypeSaysNothing() {
        val text = """[{"id":1,"type":null,"source":[],"elapsed_time":"1900","analyzed":true},null,"i1"]"""
        assertEquals(List(3) { ListedActivity() }, readActivities(text))
    }

    @Test
    fun failsWhenItIsNoList() {
        for (text in listOf("", "{}", "<html>", """[{"id":"i1"""")) {
            assertThrows(text, JSONException::class.java) { readActivities(text) }
        }
    }

    @Test
    fun anAnswerNestedTooDeepFails() {
        val body = "[".repeat(1024 * 1024).toByteArray()
        val list = IntervalsList(Access("token", "abc"), LocalDate.parse("2026-12-01"), ZoneOffset.UTC, { address ->
            object : HttpURLConnection(address) {
                override fun getResponseCode() = 200
                override fun getInputStream() = ByteArrayInputStream(body)
                override fun connect() = Unit
                override fun usingProxy() = false
                override fun disconnect() = Unit
            }
        })
        assertEquals(Answer.Failed, list.ask(LocalDate.parse("2026-12-27"), LocalDate.parse("2026-12-29")) { emptySet() })
    }

    @Test
    fun readsTheAccessThatTheAppSaved() {
        assertNull(readIntervalsAccess(app))
        val keys = KeyStore(app, "intervals")
        keys.set("""{"kind":"token","value":"abc"}""")
        assertEquals("Bearer abc", readIntervalsAccess(app)?.authorization)
        for (stored in listOf("abc", """{"kind":"token"}""", """{"kind":"other","value":"abc"}""")) {
            keys.set(stored)
            assertNull(stored, readIntervalsAccess(app))
        }
    }
}
