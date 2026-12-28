package run.plansays.watch

import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.getcapacitor.JSObject
import java.io.File
import java.time.LocalDate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RunChecksPluginTest {
    private val phone = RunChecksTestPhone()
    private val store = RunCheckStore(phone.app)
    private val note = File(phone.app.filesDir, "plansays/plansays.intervals.runs.json")
    private val taps = mutableListOf<String>()
    private val plugin = TestPlugin(Build.VERSION.SDK_INT)
    private inner class TestPlugin(sdk: Int) : RunChecksPlugin(sdk) {
        fun start() = handleOnStart()
        fun stop() = handleOnStop()
        fun open(intent: Intent) = handleOnNewIntent(intent)
        override fun getContext(): Context = phone.app
        override fun notifyListeners(eventName: String, data: JSObject, retainUntilConsumed: Boolean) {
            taps += "$eventName $data $retainUntilConsumed"
        }
    }
    private val phoneAsks = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
    private val tomorrow = LocalDate.now().plusDays(1)
    private val words = """{"channel":"C","title":"T","body":"B"}"""
    private val days = """{"since":"$tomorrow","days":[{"date":"$tomorrow","distanceM":5000}],"words":$words}"""
    private val noDays = """{"since":"$tomorrow","days":[],"words":$words}"""

    private fun call(options: String = "{}", method: RunChecksPlugin.(TestCall) -> Unit) =
        TestCall(JSObject(options)).also { plugin.method(it) }

    private fun agree() = store.change { it.copy(wasAsked = true) }

    private fun showNotice() {
        RunNotice(phone.app).post(store.read().plan!!.words, tomorrow)
        phone.waitUntil("it is shown") { phone.shown.size == 1 }
    }

    private fun waitUntilNoticeIsGone() = phone.waitUntil("it is gone") { phone.shown.isEmpty() }

    @Before
    fun prepare() {
        phone.prepare()
        note.delete()
    }

    @After
    fun empty() {
        phone.empty()
        note.delete()
    }

    @Test
    fun saysWhetherItMayNotifyAndWhetherTheAppExplainedIt() {
        fun status() = call { status(it) }.answer.toString()
        assertEquals("""{"notifications":"ask","offered":false,"found":false,"phoneAsks":$phoneAsks}""", status())
        assertEquals("resolved", call { setOffered(it) }.outcome())
        agree()
        assertEquals("""{"notifications":"on","offered":true,"found":false,"phoneAsks":$phoneAsks}""", status())
    }

    @Test
    fun saysWhetherARunItToldAboutTodayWaitsForTheApp() {
        fun isFound() = call { status(it) }.answer!!.getBoolean("found")
        store.change { it.copy(notified = Notified(LocalDate.now(), setOf("i1"))) }
        assertTrue(isFound())
        note.parentFile!!.mkdirs()
        note.writeText("""{"handled":["i1"]}""")
        assertFalse(isFound())
        note.writeText("{")
        assertFalse(isFound())
    }

    @Test
    fun asksNothingOnceTheRunnerAgreed() {
        agree()
        assertEquals("on", call { requestNotifications(it) }.answer?.getString("notifications"))
    }

    // Android 12 and older: notifications are on without asking
    @Test
    fun onAnOlderVersionTheChecksStartOnlyWithContinue() {
        val older = TestPlugin(Build.VERSION_CODES.S_V2)
        fun answer(method: RunChecksPlugin.(TestCall) -> Unit) = TestCall(JSObject()).also { older.method(it) }.answer
        call(days) { setDays(it) }
        assertEquals("ask", answer { status(it) }?.getString("notifications"))
        assertEquals(false, answer { status(it) }?.getBoolean("phoneAsks"))
        assertNull(phone.job)
        assertEquals("on", answer { requestNotifications(it) }?.getString("notifications"))
        assertTrue(store.read().wasAsked)
        assertNotNull(phone.job)
    }

    @Test
    fun afterNotNowNoCheckIsPlanned() {
        call { setOffered(it) }
        assertEquals("resolved", call(days) { setDays(it) }.outcome())
        plugin.start()
        assertNull(phone.job)
    }

    @Test
    fun plansTheChecksOfTheDays() {
        agree()
        assertEquals("resolved", call(days) { setDays(it) }.outcome())
        assertEquals(listOf(CheckDay(tomorrow, 5000.0, null)), store.read().plan?.days)
        assertNotNull(phone.job)
    }

    @Test
    fun withoutDaysTheJobAndTheNotificationGo() {
        call(days) { setDays(it) }
        store.change { it.copy(used = Slot(tomorrow, 0)) }
        showNotice()
        assertEquals("resolved", call(noDays) { setDays(it) }.outcome())
        assertNull(phone.job)
        waitUntilNoticeIsGone()
        assertEquals(CheckState(used = Slot(tomorrow, 0)), store.read())
    }

    @Test
    fun rejectsDaysThatMakeNoSenseAndKeepsTheOldOnes() {
        call(days) { setDays(it) }
        assertEquals("invalidDays", call { setDays(it) }.outcome())
        assertNotNull(store.read().plan)
    }

    @Test
    fun aResetForgetsEverything() {
        call(days) { setDays(it) }
        call { setOffered(it) }
        store.change { it.copy(used = Slot(tomorrow, 0)) }
        showNotice()
        assertEquals("resolved", call { reset(it) }.outcome())
        assertNull(phone.job)
        waitUntilNoticeIsGone()
        assertEquals(CheckState(), store.read())
    }

    @Test
    fun keepsThePause() {
        assertEquals("""{"until":0}""", call { pausedUntil(it) }.answer.toString())
        val until = System.currentTimeMillis() + 60_000
        assertEquals("resolved", call("""{"until":$until}""") { pause(it) }.outcome())
        assertEquals("""{"until":$until}""", call { pausedUntil(it) }.answer.toString())
        assertEquals("invalidTime", call("""{"until":"soon"}""") { pause(it) }.outcome())
    }

    @Test
    fun removesTheNotificationWhenTheAppComesToTheScreen() {
        call(days) { setDays(it) }
        showNotice()
        plugin.start()
        assertTrue(RunNotice.isOnScreen)
        waitUntilNoticeIsGone()
        plugin.stop()
        assertTrue(!RunNotice.isOnScreen)
    }

    @Test
    fun plansAMissingCheckWhenTheAppComesToTheScreen() {
        agree()
        call(days) { setDays(it) }
        scheduleRunCheck(phone.app, Outcome.None)
        assertNull(phone.job)
        plugin.start()
        assertNotNull(phone.job)
    }

    @Test
    fun tellsTheAppOfATapOnce() {
        val tap = Intent().withDay(tomorrow)
        plugin.open(tap)
        assertEquals(emptyList<String>(), taps)
        store.change { it.copy(untapped = tomorrow) }
        plugin.open(Intent())
        plugin.open(Intent().withDay(tomorrow.minusDays(1)))
        plugin.open(tap)
        // Android can start the app from the same intent again
        plugin.open(tap)
        assertEquals(listOf("""noticeTap {"date":"$tomorrow"} true"""), taps)
    }
}
