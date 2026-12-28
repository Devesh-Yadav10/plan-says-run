package run.plansays.watch

import java.io.IOException
import java.time.Instant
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
    private val morning = Span(Instant.parse("2026-12-28T10:00:00Z"), Instant.parse("2026-12-28T10:31:40Z"))
    private val run = FinishedRun("i1", TODAY, morning, movingS = 1800.0, distanceM = 6000.0, isAnalyzed = true)
    // The same run in Health Connect
    private val copy = run.copy(id = "h1", span = Span(morning.start.plusSeconds(20), morning.end.plusSeconds(20)))
    // Another one in the afternoon
    private val later = run.copy(id = "i2", span = Span(morning.start.plusSeconds(14_400), morning.end.plusSeconds(14_400)))

    private inner class Store(var state: CheckState) : CheckStates {
        var isBroken = false
        override fun <T> locked(use: () -> T): T = use()
        override fun read() = state
        override fun change(edit: (CheckState) -> CheckState) {
            if (isBroken) throw IOException("full")
            val next = edit(state)
            if (next.used != state.used) events += "used ${next.used.filter { it != state.used.entries.find { old -> old.key == it.key } }.values.single().index}"
            if (next.notified != state.notified) events += "notified ${next.notified!!.runs.map { it.id }}"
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

    private inner class Source(override var since: LocalDate, var answer: () -> Answer) : RunList {
        var isStopped = false
        var new = setOf<String>()
        override fun ask(oldest: LocalDate, newest: LocalDate, newOnes: (List<TimedRun>) -> Set<String>): Answer {
            events += "asked $oldest $newest"
            return answer().also { if (it is Answer.Runs) new = newOnes(it.runs) }
        }
        override fun stop() {
            isStopped = true
        }
    }

    private val store = Store(CheckState(plan, wasAsked = true))
    private val notices = Notices()
    private val list = Source(plan.since!!) { Answer.Runs(listOf(run)) }
    private val healthList = Source(TODAY) { Answer.Runs(listOf(copy)) }
    private var hasAccess = true
    private var handled: Set<String>? = emptySet()
    private var handledInHealth: Set<String>? = emptySet()
    private val check = newCheck()

    private fun newCheck() =
        RunCheck(CheckSource.INTERVALS, store, notices, { _, _ -> if (hasAccess) list else null }, ::handledOf)

    private fun healthCheck() = RunCheck(CheckSource.HEALTH, store, notices, { _, _ -> healthList }, ::handledOf)

    private fun handledOf(source: CheckSource) = if (source == CheckSource.HEALTH) handledInHealth else handled

    private fun told(run: FinishedRun, source: CheckSource = CheckSource.INTERVALS) = Told(run.id, source, run.span)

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
        store.state = CheckState(plan, wasAsked = true, used = mapOf(CheckSource.INTERVALS to Slot(TODAY, 0)))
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
        store.state = store.state.copy(notified = Notified(TODAY, listOf(told(run))))
        assertEquals(nextDay, check.run(ONE))
        assertEquals(emptyList<String>(), events)
        // Its last day
        store.state = store.state.copy(plan = plan.copy(days = plan.days.take(1)))
        assertEquals(Outcome.None, check.run(ONE))
    }

    @Test
    fun `looks again once the app has taken the notified run in, but not for the same run`() {
        store.state = store.state.copy(notified = Notified(TODAY, listOf(told(run))))
        handled = setOf("i1")
        assertEquals(Outcome.Next, check.run(ONE))
        assertEquals(listOf("used 0", asked), events)
    }

    @Test
    fun `notifies of no run a second time after the day changed with the time zone`() {
        store.state = store.state.copy(notified = Notified(TODAY.minusDays(1), listOf(told(run))))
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
        list.since = TODAY
        check.run(ONE)
        assertEquals("asked 2026-12-28 2026-12-29", events[1])
    }

    @Test
    fun `leaves a handled or short run alone`() {
        handled = setOf("i1")
        list.answer = {
            Answer.Runs(listOf(run, later.copy(distanceM = 10.0)))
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
            assertEquals(mapOf(CheckSource.INTERVALS to Slot(TODAY, 0)), store.state.used)
        }
    }

    @Test
    fun `gives no notification when the days were replaced during the request`() {
        for (other in listOf(null, plan.copy(since = TODAY))) {
            events.clear()
            store.state = CheckState(plan, wasAsked = true)
            list.answer = {
                store.state = if (other == null) store.state.withoutPlan(TODAY) else store.state.withPlan(other)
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

    private val notes get() = events.filter { it.startsWith("notice") }.size

    @Test
    fun `a run found at both gives one notification, whichever is first`() {
        for (isHealthFirst in listOf(true, false)) {
            events.clear()
            store.state = CheckState(plan, wasAsked = true)
            handled = emptySet()
            handledInHealth = emptySet()
            val checks = listOf(healthCheck(), newCheck()).let { if (isHealthFirst) it else it.reversed() }
            checks.forEach { it.run(ONE) }
            // Only the first looked
            assertEquals(1, events.count { it.startsWith("asked") })
            // The app took in the first copy and has another session open: the second copy is known
            handled = if (isHealthFirst) emptySet() else setOf("i1")
            handledInHealth = if (isHealthFirst) setOf("h1") else emptySet()
            listOf(healthCheck(), newCheck()).forEach { assertEquals(Outcome.Next, it.run(ONE.withHour(21))) }
            assertEquals(3, events.count { it.startsWith("asked") })
            assertEquals(1, notes)
        }
    }

    @Test
    fun `a run both jobs find at the same moment gives one notification`() {
        list.answer = {
            assertEquals(nextDay(CheckSource.HEALTH), healthCheck().run(ONE))
            Answer.Runs(listOf(run))
        }
        assertEquals(nextDay, check.run(ONE))
        assertEquals(1, notes)
        // Also when the app has the first one already
        events.clear()
        store.state = CheckState(plan, wasAsked = true)
        handledInHealth = setOf("h1")
        list.answer = {
            store.state = store.state.told(TODAY, listOf(told(copy, CheckSource.HEALTH)))
            Answer.Runs(listOf(run))
        }
        assertEquals(Outcome.Next, newCheck().run(ONE))
        assertEquals(0, notes)
    }

    private fun nextDay(source: CheckSource) =
        Outcome.At(ONE.plusDays(2).with(source.times.first()).toInstant())

    @Test
    fun `a copy of a run the app has gives none`() {
        store.state = CheckState(plan.copy(held = listOf(morning)), wasAsked = true)
        assertEquals(Outcome.Next, healthCheck().run(ONE))
        assertEquals(Outcome.Next, newCheck().run(ONE))
        assertEquals(emptySet<String>(), healthList.new + list.new)
        assertEquals(0, notes)
    }

    @Test
    fun `another run is told about once the app took the first one in`() {
        healthCheck().run(ONE)
        list.answer = { Answer.Runs(listOf(run, later)) }
        val evening = ONE.withHour(21)
        assertEquals(nextDay, newCheck().run(evening))
        assertEquals(1, notes)
        handledInHealth = setOf("h1")
        assertEquals(nextDay, newCheck().run(evening))
        assertEquals(setOf("i2"), list.new)
        assertEquals(2, notes)
        assertEquals(listOf("h1", "i2"), store.state.notified?.runs?.map { it.id })
    }

    @Test
    fun `asks only for the data of new runs that ended today`() {
        val before = run.copy(id = "i0", span = Span(morning.start.minusSeconds(86_400), morning.end.minusSeconds(86_400)))
        handled = setOf("i1")
        list.answer = { Answer.Runs(listOf(before, run, later)) }
        check.run(ONE)
        assertEquals(setOf("i2"), list.new)
    }

    @Test
    fun `a pause, an ended access and no access leave Health Connect alone`() {
        for (state in listOf(
            store.state.copy(pausedUntil = ONE.plusHours(1).toInstant().toEpochMilli()),
            store.state.copy(hasEnded = true),
            store.state.copy(plan = plan.copy(since = null)),
        )) {
            store.state = state
            assertEquals(nextDay(CheckSource.HEALTH), healthCheck().run(ONE))
        }
        assertEquals(3, notes)
    }

    @Test
    fun `five looks at Health Connect and two requests in a day`() {
        list.answer = { Answer.Runs(emptyList()) }
        healthList.answer = { throw SecurityException("secret") }
        for (hour in 0..23) for (minute in listOf(0, 30)) {
            val time = ONE.withHour(hour).withMinute(minute)
            newCheck().run(time)
            healthCheck().run(time)
        }
        assertEquals(7, events.count { it.startsWith("asked") })
        assertEquals(mapOf(CheckSource.INTERVALS to Slot(TODAY, 1), CheckSource.HEALTH to Slot(TODAY, 4)), store.state.used)
    }

    @Test
    fun `a note that can't be read stops only the look that needs it`() {
        handled = null
        assertEquals(nextDay(CheckSource.HEALTH), healthCheck().run(ONE))
        store.state = store.state.copy(used = emptyMap(), notified = Notified(TODAY, listOf(told(run))))
        assertEquals(Outcome.Next, healthCheck().run(ONE))
        assertEquals(1, notes)
    }
}
