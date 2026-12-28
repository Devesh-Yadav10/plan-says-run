package run.plansays.watch

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.time.Duration
import java.time.ZonedDateTime
import kotlin.concurrent.thread

internal const val RUN_CHECK_JOB = 1

// Android runs it at the time of the next check or later, also after a restart of the phone
class RunCheckJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        val app = applicationContext
        val check = RunCheck(
            RunCheckStore(app),
            RunNotice(app),
            openList = { readIntervalsAccess(app)?.let { IntervalsList(it) } },
            readHandled = { readHandledRuns(app.filesDir) },
        )
        running = check
        thread(name = "RunCheck") {
            val outcome = check.run(ZonedDateTime.now())
            Handler(Looper.getMainLooper()).post { finish(params, check, outcome) }
        }
        return true
    }

    // On the main thread, which jobFinished passes its message through: the next job must not come
    // before it, as a job with the same id stops one that runs. Asking Android to run this one again
    // covers a crash in between
    private fun finish(params: JobParameters, check: RunCheck, outcome: Outcome) {
        val app = applicationContext
        jobFinished(params, !check.isStopped && outcome != Outcome.None)
        Handler(Looper.getMainLooper()).post {
            RunCheckStore(app).locked {
                // Until here new days can stop it, so that its older time doesn't take the place of theirs
                if (running === check) running = null
                if (!check.isStopped) scheduleRunCheck(app, outcome)
            }
        }
    }

    // Android runs it again later. A check that was marked as used before the stop is not repeated
    override fun onStopJob(params: JobParameters): Boolean {
        running?.stop()
        return true
    }

    companion object {
        @Volatile
        internal var running: RunCheck? = null
            private set

        // The one under way: its request ends, and no notification comes after it. Under the store's lock
        internal fun stopRunning() {
            running?.stop()
        }
    }
}

// Takes the place of the job before. Under the store's lock, so that no older time comes after it
internal fun scheduleRunCheck(context: Context, outcome: Outcome) {
    val scheduler = context.getSystemService(JobScheduler::class.java)
    val now = ZonedDateTime.now()
    val time = RunCheckStore(context).read().timeOf(outcome, now) ?: return scheduler.cancel(RUN_CHECK_JOB)
    val job = JobInfo.Builder(RUN_CHECK_JOB, ComponentName(context, RunCheckJob::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setPersisted(true)
        .setMinimumLatency(Duration.between(now.toInstant(), time).toMillis().coerceAtLeast(0))
        .build()
    try {
        if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) {
            Log.w("RunCheckJob", "Android did not take the next check")
        }
    } catch (e: RuntimeException) {
        Log.w("RunCheckJob", "Android did not take the next check (${e.javaClass.simpleName})")
    }
}
