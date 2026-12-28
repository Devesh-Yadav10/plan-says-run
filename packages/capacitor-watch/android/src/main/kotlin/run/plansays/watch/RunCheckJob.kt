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
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

// Android runs it at the time of the next check of a source or later, also after a restart of the phone
class RunCheckJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        val app = applicationContext
        val source = sourceOf(params) ?: return false
        val check = RunCheck(
            source,
            RunCheckStore(app),
            RunNotice(app),
            openList = { plan, now -> openRunList(app, source, plan, now) },
            readHandled = { readHandled(app, it) },
        )
        running[source] = check
        thread(name = "RunCheck") {
            val outcome = check.run(ZonedDateTime.now())
            Handler(Looper.getMainLooper()).post { finish(params, source, check, outcome) }
        }
        return true
    }

    // On the main thread, which jobFinished passes its message through: the next job must not come
    // before it, as a job with the same id stops one that runs. Asking Android to run this one again
    // covers a crash in between
    private fun finish(params: JobParameters, source: CheckSource, check: RunCheck, outcome: Outcome) {
        val app = applicationContext
        jobFinished(params, !check.isStopped && outcome != Outcome.None)
        Handler(Looper.getMainLooper()).post {
            RunCheckStore(app).locked {
                // Until here new days can stop it, so that its older time doesn't take the place of theirs
                running.remove(source, check)
                if (!check.isStopped) scheduleRunCheck(app, source, outcome)
            }
        }
    }

    // Android runs it again later. A check that was marked as used before the stop is not repeated
    override fun onStopJob(params: JobParameters): Boolean {
        sourceOf(params)?.let(::stopRunning)
        return true
    }

    private fun sourceOf(params: JobParameters) = CheckSource.entries.find { it.job == params.jobId }

    companion object {
        internal val running = ConcurrentHashMap<CheckSource, RunCheck>()

        // The one under way: its request ends, and no notification comes after it. Under the store's lock.
        // False when there was none
        internal fun stopRunning(source: CheckSource): Boolean = running[source]?.stop() != null
    }
}

private fun openRunList(app: Context, source: CheckSource, plan: CheckPlan, now: ZonedDateTime): RunList? =
    when (source) {
        CheckSource.INTERVALS -> plan.since?.let { since ->
            readIntervalsAccess(app)?.let { IntervalsList(it, since, now.zone) }
        }
        CheckSource.HEALTH -> {
            val turn = Turn()
            healthRunList(HealthReader(app, turn), HealthStore(app).read(), turn, now)
        }
    }

private fun readHandled(app: Context, source: CheckSource): Set<String>? = when (source) {
    CheckSource.INTERVALS -> readHandledRuns(app.filesDir)
    CheckSource.HEALTH -> HealthStore(app).read().handled
}

// At once: no notification comes after it
internal fun stopRunCheck(context: Context, source: CheckSource) = RunCheckStore(context).locked {
    RunCheckJob.stopRunning(source)
    context.getSystemService(JobScheduler::class.java).cancel(source.job)
}

// While the app is on the screen. Under the store's lock
internal fun scheduleAfterApp(context: Context, source: CheckSource) {
    val state = RunCheckStore(context).read()
    val isWanted = RunNotice(context).isAllowed && state.wasAsked
    scheduleRunCheck(context, source, if (isWanted) state.afterApp(source, ZonedDateTime.now()) else Outcome.None)
}

// Such as after the runner allowed something in Android's settings
internal fun scheduleMissingChecks(context: Context) = RunCheckStore(context).locked {
    val scheduler = context.getSystemService(JobScheduler::class.java)
    CheckSource.entries.filter { scheduler.getPendingJob(it.job) == null }.forEach { scheduleAfterApp(context, it) }
}

// Takes the place of the job before. Under the store's lock, so that no older time comes after it
internal fun scheduleRunCheck(context: Context, source: CheckSource, outcome: Outcome) {
    val scheduler = context.getSystemService(JobScheduler::class.java)
    val now = ZonedDateTime.now()
    val time = RunCheckStore(context).read().timeOf(source, outcome, now)
    val isOff = source == CheckSource.HEALTH && HealthStore(context).read().since == null
    if (time == null || isOff) return scheduler.cancel(source.job)
    val job = JobInfo.Builder(source.job, ComponentName(context, RunCheckJob::class.java))
        .apply { if (source == CheckSource.INTERVALS) setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY) }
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
