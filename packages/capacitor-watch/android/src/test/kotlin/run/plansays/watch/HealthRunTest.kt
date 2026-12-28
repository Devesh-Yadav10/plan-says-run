package run.plansays.watch

import androidx.health.connect.client.records.ExerciseSessionRecord
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.math.roundToLong
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private val BERLIN: ZoneId = ZoneId.of("Europe/Berlin")
private val START: Instant = Instant.parse("2026-12-28T17:00:00Z")

// Seconds since the start, to the millisecond as Health Connect keeps times
private fun at(s: Number): Instant = START.plusMillis((s.toDouble() * 1000).roundToLong())
private fun span(from: Number, to: Number) = Span(at(from), at(to))
private fun piece(from: Number, to: Number, metres: Double) = DistancePiece(span(from, to), metres)
private fun minutes(range: IntRange, metres: Double) = range.map { piece(it * 60, it * 60 + 60, metres) }
private fun speeds(range: IntProgression, mps: (Int) -> Double) = range.map { SpeedSample(at(it), mps(it)) }
private fun beats(range: IntProgression, bpm: (Int) -> Long) = range.map { HeartBeat(at(it), bpm(it)) }

private fun session(
    lengthS: Number = 600,
    pauses: List<Span> = emptyList(),
    laps: List<HealthLap> = emptyList(),
    endOffset: ZoneOffset? = null,
    type: Int = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
) = HealthSession("a", span(0, lengthS), endOffset, type, "com.example", pauses, laps)

private fun indoor(lengthS: Number = 600) =
    session(lengthS, type = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL)

private fun run(
    session: HealthSession = session(),
    distance: List<DistancePiece> = emptyList(),
    speed: List<SpeedSample> = emptyList(),
    heart: List<HeartBeat> = emptyList(),
    climbs: List<DistancePiece> = emptyList(),
) = healthRun(session, SessionData(distance, speed, heart, climbs), BERLIN)

private fun HealthRun.metresAt(t: Int) = track.single { it.t == t.toDouble() }.d

class HealthRunTest {
    @Test
    fun `the day is the one it ended on where the runner was`() {
        assertEquals(LocalDate.parse("2026-12-29"), run(session(endOffset = ZoneOffset.ofHours(9))).day)
        assertEquals(LocalDate.parse("2026-12-28"), run(session()).day)
        assertEquals(LocalDate.parse("2026-12-29"), run(session(6 * 3600 + 1)).day)
    }

    @Test
    fun `only a treadmill run is indoor`() {
        assertTrue(run(indoor()).isIndoor)
        assertFalse(run().isIndoor)
    }

    @Test
    fun `pauses that overlap or reach over the edges count once and only inside`() {
        val pauses = listOf(span(550, 900), span(150, 200), span(100, 160), span(-50, 10), span(700, 800))
        val run = run(session(pauses = pauses))
        assertEquals(600.0, run.elapsedS, 0.0)
        assertEquals(440.0, run.movingS, 1e-9)
    }

    @Test
    fun `a pause of the whole run leaves no moving time and no track`() {
        val run = run(session(pauses = listOf(span(-1, 601))), minutes(0..9, 200.0), heart = beats(0..600) { 150 })
        assertEquals(0.0, run.movingS, 0.0)
        assertEquals(emptyList<HealthTrackPoint>(), run.track)
        assertEquals(2000.0, run.distanceM, 0.0)
    }

    @Test
    fun `a session of 0 s is an empty run`() {
        val run = run(session(0), listOf(piece(0, 60, 100.0)), speeds(0..9) { 3.0 }, beats(0..0) { 140 })
        assertEquals(0.0, run.elapsedS, 0.0)
        assertEquals(0.0, run.movingS, 0.0)
        assertEquals(0.0, run.distanceM, 0.0)
        assertEquals(emptyList<HealthTrackPoint>(), run.track)
        assertEquals(140.0, run.avgHr!!, 0.0)
    }

    @Test
    fun `minutes and a total do not double the distance`() {
        val run = run(distance = listOf(piece(0, 600, 2100.0)) + minutes(0..9, 200.0))
        assertEquals(2000.0, run.distanceM, 0.0)
        assertEquals(200.0, run.metresAt(60), 0.0)
        assertEquals(2000.0, run.track.last().d, 0.0)
    }

