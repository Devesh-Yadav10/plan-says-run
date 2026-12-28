package run.plansays.watch

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import java.time.LocalDate

internal const val RUNS_CHANNEL = "runs"
private const val NOTICE = 1
private const val DAY = "run.plansays.watch.day"

// The notification that a run is here
internal class RunNotice(private val context: Context) : RunNotices {
    private val manager = context.getSystemService(NotificationManager::class.java)

    override val isAllowed: Boolean
        get() = manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(RUNS_CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

    override val isAppOnScreen: Boolean get() = isOnScreen

    // Makes the channel, or gives it a new name. What the runner chose for it stays
    fun nameChannel(name: String) = manager.createNotificationChannel(
        NotificationChannel(RUNS_CHANNEL, name, NotificationManager.IMPORTANCE_DEFAULT),
    )

    override fun post(words: Words, day: LocalDate) {
        nameChannel(words.channel)
        val notice = Notification.Builder(context, RUNS_CHANNEL)
            .setSmallIcon(R.drawable.ic_run_notice)
            .setContentTitle(words.title)
            .setContentText(words.body)
            .setStyle(Notification.BigTextStyle().bigText(words.body))
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(opening(day))
            .build()
        manager.notify(NOTICE, notice)
    }

    private fun opening(day: LocalDate): PendingIntent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(context, NOTICE, launch.withDay(day), flags)
    }

    fun remove() = manager.cancel(NOTICE)

    companion object {
        // Of this process: one that Android starts for the job alone has no screen
        @Volatile
        var isOnScreen = false
    }
}

internal fun Intent.withDay(day: LocalDate): Intent = putExtra(DAY, day.toString())

// Any app can open this one with whatever it likes
internal fun dayOf(intent: Intent): LocalDate? = try {
    intent.getStringExtra(DAY)?.let(LocalDate::parse)
} catch (_: RuntimeException) {
    // No date, or below Android 13 another extra of a class this app doesn't have
    null
}

// Whether Android itself asks. It asks nothing when they are allowed already, as after an update from an
// older version
internal fun asksForNotifications(isAllowed: Boolean, canAsk: Boolean) = canAsk && !isAllowed

// canAsk: Android asks from version 13 on. Swiping its question away counts as an answer. wasAsked: the
// runner chose Continue, without which nothing looks, also where notifications are on by themselves
internal fun notificationsOf(isAllowed: Boolean, canAsk: Boolean, wasAsked: Boolean): String = when {
    !isAllowed && (!canAsk || wasAsked) -> "off"
    wasAsked -> "on"
    else -> "ask"
}
