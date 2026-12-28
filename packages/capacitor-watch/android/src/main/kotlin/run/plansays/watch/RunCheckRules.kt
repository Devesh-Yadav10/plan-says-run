package run.plansays.watch

import java.time.DateTimeException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

// null: no date, or one so far away that times on it overflow
internal fun readDay(text: String): LocalDate? = try {
    LocalDate.parse(text).takeIf { it.year in 2000..2999 }
} catch (_: DateTimeException) {
    null
}

// A session of that day whose run is expected, and how long the run must be at least: the distance, else
// the moving time
internal data class CheckDay(val date: LocalDate, val distanceM: Double?, val movingS: Double?)

// Of the notification
internal data class Words(val channel: String, val title: String, val body: String)

// since: the day the runner allowed the app to take in runs
internal data class CheckPlan(val since: LocalDate, val days: List<CheckDay>, val words: Words)

internal val CHECK_TIMES = listOf(LocalTime.of(13, 0), LocalTime.of(21, 0))

// index: in CHECK_TIMES
internal data class Slot(val date: LocalDate, val index: Int) : Comparable<Slot> {
    override fun compareTo(other: Slot) = compareValuesBy(this, other, { it.date }, { it.index })
}

// Whether neither it nor a later one is used. A used one more than a day ahead counts as none: the clock
// was ahead then. A day is what a change of the time zone can make
private fun Slot.isUnused(used: Slot?, today: LocalDate) =
    used == null || this > used || used.date > today.plusDays(1)

// The newest check time of today that has passed, when today is listed and neither it nor a later one
// is used
internal fun dueSlot(now: ZonedDateTime, days: List<CheckDay>, used: Slot?): Slot? {
    val today = now.toLocalDate()
    val index = CHECK_TIMES.indexOfLast { it <= now.toLocalTime() }
    if (index < 0 || days.none { it.date == today }) return null
    return Slot(today, index).takeIf { it.isUnused(used, today) }
}

// The first check time after now on a listed day; null: none left
internal fun nextCheck(now: ZonedDateTime, days: List<CheckDay>, used: Slot?): ZonedDateTime? = days
    .flatMap { day -> CHECK_TIMES.indices.map { Slot(day.date, it) } }
    .filter { it.isUnused(used, now.toLocalDate()) }
    .map { it.date.atTime(CHECK_TIMES[it.index]).atZone(now.zone) }
    .filter { it > now }
    .minOrNull()

// An entry of the list as intervals.icu sent it. Missing: it doesn't say, or it is of another type.
// analyzed: when it was
internal data class ListedActivity(
    val id: String? = null,
    val source: String? = null,
    val type: String? = null,
    val start: String? = null,
    val startLocal: String? = null,
    val elapsedS: Double? = null,
    val movingS: Double? = null,
    val distanceM: Double? = null,
    val analyzed: String? = null,
)

// startDay: the local day it started
internal data class FinishedRun(
    val id: String,
    val startDay: LocalDate,
    val end: Instant,
    val movingS: Double,
    val distanceM: Double,
    val isAnalyzed: Boolean,
)

private val ACTIVITY_ID = Regex("[A-Za-z0-9-]{1,80}")
private val RUN_TYPES = setOf("Run", "TrailRun", "VirtualRun")
private const val LONGEST_RUN_S = 7 * 86_400.0
private val INSTANT = Regex("""\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})""")
private val ANALYSIS: Duration = Duration.ofHours(1)

// null: no run for the app. The same as activityOf and entryOf of the app; both are tested with
// activities.tsv
internal fun finishedRun(entry: ListedActivity, zone: ZoneId): FinishedRun? {
    val id = entry.id?.takeIf(ACTIVITY_ID::matches) ?: return null
    if (entry.source.isNullOrEmpty() || entry.source == "STRAVA" || entry.type !in RUN_TYPES) return null
    val start = entry.start?.let(::instantOf) ?: return null
    val moving = amount(entry.movingS)
    val elapsed = amount(entry.elapsedS) ?: moving ?: return null
    if (elapsed > LONGEST_RUN_S) return null
    return FinishedRun(
        id = id,
        startDay = entry.startLocal?.let { dayOf(it.take(10)) } ?: start.atZone(zone).toLocalDate(),
        end = start.plusMillis((elapsed * 1000).toLong()),
        movingS = minOf(moving ?: elapsed, elapsed),
        distanceM = amount(entry.distanceM) ?: 0.0,
        isAnalyzed = !entry.analyzed.isNullOrEmpty(),
    )
}

// 0 says nothing either
private fun amount(value: Double?) = value?.takeIf { it.isFinite() && it > 0 }

// A time without a zone is UTC
private fun instantOf(text: String): Instant? {
    val whole = listOf(text, "${text}Z").find(INSTANT::matches) ?: return null
    return orNull { OffsetDateTime.parse(whole).toInstant() }
}

private fun dayOf(text: String): LocalDate? = orNull { LocalDate.parse(text) }

private fun <T> orNull(read: () -> T): T? = try {
    read()
} catch (_: DateTimeException) {
    null
}

// Whether it is the run of one of today's sessions. A run belongs to the day it ended, as in the app,
// which also gives intervals.icu an hour to analyse it
internal fun isExpected(run: FinishedRun, now: ZonedDateTime, since: LocalDate, days: List<CheckDay>): Boolean {
    val today = now.toLocalDate()
    return run.end.atZone(now.zone).toLocalDate() == today &&
        run.startDay >= since &&
        (run.isAnalyzed || run.end + ANALYSIS <= now.toInstant()) &&
        days.any { it.date == today && isLongEnough(run, it) }
}

private fun isLongEnough(run: FinishedRun, day: CheckDay) =
    if (day.distanceM != null) run.distanceM >= day.distanceM else run.movingS >= (day.movingS ?: 0.0)

internal val LONGEST_PAUSE: Duration = Duration.ofDays(1)
private val DEFAULT_PAUSE: Duration = Duration.ofMinutes(15)

// When to ask again after too many requests. header: Retry-After, which holds seconds or a date
internal fun retryAt(header: String?, now: Instant): Instant {
    val said = header.orEmpty()
    val at = when {
        // More digits are longer than the longest pause anyway
        said.matches(Regex("[0-9]+")) -> now.plusSeconds(minOf(said.toLongOrNull() ?: Long.MAX_VALUE, LONGEST_PAUSE.seconds))
        said.endsWith(" GMT") -> orNull { Instant.from(DateTimeFormatter.RFC_1123_DATE_TIME.parse(said)) }
        else -> null
    }
    return minOf(at?.takeIf { it > now } ?: (now + DEFAULT_PAUSE), now + LONGEST_PAUSE)
}