    @Test
    fun `a total counts for the time without shorter pieces`() {
        assertEquals(1000.0 + 1050.0, run(distance = listOf(piece(0, 600, 2100.0)) + minutes(0..4, 200.0)).distanceM, 0.0)
    }

    @Test
    fun `the same piece twice counts once`() {
        assertEquals(2000.0, run(distance = minutes(0..9, 200.0) + minutes(0..9, 200.0)).distanceM, 0.0)
    }

    @Test
    fun `a piece over the edge counts for its part inside`() {
        val distance = listOf(piece(-30, 30, 200.0), piece(570, 630, 100.0), piece(700, 760, 200.0), piece(-90, -30, 200.0))
        assertEquals(150.0, run(distance = distance).distanceM, 0.0)
    }

    @Test
    fun `a total alone is a total without a track`() {
        val run = run(distance = listOf(piece(0, 600, 2000.0)), heart = beats(0..600) { if (it % 2 == 0) 140 else 150 })
        assertEquals(2000.0, run.distanceM, 0.0)
        assertEquals(emptyList<HealthTrackPoint>(), run.track)
        assertEquals(145.0, run.avgHr!!, 0.01)
    }

    @Test
    fun `speed shapes a total, and the track ends at the total`() {
        val run = run(distance = listOf(piece(0, 600, 2000.0)), speed = speeds(0..600) { if (it <= 300) 4.0 else 2.0 })
        assertEquals(120, run.track.size)
        assertEquals(2000.0 * 2 / 3, run.metresAt(300), 3.0)
        assertEquals(2000.0, run.track.last().d, 0.0)
        assertEquals(2000.0, run.distanceM, 0.0)
    }

    @Test
    fun `speed for a small part of a total makes no track`() {
        val total = listOf(piece(0, 600, 2000.0))
        assertEquals(emptyList<HealthTrackPoint>(), run(distance = total, speed = speeds(0..300) { 3.0 }).track)
        assertEquals(emptyList<HealthTrackPoint>(), run(distance = total, speed = speeds(300..300) { 3.0 }).track)
        assertEquals(emptyList<HealthTrackPoint>(), run(distance = total, speed = speeds(0..600) { 0.0 }).track)
        assertEquals(120, run(distance = total, speed = speeds(0..560) { 3.0 }).track.size)
    }

    @Test
    fun `without distance the speed gives it, but not over long gaps`() {
        val run = run(speed = speeds(0..300 step 30) { 3.0 } + speeds(331..331) { 3.0 })
        assertEquals(900.0, run.distanceM, 0.0)
        assertEquals(450.0, run.metresAt(150), 0.0)
    }

    @Test
    fun `without distance the speed counts for no pause`() {
        val run = run(session(pauses = listOf(span(100, 120))), speed = speeds(0..600 step 10) { 3.0 })
        assertEquals(1740.0, run.distanceM, 0.0)
    }

    @Test
    fun `nothing but the session is a run without distance, track or heart rate`() {
        val run = run()
        assertEquals(0.0, run.distanceM, 0.0)
        assertEquals(emptyList<HealthTrackPoint>(), run.track)
        assertNull(run.avgHr)
        assertNull(run.ascentM)
    }

    @Test
    fun `the track has a point each 5 s and one at the end`() {
        val run = run(session(63), listOf(piece(0, 60, 180.0), piece(60, 63, 9.0)))
        assertEquals((1..12).map { it * 5.0 } + 63.0, run.track.map { it.t })
        assertEquals((1..12).map { it * 15.0 } + 189.0, run.track.map { it.d })
    }

    @Test
    fun `the track runs on moving time over a pause`() {
        val pieces = listOf(0, 1, 3, 4).flatMap { minutes(it..it, 180.0) }
        val run = run(session(300, listOf(span(120, 180))), pieces, heart = beats(0..300) { if (it in 121..179) 90 else 150 })
        assertEquals(240.0, run.movingS, 0.0)
        assertEquals(48, run.track.size)
        assertEquals(360.0, run.metresAt(120), 0.0)
        assertEquals(375.0, run.metresAt(125), 0.0)
        assertEquals(720.0, run.track.last().d, 0.0)
        assertEquals(setOf<Int?>(150), run.track.map { it.hr }.toSet())
    }

