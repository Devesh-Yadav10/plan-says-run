package run.plansays.watch

import java.time.Instant
import java.time.LocalDate
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RunCheckStateTest {
    private val now = ZonedDateTime.parse("2026-12-28T14:00:00+01:00[Europe/Budapest]")
    private val instant: Instant = now.toInstant()
    private val today: LocalDate = now.toLocalDate()
    private val plan = CheckPlan(today, listOf(CheckDay(today, 5000.0, null)), Words("C", "T", "B"))
    private val hour = Span(instant.minusSeconds(3600), instant)
    private fun told(id: String, source: CheckSource = CheckSource.INTERVALS, span: Span = hour) = Told(id, source, span)
    private val full = CheckState(
        plan = plan,
        used = mapOf(CheckSource.INTERVALS to Slot(today, 0)),
        notified = Notified(today, listOf(told("i1"))),
        pausedUntil = instant.plusSeconds(60).toEpochMilli(),
        hasEnded = true,
        isOffered = true,
        wasAsked = true,
        untapped = today,
    )

    @Test
    fun `new days take the place of the old ones and end a stop`() {
        val other = plan.copy(since = today.minusDays(1))
        assertEquals(full.copy(plan = other, hasEnded = false), full.withPlan(other))
    }

    @Test
    fun `no days keep the used check and the pause, so connecting again allows no third request`() {
        val none = full.withoutPlan(today)
        assertNull(none.plan)
        assertEquals(full.used, none.used)
        assertEquals(full.pausedUntil, none.pausedUntil)
    }

    @Test
    fun `no days keep what the runner was told only of today, so that connecting again tells nothing twice`() {
        assertEquals(full.notified, full.withoutPlan(today).notified)
        assertNull(full.withoutPlan(today.plusDays(1)).notified)
    }

    @Test
    fun `a reset keeps nothing`() {
        assertEquals(CheckState(), full.reset())
    }

    private fun handled(vararg ids: String) = mapOf(CheckSource.INTERVALS to ids.toSet())

    @Test
    fun `a run the runner was told about today waits until the app has handled it`() {
        val told = CheckState(notified = Notified(today, listOf(told("i1"), told("i2"))))
        assertTrue(told.isRunWaiting(today, handled()))
        assertTrue(told.isRunWaiting(today, handled("i1")))
        assertFalse(told.isRunWaiting(today, handled("i1", "i2", "i3")))
        assertFalse(told.isRunWaiting(today.plusDays(1), handled()))
        assertFalse(CheckState().isRunWaiting(today, handled()))
    }

    @Test
    fun `an id counts as handled only for its own source`() {
        val told = CheckState(notified = Notified(today, listOf(told("a", CheckSource.HEALTH))))
        assertTrue(told.isRunWaiting(today, handled("a")))
        assertFalse(told.isRunWaiting(today, mapOf(CheckSource.HEALTH to setOf("a"))))
    }

    @Test
    fun `no run waits when the app has a copy of it`() {
        val held = plan.copy(held = listOf(Span(hour.start.plusSeconds(60), hour.end)))
        assertFalse(CheckState(held, notified = Notified(today, listOf(told("i1")))).isRunWaiting(today, handled()))
    }

    @Test
    fun `only a run of intervals icu is one to ask intervals icu for`() {
        fun told(source: CheckSource) = CheckState(notified = Notified(today, listOf(told("a", source))))
        assertTrue(told(CheckSource.INTERVALS).isRunAtIntervals(today, emptySet()))
        assertFalse(told(CheckSource.INTERVALS).isRunAtIntervals(today, setOf("a")))
        assertFalse(told(CheckSource.INTERVALS).isRunAtIntervals(today.plusDays(1), emptySet()))
        assertFalse(told(CheckSource.INTERVALS).isRunAtIntervals(today, null))
        assertFalse(told(CheckSource.HEALTH).isRunAtIntervals(today, emptySet()))
    }

    @Test
    fun `the runs told about on one day add up`() {
        val first = CheckState().told(today, listOf(told("i1")))
        assertEquals(CheckState(notified = Notified(today, listOf(told("i1"))), untapped = today), first)
        assertEquals(listOf("i1", "b"), first.told(today, listOf(told("b", CheckSource.HEALTH))).notified?.runs?.map { it.id })
        assertEquals(listOf("i3"), first.told(today.plusDays(1), listOf(told("i3"))).notified?.runs?.map { it.id })
    }

    @Test
    fun `the later pause counts, for a day at most`() {
        val start = CheckState()
        assertNull(start.pauseEnd(instant))
        val hour = start.paused(instant.plusSeconds(3600), instant)
        assertEquals(instant.plusSeconds(3600), hour.pauseEnd(instant))
        assertEquals(hour, hour.paused(instant.plusSeconds(60), instant))
        assertEquals(instant.plusSeconds(7200), hour.paused(instant.plusSeconds(7200), instant).pauseEnd(instant))
        assertEquals(instant.plusSeconds(86_400), hour.paused(Instant.MAX, instant).pauseEnd(instant))
        assertNull(hour.pauseEnd(instant.plusSeconds(3600)))
    }

    @Test
    fun `a pause further away than a day is none, as the clock went back`() {
        val far = CheckState(pausedUntil = instant.plusSeconds(86_401).toEpochMilli())
        assertNull(far.pauseEnd(instant))
        assertEquals(instant.plusSeconds(60), far.paused(instant.plusSeconds(60), instant).pauseEnd(instant))
    }

    @Test
    fun `new days leave a check that is due for when the runner has left the app`() {
        assertEquals(Outcome.At(instant.plusSeconds(900)), CheckState(plan).afterApp(CheckSource.INTERVALS, now))
        assertEquals(Outcome.Next, CheckState(plan, used = mapOf(CheckSource.INTERVALS to Slot(today, 0))).afterApp(CheckSource.INTERVALS, now))
        assertEquals(Outcome.Next, CheckState().afterApp(CheckSource.INTERVALS, now))
    }

    @Test
    fun `there is no next check without days or once the access ended`() {
        assertEquals(now.withHour(21).toInstant(), CheckState(plan).timeOf(CheckSource.INTERVALS, Outcome.Next, now))
        assertEquals(instant, CheckState(plan).timeOf(CheckSource.INTERVALS, Outcome.At(instant), now))
        assertNull(CheckState(plan).timeOf(CheckSource.INTERVALS, Outcome.None, now))
        assertNull(CheckState().timeOf(CheckSource.INTERVALS, Outcome.Next, now))
        assertNull(CheckState(plan, hasEnded = true).timeOf(CheckSource.INTERVALS, Outcome.Next, now))
        assertNull(CheckState(plan, hasEnded = true).timeOf(CheckSource.INTERVALS, Outcome.At(instant), now))
    }

    @Test
    fun `an ended access, or none, leaves the checks of Health Connect alone`() {
        for (state in listOf(CheckState(plan, hasEnded = true), CheckState(plan.copy(since = null)))) {
            assertNull(state.timeOf(CheckSource.INTERVALS, Outcome.Next, now))
            assertEquals(now.withHour(16).toInstant(), state.timeOf(CheckSource.HEALTH, Outcome.Next, now))
        }
    }

    @Test
    fun `each source has its own used check`() {
        val used = CheckState(plan, used = mapOf(CheckSource.HEALTH to Slot(today, 1)))
        assertEquals(Outcome.At(instant.plusSeconds(900)), used.afterApp(CheckSource.INTERVALS, now))
        assertEquals(Outcome.Next, used.afterApp(CheckSource.HEALTH, now))
    }

    @Test
    fun `the checks ask until the runner chose Continue, and are off once nothing can turn them on`() {
        for ((isAllowed, canAsk, wasAsked, expected) in listOf(
            Case(isAllowed = true, canAsk = true, wasAsked = true, "on"),
            Case(isAllowed = true, canAsk = true, wasAsked = false, "ask"),
            Case(isAllowed = true, canAsk = false, wasAsked = true, "on"),
            Case(isAllowed = true, canAsk = false, wasAsked = false, "ask"),
            Case(isAllowed = false, canAsk = true, wasAsked = true, "off"),
            Case(isAllowed = false, canAsk = true, wasAsked = false, "ask"),
            Case(isAllowed = false, canAsk = false, wasAsked = true, "off"),
            Case(isAllowed = false, canAsk = false, wasAsked = false, "off"),
        )) {
            val input = "isAllowed=$isAllowed canAsk=$canAsk wasAsked=$wasAsked"
            assertEquals(input, expected, notificationsOf(isAllowed, canAsk, wasAsked))
        }
    }

    @Test
    fun `Android asks from version 13 on, unless notifications are allowed already`() {
        assertTrue(asksForNotifications(isAllowed = false, canAsk = true))
        assertFalse(asksForNotifications(isAllowed = true, canAsk = true))
        assertFalse(asksForNotifications(isAllowed = false, canAsk = false))
    }

    private data class Case(val isAllowed: Boolean, val canAsk: Boolean, val wasAsked: Boolean, val expected: String)
}
