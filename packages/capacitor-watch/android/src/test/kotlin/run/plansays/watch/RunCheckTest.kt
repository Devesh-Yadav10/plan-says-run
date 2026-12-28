package run.plansays.watch

import java.io.IOException
import java.time.LocalDate
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private val ONE = ZonedDateTime.parse("2026-12-28T13:00:00+01:00[Europe/Budapest]")
private val TODAY: LocalDate = ONE.toLocalDate()

// What happens in one check, in its order
class RunCheckTest {
    private val events = mutableListOf<String>()
    private val words = Words("Runs", "Your run is here", "Say how it was")
    private val plan = CheckPlan(
        since = TODAY.minusDays(7),
        days = listOf(CheckDay(TODAY, 5000.0, null), CheckDay(TODAY.plusDays(2), 5000.0, null)),
        words = words,
    )
    private val run = ListedActivity(
        id = "i1", source = "COROS", type = "Run", start = "2026-12-28T10:00:00Z",
        startLocal = "2026-12-28T11:00:00", elapsedS = 1900.0, movingS = 1800.0, distanceM = 6000.0,
        analyzed = "2026-12-28T11:00:00Z",
    )

    private inner class Store(var state: CheckState) : CheckStates {
        var isBroken = false
        override fun <T> locked(use: () -> T): T = use()
        override fun read() = state
        override fun change(edit: (CheckState) -> CheckState) {
            if (isBroken) throw IOException("full")
            val next = edit(state)
            if (next.used != state.used) events += "used ${next.used!!.index}"
            if (next.notified != state.notified) events += "notified ${next.notified!!.ids}"
            state = next
        }
    }

    private inner class Notices : RunNotices {
        override var isAllowed = true
        override var isAppOnScreen = false
        override fun post(words: Words, day: LocalDate) {
            events += "notice ${words.title} $day"
        }
    }

    private inner class Source(var answer: () -> Answer) : RunList {
        var isStopped = false
        override fun ask(oldest: LocalDate, newest: LocalDate): Answer {
            events += "asked $oldest $newest"
            return answer()
        }
        override fun stop() {
            isStopped = true
        }
    }

    private val store = Store(CheckState(plan, wasAsked = true))
    private val notices = Notices()
    private val list = Source { Answer.Runs(listOf(run)) }
    private var hasAccess = true
    private var handled: Set<String>? = emptySet()
    private val check = newCheck()

    private fun newCheck() = RunCheck(store, notices, { if (hasAccess) list else null }, { handled })

    private val asked = "asked 2026-12-27 2026-12-29"
    private val nextDay = Outcome.At(ONE.plusDays(2).toInstant())

    @Test
    fun `marks the check before the request, and the run before the notification`() {
        assertEquals(nextDay, check.run(ONE))
        assertEquals(listOf("used 0", asked, "notified [i1]", "notice Your run is here 2026-12-28"), events)
        assertEquals(TODAY, store.state.untapped)
    }