    @Test
    fun `metres of a piece go to its time outside a pause`() {
        val run = run(session(120, listOf(span(30, 60))), listOf(piece(0, 60, 90.0), piece(60, 120, 180.0)))
        assertEquals(45.0, run.metresAt(15), 0.0)
        assertEquals(90.0, run.metresAt(30), 0.0)
        assertEquals(270.0, run.metresAt(90), 0.0)
    }

    @Test
    fun `heart rate is the mean since the point before`() {
        val run = run(session(60), minutes(0..0, 180.0), heart = beats(0..10) { 140L + it })
        assertEquals(listOf(143, 148, null), run.track.take(3).map { it.hr }) // of 140..145 and 146..150
        assertNull(run.avgHr)
    }

    @Test
    fun `heart rate outside of what the app takes or of the run is ignored`() {
        val heart = beats(-20..-1) { 100 } + beats(61..80) { 100 } +
            listOf(0L, 24, 251, -5, Long.MAX_VALUE, 25, 250).mapIndexed { i, bpm -> HeartBeat(at(i), bpm) }
        assertEquals(137.5, run(session(60), heart = heart).avgHr!!, 0.0)
        val track = run(session(60), minutes(0..0, 180.0), heart = heart).track
        assertEquals(listOf(25, 250, null), track.take(3).map { it.hr })
        assertNull(run(session(60), heart = beats(0..60) { 0 }).avgHr)
    }

    @Test
    fun `indoor heart rate makes a track without a distance curve`() {
        for (distance in listOf(emptyList(), listOf(piece(0, 600, 2000.0)))) {
            val run = run(indoor(), distance, heart = beats(0..600) { 150 })
            assertEquals(120, run.track.size)
            assertTrue(run.track.all { it.d == 0.0 && it.hr == 150 })
            assertNull(run.avgHr)
        }
        assertEquals(emptyList<HealthTrackPoint>(), run(indoor(), listOf(piece(0, 600, 2000.0))).track)
    }

    @Test
    fun `less than nine tenths of the metres in short pieces make no track`() {
        val rest = piece(540, 640, 200.0 * 100 / 60) // 200 m of it in the run
        assertEquals(120, run(distance = minutes(0..8, 200.0) + rest).track.size)
        val more = piece(480, 600, 400.0)
        assertEquals(emptyList<HealthTrackPoint>(), run(distance = minutes(0..7, 200.0) + more).track)
    }

    @Test
    fun `a track that would be too long is left out`() {
        fun long(lengthS: Int) = run(session(lengthS), minutes(0..(lengthS / 60), 100.0), heart = beats(0..9) { 150 })
        assertEquals(20_000, long(100_000).track.size)
        assertEquals(emptyList<HealthTrackPoint>(), long(100_001).track)
        assertEquals(150.0, long(100_001).avgHr!!, 0.0)
    }

    @Test
    fun `laps become steps with their own metres or those of the curve`() {
        val laps = listOf(
            HealthLap(span(303, 600), null),
            HealthLap(span(0, 300), 1010.0),
            HealthLap(span(300, 303), 9.0),
        )
        val run = run(session(pauses = listOf(span(400, 420)), laps = laps), minutes(0..9, 200.0))
        assertEquals(listOf(300.0, 277.0), run.steps.map { it.durationS })
        assertEquals(1010.0, run.steps[0].distanceM, 0.0)
        assertEquals(990.0, run.steps[1].distanceM, 1.0)
    }

    @Test
    fun `one lap of unknown length leaves no steps`() {
        val laps = listOf(HealthLap(span(0, 300), 1000.0), HealthLap(span(300, 600), null))
        assertEquals(emptyList<HealthStep>(), run(session(laps = laps), listOf(piece(0, 600, 2000.0))).steps)
        val broken = listOf(HealthLap(span(0, 300), 1000.0), HealthLap(span(300, 600), Double.NaN))
        assertEquals(emptyList<HealthStep>(), run(session(laps = broken)).steps)
    }

    @Test
    fun `a lap that is all pause is no step`() {
        val laps = listOf(HealthLap(span(0, 300), 1000.0), HealthLap(span(300, 400), 0.0))
        assertEquals(1, run(session(pauses = listOf(span(300, 400)), laps = laps)).steps.size)
    }

    @Test
    fun `more laps than the app takes are no steps`() {
        fun laps(count: Int) = session(6000, laps = List(count) { HealthLap(span(it * 10, it * 10 + 10), 30.0) })
        assertEquals(200, run(laps(200)).steps.size)
        assertEquals(emptyList<HealthStep>(), run(laps(201)).steps)
    }

