package run.plansays.watch

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.getcapacitor.JSObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CalendarSyncPluginTest {
    private val phone = CalendarTestPhone()

    private fun call(options: String = "{}", context: Context = phone.app, method: CalendarSyncPlugin.(TestCall) -> Unit): TestCall {
        val plugin = object : CalendarSyncPlugin() {
            override fun getContext() = context
        }
        return TestCall(JSObject(options)).also { plugin.method(it) }
    }

    private fun replaceAll(vararg events: String) = call("""{"events":[${events.joinToString()}]}""") { replaceAll(it) }

    private fun event(id: String, time: String) = """{"id":"$id","title":"Secret","notes":"Secret","when":$time}"""

    private val day = """{"kind":"day","date":"2027-03-01"}"""
    private val local = """{"kind":"local","date":"2027-03-02","time":"18:00","durationS":3600}"""
    private val exact = """{"kind":"exact","start":"2027-03-03T07:00:00.000Z","end":"2027-03-03T09:00:00.000Z"}"""

    @Before
    fun prepare() = phone.prepare()

    @After
    fun empty() = phone.empty()

    @Test
    fun saysWhetherItMayUseTheCalendars() {
        fun answer(context: Context) = call(context = context) { status(it) }.answer.toString()
        assertEquals("""{"authorization":"authorized"}""", answer(phone.app))
        assertEquals("""{"authorization":"denied"}""", answer(phone.withoutAccess))
    }

    @Test
    fun asksNothingWhenItIsAllowedAndFailsWithoutAScreen() {
        assertEquals("authorized", call { requestAuthorization(it) }.answer?.getString("authorization"))
        assertEquals("failed", call(context = phone.withoutAccess) { requestAuthorization(it) }.outcome())
    }

    @Test
    fun writesTheEventsAndRemovesThem() {
        val plain = """{"id":"p/4","title":"No notes","when":$day}"""
        assertEquals("resolved", replaceAll(event("p/1", day), event("p/2", local), event("p/3", exact), plain).outcome())
        assertEquals(4, phone.events(phone.own.single().id).size)
        assertEquals("resolved", call { remove(it) }.outcome())
        assertEquals(0, phone.own.size)
    }

    @Test
    fun saysWhatIsWrongWithTheEventsWithoutTheirWords() {
        val good = event("p/1", day)
        for ((bad, message) in listOf(
            "7" to "Event 1: not an object",
            """{"title":"Secret","when":$day}""" to "Event 1: id is no text",
            """{"id":"p/2","title":7,"when":$day}""" to "Event 1: title is no text",
            """{"id":"p/2","title":"Secret","notes":7,"when":$day}""" to "Event 1: notes is no text",
            """{"id":"p/2","title":"Secret"}""" to "Event 1: when is missing",
            event("p/2", """{"kind":"Secret"}""") to "Event 1: an unknown kind of time",
            event("p/2", """{"kind":"day","date":20270301}""") to "Event 1: date is no text",
            event("p/2", local.replace("3600", "\"3600\"")) to "Event 1: durationS is no whole number",
            event("p/2", local.replace("3600", "3600.5")) to "Event 1: durationS is no whole number",
            event("p/2", local.replace("18:00", "Secret")) to "Event 1: not HH:MM",
            good to "Event 1: the id of another event",
        )) {
            val call = replaceAll(good, bad)
            assertEquals("invalidEvent", call.outcome())
            assertEquals(message, call.message)
        }
        val call = call { replaceAll(it) }
        assertEquals("invalidEvent", call.outcome())
        assertEquals("events is no list", call.message)
        assertEquals(0, phone.own.size)
    }

    @Test
    fun saysWhenItHasNoAccess() {
        val call = call("""{"events":[${event("p/1", day)}]}""", phone.withoutAccess) { replaceAll(it) }
        assertEquals("notAuthorized", call.outcome())
        assertEquals("resolved", call(context = phone.withoutAccess) { remove(it) }.outcome())
    }
}
