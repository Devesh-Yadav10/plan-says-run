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
        scheduleRunCheck(phone.app, inAnHour())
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
        scheduleRunCheck(phone.app, inAnHour())
        scheduleRunCheck(phone.app, Outcome.Next)
        assertTrue(phone.job!!.minLatencyMillis > Duration.ofHours(12).toMillis())
        scheduleRunCheck(phone.app, Outcome.None)
        assertNull(phone.job)
    }

    @Test
    fun withoutDaysThereIsNoJob() {
        scheduleRunCheck(phone.app, inAnHour())
        store.change { it.withPlan(null) }
        scheduleRunCheck(phone.app, inAnHour())
        assertNull(phone.job)
    }

    @Test
    fun theJobSchedulesTheNextOne() {
        scheduleRunCheck(phone.app, inAnHour())
        assertNotNull(phone.job)
        phone.runJobNow()
        phone.waitUntil("the next check is planned") {
            (phone.job?.minLatencyMillis ?: 0) > Duration.ofHours(12).toMillis()
        }
    }

    // The check waits for the store's lock, which the test holds until it has stopped it
    private fun whileJobRuns(stop: (RunCheck) -> Unit): RunCheck {
        scheduleRunCheck(phone.app, inAnHour())
        lateinit var check: RunCheck
        store.locked {
            phone.runJobNow()
            phone.waitUntil("the job runs") { RunCheckJob.running != null }
            check = RunCheckJob.running!!
            stop(check)
        }
        phone.waitUntil("the check is over") { RunCheckJob.running !== check }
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
        val days = """{"since":"$later","days":[{"date":"$later"}],"words":{"channel":"C","title":"T","body":"B"}}"""
        val check = whileJobRuns {
            assertEquals("resolved", TestCall(JSObject(days)).also(plugin::setDays).outcome())
        }
        assertTrue(check.isStopped)
        assertTrue(phone.job!!.minLatencyMillis > Duration.ofDays(3).toMillis())
        assertEquals(later, store.read().plan?.since)
    }

    @Test
    fun theJobIsTheLastOnceTheAccessEnded() {
        scheduleRunCheck(phone.app, inAnHour())
        store.change { it.copy(hasEnded = true) }
        phone.runJobNow()
        phone.waitUntil("no job is left") { phone.job == null }
    }
}
