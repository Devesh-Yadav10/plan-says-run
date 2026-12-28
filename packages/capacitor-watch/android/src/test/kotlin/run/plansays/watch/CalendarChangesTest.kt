package run.plansays.watch

import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private val BERLIN: ZoneId = ZoneId.of("Europe/Berlin")
private val NEW_YORK: ZoneId = ZoneId.of("America/New_York")

class CalendarChangesTest {
    private fun event(time: WantedTime, id: String = "plan/1", title: String = "Easy run") =
        WantedEvent(id, title, null, time)

    private fun ms(instant: String) = Instant.parse(instant).toEpochMilli()

    private fun times(time: WantedTime, zone: ZoneId = BERLIN) =
        rowOf(event(time), zone).let { it.startMs to it.endMs }

    private fun between(start: String, end: String) = ms(start) to ms(end)

    private val row = rowOf(event(WantedTime.Local("2026-07-01", "18:00", 3600)), BERLIN)
    private val other = row.copy(title = "Long run")

    private fun stored(id: Long, entry: String? = "a", original: Long? = null, row: EventRow = this.row) =
        StoredEvent(id, entry, original, row)

    private fun assertChanges(
        changes: CalendarChanges,
        add: Map<String, EventRow> = emptyMap(),
        update: Map<Long, EventRow> = emptyMap(),
        remove: Set<Long> = emptySet(),
    ) {
        assertEquals(add, changes.add)
        assertEquals(update, changes.update)
        assertEquals(remove, changes.remove)
    }

    @Test
    fun aSessionWithoutATimeIsAWholeDayInAnyZone() {
        for (zone in listOf("Pacific/Auckland", "America/Los_Angeles")) {
            val day = rowOf(event(WantedTime.Day("2026-12-31")), ZoneId.of(zone))
            assertEquals(between("2026-12-31T00:00:00Z", "2027-01-01T00:00:00Z"), day.startMs to day.endMs)
            assertEquals("UTC", day.timeZone)
            assertTrue(day.isAllDay)
        }
    }

    @Test
    fun aStartTimeIsOnThePhonesClock() {
        val time = WantedTime.Local("2026-07-01", "18:00", 3600)
        assertEquals(between("2026-07-01T16:00:00Z", "2026-07-01T17:00:00Z"), times(time, BERLIN))
        assertEquals(between("2026-07-01T22:00:00Z", "2026-07-01T23:00:00Z"), times(time, NEW_YORK))
        val written = rowOf(event(time), NEW_YORK)
        assertEquals("America/New_York", written.timeZone)
        assertFalse(written.isAllDay)
    }

    @Test
    fun aTimeTheClockSkipsMovesPastTheGap() {
        assertEquals(
            between("2027-03-28T01:30:00Z", "2027-03-28T01:40:00Z"),
            times(WantedTime.Local("2027-03-28", "02:30", 600)),
        )
    }

    @Test
    fun aFinishedRunKeepsItsInstantsInWholeSeconds() {
        val time = WantedTime.Exact("2026-12-11T07:00:00.900Z", "2026-12-11T09:35:10+01:00")
        assertEquals(between("2026-12-11T07:00:00Z", "2026-12-11T08:35:10Z"), times(time))
        assertEquals("Europe/Berlin", rowOf(event(time), BERLIN).timeZone)
    }

    @Test
    fun everyEntryIsFreeAndConfirmed() {
        val kinds = listOf(
            WantedTime.Day("2026-12-11"),
            WantedTime.Local("2026-12-11", "07:00", 60),
            WantedTime.Exact("2026-12-11T07:00:00Z", "2026-12-11T07:00:00Z"),
        )
        for (time in kinds) {
            val written = rowOf(event(time), BERLIN)
            assertTrue(written.isFree && written.isConfirmed && written.isPlain)
            assertEquals("Easy run", written.title)
            assertEquals("", written.notes)
        }
        assertEquals("flat", rowOf(event(kinds[0]).copy(notes = "flat"), BERLIN).notes)
    }

