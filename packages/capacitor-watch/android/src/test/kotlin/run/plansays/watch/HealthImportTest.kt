package run.plansays.watch

import android.os.RemoteException
import androidx.health.connect.client.records.ExerciseSessionRecord
import java.io.IOException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.CancellationException
import java.util.concurrent.TimeoutException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private val BERLIN: ZoneId = ZoneId.of("Europe/Berlin")
private val TODAY: LocalDate = LocalDate.parse("2026-12-28")
private val NOON: Instant = Instant.parse("2026-12-28T11:00:00Z")
private val NEEDED = HealthGrant.entries.toSet() - HealthGrant.BACKGROUND - HealthGrant.HISTORY
private const val WATCH_APP = "com.example.watch"
private val HOUR: Duration = Duration.ofHours(1)
private val DAY: Duration = Duration.ofDays(1)

private class FakeStates : HealthStates {
    var state = HealthState()
    var isFull = false
    override fun read() = state
    override fun change(edit: (HealthState) -> HealthState) {
        if (isFull) throw IOException("full")
        state = edit(state)
    }
}

internal class FakeSource : HealthSource {
    override var phone = PhoneHealth.READY
    var allowed = NEEDED
    val saved = mutableListOf<HealthSession>()
    val distances = mutableMapOf<String, Double>()
    val beats = mutableMapOf<String, Long>()
    val climbs = mutableMapOf<String, Double>()
    val broken = mutableMapOf<String, Exception>()
    val read = mutableListOf<String>()
    var pages = mutableMapOf<String, DeletionPage>()
    var tokens = 0
    var lists = 0
    var failure: Exception? = null
    var isRevoked = false
    override var revokesAtOnce = true
    override var offersHistory = true
    override var offersBackground = true

    private fun answer() = failure?.let { throw it } ?: Unit

    override fun granted(): Set<HealthGrant> {
        answer()
        return allowed
    }

    override fun sessions(from: Instant): List<HealthSession> {
        answer()
        lists++
        return saved.filter { it.span.start >= from }
    }

    override fun data(session: HealthSession, granted: Set<HealthGrant>): SessionData {
        read += session.id
        broken[session.id]?.let { throw it }
        fun <T> only(grant: HealthGrant, value: T?) = if (grant in granted) listOfNotNull(value) else emptyList()
        return SessionData(
            distance = only(HealthGrant.DISTANCE, distances[session.id]?.let { DistancePiece(session.span, it) }),
            speed = emptyList(),
            heart = only(HealthGrant.HEART_RATE, beats[session.id]?.let { HeartBeat(session.span.start, it) }),
            climbs = only(HealthGrant.ELEVATION, climbs[session.id]?.let { DistancePiece(session.span, it) }),
        )
    }

    override fun newToken(): String {
        answer()
        return "new${++tokens}"
    }

    override fun deletions(token: String): DeletionPage? {
        answer()
        return pages[token]
    }

    override fun revoke() {
        answer()
        isRevoked = true
    }

    override fun nameOf(packageName: String) = if (packageName == WATCH_APP) "Watch app" else null
}

class HealthImportTest {
    private val states = FakeStates()
    private val source = FakeSource()
    private val pass = HealthPass()
    private var now = NOON
    private var hasTime = true
    private val import get() = HealthImport(source, states, pass, now, BERLIN) { hasTime }

    private fun session(
        id: String,
        end: Instant = NOON - HOUR,
        length: Duration = Duration.ofMinutes(30),
        type: Int = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
        laps: List<HealthLap> = emptyList(),
        pauses: List<Span> = emptyList(),
    ) = HealthSession(id, Span(end - length, end), null, type, WATCH_APP, pauses, laps)

    private fun save(session: HealthSession, metres: Double? = 5000.0) {
        source.saved.removeAll { it.id == session.id }
        source.saved += session
        if (metres != null) source.distances[session.id] = metres
    }

    private fun connect() {
        import.connect()
    }

    private fun found() = import.foundRuns().runs.map { it.session.id }
    private fun late() = import.foundRuns().late.map { it.session.id }

    // As a pass of the app that saved everything
    private fun takeIn(): List<String> {
        val ids = import.foundRuns().let { it.runs + it.late }.map { it.session.id }
        val others = import.foundActivities().map { it.session.id }
        import.markHandled(ids + others)
        return ids + others
    }

    // Connecting and the status

    @Test
    fun `connecting starts today and takes the first token`() {
        connect()
        assertEquals(TODAY, states.state.since)
        assertEquals("new1", states.state.token)
        assertEquals(HealthStatus(PhoneHealth.READY, NEEDED, TODAY, 0, offersHistory = true, background = BackgroundReading.ASK), import.status())
    }

    @Test
    fun `without the runs it is not connected`() {
        source.allowed = NEEDED - HealthGrant.RUNS
        connect()
        assertEquals(HealthStatus(PhoneHealth.READY, NEEDED - HealthGrant.RUNS, offersHistory = true, background = BackgroundReading.ASK), import.status())
        assertNull(states.state.since)
    }

    @Test
    fun `the runs alone are enough`() {
        source.allowed = setOf(HealthGrant.RUNS)
        connect()
        assertEquals(TODAY, import.status().since)
    }

