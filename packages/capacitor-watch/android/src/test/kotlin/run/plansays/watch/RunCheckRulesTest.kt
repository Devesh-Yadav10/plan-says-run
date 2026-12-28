package run.plansays.watch

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private val BUDAPEST: ZoneId = ZoneId.of("Europe/Budapest")
private val TWICE = CheckSource.INTERVALS.times
private val MONDAY: LocalDate = LocalDate.parse("2026-12-28")
private val TUESDAY: LocalDate = MONDAY.plusDays(1)
private val THURSDAY: LocalDate = MONDAY.plusDays(3)

class RunCheckRulesTest {
    private val days = listOf(MONDAY, TUESDAY, THURSDAY).map { CheckDay(it, 5000.0, null) }

    private fun at(local: String, zone: ZoneId = BUDAPEST) =
        ZonedDateTime.of(LocalDateTime.parse(local), zone)

    @Test
    fun `reads a day of this millennium, and nothing else`() {
        for (day in listOf("2000-01-01", "2026-12-28", "2999-12-31")) assertEquals(LocalDate.parse(day), readDay(day))
        for (text in listOf("", "soon", "2026-02-30", "1999-12-31", "3000-01-01", "+999999999-12-31", "-999999999-01-01")) {
            assertNull(text, readDay(text))
        }
    }

    @Test
    fun `nothing is due before the first check time`() {
        assertNull(dueSlot(TWICE, at("2026-12-28T12:59:59"), days, null))
        assertEquals(at("2026-12-28T13:00"), nextCheck(TWICE, at("2026-12-28T12:59:59"), days, null))
    }

    @Test
    fun `the first check is due from 13 to 21 o'clock`() {
        for (time in listOf("13:00", "20:59:59")) {
            assertEquals(Slot(MONDAY, 0), dueSlot(TWICE, at("2026-12-28T$time"), days, null))
            assertEquals(at("2026-12-28T21:00"), nextCheck(TWICE, at("2026-12-28T$time"), days, null))
        }
    }

    @Test
    fun `only the second check is due after 21 o'clock, also when the first was missed`() {
        assertEquals(Slot(MONDAY, 1), dueSlot(TWICE, at("2026-12-28T21:00"), days, null))
        assertEquals(Slot(MONDAY, 1), dueSlot(TWICE, at("2026-12-28T23:59"), days, Slot(MONDAY, 0)))
        assertEquals(at("2026-12-29T13:00"), nextCheck(TWICE, at("2026-12-28T21:00"), days, null))
    }

    @Test
    fun `a day without an open session has no check`() {
        assertNull(dueSlot(TWICE, at("2026-12-30T13:30"), days, null))
        assertEquals(at("2026-12-31T13:00"), nextCheck(TWICE, at("2026-12-29T21:00"), days, null))
        assertNull(nextCheck(TWICE, at("2026-12-31T21:00"), days, null))
        assertNull(nextCheck(TWICE, at("2026-12-28T12:00"), emptyList(), null))
    }

    @Test
    fun `a used check is not due again`() {
        assertNull(dueSlot(TWICE, at("2026-12-28T13:01"), days, Slot(MONDAY, 0)))
        assertNull(dueSlot(TWICE, at("2026-12-28T21:01"), days, Slot(MONDAY, 1)))
    }

    @Test
    fun `a clock set back brings no used check back`() {
        assertNull(dueSlot(TWICE, at("2026-12-28T13:30"), days, Slot(MONDAY, 1)))
        assertEquals(at("2026-12-28T21:00"), nextCheck(TWICE, at("2026-12-28T12:00"), days, Slot(MONDAY, 0)))
        assertEquals(at("2026-12-29T13:00"), nextCheck(TWICE, at("2026-12-28T12:00"), days, Slot(MONDAY, 1)))
        assertNull(dueSlot(TWICE, at("2026-12-28T21:30"), days, Slot(TUESDAY, 0)))
    }

    @Test
    fun `a used check more than a day ahead is none, as the clock was corrected`() {
        val now = at("2026-12-28T13:30")
        assertNull(dueSlot(TWICE, now, days, Slot(TUESDAY, 1)))
        assertEquals(at("2026-12-31T13:00"), nextCheck(TWICE, now, days, Slot(TUESDAY, 1)))
        val far = Slot(MONDAY.plusDays(2), 0)
        assertEquals(Slot(MONDAY, 0), dueSlot(TWICE, now, days, far))
        assertEquals(at("2026-12-28T21:00"), nextCheck(TWICE, now, days, far))
    }

