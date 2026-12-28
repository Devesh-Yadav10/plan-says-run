package run.plansays.watch

import androidx.health.connect.client.records.ExerciseSessionRecord
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.PriorityQueue
import kotlin.math.ceil
import kotlin.math.roundToInt
import kotlin.math.roundToLong

internal data class Span(val start: Instant, val end: Instant)

internal data class DistancePiece(val span: Span, val metres: Double)

internal data class SpeedSample(val time: Instant, val mps: Double)

internal data class HeartBeat(val time: Instant, val bpm: Long)

internal data class HealthLap(val span: Span, val metres: Double?)

// endOffset: of the place it ended, when the app that wrote it knew
internal data class HealthSession(
    override val id: String,
    override val span: Span,
    val endOffset: ZoneOffset?,
    val type: Int,
    val packageName: String,
    val pauses: List<Span>,
    val laps: List<HealthLap>,
) : TimedRun

// climbs: the metres climbed
internal data class SessionData(
    val distance: List<DistancePiece>,
    val speed: List<SpeedSample>,
    val heart: List<HeartBeat>,
    val climbs: List<DistancePiece>,
)

internal data class HealthStep(val durationS: Double, val distanceM: Double)

// t: moving seconds; d: metres so far; hr: the mean since the point before
internal data class HealthTrackPoint(val t: Double, val d: Double, val hr: Int?)

// avgHr: for a run without heart rate in its track
internal data class HealthRun(
    val session: HealthSession,
    val day: LocalDate,
    val isIndoor: Boolean,
    val distanceM: Double,
    val movingS: Double,
    val elapsedS: Double,
    val ascentM: Double?,
    val avgHr: Double?,
    val steps: List<HealthStep>,
    val track: List<HealthTrackPoint>,
)

private const val POINT_MS = 5_000.0
// A longer piece says too little about where in it the metres were
private const val LONGEST_PIECE_MS = 60_000.0
// Without distance, the speed counts only between samples this close
private const val LONGEST_SPEED_GAP_MS = 30_000.0
private const val KNOWN_SHARE = 0.9
// The precision of the metres
private const val DECIMETRE = 0.1
private const val SHORTEST_LAP_MS = 5_000.0
// No record of Health Connect holds more metres, or metres a second
private const val MOST = 1_000_000.0
// Metres a second. Far above any runner, so that a jump of the GPS keeps its metres unless it is a wild one
private const val FASTEST_MPS = 50.0
// Of the engine: HR_SAMPLE_RANGE, MAX_TRACK_POINTS, MAX_RECORDED_STEPS and MAX_CLIMB_M
internal val BPM = 25L..250L
internal const val MOST_POINTS = 20_000
private const val MOST_STEPS = 200
private const val MOST_CLIMB_M = 30_000.0

// The run the app gets, always one that checkRunRecord of the engine takes. zone: for a session that
// doesn't say where it ended
internal fun healthRun(session: HealthSession, data: SessionData, zone: ZoneId): HealthRun {
    val clock = SessionClock(session)
    val stretches = distanceStretches(data, clock)
    val distanceM = decimetres(stretches.sumOf { it.metres })
    val curve = distanceCurve(stretches, clock).takeIf {
        distanceM > 0 && stretches.sumOf { if (it.isKnown) it.metres else 0.0 } >= KNOWN_SHARE * it.last - DECIMETRE
    }
    val beats = data.heart.mapNotNull { beat ->
        val ms = clock.millisOf(beat.time)
        if (beat.bpm in BPM && clock.isMoving(ms)) Beat(clock.moving.at(ms), beat.bpm) else null
    }
    val isIndoor = session.type == ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL
    val track = if (curve != null || (isIndoor && beats.isNotEmpty())) {
        trackOf(curve, beats, clock.movingMs, distanceM)
    } else {
        emptyList()
    }
    return HealthRun(
        session = session,
        day = session.span.end.atZone(session.endOffset ?: zone).toLocalDate(),
        isIndoor = isIndoor,
        distanceM = distanceM,
        movingS = clock.movingMs / 1000,
        elapsedS = clock.elapsedMs / 1000,
        ascentM = shortestFirst(data.climbs, clock).takeIf { it.isNotEmpty() }
            ?.let { slices -> decimetres(slices.sumOf { it.metres }) }
            ?.takeIf { it <= MOST_CLIMB_M },
        avgHr = if (beats.isEmpty() || track.any { it.hr != null }) null else beats.map { it.bpm }.average(),
        steps = stepsOf(session.laps, curve, clock),
        track = track,
    )
}

private fun decimetres(metres: Double) = (metres * 10).roundToLong() / 10.0

// The first index from which on it is true; the size when nowhere
private inline fun <T> List<T>.firstIndexFrom(crossinline isReached: (T) -> Boolean) =
    -binarySearch { if (isReached(it)) 1 else -1 } - 1

private class Knot(val x: Double, val y: Double)

