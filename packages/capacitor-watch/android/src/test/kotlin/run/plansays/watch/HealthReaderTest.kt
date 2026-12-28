package run.plansays.watch

import android.content.ContextWrapper
import android.os.RemoteException
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.SpeedRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.response.ReadRecordResponse
import androidx.health.connect.client.response.ReadRecordsResponse
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Length
import java.io.IOException
import java.lang.reflect.Proxy
import java.time.Duration
import java.time.Instant
import java.util.concurrent.TimeoutException
import kotlin.reflect.KClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private val START: Instant = Instant.parse("2026-12-28T17:00:00Z")
private val END: Instant = START + Duration.ofMinutes(30)
private val SESSION =
    HealthSession("a", Span(START, END), null, ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, "com.example.watch", emptyList(), emptyList())

class HealthReaderTest {
    private val requests = mutableListOf<ReadRecordsRequest<*>>()

    // The records of each page, of those asked for, in as many pages as there are tokens
    private var records = emptyList<Record>()
    private val nextPages = ArrayDeque<String>()
    private val client = Proxy.newProxyInstance(
        javaClass.classLoader,
        arrayOf(HealthConnectClient::class.java),
    ) { _, method, args ->
        if (method.name == "getChanges") throw IllegalArgumentException("startTime must be before endTime.")
        if (method.name == "readRecord") {
            idsRead += args[1] as String
            return@newProxyInstance ReadRecordResponse::class.java.constructors.single()
                .newInstance(records.single { it.metadata.id == args[1] })
        }
        check(method.name == "readRecords")
        val request = args[0] as ReadRecordsRequest<*>
        requests += request
        val times = request.timeRangeFilter
        if (refused.any { (type, time) -> type == request.recordType && time in times }) {
            throw IllegalArgumentException("startTime must be before endTime.")
        }
        ReadRecordsResponse::class.java.constructors.first { it.parameterCount == 2 }
            .newInstance(
                records.filter(request.recordType::isInstance)
                    .filter { it !is ExerciseSessionRecord || it.startTime in times },
                nextPages.removeFirstOrNull(),
            )
    } as HealthConnectClient

    // When the records begin that the library can't make
    private val refused = mutableListOf<Pair<KClass<out Record>, Instant>>()
    private val idsRead = mutableListOf<String>()
    private var platform: PlatformHealth? = null
    private val reader = HealthReader(ContextWrapper(null), Turn(), { platform }) { client }

    private operator fun TimeRangeFilter.contains(time: Instant) =
        time >= startTime && endTime?.let { time < it } != false

    @Test
    fun `reads a session's data only from its own app, from an hour before it`() {
        reader.data(SESSION, HealthGrant.entries.toSet())
        assertEquals(
            setOf(DistanceRecord::class, SpeedRecord::class, HeartRateRecord::class, ElevationGainedRecord::class),
            requests.map { it.recordType }.toSet(),
        )
        for (request in requests) {
            assertEquals(setOf(DataOrigin("com.example.watch")), request.dataOriginFilter)
            assertEquals(START - Duration.ofHours(1), request.timeRangeFilter.startTime)
            assertEquals(END, request.timeRangeFilter.endTime)
        }
    }

    @Test
    fun `asks for nothing that isn't granted`() {
        reader.data(SESSION, setOf(HealthGrant.RUNS, HealthGrant.HEART_RATE))
        assertEquals(listOf(HeartRateRecord::class), requests.map { it.recordType })
        requests.clear()
        reader.data(SESSION, setOf(HealthGrant.RUNS))
        assertEquals(emptyList<ReadRecordsRequest<*>>(), requests)
    }

    @Test
    fun `reads every page of the sessions of all apps`() {
        nextPages += listOf("2", "3", "")
        reader.sessions(START)
        assertEquals(listOf(null, "2", "3"), requests.map { it.pageToken })
        assertEquals(listOf(emptySet<DataOrigin>()), requests.map { it.dataOriginFilter }.distinct())
    }

    @Test
    fun `gives up only the kind of data that is too much`() {
        val samples = List(50_000) { HeartRateRecord.Sample(START, 140) }
        records = listOf<Record>(
            DistanceRecord(START, null, END, null, Length.meters(5000.0), Metadata.manualEntry()),
            HeartRateRecord(START, null, END, null, samples, Metadata.manualEntry()),
        )
        val granted = setOf(HealthGrant.DISTANCE, HealthGrant.HEART_RATE)
        // The first is of the distance. Then those of a day with one beat each second
        nextPages += listOf("", "2", "")
        assertEquals(100_000, reader.data(SESSION, granted).heart.size)
        requests.clear()
        nextPages += listOf("") + List(1000) { "more" }
        val data = reader.data(SESSION, granted)
        assertEquals(listOf(5000.0), data.distance.map { it.metres })
        assertEquals(emptyList<HeartBeat>(), data.heart)
        assertTrue(requests.size < 10)
    }

