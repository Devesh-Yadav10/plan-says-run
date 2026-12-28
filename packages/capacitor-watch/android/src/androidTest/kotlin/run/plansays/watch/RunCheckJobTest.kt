package run.plansays.watch

import android.app.job.JobInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.getcapacitor.JSObject
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RunCheckJobTest {
    private val phone = RunChecksTestPhone()
    private val store = RunCheckStore(phone.app)
    // No check is due today, whenever the test runs
    private val tomorrow = LocalDate.now().plusDays(1)
    private val plan = CheckPlan(tomorrow, listOf(CheckDay(tomorrow, null, null)), Words("C", "T", "B"))

    @Before
    fun prepare() {
        phone.prepare()
        store.change { it.withPlan(plan).copy(wasAsked = true) }
    }

    @After
    fun empty() = phone.empty()

    private fun inAnHour() = Outcome.At(Instant.now().plusSeconds(3600))

    @Test
    fun theJobWaitsForItsTimeAndANetworkAndOutlivesARestart() {
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, inAnHour())
        val job = phone.job!!
        assertEquals(3600.0, Duration.ofMillis(job.minLatencyMillis).seconds.toDouble(), 5.0)
        assertTrue(job.isPersisted)
        @Suppress("DEPRECATION")
        assertEquals(JobInfo.NETWORK_TYPE_ANY, job.networkType)
        assertFalse(job.isPeriodic)
        assertEquals(0, job.maxExecutionDelayMillis)
    }

    @Test
    fun thereIsOneJobAtMost() {
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, inAnHour())
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, Outcome.Next)
        assertTrue(phone.job!!.minLatencyMillis > Duration.ofHours(12).toMillis())
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, Outcome.None)
        assertNull(phone.job)
    }

    @Test
    fun withoutDaysThereIsNoJob() {
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, inAnHour())
        store.change { it.withoutPlan(LocalDate.now()) }
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, inAnHour())
        assertNull(phone.job)
    }

    @Test
    fun theJobSchedulesTheNextOne() {
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, inAnHour())
        assertNotNull(phone.job)
        phone.runJobNow()
        phone.waitUntil("the next check is planned") {
            (phone.job?.minLatencyMillis ?: 0) > Duration.ofHours(12).toMillis()
        }
    }

    // The check waits for the store's lock, which the test holds until it has stopped it
    private fun whileJobRuns(source: CheckSource = CheckSource.INTERVALS, stop: (RunCheck) -> Unit): RunCheck {
        scheduleRunCheck(phone.app, source, inAnHour())
        lateinit var check: RunCheck
        store.locked {
            phone.runJobNow(source)
            phone.waitUntil("the job runs") { RunCheckJob.running[source] != null }
            check = RunCheckJob.running[source]!!
            stop(check)
        }
        phone.waitUntil("the check is over") { RunCheckJob.running[source] !== check }
        return check
    }

    @Test
    fun aJobThatAndroidStopsComesAgain() {
        val before = store.read()
        whileJobRuns { check ->
            phone.stopJobNow()
            phone.waitUntil("the check is stopped") { check.isStopped }
        }
        assertNotNull(phone.job)
        assertEquals(before, store.read())
    }

    private val plugin = object : RunChecksPlugin() {
        override fun getContext() = phone.app
    }

    @Test
    fun aResetStopsTheJobThatRuns() {
        val check = whileJobRuns { assertEquals("resolved", TestCall(JSObject()).also(plugin::reset).outcome()) }
        assertTrue(check.isStopped)
        assertNull(phone.job)
        assertEquals(CheckState(), store.read())
    }

    @Test
    fun newDaysStopTheJobThatRunsAndKeepTheirOwnTime() {
        val later = tomorrow.plusDays(3)
        val days = """{"since":"$later","days":[{"date":"$later"}],"held":[],"words":{"channel":"C","title":"T","body":"B"}}"""
        val check = whileJobRuns {
            assertEquals("resolved", TestCall(JSObject(days)).also(plugin::setDays).outcome())
        }
        assertTrue(check.isStopped)
        assertTrue(phone.job!!.minLatencyMillis > Duration.ofDays(3).toMillis())
        assertEquals(later, store.read().plan?.since)
    }

    @Test
    fun theJobIsTheLastOnceTheAccessEnded() {
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, inAnHour())
        store.change { it.copy(hasEnded = true) }
        phone.runJobNow()
        phone.waitUntil("no job is left") { phone.job == null }
    }

    private fun connectHealth() = HealthStore(phone.app).change { it.copy(since = tomorrow) }

    @Test
    fun theJobOfHealthConnectNeedsNoNetworkAndIsApart() {
        connectHealth()
        scheduleRunCheck(phone.app, CheckSource.HEALTH, inAnHour())
        val job = phone.job(CheckSource.HEALTH)!!
        @Suppress("DEPRECATION")
        assertEquals(JobInfo.NETWORK_TYPE_NONE, job.networkType)
        assertTrue(job.isPersisted)
        assertNull(phone.job)
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, inAnHour())
        scheduleRunCheck(phone.app, CheckSource.INTERVALS, Outcome.None)
        assertNotNull(phone.job(CheckSource.HEALTH))
    }

    @Test
    fun withoutAConnectionThereIsNoJobOfHealthConnect() {
        scheduleRunCheck(phone.app, CheckSource.HEALTH, inAnHour())
        assertNull(phone.job(CheckSource.HEALTH))
    }

    // No check is due, or here the background isn't allowed: it must end without a crash either way
    @Test
    fun theJobOfHealthConnectPlansItsNextOne() {
        connectHealth()
        scheduleRunCheck(phone.app, CheckSource.HEALTH, inAnHour())
        phone.runJobNow(CheckSource.HEALTH)
        phone.waitUntil("the next check is planned") {
            (phone.job(CheckSource.HEALTH)?.minLatencyMillis ?: 0) > Duration.ofHours(9).toMillis()
        }
    }

    @Test
    fun openingTheAppStopsTheJobThatRunsAndPlansTheNextOne() {
        connectHealth()
        val screen = object : RunChecksPlugin() {
            override fun getContext() = phone.app
            fun start() = handleOnStart()
        }
        for (source in CheckSource.entries) {
            val check = whileJobRuns(source) { screen.start() }
            assertTrue(source.name, check.isStopped)
            assertTrue(source.name, phone.job(source)!!.minLatencyMillis > Duration.ofHours(9).toMillis())
            assertTrue(phone.shown.isEmpty())
        }
    }

    @Test
    fun disconnectingOrResettingHealthConnectStopsOnlyItsOwnCheck() {
        val connection = object : HealthConnectPlugin() {
            override fun getContext() = phone.app
        }
        val import = object : RunImportPlugin() {
            override fun getContext() = phone.app
        }
        for (end in listOf(connection::disconnect, import::reset)) {
            connectHealth()
            scheduleRunCheck(phone.app, CheckSource.INTERVALS, inAnHour())
            val call = TestCall(JSObject())
            val check = whileJobRuns(CheckSource.HEALTH) { end(call) }
            assertTrue(check.isStopped)
            assertEquals("resolved", call.outcome())
            assertNull(phone.job(CheckSource.HEALTH))
            assertNotNull(phone.job)
        }
    }
}