    @Test
    fun `it connects without a first token`() {
        val noToken = object : HealthSource by source {
            override fun newToken(): String = throw IOException("no")
        }
        HealthImport(noToken, states, pass, now, BERLIN).connect()
        assertEquals(TODAY, states.state.since)
        assertNull(states.state.token)
    }

    @Test
    fun `allowing more later keeps the first day and the token`() {
        source.allowed = setOf(HealthGrant.RUNS)
        connect()
        now += DAY
        source.allowed = NEEDED
        connect()
        assertEquals(TODAY, states.state.since)
        assertEquals("new1", states.state.token)
    }

    @Test
    fun `asks only for what is missing, and never for the background or the history`() {
        source.allowed = setOf(HealthGrant.RUNS, HealthGrant.SPEED)
        assertEquals(setOf(HealthGrant.DISTANCE, HealthGrant.HEART_RATE, HealthGrant.ELEVATION), import.missing())
        source.phone = PhoneHealth.INSTALL
        assertEquals(emptySet<HealthGrant>(), import.missing())
    }

    @Test
    fun `runs taken away in the settings end it, and connecting again starts a new day`() {
        connect()
        source.allowed = NEEDED - HealthGrant.RUNS
        assertFalse(import.status().isConnected)
        assertNull(states.state.token)
        source.allowed = NEEDED
        now += DAY
        assertFalse(import.status().isConnected)
        connect()
        assertEquals(TODAY.plusDays(1), import.status().since)
    }

    @Test
    fun `runs taken away and allowed again by connecting start a new day`() {
        connect()
        source.allowed = emptySet()
        now += DAY
        import.missing()
        source.allowed = NEEDED
        connect()
        assertEquals(TODAY.plusDays(1), import.status().since)
    }

    @Test
    fun `a phone without Health Connect is not connected but forgets nothing`() {
        connect()
        source.phone = PhoneHealth.UPDATE
        source.failure = IllegalStateException("not there")
        assertEquals(HealthStatus(PhoneHealth.UPDATE), import.status())
        assertEquals(FoundRuns(), import.foundRuns())
        connect()
        source.phone = PhoneHealth.READY
        source.failure = null
        assertEquals(TODAY, import.status().since)
    }

    @Test
    fun `a status that can't be read fails and forgets nothing`() {
        connect()
        source.failure = TimeoutException()
        assertThrows(TimeoutException::class.java) { import.status() }
        assertEquals(TODAY, states.state.since)
    }

    @Test
    fun `disconnecting takes the permissions away and keeps the handled runs`() {
        connect()
        save(session("a"))
        save(session("b"), metres = null)
        import.markHandled(found())
        import.disconnect()
        assertTrue(source.isRevoked)
        assertEquals(HealthState(handled = setOf("a")), states.state.copy(recent = emptyMap()))
    }

    @Test
    fun `disconnecting ends it also when the permissions stay`() {
        connect()
        source.failure = IOException("no")
        assertThrows(IOException::class.java) { import.disconnect() }
        assertNull(states.state.since)
    }

    @Test
    fun `a reset forgets everything, whatever Health Connect does`() {
        val ends = listOf<() -> Unit>(
            {},
            { source.failure = SecurityException() },
            { source.phone = PhoneHealth.INSTALL },
        )
        for (end in ends) {
            source.failure = null
            connect()
            save(session("a"))
            save(session("b"), metres = null)
            import.markHandled(found())
            end()
            import.reset()
            assertEquals(HealthState(), states.state)
        }
        assertTrue(source.isRevoked)
    }

    @Test
    fun `where Android can't undo it, the permissions go when the runner leaves the app`() {
        source.revokesAtOnce = false
        connect()
        import.leave()
        assertFalse(source.isRevoked)
        import.disconnect()
        assertFalse(source.isRevoked)
        // Connecting again in the meantime keeps them
        import.missing()
        connect()
        import.leave()
        assertFalse(source.isRevoked)
        import.reset()
        import.leave()
        assertTrue(source.isRevoked)
        assertEquals(HealthState(), states.state)
    }

    @Test
    fun `the question of Android itself takes no permission away`() {
        source.revokesAtOnce = false
        source.allowed = NEEDED - HealthGrant.SPEED
        connect()
        import.disconnect()
        assertEquals(setOf(HealthGrant.SPEED), import.missing())
        import.leave()
        assertFalse(source.isRevoked)
    }

    @Test
    fun `connecting fails while Android is taking the permissions away`() {
        source.revokesAtOnce = false
        connect()
        import.disconnect()
        import.leave()
        assertThrows(StillRevoking::class.java) { import.missing() }
    }

    @Test
    fun `a new connection that is refused still gives the permissions back`() {
        source.revokesAtOnce = false
        connect()
        import.disconnect()
        source.allowed = setOf(HealthGrant.DISTANCE)
        import.missing()
        import.leave()
        assertFalse(source.isRevoked)
        connect()
        assertFalse(import.status().isConnected)
        import.leave()
        assertTrue(source.isRevoked)
    }

    @Test
    fun `when Android could not ask, the permissions are still given back`() {
        source.revokesAtOnce = false
        source.allowed = NEEDED - HealthGrant.SPEED
        connect()
        import.disconnect()
        import.missing()
        import.stopAsking()
        import.leave()
        assertTrue(source.isRevoked)
    }