    @Test
    fun `sends nothing without days, or once the access ended`() {
        store.state = CheckState()
        assertEquals(Outcome.None, check.run(ONE))
        store.state = CheckState(plan, wasAsked = true, hasEnded = true)
        assertEquals(Outcome.None, check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `sends nothing when it may not notify`() {
        notices.isAllowed = false
        assertEquals(Outcome.None, check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `sends nothing before the runner chose Continue, also when it may notify`() {
        store.state = CheckState(plan)
        assertEquals(Outcome.None, check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `sends nothing when no check is due`() {
        assertEquals(Outcome.Next, check.run(ONE.minusMinutes(1)))
        assertEquals(Outcome.Next, check.run(ONE.plusDays(1)))
        store.state = CheckState(plan, wasAsked = true, used = Slot(TODAY, 0))
        assertEquals(Outcome.Next, check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `waits 15 minutes while the app is on screen, which counts as no check`() {
        notices.isAppOnScreen = true
        assertEquals(Outcome.At(ONE.plusMinutes(15).toInstant()), check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `waits for the end of a pause, which counts as no check`() {
        store.state = store.state.copy(pausedUntil = ONE.plusHours(1).toInstant().toEpochMilli())
        assertEquals(Outcome.At(ONE.plusHours(1).toInstant()), check.run(ONE))
        store.state = store.state.copy(pausedUntil = ONE.plusHours(20).toInstant().toEpochMilli())
        assertEquals(Outcome.At(ONE.withHour(21).toInstant()), check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `asks nothing more on a day whose run was notified`() {
        store.state = store.state.copy(notified = Notified(TODAY, setOf("i1")))
        assertEquals(nextDay, check.run(ONE))
        assertEquals(emptyList<String>(), events)
        // Its last day
        store.state = store.state.copy(plan = plan.copy(days = plan.days.take(1)))
        assertEquals(Outcome.None, check.run(ONE))
    }

    @Test
    fun `looks again once the app has taken the notified run in, but not for the same run`() {
        store.state = store.state.copy(notified = Notified(TODAY, setOf("i1")))
        handled = setOf("i1")
        assertEquals(Outcome.Next, check.run(ONE))
        assertEquals(listOf("used 0", asked), events)
    }

    @Test
    fun `notifies of no run a second time after the day changed with the time zone`() {
        store.state = store.state.copy(notified = Notified(TODAY.minusDays(1), setOf("i1")))
        assertEquals(Outcome.Next, check.run(ONE))
        assertEquals(listOf("used 0", asked), events)
    }

    @Test
    fun `stops without access`() {
        hasAccess = false
        assertEquals(Outcome.None, check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `sends nothing while the app's note of handled runs can't be read`() {
        handled = null
        assertEquals(Outcome.Next, check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `sends nothing when the check can't be marked`() {
        store.isBroken = true
        assertEquals(Outcome.Next, check.run(ONE))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `asks for nothing from before the runner allowed it`() {
        store.state = CheckState(plan.copy(since = TODAY), wasAsked = true)
        check.run(ONE)
        assertEquals("asked 2026-12-28 2026-12-29", events[1])
    }

    @Test
    fun `leaves a handled, short or other run alone`() {
        handled = setOf("i1")
        list.answer = {
            Answer.Runs(listOf(run, run.copy(id = "i2", distanceM = 10.0), run.copy(id = "i3", type = "Ride")))
        }
        assertEquals(Outcome.Next, check.run(ONE))
        assertEquals(listOf("used 0", asked), events)
    }

    @Test
    fun `gives one notification for several runs`() {
        list.answer = { Answer.Runs(listOf(run, run.copy(id = "i2"))) }
        check.run(ONE)
        assertEquals(listOf("notified [i1, i2]", "notice Your run is here 2026-12-28"), events.drop(2))
    }

    @Test
    fun `finds the run at the second check when the first came too early`() {
        list.answer = { Answer.Runs(emptyList()) }
        assertEquals(Outcome.Next, check.run(ONE))
        list.answer = { Answer.Runs(listOf(run)) }
        assertEquals(nextDay, newCheck().run(ONE.withHour(21)))
        assertEquals(listOf("used 0", "used 1"), events.filter { it.startsWith("used") })
    }

    @Test
    fun `pauses for as long as intervals icu asks`() {
        list.answer = { Answer.Busy(ONE.plusHours(9).toInstant()) }
        assertEquals(Outcome.Next, check.run(ONE))
        assertEquals(ONE.plusHours(9).toInstant(), store.state.pauseEnd(ONE.toInstant()))
    }

    @Test
    fun `asks nothing more once refused`() {
        list.answer = { Answer.Refused }
        assertEquals(Outcome.None, check.run(ONE))
        assertEquals(true, store.state.hasEnded)
        assertEquals(Outcome.None, newCheck().run(ONE.withHour(21)))
        assertEquals(listOf("used 0", asked), events)
    }

    @Test
    fun `tries at the next check time after any other failure`() {
        for (answer in listOf({ Answer.Failed }, { throw IllegalStateException("secret") })) {
            store.state = CheckState(plan, wasAsked = true)
            list.answer = answer
            assertEquals(Outcome.Next, newCheck().run(ONE))
            assertEquals(Slot(TODAY, 0), store.state.used)
        }
    }

    @Test
    fun `gives no notification when the days were replaced during the request`() {
        for (other in listOf(null, plan.copy(since = TODAY))) {
            events.clear()
            store.state = CheckState(plan, wasAsked = true)
            list.answer = {
                store.state = store.state.withPlan(other)
                Answer.Runs(listOf(run))
            }
            newCheck().run(ONE)
            assertEquals(listOf("used 0", asked), events)
            assertNull(store.state.notified)
        }
    }

    @Test
    fun `an old refusal doesn't end the checks of new days`() {
        list.answer = {
            store.state = store.state.withPlan(plan.copy(since = TODAY))
            Answer.Refused
        }
        check.run(ONE)
        assertEquals(false, store.state.hasEnded)
    }

    // Also with the same days again, as after connecting to another account
    @Test
    fun `gives no notification once stopped during the request`() {
        list.answer = {
            check.stop()
            Answer.Runs(listOf(run))
        }
        check.run(ONE)
        assertEquals(true, list.isStopped)
        assertEquals(true, check.isStopped)
        assertEquals(listOf("used 0", asked), events)
    }

    @Test
    fun `sends nothing once stopped before the request`() {
        check.stop()
        check.run(ONE)
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `gives no notification when the runner opened the app or turned them off meanwhile`() {
        for (change in listOf({ notices.isAppOnScreen = true }, { notices.isAllowed = false })) {
            events.clear()
            notices.isAppOnScreen = false
            notices.isAllowed = true
            store.state = CheckState(plan, wasAsked = true)
            list.answer = {
                change()
                Answer.Runs(listOf(run))
            }
            assertEquals(Outcome.Next, newCheck().run(ONE))
            assertEquals(listOf("used 0", asked), events)
        }
    }
}