// Straight lines between knots, neither of whose values goes down. Two at one x are a jump
private class Curve(private val knots: List<Knot>) {
    val last = knots.last().y

    fun at(x: Double): Double {
        val next = knots.firstIndexFrom { it.x > x }
        val from = knots[maxOf(next - 1, 0)]
        val to = knots.getOrNull(next) ?: return last
        if (x <= from.x) return from.y
        return minOf(from.y + (x - from.x) * (to.y - from.y) / (to.x - from.x), to.y)
    }
}

// In milliseconds since the session's start. Always whole ones, which a Double holds exactly, so that a
// piece of 60 s is never longer than 60 s
private data class Part(val from: Double, val to: Double)

private class SessionClock(session: HealthSession) {
    private val start = session.span.start
    val elapsedMs = maxOf(millisOf(session.span.end), 0.0)
    private val pauses = merged(session.pauses.mapNotNull(::partOf))

    // Milliseconds since the start to those without the pauses
    val moving = Curve(buildList {
        add(Knot(0.0, 0.0))
        var moved = 0.0
        var last = 0.0
        for (pause in pauses) {
            moved += pause.from - last
            add(Knot(pause.from, moved))
            add(Knot(pause.to, moved))
            last = pause.to
        }
        add(Knot(elapsedMs, moved + (elapsedMs - last)))
    })
    val movingMs = moving.last

    fun millisOf(time: Instant): Double = Duration.between(start, time).toMillis().toDouble()

    // The part of it in the session, if any
    fun partOf(span: Span): Part? =
        Part(maxOf(millisOf(span.start), 0.0), minOf(millisOf(span.end), elapsedMs)).takeIf { it.from < it.to }

    fun movingIn(from: Double, to: Double) = moving.at(to) - moving.at(from)

    fun isMoving(ms: Double): Boolean {
        val pause = pauses.getOrNull(pauses.firstIndexFrom { it.to > ms })
        return ms in 0.0..elapsedMs && (pause == null || ms <= pause.from)
    }
}

private fun merged(parts: List<Part>): List<Part> {
    val merged = mutableListOf<Part>()
    for (part in parts.sortedBy { it.from }) {
        val last = merged.lastOrNull()
        if (last == null || part.from > last.to) merged += part
        else merged[merged.lastIndex] = Part(last.from, maxOf(last.to, part.to))
    }
    return merged
}

// lengthMs: with what is outside of the session
private class Piece(val part: Part, val metres: Double, val lengthMs: Double)

private fun pieceOf(span: Span, metres: Double, clock: SessionClock): Piece? {
    if (metres !in 0.0..MOST) return null
    val part = clock.partOf(span) ?: return null
    val lengthMs = clock.millisOf(span.end) - clock.millisOf(span.start)
    return Piece(part, metres * ((part.to - part.from) / lengthMs), lengthMs)
}

private fun isRunnable(span: Span, metres: Double) =
    metres / FASTEST_MPS <= Duration.between(span.start, span.end).toMillis() / 1000.0

// Time that one piece counts for
private class Slice(val piece: Piece, val from: Double, val to: Double) {
    val metres = piece.metres * ((to - from) / (piece.part.to - piece.part.from))
}

// Where pieces overlap, the shortest counts: an app can write a total beside its minutes
private fun shortestFirst(records: List<DistancePiece>, clock: SessionClock): List<Slice> {
    val pieces = records.mapNotNull { pieceOf(it.span, it.metres, clock) }.sortedBy { it.part.from }
    val edges = pieces.flatMap { listOf(it.part.from, it.part.to) }.distinct().sorted()
    val open = PriorityQueue<Piece>(compareBy({ it.lengthMs }, { it.part.from }, { it.metres }))
    val slices = mutableListOf<Slice>()
    var next = 0
    for ((from, to) in edges.zipWithNext()) {
        while (next < pieces.size && pieces[next].part.from <= from) open += pieces[next++]
        while (open.isNotEmpty() && open.element().part.to <= from) open.remove()
        val piece = open.peek() ?: continue
        val last = slices.lastOrNull()
        if (last?.piece === piece && last.to == from) slices[slices.lastIndex] = Slice(piece, last.from, to)
        else slices += Slice(piece, from, to)
    }
    return slices
}

private class SpeedStretch(val from: Double, val to: Double, val mps: Double)

// Between two samples the speed is their mean
private fun speedStretches(samples: List<SpeedSample>, longestGapMs: Double, clock: SessionClock): List<SpeedStretch> =
    samples
        .filter { it.mps in 0.0..FASTEST_MPS }
        .map { clock.millisOf(it.time) to it.mps }
        .filter { (ms) -> ms in 0.0..clock.elapsedMs }
        .sortedWith(compareBy({ it.first }, { it.second }))
        .distinctBy { it.first }
        .zipWithNext { (from, before), (to, after) -> SpeedStretch(from, to, (before + after) / 2) }
        .filter { it.to - it.from <= longestGapMs }