    @Test
    fun `connecting works again once Android has taken everything`() {
        source.revokesAtOnce = false
        connect()
        import.disconnect()
        import.leave()
        source.allowed = emptySet()
        assertEquals(5, import.missing().size)
        source.allowed = NEEDED
        assertEquals(emptySet<HealthGrant>(), import.missing())
        connect()
        assertTrue(import.status().isConnected)
    }

    @Test
    fun `a revoke whose answer got lost counts as under way`() {
        source.revokesAtOnce = false
        connect()
        import.disconnect()
        val noAnswer = object : HealthSource by source {
            override fun revoke() = throw TimeoutException()
        }
        assertThrows(TimeoutException::class.java) { HealthImport(noAnswer, states, pass, now, BERLIN).leave() }
        assertThrows(StillRevoking::class.java) { import.missing() }
    }

    @Test
    fun `permissions that can't be given back are tried again`() {
        source.revokesAtOnce = false
        connect()
        import.disconnect()
        source.failure = IOException("no")
        assertThrows(IOException::class.java) { import.leave() }
        source.failure = null
        import.leave()
        assertTrue(source.isRevoked)
    }

    @Test
    fun `nothing is read before it is connected`() {
        save(session("a"))
        save(session("b", type = ExerciseSessionRecord.EXERCISE_TYPE_YOGA))
        assertEquals(FoundRuns(), import.foundRuns())
        assertEquals(emptyList<HealthActivity>(), import.foundActivities())
        assertThrows(NotConnected::class.java) { import.deletedRuns() }
        import.markHandled(listOf("a"))
        assertEquals(HealthState(), states.state)
    }

    // Which runs

    @Test
    fun `runs of the first day count from its midnight on the phone`() {
        connect()
        val midnight = Instant.parse("2026-12-27T23:00:00Z")
        save(session("before", end = midnight.minusSeconds(1)))
        save(session("over", end = midnight.plusSeconds(60)))
        save(session("today"))
        assertEquals(listOf("over", "today"), found())
    }

    @Test
    fun `a workout can have begun the day before the first day, and nothing older is read`() {
        connect()
        val midnight = TODAY.atStartOfDay(BERLIN).toInstant()
        save(session("a", end = midnight + HOUR, length = Duration.ofHours(25)))
        save(session("b", end = midnight + HOUR, length = Duration.ofHours(26)))
        assertEquals(listOf("a"), found())
    }

    @Test
    fun `only running counts, and the rest are activities`() {
        connect()
        save(session("a"))
        save(session("b", type = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL))
        save(session("c", type = ExerciseSessionRecord.EXERCISE_TYPE_YOGA))
        assertEquals(listOf("a", "b"), found())
        assertEquals(listOf("yoga"), import.foundActivities().map { it.type })
    }

    @Test
    fun `a session of no time or over 7 days is no run`() {
        connect()
        now += Duration.ofDays(8)
        save(session("empty", length = Duration.ZERO))
        save(session("long", end = now, length = Duration.ofDays(7).plusSeconds(1)))
        save(session("longest", end = now, length = Duration.ofDays(7)))
        assertEquals(listOf("longest"), found())
    }

    @Test
    fun `a handled run stays away, one that was not saved comes again`() {
        connect()
        save(session("a"))
        save(session("b"))
        assertEquals(listOf("a", "b"), found())
        import.markHandled(listOf("a"))
        assertEquals(listOf("b"), found())
        now += Duration.ofDays(40)
        assertEquals(listOf("b"), found())
    }

    @Test
    fun `a forgotten run may come in again`() {
        connect()
        save(session("a"))
        takeIn()
        import.forget(listOf("a"))
        assertEquals(listOf("a"), found())
    }

    @Test
    fun `runs are read from 30 days before the last pass that worked`() {
        connect()
        now += Duration.ofDays(60)
        takeIn()
        save(session("old", end = now - Duration.ofDays(30).plusSeconds(1)))
        save(session("late", end = now - Duration.ofDays(30)))
        assertEquals(listOf("late"), found())
    }

    @Test
    fun `a pass that didn't work moves nothing`() {
        connect()
        now += Duration.ofDays(60)
        val end = now - Duration.ofDays(59)
        // Never acknowledged
        import.foundRuns()
        save(session("old", end = end))
        assertEquals(listOf("old"), found())
        import.markHandled(listOf("old"))
        import.forget(listOf("old"))
        // A run that couldn't be read
        states.state = states.state.copy(lastPass = null)
        save(session("new", end = now - HOUR))
        source.broken["new"] = IOException("no")
        import.markHandled(found())
        assertNull(states.state.lastPass)
        // The other activities couldn't be read
        source.broken.clear()
        import.foundRuns()
        source.failure = IOException("no")
        assertThrows(IOException::class.java) { import.foundActivities() }
        source.failure = null
        import.markHandled(emptyList())
        assertNull(states.state.lastPass)
    }

    // Runs still open after a long break

    private fun daysLater(days: Long) {
        now = NOON + Duration.ofDays(days)
    }

    @Test
    fun `a held run older than 30 days stays in view until it is taken in`() {
        connect()
        takeIn()
        save(session("a", end = NOON + Duration.ofDays(10)), metres = null)
        daysLater(80)
        assertEquals(emptyList<String>(), takeIn())
        // Another long break
        daysLater(120)
        assertEquals(listOf("a"), takeIn())
        assertEquals(emptyMap<String, OpenSession>(), states.state.open)
    }