    @Test
    fun namesTheBrokenRuleAndNoValue() {
        fun local(date: String = "2026-12-11", time: String = "07:00", durationS: Long = 60) =
            event(WantedTime.Local(date, time, durationS))

        fun exact(start: String = "2026-12-11T07:00:00Z", end: String = "2026-12-11T08:00:00Z") =
            event(WantedTime.Exact(start, end))

        val broken = listOf(
            event(WantedTime.Day("2026-02-30")) to "not YYYY-MM-DD",
            local(date = "soon") to "not YYYY-MM-DD",
            local(date = "+999999999-12-31") to "not YYYY-MM-DD",
            local(time = "7:00") to "not HH:MM",
            local(time = "24:00") to "not HH:MM",
            local(time = "07:00:00") to "not HH:MM",
            exact(start = "2026-12-11T07:00:00") to "not an instant",
            exact(end = "2026-12-11") to "not an instant",
            exact(end = "+999999999-12-31T00:00:00Z") to "not an instant",
            local(durationS = 0) to "the duration is not positive",
            exact(end = "2026-12-11T06:59:59Z") to "an event ends before its start",
            local(durationS = 48 * 60 * 60 + 1L) to "longer than 48 hours",
            exact(end = "2026-12-13T07:00:01Z") to "longer than 48 hours",
            local().copy(id = "") to "no id",
            local().copy(title = " ") to "no title",
        )
        for ((wanted, rule) in broken) {
            val error = assertThrows(rule, InvalidEvent::class.java) { rowOf(wanted, BERLIN) }
            assertEquals(rule, error.rule)
            assertEquals(rule, error.message)
        }
        rowOf(local(durationS = 48 * 60 * 60L), BERLIN)
    }

    @Test
    fun addsWhatIsMissingAndLeavesWhatIsRight() {
        val changes = calendarChanges(mapOf("a" to row, "b" to other), listOf(stored(1)))
        assertChanges(changes, add = mapOf("b" to other))
        assertFalse(changes.holdsOthers)
    }

    @Test
    fun updatesOnlyWhatDiffers() {
        val edits = listOf(
            row.copy(title = "Mine"),
            row.copy(notes = "Mine"),
            row.copy(startMs = row.startMs + 1000),
            row.copy(endMs = null),
            row.copy(isAllDay = true),
            row.copy(timeZone = "UTC"),
            row.copy(isFree = false),
            row.copy(isConfirmed = false),
        )
        for (edit in edits) {
            val changes = calendarChanges(mapOf("a" to row), listOf(stored(1, row = edit)))
            assertChanges(changes, update = mapOf(1L to row))
        }
    }

    @Test
    fun removesWhatIsNoLongerWanted() {
        val changes = calendarChanges(mapOf("a" to row), listOf(stored(1), stored(2, "b"), stored(3, "b")))
        assertChanges(changes, remove = setOf(2L, 3L))
    }

    @Test
    fun keepsOneOfTwoEventsOfAnEntry() {
        val wanted = mapOf("a" to row)
        assertChanges(calendarChanges(wanted, listOf(stored(1, row = other), stored(2))), remove = setOf(1L))
        assertChanges(calendarChanges(wanted, listOf(stored(2), stored(1))), remove = setOf(2L))
        assertChanges(
            calendarChanges(wanted, listOf(stored(3, row = other), stored(2, row = other))),
            update = mapOf(2L to row),
            remove = setOf(3L),
        )
        assertChanges(
            calendarChanges(wanted, listOf(stored(1, row = row.copy(isPlain = false)), stored(2, row = other))),
            update = mapOf(2L to row),
            remove = setOf(1L),
        )
    }

    @Test
    fun writesAnEventAgainThatTheRunnerMadeRepeat() {
        val repeating = stored(1, row = row.copy(endMs = null, isPlain = false))
        val occurrence = stored(2, entry = null, original = 1)
        val changes = calendarChanges(mapOf("a" to row), listOf(repeating, occurrence))
        assertChanges(changes, add = mapOf("a" to row), remove = setOf(1L, 2L))
        assertFalse(changes.holdsOthers)
        // A changed occurrence goes also when the event it changes stays
        assertChanges(
            calendarChanges(mapOf("a" to row), listOf(stored(1), stored(2, original = 1))),
            remove = setOf(2L),
        )
    }

    @Test
    fun leavesEventsWithoutOurIdAlone() {
        val theirs = listOf(
            listOf(stored(1, entry = null)),
            // A changed occurrence of one, also with our id copied into it
            listOf(stored(1, entry = null), stored(2, entry = null, original = 1)),
            listOf(stored(2, original = 1)),
        )
        for (events in theirs) {
            val changes = calendarChanges(mapOf("a" to row), events)
            assertChanges(changes, add = mapOf("a" to row))
            assertTrue(changes.holdsOthers)
        }
    }
}
