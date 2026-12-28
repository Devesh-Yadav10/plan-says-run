package run.plansays.watch

import android.os.RemoteException
import androidx.health.connect.client.records.ExerciseSessionRecord
import java.io.IOException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZonedDateTime
import java.util.concurrent.CancellationException
import java.util.concurrent.TimeoutException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

private val NOW: ZonedDateTime = ZonedDateTime.parse("2026-12-28T13:00:00+01:00[Europe/Berlin]")
private val TODAY: LocalDate = NOW.toLocalDate()

class HealthRunListTest {
    private val source = FakeSource().apply { allowed = HealthGrant.entries.toSet() }
    private val turn = Turn()
    private var state = HealthState(since = TODAY.minusDays(7))
    private var asked = emptyList<String>()

    private fun list() = healthRunList(source, state, turn, NOW)

    private fun save(id: String, end: Instant = NOW.toInstant() - Duration.ofHours(2), type: Int = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING) {
        source.saved += HealthSession(id, Span(end - Duration.ofMinutes(30), end), null, type, "app", emptyList(), emptyList())
        source.distances[id] = 5000.0
    }

    // new: the ones that can be told about
    private fun ask(vararg new: String): List<FinishedRun> {
        val answer = list()!!.ask(TODAY.minusDays(1), TODAY.plusDays(1)) { runs ->
            asked = runs.map { it.id }
            new.toSet()
        }
        return (answer as Answer.Runs).runs
    }

    @Test
    fun `is there only when connected, with the runs and the background allowed`() {
        assertEquals(TODAY.minusDays(7), list()?.since)
        for (missing in listOf(HealthGrant.RUNS, HealthGrant.BACKGROUND)) {
            source.allowed = HealthGrant.entries.toSet() - missing
            assertNull(list())
        }
        source.allowed = setOf(HealthGrant.RUNS, HealthGrant.BACKGROUND)
        assertNotNull(list())
        source.offersBackground = false
        assertNull(list())
        source.offersBackground = true
        source.phone = PhoneHealth.UPDATE
        assertNull(list())
        source.phone = PhoneHealth.READY
        state = HealthState()
        assertNull(list())
    }

    @Test
    fun `reads the data only of runs that can be told about`() {
        save("a")
        save("b")
        save("ride", type = ExerciseSessionRecord.EXERCISE_TYPE_BIKING)
        save("old", end = NOW.toInstant() - Duration.ofDays(3))
        val end = NOW.toInstant() - Duration.ofHours(2)
        val run = FinishedRun("b", TODAY, Span(end - Duration.ofMinutes(30), end), 1800.0, 5000.0, isAnalyzed = true)
        assertEquals(listOf(run), ask("b"))
        assertEquals(listOf("a", "b"), asked)
        assertEquals(listOf("b"), source.read)
    }

    // The app takes one in that ended on its first day
    @Test
    fun `a run counts for the day it ended`() {
        save("a", end = TODAY.atStartOfDay(NOW.zone).plusMinutes(10).toInstant())
        assertEquals(TODAY, ask("a").single().countedDay)
    }

    @Test
    fun `a run without distance waits as long as the app would hold it back`() {
        save("a")
        source.distances.clear()
        assertEquals(emptyList<FinishedRun>(), ask("a"))
        state = state.copy(held = mapOf("a" to NOW.toInstant() - Duration.ofMinutes(59)))
        assertEquals(emptyList<FinishedRun>(), ask("a"))
        state = state.copy(held = mapOf("a" to NOW.toInstant() - Duration.ofMinutes(60)))
        assertEquals(0.0, ask("a").single().distanceM, 0.0)
        // It may never come then
        state = state.copy(held = emptyMap())
        source.allowed = HealthGrant.entries.toSet() - HealthGrant.DISTANCE
        assertEquals(1, ask("a").size)
    }

    @Test
    fun `leaves out a run that can't be read, and fails when none can`() {
        save("a")
        save("b")
        source.broken["a"] = IOException("secret")
        assertEquals(listOf("b"), ask("a", "b").map { it.id })
        source.broken["a"] = SecurityException("secret")
        assertThrows(SecurityException::class.java) { ask("a", "b") }
    }

    @Test
    fun `a run that takes all the time or makes Health Connect fail keeps none of the others away`() {
        val end = NOW.toInstant() - Duration.ofHours(2)
        source.saved += HealthSession(
            "long", Span(end - Duration.ofHours(9), end), null,
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, "app", emptyList(), emptyList(),
        )
        source.distances["long"] = 60_000.0
        save("a")
        for (error in listOf(TimeoutException(), IllegalStateException("API call quota exceeded"), RemoteException())) {
            source.broken["long"] = error
            assertEquals(listOf("a"), ask("long", "a").map { it.id })
        }
        // One the app could not read comes last
        save("b")
        source.broken.clear()
        source.broken["a"] = TimeoutException()
        state = state.copy(failed = mapOf("a" to NOW.toInstant()))
        assertEquals(listOf("long", "b"), ask("long", "a", "b").map { it.id })
        assertThrows(TimeoutException::class.java) { ask("a") }
    }

    @Test
    fun `goes on after the first run made Health Connect fail`() {
        save("a")
        save("b")
        source.broken["a"] = RemoteException()
        assertEquals(listOf("b"), ask("a", "b").map { it.id })
        source.broken["b"] = RemoteException()
        assertThrows(RemoteException::class.java) { ask("a", "b") }
    }

    @Test
    fun `reads nothing from more than a day before the first day`() {
        state = state.copy(since = TODAY)
        var read = Instant.MAX
        val noting = object : HealthSource by source {
            override fun sessions(from: Instant) = source.sessions(from).also { read = from }
        }
        healthRunList(noting, state, turn, NOW)!!.ask(TODAY, TODAY) { emptySet() }
        assertEquals(TODAY.minusDays(1).atStartOfDay(NOW.zone).toInstant(), read)
    }

    @Test
    fun `a stop ends what waits for Health Connect`() {
        list()!!.stop()
        assertThrows(CancellationException::class.java) { turn.wait { } }
    }
}
