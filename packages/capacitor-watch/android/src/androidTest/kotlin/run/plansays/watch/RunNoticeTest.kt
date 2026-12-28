package run.plansays.watch

import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.os.Parcel
import androidx.activity.result.ActivityResult
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.time.LocalDate
import java.time.ZonedDateTime
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RunNoticeTest {
    private val phone = RunChecksTestPhone()
    private val notice = RunNotice(phone.app)
    private val today = LocalDate.parse("2026-12-28")
    private val words = Words("Runs", "Your run is here", "Say how it was")

    @Before
    fun prepare() = phone.prepare()

    @After
    fun empty() = phone.empty()

    @Test
    fun showsOneNotificationThatALockScreenKeepsPrivate() {
        assertTrue(notice.isAllowed)
        notice.post(words, today)
        notice.post(words.copy(title = "Another"), today)
        phone.waitUntil("the second one is shown") {
            phone.shown.singleOrNull()?.notification?.extras?.getString(Notification.EXTRA_TITLE) == "Another"
        }
        val shown = phone.shown.single().notification
        assertEquals("Say how it was", shown.extras.getString(Notification.EXTRA_TEXT))
        assertEquals(Notification.VISIBILITY_PRIVATE, shown.visibility)
        assertEquals(RUNS_CHANNEL, shown.channelId)
        val channel = phone.app.getSystemService(NotificationManager::class.java).getNotificationChannel(RUNS_CHANNEL)
        assertEquals("Runs", channel.name)
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, channel.importance)
        notice.remove()
        phone.waitUntil("it is gone") { phone.shown.isEmpty() }
    }

    @Test
    fun theIntentHoldsTheDay() {
        assertEquals(today, dayOf(Intent().withDay(today)))
        assertNull(dayOf(Intent()))
        assertNull(dayOf(Intent().putExtra("run.plansays.watch.day", "today")))
        assertNull(dayOf(Intent().putExtra("run.plansays.watch.day", 5)))
    }

    // As another app can send it. Below Android 13 reading any extra reads them all
    @Test
    fun anExtraOfAnUnknownClassIsNoDay() {
        val parcel = Parcel.obtain()
        Intent().putExtra("other", ActivityResult(0, null)).writeToParcel(parcel, 0)
        parcel.setDataPosition(0)
        // Read without the classes of the app
        assertNull(dayOf(Intent.CREATOR.createFromParcel(parcel)))
        parcel.recycle()
    }

    // With the real store and notification
    @Test
    fun aCheckNotifiesOnceOfOneRun() {
        val now = ZonedDateTime.parse("2026-12-28T13:00:00+01:00[Europe/Budapest]")
        val store = RunCheckStore(phone.app)
        store.change { it.withPlan(CheckPlan(today, listOf(CheckDay(today, 5000.0, null)), words)).copy(wasAsked = true) }
        val run = ListedActivity(
            id = "i1", source = "COROS", type = "Run", start = "2026-12-28T10:00:00Z",
            startLocal = "2026-12-28T11:00:00", elapsedS = 1900.0, movingS = 1800.0, distanceM = 6000.0,
            analyzed = "2026-12-28T11:00:00Z",
        )
        var requests = 0
        val list = object : RunList {
            override fun ask(oldest: LocalDate, newest: LocalDate): Answer {
                requests++
                return Answer.Runs(listOf(run))
            }
            override fun stop() = Unit
        }
        fun check(at: ZonedDateTime) = RunCheck(RunCheckStore(phone.app), notice, { list }, { emptySet() }).run(at)

        check(now)
        phone.waitUntil("the run is shown") { phone.shown.size == 1 }
        notice.remove()
        phone.waitUntil("it is gone") { phone.shown.isEmpty() }
        check(now.plusMinutes(1))
        check(now.withHour(21))
        Thread.sleep(500)
        assertEquals(1, requests)
        assertEquals(emptyList<Any>(), phone.shown)
    }
}