    @Test
    fun `an old run or activity that was not acknowledged comes again`() {
        connect()
        takeIn()
        save(session("a", end = NOON + Duration.ofDays(10)))
        save(session("b", end = NOON + Duration.ofDays(11)))
        save(session("c", end = NOON + Duration.ofDays(12), type = ExerciseSessionRecord.EXERCISE_TYPE_YOGA))
        daysLater(80)
        import.foundRuns()
        import.foundActivities()
        import.markHandled(listOf("b"))
        daysLater(120)
        assertEquals(listOf("a"), found())
        assertEquals(listOf("c"), import.foundActivities().map { it.session.id })
    }

    @Test
    fun `an acknowledgement without a new pass keeps the open runs`() {
        connect()
        takeIn()
        save(session("a", end = NOON + Duration.ofDays(10)), metres = null)
        daysLater(80)
        takeIn()
        // The app has started anew
        pass.forget()
        import.markHandled(listOf("other"))
        daysLater(120)
        assertEquals(listOf("a"), found())
    }

    @Test
    fun `a run that is never acknowledged holds the window back for 50 passes`() {
        connect()
        takeIn()
        save(session("a", end = NOON + Duration.ofDays(10)))
        daysLater(80)
        repeat(50) {
            assertEquals(listOf("a"), found())
            import.markHandled(emptyList())
        }
        assertEquals(emptyList<String>(), found())
        import.markHandled(emptyList())
        assertEquals(emptyMap<String, OpenSession>(), states.state.open)
    }

    @Test
    fun `waiting for its distance uses up none of these passes`() {
        connect()
        takeIn()
        save(session("a", end = NOON + Duration.ofDays(10)), metres = null)
        daysLater(80)
        repeat(60) { takeIn() }
        now += HOUR
        assertEquals(listOf("a"), found())
    }

    // What a run holds

    @Test
    fun `only what is allowed is asked for, and nothing waits for a distance that isn't`() {
        source.allowed = NEEDED - HealthGrant.DISTANCE
        connect()
        save(session("a"))
        source.beats["a"] = 150
        val run = import.foundRuns().runs.single()
        assertEquals(0.0, run.distanceM, 0.0)
        assertEquals(150.0, run.avgHr!!, 0.0)
    }

    @Test
    fun `one run that can't be read is left for later, and a day after it comes without`() {
        connect()
        save(session("a", end = NOON - HOUR - HOUR))
        save(session("b"))
        source.broken["a"] = IllegalArgumentException("odd record")
        val first = import.foundRuns()
        assertEquals(listOf("b"), first.runs.map { it.session.id })
        assertEquals(1, first.failed)
        now += DAY
        val second = import.foundRuns()
        assertEquals(listOf("a", "b"), second.runs.map { it.session.id })
        assertEquals(0.0, second.runs.first().distanceM, 0.0)
        assertEquals(0, second.failed)
        import.markHandled(listOf("a", "b"))
        source.broken.clear()
        assertEquals(listOf("a"), late())
    }

    @Test
    fun `the day of trying a run again counts from the first time it could not be read`() {
        connect()
        now += Duration.ofDays(3)
        save(session("a"))
        source.broken["a"] = IOException("no")
        assertEquals(FoundRuns(failed = 1), import.foundRuns())
        now += DAY.minusSeconds(1)
        assertEquals(FoundRuns(failed = 1), import.foundRuns())
        now += Duration.ofSeconds(1)
        assertEquals(listOf("a"), found())
        // Forgotten, it has a new day
        import.markHandled(listOf("a"))
        import.forget(listOf("a"))
        assertEquals(emptyList<String>(), found())
    }

    @Test
    fun `a run read in between has a new day of trying`() {
        connect()
        save(session("a"))
        source.broken["a"] = IOException("no")
        found()
        source.broken.clear()
        assertEquals(listOf("a"), found())
        now += DAY
        source.broken["a"] = IOException("no")
        assertEquals(FoundRuns(failed = 1), import.foundRuns())
    }

    private val ranOut = listOf(
        TimeoutException(),
        IllegalStateException("API call quota exceeded, availableQuota: 0.0"),
        RemoteException(),
    )

    @Test
    fun `when Android gives no more, the runs already read come in and the next pass begins with the others`() {
        connect()
        for (error in ranOut) {
            listOf("a", "b", "c").forEachIndexed { i, id ->
                save(session(id, end = NOON - HOUR + Duration.ofMinutes(i.toLong())))
            }
            source.broken["b"] = error
            source.read.clear()
            val first = import.foundRuns()
            assertEquals(listOf("a"), first.runs.map { it.session.id })
            assertEquals(1, first.failed)
            assertTrue(import.markHandled(listOf("a")))
            assertEquals(listOf("c"), found())
            assertEquals(listOf("a", "b", "c", "b"), source.read)
            // Only the one is left, which asks for no pass at once
            assertFalse(import.markHandled(listOf("c")))
            assertNull(states.state.lastPass)
            now += DAY
            assertEquals(listOf("b"), found())
            import.markHandled(listOf("b"))
            states.state = states.state.copy(handled = emptySet(), recent = emptyMap(), lastPass = null)
        }
    }

