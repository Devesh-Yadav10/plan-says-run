package run.plansays.watch

import android.Manifest
import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.Context
import android.os.Build
import android.os.ParcelFileDescriptor.AutoCloseInputStream
import android.service.notification.StatusBarNotification
import androidx.test.platform.app.InstrumentationRegistry

// What the checks leave on the phone
internal class RunChecksTestPhone {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    val app: Context = instrumentation.targetContext
    private val notifications = app.getSystemService(NotificationManager::class.java)
    private val jobs = app.getSystemService(JobScheduler::class.java)

    val job: JobInfo? get() = jobs.getPendingJob(RUN_CHECK_JOB)
    val shown: List<StatusBarNotification> get() = notifications.activeNotifications.toList()

    fun prepare() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            instrumentation.uiAutomation.grantRuntimePermission(app.packageName, Manifest.permission.POST_NOTIFICATIONS)
        }
        empty()
    }

    fun empty() {
        jobs.cancel(RUN_CHECK_JOB)
        notifications.cancelAll()
        RunNotice.isOnScreen = false
        app.getSharedPreferences("plansays.runChecks", Context.MODE_PRIVATE).edit().clear().commit()
    }

    fun runJobNow() = shell("cmd jobscheduler run -f ${app.packageName} $RUN_CHECK_JOB")

    // As when the job took too long
    fun stopJobNow() = shell("cmd jobscheduler timeout ${app.packageName} $RUN_CHECK_JOB")

    private fun shell(command: String) {
        // Read to its end: below Android 10 a closed pipe ends the whole test run
        AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).use { it.readBytes() }
    }

    // Android shows and removes a notification a little later
    fun waitUntil(what: String, isTrue: () -> Boolean) {
        val end = System.nanoTime() + 10_000_000_000
        while (!isTrue()) {
            check(System.nanoTime() < end) { "Waited in vain: $what" }
            Thread.sleep(50)
        }
    }
}
