package run.plansays.watch

import android.content.Context
import android.os.Build
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseLap
import androidx.health.connect.client.records.ExerciseSegment
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.units.meters
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.temporal.ChronoUnit
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private val UTC = ZoneOffset.UTC
private const val HEALTH = "android.permission.health."

// With the phone's own Health Connect. On Android 13 and older only without one
@RunWith(AndroidJUnit4::class)
class HealthConnectTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app: Context = instrumentation.targetContext
    private val events = mutableListOf<String>()
    private val runImport = object : RunImportPlugin() {
        override fun getContext(): Context = app
        override fun notifyListeners(eventName: String, data: JSObject) {
            events += eventName
        }
    }
    private val connection = object : HealthConnectPlugin() {
        override fun getContext(): Context = app
    }
    private val hasHealthConnect = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE

    // An hour ago: after the start of today, but for the first two hours of a day
    private val start: Instant = Instant.now().truncatedTo(ChronoUnit.SECONDS).minusSeconds(3600)

    private fun at(s: Long) = start.plusSeconds(s)

    private fun run(options: String = "{}", method: RunImportPlugin.(TestCall) -> Unit) =
        TestCall(JSObject(options)).also { runImport.method(it) }

    private fun health(options: String = "{}", method: HealthConnectPlugin.(TestCall) -> Unit) =
        TestCall(JSObject(options)).also { connection.method(it) }

    private fun TestCall.json(): JSObject {
        assertEquals(message, "resolved", outcome())
        return answer!!
    }

    private fun <T> ask(question: suspend HealthConnectClient.() -> T): T {
        val client = HealthConnectClient.getOrCreate(app)
        return Turn().wait { client.question() }
    }

    private fun write(vararg records: Record): List<String> =
        ask { insertRecords(records.toList()).recordIdsList }

    private fun writeSession(
        type: Int = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
        daysAgo: Long = 0,
        laps: List<ExerciseLap> = emptyList(),
        pauses: List<ExerciseSegment> = emptyList(),
    ): String = write(
        ExerciseSessionRecord(
            at(-daysAgo * 86_400), UTC, at(600 - daysAgo * 86_400), UTC, Metadata.manualEntry(), type,
            title = null, notes = null, segments = pauses, laps = laps,
        ),
    ).single()

    private fun writeData() {
        val minutes = (0L..9L).map { i ->
            DistanceRecord(at(i * 60), UTC, at(i * 60 + 60), UTC, 200.meters, Metadata.manualEntry())
        }
        val beats = (0L..595L step 5).map { HeartRateRecord.Sample(at(it), if (it < 300) 140 else 160) }
        write(
            HeartRateRecord(at(0), UTC, at(600), UTC, beats, Metadata.manualEntry()),
            ElevationGainedRecord(at(0), UTC, at(600), UTC, 25.meters, Metadata.manualEntry()),
            *minutes.toTypedArray(),
        )
    }

    private fun JSObject.runs(name: String = "runs"): List<JSONObject> =
        getJSONArray(name).let { list -> List(list.length(), list::getJSONObject) }

    @Before
    fun prepare() {
        app.getSharedPreferences("plansays.health", Context.MODE_PRIVATE).edit().clear().commit()
        if (!hasHealthConnect) return
        val kinds = listOf("EXERCISE", "DISTANCE", "HEART_RATE", "SPEED", "ELEVATION_GAINED")
        for (kind in kinds) for (way in listOf("READ", "WRITE")) {
            instrumentation.uiAutomation.grantRuntimePermission(app.packageName, "$HEALTH${way}_$kind")
        }
        // Without it Android would have to ask, which it can't without a screen
        instrumentation.uiAutomation.grantRuntimePermission(app.packageName, "${HEALTH}READ_HEALTH_DATA_HISTORY")
        instrumentation.uiAutomation.grantRuntimePermission(app.packageName, "${HEALTH}READ_HEALTH_DATA_IN_BACKGROUND")
    }

    @After
    fun empty() {
        app.getSharedPreferences("plansays.health", Context.MODE_PRIVATE).edit().clear().commit()
        if (!hasHealthConnect) return
        val times = TimeRangeFilter.after(start.minusSeconds(500 * 86_400L))
        ask {
            deleteRecords(ExerciseSessionRecord::class, times)
            deleteRecords(DistanceRecord::class, times)
            deleteRecords(HeartRateRecord::class, times)
            deleteRecords(ElevationGainedRecord::class, times)
        }
    }

    // The run began today, or the first day would leave it out
    private fun connectForRun() {
        assertTrue(health { connect(it) }.json().getBoolean("connected"))
        HealthStore(app).change { it.copy(since = LocalDate.now().minusDays(1)) }
    }

    @Test
    fun asksToInstallHealthConnectOnAnOlderPhoneWithoutIt() {
        assumeTrue(!hasHealthConnect)
        val status = health { status(it) }.json()
        assertEquals("""{"phone":"install","connected":false,"granted":[],"waiting":0,"past":false,"offersHistory":false,"background":"unavailable"}""", status.toString())
        assertEquals(status.toString(), health { connect(it) }.json().toString())
        assertEquals(
            """{"available":false,"asked":false,"historyAsked":false}""",
            run { status(it) }.json().toString(),
        )
        assertEquals("""{"runs":[],"failed":0,"unreadable":[],"late":[]}""", run { foundRuns(it) }.json().toString())
        assertEquals("failed", run { deletedRuns(it) }.outcome())
        assertEquals("resolved", run { reset(it) }.outcome())
    }

    @Test
    fun connectsWhenEverythingIsAllowed() {
        assumeTrue(hasHealthConnect)
        val status = health { connect(it) }.json()
        assertEquals(
            """{"phone":"ready","connected":true,"granted":["runs","distance","heartRate","speed","elevation","background","history"],""" +
                """"since":"${LocalDate.now()}","waiting":0,"past":false,"offersHistory":true,"background":"on"}""",
            status.toString(),
        )
        assertEquals(
            """{"available":true,"asked":true,"historyAsked":true}""",
            run { requestHistoryAuthorization(it) }.json().toString(),
        )
    }

    @Test
    fun givesARunWithItsDistanceHeartRateLapsAndPause() {
        assumeTrue(hasHealthConnect)
        connectForRun()
        val id = writeSession(
            laps = listOf(ExerciseLap(at(0), at(300), 1000.meters), ExerciseLap(at(300), at(600), 1000.meters)),
            pauses = listOf(ExerciseSegment(at(540), at(600), ExerciseSegment.EXERCISE_SEGMENT_TYPE_PAUSE)),
        )
        writeData()
        val found = run { foundRuns(it) }.json()
        assertEquals(0, found.getInt("failed"))
        val run = found.runs().single()
        assertEquals(id, run.getString("workoutId"))
        assertEquals(at(0), Instant.parse(run.getString("start")))
        assertEquals(at(600), Instant.parse(run.getString("end")))
        assertEquals(at(600).atOffset(UTC).toLocalDate().toString(), run.getString("date"))
        assertFalse(run.getBoolean("indoor"))
        assertEquals(2000.0, run.getDouble("distanceM"), 0.0)
        assertEquals(540.0, run.getDouble("movingS"), 0.0)
        assertEquals(600.0, run.getDouble("elapsedS"), 0.0)
        assertEquals(25.0, run.getDouble("ascentM"), 0.0)
        assertEquals("""{"durationS":300,"distanceM":1000}""", run.getJSONArray("steps").getJSONObject(0).toString())
        assertEquals("""{"durationS":240,"distanceM":1000}""", run.getJSONArray("steps").getJSONObject(1).toString())
        val track = run.getJSONArray("track")
        assertEquals(108, track.length())
        assertEquals("""{"t":295,"d":983.3,"hr":140}""", track.getJSONObject(58).toString())
        assertEquals(app.packageName, run.getJSONObject("source").getString("bundleId"))
        assertTrue(run.getJSONObject("source").getString("name").isNotBlank())
        assertFalse(run.has("avgHr"))

        run("""{"workoutIds":["$id"]}""") { markHandled(it) }.json()
        assertEquals(0, run { foundRuns(it) }.json().runs().size)
    }

    @Test
    fun holdsARunWithoutDistanceAndFillsInWhatComesLate() {
        assumeTrue(hasHealthConnect)
        connectForRun()
        val id = writeSession()
        assertEquals(0, run { foundRuns(it) }.json().runs().size)
        assertEquals(1, health { status(it) }.json().getInt("waiting"))
        HealthStore(app).change { state -> state.copy(held = state.held.mapValues { it.value.minusSeconds(3600) }) }
        assertEquals(id, run { foundRuns(it) }.json().runs().single().getString("workoutId"))
        run("""{"workoutIds":["$id"]}""") { markHandled(it) }.json()
        writeData()
        val late = run { foundRuns(it) }.json().runs("late").single()
        assertEquals(id, late.getString("workoutId"))
        assertEquals(2000.0, late.getDouble("distanceM"), 0.0)
    }

    @Test
    fun readsPastWorkoutsWithoutALength() {
        assumeTrue(hasHealthConnect)
        connectForRun()
        listOf(-60L, 300L, 700L).forEach { EmptyRecords.session(app, at(it)) }
        val id = writeSession()
        writeData()
        val run = run { foundRuns(it) }.json().runs().single()
        assertEquals(id, run.getString("workoutId"))
        assertEquals(2000.0, run.getDouble("distanceM"), 0.0)
        // One that began with the run
        EmptyRecords.session(app, at(0))
        assertEquals(id, run { foundRuns(it) }.json().runs().single().getString("workoutId"))
        assertEquals(0, run { foundActivities(it) }.json().runs("activities").size)
        ask { deleteRecords(ExerciseSessionRecord::class, listOf(id), emptyList()) }
        val deleted = run { deletedRuns(it) }.json().getJSONArray("workoutIds")
        assertEquals(JSONArray(listOf(id)).toString(), deleted.toString())
    }

    @Test
    fun keepsTheDistanceAndClimbBesideOnesWithoutALength() {
        assumeTrue(hasHealthConnect)
        connectForRun()
        writeSession()
        writeData()
        EmptyRecords.distanceAndClimb(app, at(60))
        val found = run { foundRuns(it) }.json()
        assertEquals(0, found.getInt("failed"))
        assertEquals(2000.0, found.runs().single().getDouble("distanceM"), 0.0)
        assertEquals(25.0, found.runs().single().getDouble("ascentM"), 0.0)
        assertEquals(120, found.runs().single().getJSONArray("track").length())
    }

    @Test
    fun givesOtherActivitiesApart() {
        assumeTrue(hasHealthConnect)
        connectForRun()
        val id = writeSession(ExerciseSessionRecord.EXERCISE_TYPE_BIKING)
        writeData()
        assertEquals(0, run { foundRuns(it) }.json().runs().size)
        val activity = run { foundActivities(it) }.json().runs("activities").single()
        assertEquals(id, activity.getString("workoutId"))
        assertEquals("cycle", activity.getString("type"))
        assertEquals(600.0, activity.getDouble("durationS"), 0.0)
        assertEquals(2000.0, activity.getDouble("distanceM"), 0.0)
        assertEquals(150.0, activity.getDouble("avgHr"), 0.0)
        assertEquals(160.0, activity.getDouble("maxHr"), 0.0)
    }

    @Test
    fun tellsOfADeletedRunUntilThatIsConfirmed() {
        assumeTrue(hasHealthConnect)
        connectForRun()
        val id = writeSession()
        ask { deleteRecords(ExerciseSessionRecord::class, listOf(id), emptyList()) }
        fun deleted() = run { deletedRuns(it) }.json()
        assertEquals(JSONArray(listOf(id)).toString(), deleted().getJSONArray("workoutIds").toString())
        val anchor = deleted().getString("anchor")
        assertEquals("failed", run("""{"anchor":"other"}""") { confirmDeleted(it) }.outcome())
        run(JSONObject().put("anchor", anchor).toString()) { confirmDeleted(it) }.json()
        assertEquals(0, deleted().getJSONArray("workoutIds").length())
    }

    @Test
    fun givesPastRunsPageByPageUntilTheyAreAcknowledged() {
        assumeTrue(hasHealthConnect)
        val ids = listOf(400L, 40L, 3L).map { writeSession(daysAgo = it) }.reversed()
        for (day in listOf(100L, 20L)) EmptyRecords.session(app, at(-day * 86_400))
        assertEquals("failed", run { historyCount(it) }.outcome())
        connectForRun()
        assertTrue(health { addPastRuns(it) }.json().getBoolean("past"))
        val count = run { historyCount(it) }.json()
        assertEquals(3, count.getInt("total"))
        fun page(before: String, limit: Int, excluding: String = "[]") =
            run("""{"before":"$before","excluding":$excluding,"limit":$limit}""") { historyRuns(it) }.json().runs()
        val first = page(count.getString("before")!!, 2)
        assertEquals(ids.take(2), first.map { it.getString("workoutId") })
        assertEquals(600.0, first[0].getDouble("movingS"), 0.0)
        run(JSONObject().put("workoutIds", JSONArray(ids.take(2))).toString()) { markHandled(it) }.json()
        assertEquals(1, run { historyCount(it) }.json().getInt("total"))
        val end = first[1].getString("end")
        assertEquals(ids.drop(2), page(end, 10).map { it.getString("workoutId") })
        assertEquals(0, page(end, 10, """["${ids[2]}"]""").size)
        assertEquals(0, run { foundRuns(it) }.json().runs().size)
    }

    @Test
    fun allowsTheBackgroundOnlyWithAConnection() {
        assertEquals("failed", health { allowBackground(it) }.outcome())
        assumeTrue(hasHealthConnect)
        connectForRun()
        assertEquals("on", health { allowBackground(it) }.json().getString("background"))
    }

    @Test
    fun findsNewRunsForTheBackgroundCheck() {
        assumeTrue(hasHealthConnect)
        connectForRun()
        val id = writeSession()
        EmptyRecords.session(app, at(300))
        val now = ZonedDateTime.now()
        val before = HealthStore(app).read()
        fun ask() = healthRunList(HealthReader(app, Turn()), before, Turn(), now)!!
            .ask(now.toLocalDate().minusDays(1), now.toLocalDate()) { runs -> runs.map { it.id }.toSet() }
        // It waits for its distance
        assertEquals(Answer.Runs(emptyList()), ask())
        writeData()
        val run = (ask() as Answer.Runs).runs.single()
        assertEquals(id, run.id)
        assertEquals(Span(at(0), at(600)), run.span)
        assertEquals(2000.0, run.distanceM, 0.0)
        assertEquals(before, HealthStore(app).read())
    }

    @Test
    fun addsNoPastRunsWithoutAConnection() {
        assertEquals("failed", health { addPastRuns(it) }.outcome())
        assertFalse(health { status(it) }.json().getBoolean("past"))
    }

    @Test
    fun refusesAPageThatMakesNoSense() {
        for (options in listOf(
            "{}",
            """{"before":"never","excluding":[],"limit":10}""",
            """{"before":"2026-12-28T00:00:00Z","excluding":[],"limit":0}""",
            """{"before":"2026-12-28T00:00:00Z","excluding":[1],"limit":10}""",
        )) assertEquals("failed", run(options) { historyRuns(it) }.outcome())
    }

    @Test
    fun disconnectingAndAResetEndIt() {
        assumeTrue(hasHealthConnect)
        connectForRun()
        assertFalse(health { disconnect(it) }.json().getBoolean("connected"))
        assertFalse(run { status(it) }.json().getBoolean("asked"))
        connectForRun()
        run { reset(it) }.json()
        // The permissions are given back when the runner leaves the app
        assertEquals(HealthState(mustRevoke = true), HealthStore(app).read())
    }

    @Test
    fun answersWhatOnlyAnIPhoneHas() {
        assertEquals("""{"efforts":[]}""", run("""{"workoutIds":["a"]}""") { efforts(it) }.json().toString())
        assertEquals("{}", run { birthDate(it) }.json().toString())
        for (method in listOf(RunImportPlugin::setEnabled, RunImportPlugin::notify, RunImportPlugin::finished)) {
            assertEquals("resolved", run { method(this, it) }.outcome())
        }
    }

    @Test
    fun answersAlsoWhenTheLibraryBreaks() {
        val call = TestCall(JSObject())
        HealthWork.start(app, call) { throw NoClassDefFoundError("text") }
        assertEquals("failed", call.outcome())
        assertFalse(call.message!!.contains("text"))
        assertEquals("resolved", run { status(it) }.outcome())
    }

    @Test
    fun refusesIdsThatAreNone() {
        for (options in listOf("{}", """{"workoutIds":"a"}""", """{"workoutIds":[1]}""")) {
            assertEquals("failed", run(options) { markHandled(it) }.outcome())
            assertEquals("failed", health(options) { forget(it) }.outcome())
        }
    }
}