    @Test
    fun `a late run that takes all the time keeps no new run away`() {
        connect()
        save(session("a"))
        takeIn()
        save(session("b"))
        for (error in ranOut) {
            source.broken["a"] = error
            val found = import.foundRuns()
            assertEquals(listOf("b"), found.runs.map { it.session.id })
            assertEquals(0, found.failed)
        }
    }

    @Test
    fun `an activity that takes all the time keeps the others only from its own pass`() {
        connect()
        val bike = ExerciseSessionRecord.EXERCISE_TYPE_BIKING
        save(session("a", end = NOON - HOUR - HOUR, type = bike))
        save(session("b", type = bike))
        source.broken["a"] = TimeoutException()
        assertThrows(TimeoutException::class.java) { import.foundActivities() }
        import.foundRuns()
        assertEquals(listOf("b"), import.foundActivities().map { it.session.id })
        import.markHandled(listOf("b"))
        assertNull(states.state.lastPass)
        now += DAY
        assertEquals(listOf("a"), import.foundActivities().map { it.session.id })
    }

    @Test
    fun `a lost permission or connection ends the pass`() {
        connect()
        save(session("a"))
        for (error in listOf(SecurityException(), CancellationException())) {
            source.broken["a"] = error
            assertEquals(error, assertThrows(Exception::class.java) { import.foundRuns() })
        }
    }

    @Test
    fun `without the list of sessions the pass fails`() {
        connect()
        val noList = object : HealthSource by source {
            override fun sessions(from: Instant): List<HealthSession> = throw RemoteException()
        }
        assertThrows(RemoteException::class.java) { HealthImport(noList, states, pass, now, BERLIN).foundRuns() }
    }

    @Test
    fun `an app without a name is called Health Connect`() {
        assertEquals("Watch app", import.nameOf(WATCH_APP))
        assertEquals("Health Connect", import.nameOf("com.example.gone"))
    }

    // Held for its distance

    @Test
    fun `a run without distance waits an hour from when it was first seen`() {
        connect()
        save(session("a"), metres = null)
        assertEquals(emptyList<String>(), found())
        assertEquals(1, import.status().waiting)
        now += HOUR.minusSeconds(1)
        assertEquals(emptyList<String>(), found())
        now += Duration.ofSeconds(1)
        assertEquals(0, import.status().waiting)
        assertEquals(listOf("a"), found())
        // Not saved: it doesn't wait again
        assertEquals(listOf("a"), found())
        import.markHandled(listOf("a"))
        assertEquals(emptyMap<String, Instant>(), states.state.held)
    }

    @Test
    fun `a held run comes in as soon as its distance is there`() {
        connect()
        save(session("a"), metres = null)
        found()
        source.distances["a"] = 5000.0
        assertEquals(listOf("a"), found())
        assertEquals(0, import.status().waiting)
    }

    @Test
    fun `a held run that is deleted waits no more`() {
        connect()
        save(session("a"), metres = null)
        found()
        source.saved.clear()
        found()
        assertEquals(0, import.status().waiting)
    }

    @Test
    fun `a clock set back holds a run no longer than an hour`() {
        connect()
        states.state = states.state.copy(held = mapOf("a" to NOON + Duration.ofDays(9)))
        save(session("a"), metres = null)
        assertEquals(emptyList<String>(), found())
        now += HOUR
        assertEquals(listOf("a"), found())
    }

    @Test
    fun `a pass that can't note what it holds fails`() {
        connect()
        save(session("a"), metres = null)
        states.isFull = true
        assertThrows(IOException::class.java) { import.foundRuns() }
    }

    // Data that came late

    @Test
    fun `each part that a run came without is given for a day`() {
        val lap = Span(NOON - HOUR - Duration.ofMinutes(30), NOON - HOUR)
        val fills = listOf<() -> Unit>(
            { source.distances["a"] = 5000.0 },
            { source.beats["a"] = 150 },
            { source.climbs["a"] = 40.0 },
            { save(session("a", laps = listOf(HealthLap(lap, 5000.0))), metres = null) },
        )
        connect()
        save(session("a"), metres = null)
        found()
        now += HOUR
        takeIn()
        for (fill in fills) {
            assertEquals(emptyList<String>(), late())
            fill()
            assertEquals(listOf("a"), late())
            // Until the app has saved it
            assertEquals(listOf("a"), late())
            takeIn()
        }
        assertEquals(emptyMap<String, GivenRun>(), states.state.recent)
        assertEquals(emptyList<String>(), found())
    }

    @Test
    fun `a late run is given whole`() {
        connect()
        save(session("a"))
        takeIn()
        source.beats["a"] = 150
        val run = import.foundRuns().late.single()
        assertEquals(5000.0, run.distanceM, 0.0)
        assertEquals(150.0, run.avgHr!!, 0.0)
    }

    @Test
    fun `a day after it was first given nothing is filled in any more`() {
        connect()
        save(session("a"))
        takeIn()
        now += Duration.ofHours(23)
        source.climbs["a"] = 40.0
        takeIn()
        now += HOUR
        source.beats["a"] = 150
        assertEquals(emptyList<String>(), late())
    }

    @Test
    fun `a late run that can't be read is no failure, but a lost permission is`() {
        connect()
        save(session("a"))
        takeIn()
        source.broken["a"] = IOException("no")
        assertEquals(FoundRuns(), import.foundRuns())
        source.broken["a"] = SecurityException()
        assertThrows(SecurityException::class.java) { import.foundRuns() }
    }