// isKnown: whether the records tell where in it the metres were
private class Stretch(val from: Double, val to: Double, val metres: Double, val isKnown: Boolean)

// In order, none over another
private fun distanceStretches(data: SessionData, clock: SessionClock): List<Stretch> {
    val slices = shortestFirst(data.distance.filter { isRunnable(it.span, it.metres) }, clock)
    if (slices.isEmpty()) {
        return speedStretches(data.speed, LONGEST_SPEED_GAP_MS, clock)
            .map { Stretch(it.from, it.to, it.mps * clock.movingIn(it.from, it.to) / 1000, isKnown = true) }
    }
    // As close as the pieces that need no speed
    val speeds = speedStretches(data.speed, LONGEST_PIECE_MS, clock)
    return slices.flatMap {
        if (it.piece.lengthMs <= LONGEST_PIECE_MS) listOf(Stretch(it.from, it.to, it.metres, isKnown = true))
        else shaped(it, speeds, clock)
    }
}

// The slice's metres spread as the speed says. Time without speed gets the mean of the rest
private fun shaped(slice: Slice, speeds: List<SpeedStretch>, clock: SessionClock): List<Stretch> {
    val inside = mutableListOf<SpeedStretch>()
    for (i in speeds.firstIndexFrom { it.to > slice.from } until speeds.size) {
        val speed = speeds[i]
        if (speed.from >= slice.to) break
        inside += SpeedStretch(maxOf(speed.from, slice.from), minOf(speed.to, slice.to), speed.mps)
    }
    val metres = inside.sumOf { it.mps * clock.movingIn(it.from, it.to) }
    if (metres <= 0) return listOf(Stretch(slice.from, slice.to, slice.metres, isKnown = false))
    val mean = metres / inside.sumOf { clock.movingIn(it.from, it.to) }
    val scale = slice.metres / (mean * clock.movingIn(slice.from, slice.to))
    return buildList {
        var last = slice.from
        fun addTo(to: Double, mps: Double, isKnown: Boolean) {
            if (to > last) add(Stretch(last, to, mps * clock.movingIn(last, to) * scale, isKnown))
            last = to
        }
        for (speed in inside) {
            addTo(speed.from, mean, isKnown = false)
            addTo(speed.to, speed.mps, isKnown = true)
        }
        addTo(slice.to, mean, isKnown = false)
    }
}

// Metres by moving milliseconds
private fun distanceCurve(stretches: List<Stretch>, clock: SessionClock) = Curve(buildList {
    add(Knot(0.0, 0.0))
    var metres = 0.0
    for (stretch in stretches) {
        add(Knot(clock.moving.at(stretch.from), metres))
        metres += stretch.metres
        add(Knot(clock.moving.at(stretch.to), metres))
    }
})

// ms: moving milliseconds
private class Beat(val ms: Double, val bpm: Long)

// As trackOf of the app: a point each 5 s of moving time and one at the end. No curve: heart rate alone
private fun trackOf(curve: Curve?, beats: List<Beat>, movingMs: Double, distanceM: Double): List<HealthTrackPoint> {
    val count = ceil(movingMs / POINT_MS)
    if (count < 1 || count > MOST_POINTS) return emptyList()
    val last = count.toInt() - 1
    val sums = LongArray(last + 1)
    val counts = IntArray(last + 1)
    for (beat in beats) {
        val i = (ceil(beat.ms / POINT_MS).toInt() - 1).coerceIn(0, last)
        sums[i] += beat.bpm
        counts[i]++
    }
    return List(last + 1) { i ->
        val ms = if (i == last) movingMs else (i + 1) * POINT_MS
        val d = when {
            curve == null -> 0.0
            i == last -> distanceM
            else -> minOf(decimetres(curve.at(ms)), distanceM)
        }
        HealthTrackPoint(ms / 1000, d, if (counts[i] == 0) null else (sums[i].toDouble() / counts[i]).roundToInt())
    }
}

// None when the metres of one lap are unknown, or for more than the app takes
private fun stepsOf(laps: List<HealthLap>, curve: Curve?, clock: SessionClock): List<HealthStep> {
    val steps = laps.sortedBy { it.span.start }.mapNotNull { lap ->
        val part = clock.partOf(lap.span) ?: return@mapNotNull null
        val durationMs = clock.movingIn(part.from, part.to)
        if (durationMs < SHORTEST_LAP_MS) return@mapNotNull null
        val metres = lap.metres?.takeIf { isRunnable(lap.span, it) }?.let { pieceOf(lap.span, it, clock)?.metres }
            ?: curve?.let { it.at(clock.moving.at(part.to)) - it.at(clock.moving.at(part.from)) }
            ?: return emptyList()
        HealthStep(durationMs / 1000, decimetres(metres))
    }
    return if (steps.size > MOST_STEPS) emptyList() else steps
}