    @Test
    fun `climb follows the overlap rule and stays absent without a record`() {
        val climbs = listOf(piece(0, 600, 50.0)) + minutes(0..9, 4.0)
        assertEquals(40.0, run(climbs = climbs).ascentM!!, 0.0)
        assertEquals(0.0, run(climbs = listOf(piece(0, 600, 0.0))).ascentM!!, 0.0)
        assertNull(run(climbs = listOf(piece(700, 800, 5.0))).ascentM)
        assertNull(run(climbs = listOf(piece(0, 600, 30_001.0))).ascentM)
    }

    @Test
    fun `the order of the records does not matter`() {
        val pauses = listOf(span(100, 120), span(300, 330))
        val laps = List(6) { HealthLap(span(it * 100, it * 100 + 100), null) }
        val distance = minutes(0..9, 200.0).mapIndexed { i, p -> p.copy(metres = 150.0 + i) } + piece(0, 600, 2000.0)
        val speed = speeds(0..600) { 2.0 + it % 3 }
        val heart = beats(0..600) { 140L + it % 20 }
        val random = Random(1)
        val ordered = session(pauses = pauses, laps = laps)
        val mixed = run(
            ordered.copy(pauses = pauses.reversed(), laps = laps.shuffled(random)),
            distance.shuffled(random), speed.shuffled(random), heart.shuffled(random), distance.shuffled(random),
        )
        val run = run(ordered, distance, speed, heart, distance)
        assertEquals(6, run.steps.size)
        assertEquals(run, mixed.copy(session = ordered))
    }

    @Test
    fun `values that cannot be are ignored`() {
        val bad = listOf(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, -1.0, Double.MAX_VALUE)
        val pieces = bad.map { piece(0, 30, it) } + piece(60, 60, 100.0) + piece(90, 60, 100.0)
        val run = run(distance = minutes(0..9, 200.0) + pieces, climbs = pieces)
        assertEquals(2000.0, run.distanceM, 0.0)
        assertNull(run.ascentM)
        val speed = speeds(0..600) { 3.0 } + bad.mapIndexed { i, mps -> SpeedSample(at(i + 0.5), mps) }
        assertEquals(1800.0, run(speed = speed).distanceM, 0.0)
    }

    @Test
    fun `distance and speed that no runner reaches are ignored`() {
        val total = piece(0, 600, 2000.0)
        assertEquals(2000.0, run(distance = listOf(total, piece(0, 600, 600_000.0))).distanceM, 0.0)
        assertEquals(0.0, run(distance = listOf(piece(0, 600, 600_000.0))).distanceM, 0.0)
        val speed = speeds(0..600) { if (it == 300) 1000.0 else 3.0 }
        assertEquals(1800.0, run(speed = speed).distanceM, 0.0)
        assertEquals(0.0, run(speed = speeds(0..600) { 1000.0 }).distanceM, 0.0)
        val lap = HealthLap(span(0, 600), 600_000.0)
        assertEquals(listOf(HealthStep(600.0, 2000.0)), run(session(laps = listOf(lap)), minutes(0..9, 200.0)).steps)
    }

    @Test
    fun `a jump of the GPS costs a run at most its own metres`() {
        val seconds = List(600) { piece(it, it + 1, 3.0) }
        assertEquals(1797.0 + 40.0, run(distance = seconds.map { if (it == seconds[300]) piece(300, 301, 40.0) else it }).distanceM, 0.0)
        val far = run(distance = seconds.map { if (it == seconds[300]) piece(300, 301, 5000.0) else it })
        assertEquals(1797.0, far.distanceM, 0.0)
        assertEquals(120, far.track.size)
    }

    // Such times are not whole in binary, so a length worked out from them must not come out longer
    private fun offsets() = (1..999).map { it / 1000.0 }

    @Test
    fun `pieces of a minute keep the track at any millisecond`() {
        for (ms in offsets()) {
            val distance = List(10) { piece(it * 60 + ms, it * 60 + 60 + ms, 200.0) }
            assertEquals("$ms", 120, run(distance = distance).track.size)
        }
    }

    @Test
    fun `speed each 30 s keeps its metres at any millisecond`() {
        for (ms in offsets()) {
            val speed = List(20) { SpeedSample(at(it * 30 + ms), 3.0) }
            assertEquals("$ms", 1710.0, run(speed = speed).distanceM, 0.0)
        }
    }