    // Many runs at once

    @Test
    fun `many runs come in several passes, the oldest first, and lose none`() {
        connect()
        now += Duration.ofDays(120)
        val all = (1..120).map { "r$it" }
        all.forEachIndexed { i, id -> save(session(id, end = NOON + Duration.ofDays(i.toLong()) + HOUR)) }
        val taken = mutableListOf<String>()
        var passes = 0
        do {
            val ids = found()
            taken += ids
            passes++
        } while (import.markHandled(ids))
        assertEquals(all, taken)
        assertEquals(3, passes)
    }

    @Test
    fun `very long runs come in fewer at once`() {
        connect()
        now += Duration.ofDays(30)
        val all = (1..8).map { "r$it" }
        // Of 18,000 points each
        all.forEachIndexed { i, id ->
            val type = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL
            save(session(id, NOON + Duration.ofDays(2L * i + 2), Duration.ofHours(25), type))
            source.beats[id] = 130
        }
        val taken = mutableListOf<String>()
        do {
            val runs = import.foundRuns().let { it.runs + it.late }
            assertTrue(runs.sumOf { it.track.size } <= 100_000)
            taken += runs.map { it.session.id }
        } while (import.markHandled(runs.map { it.session.id }))
        assertEquals(all, taken)
    }

    @Test
    fun `without time left the rest waits, and asks for no other pass unless something was saved`() {
        connect()
        save(session("a"))
        hasTime = false
        assertEquals(FoundRuns(), import.foundRuns())
        assertFalse(import.markHandled(emptyList()))
        assertNull(states.state.lastPass)
    }

    // Other activities

    @Test
    fun `an activity has its time without pauses, its totals and heart rate`() {
        connect()
        val end = NOON - HOUR
        val pause = Span(end - Duration.ofMinutes(10), end)
        save(session("a", type = ExerciseSessionRecord.EXERCISE_TYPE_BIKING, pauses = listOf(pause)), 12_000.0)
        source.beats["a"] = 130
        source.climbs["a"] = 90.0
        val activity = import.foundActivities().single()
        assertEquals("cycle", activity.type)
        assertEquals(1200.0, activity.durationS, 0.0)
        assertEquals(12_000.0, activity.distanceM!!, 0.0)
        assertEquals(130.0, activity.avgHr!!, 0.0)
        assertEquals(130.0, activity.maxHr!!, 0.0)
        assertEquals(90.0, activity.ascentM!!, 0.0)
    }

    @Test
    fun `an activity without data has none and doesn't wait`() {
        connect()
        save(session("a", type = ExerciseSessionRecord.EXERCISE_TYPE_YOGA), metres = null)
        val activity = import.foundActivities().single()
        assertEquals(HealthActivity(activity.session, "yoga", 1800.0, null, null, null, null), activity)
        import.markHandled(listOf("a"))
        now += Duration.ofDays(20)
        assertEquals(emptyList<HealthActivity>(), import.foundActivities())
    }

    @Test
    fun `an activity that can't be read is left for later, and a day after it comes without`() {
        connect()
        save(session("a", type = ExerciseSessionRecord.EXERCISE_TYPE_BIKING))
        source.broken["a"] = IOException("no")
        assertEquals(emptyList<HealthActivity>(), import.foundActivities())
        now += DAY
        assertNull(import.foundActivities().single().distanceM)
    }

    // Deleted runs

    @Test
    fun `deletions of all pages are given until they are confirmed`() {
        connect()
        source.pages["new1"] = DeletionPage(listOf("a"), "p2", true)
        source.pages["p2"] = DeletionPage(listOf("b"), "p3", false)
        source.pages["p3"] = DeletionPage(emptyList(), "p4", false)
        val deleted = Deleted(listOf("a", "b"), "p3")
        assertEquals(deleted, import.deletedRuns())
        assertEquals(deleted, import.deletedRuns())
        import.confirmDeleted("p3")
        assertEquals(Deleted(emptyList(), "p4"), import.deletedRuns())
    }

    @Test
    fun `without a token, or with an expired one, a new one starts and nothing counts as deleted`() {
        connect()
        // The fake knows no page of it
        assertEquals(Deleted(emptyList(), "new2"), import.deletedRuns())
        states.state = states.state.copy(token = null)
        assertEquals(Deleted(emptyList(), "new3"), import.deletedRuns())
        import.confirmDeleted("new3")
        assertEquals("new3", states.state.token)
    }

    @Test
    fun `only the last anchor it gave can be confirmed`() {
        connect()
        source.pages["new1"] = DeletionPage(listOf("a"), "p2", false)
        assertThrows(UnknownAnchor::class.java) { import.confirmDeleted("p2") }
        import.deletedRuns()
        import.disconnect()
        assertThrows(UnknownAnchor::class.java) { import.confirmDeleted("p2") }
        assertNull(states.state.token)
    }

    // Past runs

    private val midnight = TODAY.atStartOfDay(BERLIN).toInstant()

    private fun page(before: Instant, excluding: Set<String> = emptySet(), limit: Int = 10) =
        import.pastRuns(before, excluding, limit).map { it.session.id }

    // As the app: every page acknowledged before the next
    private fun takeInPast(): List<String> {
        var before = import.pastCount().before
        val taken = mutableListOf<String>()
        while (true) {
            val runs = import.pastRuns(before, emptySet(), 2)
            if (runs.isEmpty()) return taken
            before = runs.last().session.span.end
            taken += runs.map { it.session.id }
            import.markHandled(runs.map { it.session.id })
        }
    }