    private fun saved(id: String, minute: Long): ExerciseSessionRecord {
        val start = START + Duration.ofMinutes(minute)
        return ExerciseSessionRecord(
            start, null, start + Duration.ofSeconds(30), null, Metadata.manualEntryWithId(id),
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
        )
    }

    // The sessions at those minutes, and ones without a length that the library refuses
    private fun phoneWith(sessions: List<ExerciseSessionRecord>, vararg empty: Long) {
        records = sessions
        val starts = empty.map { START + Duration.ofMinutes(it) }
        refused += starts.map { ExerciseSessionRecord::class to it }
        platform = FakePlatform(
            (sessions.map { SessionTime(it.metadata.id, Span(it.startTime, it.endTime)) } +
                starts.mapIndexed { i, start -> SessionTime("empty$i", Span(start, start)) }).shuffled(),
        )
    }

    @Test
    fun `reads every session but those without a length`() {
        phoneWith((0L..9L).map { saved("$it", it * 10) }, 5, 45, 46, 47, 200)
        assertEquals((0..9).map { "$it" }.toSet(), reader.sessions(START).map { it.id }.toSet())
        assertEquals(10, reader.sessions(START).size)
        // Once for all, then only between the empty ones
        requests.clear()
        reader.sessions(START)
        assertEquals(4, requests.size)
    }

    @Test
    fun `reads a session that began with an empty one`() {
        phoneWith(listOf(saved("a", 0), saved("b", 10), saved("c", 20)), 10)
        assertEquals(setOf("a", "b", "c"), reader.sessions(START).map { it.id }.toSet())
        assertEquals(listOf("b"), idsRead)
    }

    @Test
    fun `reads nothing more when there are only empty sessions`() {
        phoneWith(emptyList(), 10)
        assertEquals(emptyList<HealthSession>(), reader.sessions(START))
    }

    @Test
    fun `asks the platform only when the library fails`() {
        records = listOf(saved("a", 0))
        assertEquals(listOf("a"), reader.sessions(START).map { it.id })
        assertEquals(1, requests.size)
    }

    @Test
    fun `fails where only the library can be asked`() {
        phoneWith(listOf(saved("a", 0)), 10)
        platform = null
        assertThrows(IllegalArgumentException::class.java) { reader.sessions(START) }
        assertThrows(IllegalArgumentException::class.java) { reader.deletions("t") }
    }

    @Test
    fun `keeps the distance and climbs beside a piece without a length`() {
        refused += listOf(DistanceRecord::class to START, ElevationGainedRecord::class to START)
        val pieces = listOf(DistancePiece(Span(START, START), 1.0), DistancePiece(Span(START, END), 5000.0))
        val asked = mutableListOf<Span>()
        platform = FakePlatform(pieces = { times ->
            asked += times
            sequenceOf(pieces.take(1), pieces.drop(1))
        })
        val data = reader.data(SESSION, HealthGrant.entries.toSet())
        assertEquals(pieces, data.distance)
        assertEquals(pieces, data.climbs)
        assertEquals(listOf(Span(START - Duration.ofHours(1), END)), asked.distinct())
    }

    @Test
    fun `gives up a kind that is too much also when the platform reads it`() {
        refused += DistanceRecord::class to START
        val page = List(50_000) { DistancePiece(Span(START, END), 1.0) }
        var pages = 0
        platform = FakePlatform(pieces = { generateSequence { page.also { pages++ } } })
        assertEquals(emptyList<DistancePiece>(), reader.data(SESSION, setOf(HealthGrant.DISTANCE)).distance)
        assertTrue(pages < 10)
    }

    @Test
    fun `finds what was deleted beside a new session without a length`() {
        val page = DeletionPage(listOf("a"), "next", hasMore = true)
        platform = FakePlatform(deletions = page)
        assertEquals(page, reader.deletions("t"))
    }

    @Test
    fun `tells an error about all runs from one about a single run`() {
        val quota = IllegalStateException("android.health.connect.HealthConnectException: API call quota exceeded")
        for (e in listOf(SecurityException(), TimeoutException(), RemoteException(), quota)) assertTrue(isAboutAll(e))
        for (e in listOf(IOException(), IllegalArgumentException(), IllegalStateException())) assertFalse(isAboutAll(e))
    }
}

private class FakePlatform(
    private val times: List<SessionTime> = emptyList(),
    private val deletions: DeletionPage? = null,
    private val pieces: (Span) -> Sequence<List<DistancePiece>> = { emptySequence() },
) : PlatformHealth {
    override fun sessionTimes(from: Instant) = times

    override fun distance(times: Span, packageName: String) = pieces(times)

    override fun climbs(times: Span, packageName: String) = pieces(times)

    override fun deletions(token: String) = deletions!!
}
