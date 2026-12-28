package run.plansays.watch

import java.time.DateTimeException
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset

// What the app's calendar should hold and how it differs from what it holds. The entries come from
// packages/training/src/calendar.ts; Android's calendar is not used here.

// Mirrors `when` of CalendarEntry in packages/training/src/calendar.ts
internal sealed interface WantedTime {
    data class Day(val date: String) : WantedTime
    data class Local(val date: String, val time: String, val durationS: Long) : WantedTime
    data class Exact(val start: String, val end: String) : WantedTime
}

internal data class WantedEvent(val id: String, val title: String, val notes: String?, val time: WantedTime)

// The rule that is broken, never a value: it goes to the log
internal class InvalidEvent(val rule: String) : Exception(rule)

// The columns the app writes. isPlain: false for one that repeats or has an odd length; what we write always is
internal data class EventRow(
    val title: String,
    val notes: String,
    val startMs: Long,
    val endMs: Long?,
    val isAllDay: Boolean,
    val timeZone: String?,
    val isFree: Boolean,
    val isConfirmed: Boolean,
    val isPlain: Boolean = true,
)

// Longer than any session. A manipulated file can hold any number
private const val LONGEST_S = 48 * 60 * 60L

private val CLOCK = Regex("""\d{2}:\d{2}""")

internal fun rowOf(event: WantedEvent, zone: ZoneId): EventRow {
    if (event.id.isEmpty()) throw InvalidEvent("no id")
    if (event.title.isBlank()) throw InvalidEvent("no title")

    fun row(startS: Long, endS: Long, timeZone: ZoneId, isAllDay: Boolean = false) = EventRow(
        title = event.title,
        notes = event.notes.orEmpty(),
        startMs = startS * 1000,
        endMs = endS * 1000,
        isAllDay = isAllDay,
        timeZone = timeZone.id,
        isFree = true,
        isConfirmed = true,
    )

    return when (val time = event.time) {
        // Android keeps a whole day from midnight to midnight UTC, whatever the phone's zone
        is WantedTime.Day -> {
            val day = dateOf(time.date).atStartOfDay(ZoneOffset.UTC)
            row(day.toEpochSecond(), day.plusDays(1).toEpochSecond(), ZoneId.of("UTC"), isAllDay = true)
        }
        is WantedTime.Local -> {
            val date = dateOf(time.date)
            val clock = clockOf(time.time)
            if (time.durationS <= 0) throw InvalidEvent("the duration is not positive")
            checkLength(time.durationS)
            // A time the clock skips when daylight saving starts moves past the gap
            val start = date.atTime(clock).atZone(zone).toEpochSecond()
            row(start, start + time.durationS, zone)
        }
        is WantedTime.Exact -> {
            val start = secondsOf(time.start)
            val end = secondsOf(time.end)
            if (end < start) throw InvalidEvent("an event ends before its start")
            checkLength(end - start)
            row(start, end, zone)
        }
    }
}

private fun dateOf(text: String): LocalDate = readDay(text) ?: throw InvalidEvent("not YYYY-MM-DD")

private fun clockOf(text: String): LocalTime = try {
    if (!CLOCK.matches(text)) throw InvalidEvent("not HH:MM")
    LocalTime.parse(text)
} catch (_: DateTimeException) {
    throw InvalidEvent("not HH:MM")
}

// Whole seconds, as on the iPhone. Instant.parse takes no offset on older phones
private fun secondsOf(text: String): Long {
    val instant = try {
        OffsetDateTime.parse(text)
    } catch (_: DateTimeException) {
        null
    }
    if (instant == null || instant.year !in USABLE_YEARS) throw InvalidEvent("not an instant")
    return instant.toEpochSecond()
}

private fun checkLength(durationS: Long) {
    if (durationS > LONGEST_S) throw InvalidEvent("longer than 48 hours")
}

// entry: our id in it, or null. original: the event it is a changed occurrence of
internal data class StoredEvent(val id: Long, val entry: String?, val original: Long?, val row: EventRow)

internal class CalendarChanges(
    val add: Map<String, EventRow>, // by entry
    val update: Map<Long, EventRow>, // by event id
    val remove: Set<Long>, // ids of ours, changed occurrences included
    val holdsOthers: Boolean, // events that aren't ours
)

// One event stays for each wanted entry. A changed occurrence never does, nor does an event the runner
// made repeat: an update can't make it a single one again
internal fun calendarChanges(wanted: Map<String, EventRow>, stored: List<StoredEvent>): CalendarChanges {
    val own = stored.filter { it.entry != null && it.original == null }
    val ownIds = own.mapTo(mutableSetOf()) { it.id }
    ownIds += stored.filter { it.original in ownIds }.map { it.id }
    val byEntry = own.groupBy { it.entry }

    val add = mutableMapOf<String, EventRow>()
    val update = mutableMapOf<Long, EventRow>()
    val kept = mutableSetOf<Long>()
    for ((entry, row) in wanted) {
        val plain = byEntry[entry].orEmpty().filter { it.row.isPlain }.sortedBy { it.id }
        val current = plain.firstOrNull { it.row == row } ?: plain.firstOrNull()
        if (current == null) {
            add[entry] = row
            continue
        }
        kept += current.id
        if (current.row != row) update[current.id] = row
    }
    return CalendarChanges(add, update, ownIds - kept, holdsOthers = stored.any { it.id !in ownIds })
}