    @Test
    fun `speed each minute shapes a total at any millisecond`() {
        for (ms in offsets()) {
            val speed = List(10) { SpeedSample(at(it * 60 + ms), 3.0) }
            assertEquals("$ms", 120, run(distance = listOf(piece(0, 600, 2000.0)), speed = speed).track.size)
        }
    }

    @Test
    fun `a lap of 5 s is a step at any millisecond`() {
        for (ms in offsets()) {
            val laps = List(20) { HealthLap(span(it * 5 + ms, it * 5 + 5 + ms), 15.0) }
            assertEquals("$ms", List(20) { HealthStep(5.0, 15.0) }, run(session(laps = laps)).steps)
        }
    }

    @Test
    fun `a pause at any millisecond adds no point to the track`() {
        for (ms in offsets()) {
            val run = run(session(pauses = listOf(span(100 + ms, 120 + ms))), minutes(0..9, 200.0))
            assertEquals("$ms", 580.0, run.movingS, 0.0)
            assertEquals("$ms", 116, run.track.size)
        }
    }

    @Test
    fun `exactly nine tenths in short pieces make a track whatever the metres`() {
        for (metres in (1000..3000).map { it / 10.0 }) {
            val distance = minutes(0..8, metres) + piece(540, 660, metres * 2)
            assertEquals("$metres", 120, run(distance = distance).track.size)
        }
    }

    // As checkRunRecord of the engine
    @Test
    fun `whatever the records say, the app takes the run`() {
        val random = Random(249)
        repeat(3000) {
            val length = random.nextInt(0, 900) + random.nextDouble()
            fun time() = random.nextDouble(-60.0, length + 60)
            fun anySpan(most: Double) = time().let { span(it, it + random.nextDouble(most)) }
            fun some(most: Int) = 0 until random.nextInt(most)
            fun value(most: Double) = if (random.nextInt(20) == 0) Double.NaN else random.nextDouble(-most / 20, most)
            val session = session(
                length,
                some(5).map { anySpan(200.0) },
                some(8).map { HealthLap(anySpan(300.0), if (random.nextBoolean()) null else value(900.0)) },
                type = if (random.nextBoolean()) ExerciseSessionRecord.EXERCISE_TYPE_RUNNING
                else ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL,
            )
            val pieces = some(40).map { DistancePiece(anySpan(if (random.nextInt(9) == 0) 900.0 else 70.0), value(300.0)) }
            val run = run(
                session, pieces,
                some(90).map { SpeedSample(at(time()), value(6.0)) },
                some(90).map { HeartBeat(at(time()), random.nextLong(0, 300)) },
                pieces,
            )
            assertTrue(run.elapsedS >= 0 && run.movingS in 0.0..run.elapsedS)
            assertTrue(run.distanceM >= 0 && run.distanceM.isFinite())
            assertTrue(run.ascentM == null || run.ascentM in 0.0..30_000.0)
            assertTrue(run.avgHr == null || run.avgHr in 25.0..250.0)
            assertTrue(run.steps.all { it.durationS > 0 && it.distanceM >= 0 && it.distanceM.isFinite() })
            (listOf(HealthTrackPoint(0.0, 0.0, null)) + run.track).zipWithNext { a, b ->
                assertTrue(b.t > a.t && b.d >= a.d && (b.hr == null || b.hr in 25..250))
            }
            run.track.lastOrNull()?.let {
                assertEquals(run.movingS, it.t, 0.0)
                assertTrue(it.d == run.distanceM || run.isIndoor && it.d == 0.0)
            }
        }
    }

    @Test(timeout = 20_000)
    fun `a day with a sample each second is quick`() {
        val day = 86_400
        val seconds = List(day) { piece(it, it + 1, 2.5) }
        val gaps = List(day / 2) { piece(it * 2, it * 2 + 1, 2.5) } + piece(0, day, 216_000.0)
        val pauses = List(day / 20) { span(it * 20, it * 20 + 1) }
        for (distance in listOf(seconds, gaps, List(day) { piece(it / 100.0, day - it / 100.0, 200_000.0) })) {
            run(session(day, pauses), distance, speeds(0..day) { 2.5 }, beats(0..day) { 140 }, distance)
        }
    }
}