    @Test
    fun `asks for the history once, and notes the wish whatever the answer`() {
        connect()
        assertFalse(import.status().past)
        assertEquals(setOf(HealthGrant.HISTORY), import.wantPast())
        assertTrue(import.status().past)
        source.allowed = NEEDED + HealthGrant.HISTORY
        assertEquals(emptySet<HealthGrant>(), import.wantPast())
    }

    @Test
    fun `says whether Health Connect has the permission for the history, once it is there`() {
        assertTrue(import.status().offersHistory)
        connect()
        assertTrue(import.status().offersHistory)
        source.offersHistory = false
        assertFalse(import.status().offersHistory)
        source.offersHistory = true
        source.phone = PhoneHealth.UPDATE
        assertFalse(import.status().offersHistory)
    }

    @Test
    fun `asks nothing where Android has no such permission`() {
        connect()
        source.offersHistory = false
        assertEquals(emptySet<HealthGrant>(), import.wantPast())
        assertTrue(import.status().past)
    }

    @Test
    fun `past runs need a connection, and a new one starts without the wish`() {
        assertThrows(NotConnected::class.java) { import.wantPast() }
        assertThrows(NotConnected::class.java) { import.pastCount() }
        assertThrows(NotConnected::class.java) { import.pastRuns(NOON, emptySet(), 10) }
        connect()
        import.wantPast()
        import.disconnect()
        assertFalse(import.status().past)
        connect()
        assertFalse(import.status().past)
    }

    @Test
    fun `a run is a new or a past one by whether it ended before the first day`() {
        source.allowed = NEEDED + HealthGrant.HISTORY
        connect()
        save(session("over midnight", end = midnight + Duration.ofMinutes(1)))
        save(session("at midnight", end = midnight))
        save(session("just before", end = midnight - Duration.ofMillis(1)))
        save(session("day before", end = midnight - HOUR))
        assertEquals(PastCount(2, midnight - Duration.ofSeconds(1)), import.pastCount())
        assertEquals(listOf("just before", "day before"), takeInPast())
        assertEquals(listOf("at midnight", "over midnight"), takeIn())
        assertEquals(0, import.pastCount().total)
        assertEquals(emptyList<String>(), found())
    }

    @Test
    fun `without the history only the last 30 days come, with it all of them`() {
        connect()
        save(session("30 days", end = midnight - Duration.ofDays(30)))
        save(session("31 days", end = midnight - Duration.ofDays(31)))
        save(session("10 years", end = midnight - Duration.ofDays(3650)))
        assertEquals(1, import.pastCount().total)
        assertEquals(listOf("30 days"), takeInPast())
        source.allowed = NEEDED + HealthGrant.HISTORY
        assertEquals(listOf("31 days", "10 years"), takeInPast())
    }

    @Test
    fun `only running counts as a past run, and only a session that makes sense`() {
        connect()
        val end = midnight - HOUR
        save(session("ride", end = end, type = ExerciseSessionRecord.EXERCISE_TYPE_BIKING))
        save(session("no time", end = end, length = Duration.ZERO))
        save(session("8 days", end = end, length = Duration.ofDays(8)))
        assertEquals(0, import.pastCount().total)
        assertEquals(emptyList<String>(), page(end))
    }

    @Test
    fun `a page has the newest first, from the second of the last one on, without the excluded`() {
        connect()
        val end = midnight - HOUR
        for (i in 0L..4L) save(session("$i", end = end - Duration.ofMinutes(40 * i)))
        save(session("same second", end = end + Duration.ofMillis(300)))
        assertEquals(listOf("same second", "0", "1"), page(end, limit = 3))
        assertEquals(listOf("2", "3", "4"), page(end - Duration.ofMinutes(40), setOf("1"), limit = 3))
    }

    @Test
    fun `the pages read the list once, and a new count reads it again`() {
        connect()
        for (i in 1L..5L) save(session("$i", end = midnight - Duration.ofHours(i)))
        source.lists = 0
        assertEquals(listOf("1", "2", "3", "4", "5"), takeInPast())
        assertEquals(1, source.lists)
        save(session("late", end = midnight - Duration.ofHours(9)))
        assertEquals(1, import.pastCount().total)
        assertEquals(2, source.lists)
    }

    @Test
    fun `goes on from the middle after the app was ended`() {
        connect()
        for (i in 1L..3L) save(session("$i", end = midnight - Duration.ofHours(i)))
        val before = import.pastCount().before
        assertEquals(listOf("1"), page(before, limit = 1))
        import.markHandled(listOf("1"))
        val restarted = HealthImport(source, states, HealthPass(), now, BERLIN)
        val rest = restarted.pastRuns(midnight - HOUR, setOf("1"), 10)
        assertEquals(listOf("2", "3"), rest.map { it.session.id })
    }

    @Test
    fun `an acknowledged past run never comes back, also after connecting again`() {
        connect()
        save(session("a", end = midnight - HOUR))
        assertEquals(listOf("a"), takeInPast())
        assertEquals(0, import.pastCount().total)
        import.disconnect()
        now += DAY
        connect()
        assertEquals(0, import.pastCount().total)
    }

