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
    private val full = CheckState(
        plan = plan,
        used = Slot(today, 0),
        notified = Notified(today, setOf("i1")),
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
        val none = full.withPlan(null)
        assertNull(none.plan)
        assertEquals(full.used, none.used)
        assertEquals(full.pausedUntil, none.pausedUntil)
    }

    @Test
    fun `a reset keeps nothing`() {
        assertEquals(CheckState(), full.reset())
    }

    @Test
    fun `a run the runner was told about today waits until the app has handled it`() {
        val told = CheckState(notified = Notified(today, setOf("i1", "i2")))
        assertTrue(told.isRunWaiting(today, emptySet()))
        assertTrue(told.isRunWaiting(today, setOf("i1")))
        assertFalse(told.isRunWaiting(today, setOf("i1", "i2", "i3")))
        assertFalse(told.isRunWaiting(today.plusDays(1), emptySet()))
        assertFalse(CheckState().isRunWaiting(today, emptySet()))
    }

    @Test
    fun `no run waits when the handled ones cannot be read`() {
        assertFalse(full.isRunWaiting(today, null))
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
        assertEquals(Outcome.At(instant.plusSeconds(900)), CheckState(plan).afterApp(now))
        assertEquals(Outcome.Next, CheckState(plan, used = Slot(today, 0)).afterApp(now))
        assertEquals(Outcome.Next, CheckState().afterApp(now))
    }

    @Test
    fun `there is no next check without days or once the access ended`() {
        assertEquals(now.withHour(21).toInstant(), CheckState(plan).timeOf(Outcome.Next, now))
        assertEquals(instant, CheckState(plan).timeOf(Outcome.At(instant), now))
        assertNull(CheckState(plan).timeOf(Outcome.None, now))
        assertNull(CheckState().timeOf(Outcome.Next, now))
        assertNull(CheckState(plan, hasEnded = true).timeOf(Outcome.Next, now))
        assertNull(CheckState(plan, hasEnded = true).timeOf(Outcome.At(instant), now))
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

    private data class Case(val isAllowed: Boolean, val canAsk: Boolean, val wasAsked: Boolean, val expected: String)
}