    @Test
    fun `check times follow the time zone the phone is in`() {
        val newYork = ZoneId.of("America/New_York")
        // 21:30 at home was the second check of the day
        val now = at("2026-12-28T21:30").withZoneSameInstant(newYork)
        assertNull(dueSlot(TWICE, now, days, Slot(MONDAY, 1)))
        assertEquals(at("2026-12-29T13:00", newYork), nextCheck(TWICE, now, days, Slot(MONDAY, 1)))
        // Only the first was used
        assertEquals(at("2026-12-28T21:00", newYork), nextCheck(TWICE, now, days, Slot(MONDAY, 0)))
    }

    @Test
    fun `however the clock moves, one day gets two checks at most`() {
        var used: Slot? = null
        val taken = mutableListOf<Slot>()
        for (time in listOf("13:00", "09:00", "13:30", "21:00", "12:00", "13:00", "21:30", "22:00", "21:00")) {
            dueSlot(TWICE, at("2026-12-28T$time"), days, used)?.let {
                taken += it
                used = it
            }
        }
        assertEquals(listOf(Slot(MONDAY, 0), Slot(MONDAY, 1)), taken)
    }

    @Test
    fun `after midnight the late check of the day before is over`() {
        assertNull(dueSlot(TWICE, at("2026-12-29T00:05"), days, Slot(MONDAY, 0)))
        assertEquals(at("2026-12-29T13:00"), nextCheck(TWICE, at("2026-12-29T00:05"), days, Slot(MONDAY, 0)))
    }

    @Test
    fun `Health Connect is looked at five times a day, whatever is missed or the clock does`() {
        val times = CheckSource.HEALTH.times
        var used: Slot? = null
        val taken = mutableListOf<Int>()
        for (time in listOf("09:59", "10:00", "12:59", "13:10", "12:00", "16:00", "19:30", "18:00", "21:00", "23:59")) {
            dueSlot(times, at("2026-12-28T$time"), days, used)?.let {
                taken += it.index
                used = it
            }
        }
        assertEquals(listOf(0, 1, 2, 3, 4), taken)
        assertEquals(at("2026-12-28T10:00"), nextCheck(times, at("2026-12-28T00:00"), days, null))
        assertEquals(at("2026-12-29T10:00"), nextCheck(times, at("2026-12-28T21:00"), days, used))
    }

    private fun span(from: Int, to: Int) =
        Span(Instant.EPOCH.plusSeconds(from * 60L), Instant.EPOCH.plusSeconds(to * 60L))

    // As in overlap.test.ts of the engine
    @Test
    fun `copies share more than half of the shorter one's time`() {
        assertEquals(true, areCopies(span(0, 60), span(0, 60)))
        assertEquals(true, areCopies(span(0, 60), span(20, 30)))
        assertEquals(true, areCopies(span(0, 60), span(29, 89)))
        assertEquals(false, areCopies(span(0, 60), span(30, 90)))
        assertEquals(true, areCopies(span(0, 60), span(51, 68)))
        assertEquals(false, areCopies(span(0, 60), span(51, 69)))
        assertEquals(false, areCopies(span(0, 60), span(60, 90)))
        assertEquals(false, areCopies(span(0, 60), span(10, 10)))
    }

    @Test
    fun `new runs are neither known nor copies, nor copies of copies`() {
        data class Run(override val id: String, override val span: Span) : TimedRun
        val runs = listOf(Run("b", span(39, 99)), Run("a", span(10, 70)), Run("c", span(100, 160)), Run("d", span(90, 150)))
        assertEquals(setOf("a", "b", "c", "d"), newRuns(runs, emptySet(), emptyList()))
        assertEquals(setOf("c", "d"), newRuns(runs, emptySet(), listOf(span(0, 40))))
        assertEquals(setOf("a", "b"), newRuns(runs, setOf("c"), emptyList()))
    }

    private fun lines(): List<Pair<String, ListedActivity>> =
        javaClass.getResource("/activities.tsv")!!.readText().trimEnd('\n').lines().drop(1).map { line ->
            val cells = line.split('\t').map { it.ifEmpty { null } }
            cells[0]!! to ListedActivity(
                id = cells[1], source = cells[2], type = cells[3], start = cells[4],
                elapsedS = cells[5]?.toDouble(), movingS = cells[6]?.toDouble(), distanceM = cells[7]?.toDouble(),
            )
        }

    @Test
    fun `takes the same entries for runs as the app`() {
        assertEquals(31, lines().size)
        for ((kind, entry) in lines()) {
            assertEquals("$kind ${entry.id}", kind == "run", finishedRun(entry, BUDAPEST) != null)
        }
    }

    private val entry = ListedActivity(
        id = "i1", source = "COROS", type = "Run", start = "2026-12-28T11:00:00Z",
        startLocal = "2026-12-28T12:00:00", elapsedS = 1900.0, movingS = 1800.0, distanceM = 6000.0,
        analyzed = "2026-12-28T12:00:00Z",
    )