    @Test
    fun `a past run saved while the runner disconnects is acknowledged all the same, but not after a reset`() {
        connect()
        save(session("a", end = midnight - HOUR))
        page(midnight)
        import.disconnect()
        import.markHandled(listOf("a"))
        assertEquals(setOf("a"), states.state.handled)
        connect()
        save(session("b", end = midnight - HOUR))
        page(midnight)
        import.reset()
        import.markHandled(listOf("b"))
        assertEquals(emptySet<String>(), states.state.handled)
    }

    @Test
    fun `acknowledging past runs moves nothing of the pass for new runs`() {
        connect()
        save(session("past", end = midnight - HOUR))
        for (i in 0L..50L) save(session("new$i", end = NOON - Duration.ofMinutes(i)))
        import.foundRuns()
        import.foundActivities()
        page(midnight)
        assertFalse(import.markHandled(listOf("past")))
        assertNull(states.state.lastPass)
        assertEquals(emptyMap<String, OpenSession>(), states.state.open)
        assertEquals(emptyMap<String, GivenRun>(), states.state.recent)
    }

    @Test
    fun `a past run without its data comes without, but an error about all ends the page`() {
        connect()
        save(session("no distance", end = midnight - HOUR), metres = null)
        save(session("broken", end = midnight - HOUR - HOUR))
        source.broken["broken"] = IOException("no")
        assertEquals(listOf(0.0, 0.0), import.pastRuns(midnight, emptySet(), 10).map { it.distanceM })
        source.broken["broken"] = SecurityException()
        assertThrows(SecurityException::class.java) { page(midnight) }
    }

    @Test
    fun `without time left a page is shorter, but never empty while runs remain`() {
        connect()
        for (i in 1L..3L) save(session("$i", end = midnight - Duration.ofHours(i)))
        hasTime = false
        assertEquals(listOf("1"), page(midnight))
    }

    @Test
    fun `a page of very long past runs has fewer`() {
        connect()
        // Of 18,000 points each
        for (i in 1..8) {
            val type = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL
            save(session("$i", midnight - Duration.ofDays(2L * i), Duration.ofHours(25), type))
            source.beats["$i"] = 130
        }
        val taken = mutableListOf<String>()
        while (true) {
            val runs = import.pastRuns(midnight, taken.toSet(), 10).ifEmpty { break }
            assertTrue(runs.sumOf { it.track.size } <= 100_000)
            taken += runs.map { it.session.id }
        }
        assertEquals((1..8).map { "$it" }, taken)
    }

    @Test
    fun `when Android gives no more, the page ends before that past run, which comes without data a day later`() {
        connect()
        save(session("a", end = midnight - HOUR))
        save(session("b", end = midnight - HOUR - HOUR))
        save(session("c", end = midnight - DAY))
        for (error in ranOut) {
            source.broken["b"] = error
            assertEquals(listOf("a"), import.pastRuns(midnight, emptySet(), 10).map { it.session.id })
            fun rest() = import.pastRuns(midnight, setOf("a"), 10)
            assertEquals(error, assertThrows(Exception::class.java) { rest() })
            now += DAY.minusSeconds(1)
            assertThrows(Exception::class.java) { rest() }
            now += Duration.ofSeconds(1)
            assertEquals(listOf("b", "c"), rest().map { it.session.id })
            import.markHandled(listOf("b"))
            assertEquals(emptyMap<String, Instant>(), states.state.failed)
            import.forget(listOf("b"))
        }
    }

    @Test
    fun `a past run deleted between the pages doesn't come in`() {
        connect()
        save(session("a", end = midnight - HOUR))
        import.pastCount()
        source.pages["new1"] = DeletionPage(listOf("a"), "next", false)
        import.deletedRuns()
        assertEquals(emptyList<String>(), page(midnight))
    }

    // The answer of Android may never come, when it ended the screen meanwhile
    @Test
    fun `disconnecting and a reset end the question, so that the permissions are given back`() {
        source.revokesAtOnce = false
        for (end in listOf<HealthImport.() -> Unit>({ disconnect() }, { reset() })) {
            source.isRevoked = false
            pass.isRevoking = false
            connect()
            import.missing()
            import.end()
            import.leave()
            assertTrue(source.isRevoked)
        }
    }

    // Reading while the app is closed

    @Test
    fun `asks for the background only when connected and where Android has it`() {
        assertThrows(NotConnected::class.java) { import.missingForBackground() }
        connect()
        assertEquals(setOf(HealthGrant.BACKGROUND), import.missingForBackground())
        source.allowed = NEEDED + HealthGrant.BACKGROUND
        assertEquals(emptySet<HealthGrant>(), import.missingForBackground())
        source.allowed = NEEDED
        source.offersBackground = false
        assertEquals(emptySet<HealthGrant>(), import.missingForBackground())
    }

    @Test
    fun `says whether it may read while the app is closed`() {
        assertEquals(BackgroundReading.ASK, import.status().background)
        connect()
        source.allowed = NEEDED + HealthGrant.BACKGROUND
        assertEquals(BackgroundReading.ON, import.status().background)
        source.offersBackground = false
        assertEquals(BackgroundReading.UNAVAILABLE, import.status().background)
        source.phone = PhoneHealth.INSTALL
        assertEquals(BackgroundReading.UNAVAILABLE, import.status().background)
    }
}