    @Test
    fun `reads the times of a run as the app does`() {
        val run = finishedRun(entry, BUDAPEST)!!
        assertEquals(Instant.parse("2026-12-28T11:31:40Z"), run.span.end)
        assertEquals(MONDAY, run.countedDay)
        assertEquals(1800.0, run.movingS, 0.0)
        assertEquals(6000.0, run.distanceM, 0.0)
        assertEquals(true, run.isAnalyzed)
        assertEquals(1900.0, finishedRun(entry.copy(movingS = 2000.0), BUDAPEST)!!.movingS, 0.0)
        assertEquals(1900.0, finishedRun(entry.copy(movingS = null), BUDAPEST)!!.movingS, 0.0)
        assertEquals(Instant.parse("2026-12-28T11:30:00Z"), finishedRun(entry.copy(elapsedS = 0.0), BUDAPEST)!!.span.end)
        assertEquals(0.0, finishedRun(entry.copy(distanceM = Double.NaN), BUDAPEST)!!.distanceM, 0.0)
        assertEquals(false, finishedRun(entry.copy(analyzed = ""), BUDAPEST)!!.isAnalyzed)
    }

    @Test
    fun `takes the phone's day when the list has no usable one`() {
        val late = entry.copy(start = "2026-12-28T23:30:00Z")
        for (none in listOf(null, "", "yesterday", "2026-13-01T10:00:00")) {
            assertEquals(TUESDAY, finishedRun(late.copy(startLocal = none), BUDAPEST)!!.countedDay)
        }
    }

    private val noon = at("2026-12-28T13:00")
    private fun isHere(
        entry: ListedActivity,
        now: ZonedDateTime = noon,
        since: LocalDate = MONDAY.minusDays(7),
        day: CheckDay = CheckDay(now.toLocalDate(), 5000.0, null),
    ) = isExpected(finishedRun(entry, now.zone)!!, now, since, listOf(day, CheckDay(THURSDAY, 1.0, null)))

    @Test
    fun `a run counts when it reaches the distance of a session of today`() {
        assertEquals(true, isHere(entry.copy(distanceM = 5000.0)))
        assertEquals(false, isHere(entry.copy(distanceM = 4999.9)))
        assertEquals(false, isHere(entry.copy(distanceM = null)))
    }

    @Test
    fun `without a distance the moving time counts`() {
        val day = CheckDay(MONDAY, null, 1800.0)
        assertEquals(true, isHere(entry, day = day))
        assertEquals(false, isHere(entry.copy(movingS = 1799.0), day = day))
        // The distance goes first
        assertEquals(false, isHere(entry.copy(distanceM = 4000.0), day = CheckDay(MONDAY, 5000.0, 10.0)))
    }

    @Test
    fun `one of two sessions on a day is enough`() {
        val run = finishedRun(entry, BUDAPEST)!!
        val two = listOf(CheckDay(MONDAY, 9000.0, null), CheckDay(MONDAY, 5000.0, null))
        assertEquals(true, isExpected(run, noon, MONDAY, two))
        assertEquals(false, isExpected(run, noon, MONDAY, two.take(1)))
    }

    @Test
    fun `a run waits an hour for its analysis`() {
        val fresh = entry.copy(analyzed = null)
        val end = Instant.parse("2026-12-28T11:31:40Z").atZone(BUDAPEST)
        assertEquals(false, isHere(fresh, end.plusMinutes(60).minusSeconds(1)))
        assertEquals(true, isHere(fresh, end.plusMinutes(60)))
    }

    private val overMidnight = entry.copy(start = "2026-12-28T22:45:00Z", startLocal = "2026-12-28T23:45:00")

    @Test
    fun `a run belongs to the day it ended`() {
        assertEquals(true, isHere(overMidnight, at("2026-12-29T13:00")))
        assertEquals(false, isHere(entry, at("2026-12-29T13:00")))
    }

    @Test
    fun `a run from before the runner allowed it stays out`() {
        assertEquals(true, isHere(entry, since = MONDAY))
        assertEquals(false, isHere(entry, since = TUESDAY))
        assertEquals(false, isHere(overMidnight, at("2026-12-29T13:00"), since = TUESDAY))
    }

    @Test
    fun `reads how long to wait as seconds or a date`() {
        val now = Instant.parse("2026-12-28T12:00:00Z")
        assertEquals(now.plusSeconds(120), retryAt("120", now))
        assertEquals(now.plusSeconds(30), retryAt("Mon, 28 Dec 2026 12:00:30 GMT", now))
        assertEquals(now.plusSeconds(86_400), retryAt("9".repeat(40), now))
        assertEquals(now.plusSeconds(86_400), retryAt("Tue, 28 Dec 2027 12:00:30 GMT", now))
        for (none in listOf(null, "", "0", "-5", "1.5", "soon", "Mon, 28 Dec 2026 11:59:00 GMT")) {
            assertEquals(none, now.plusSeconds(900), retryAt(none, now))
        }
    }
}
