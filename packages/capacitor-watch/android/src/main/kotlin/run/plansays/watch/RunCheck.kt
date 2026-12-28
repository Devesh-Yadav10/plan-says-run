package run.plansays.watch

import android.util.Log
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZonedDateTime

// The runs the runner was last told about, and the day of that
internal data class Notified(val date: LocalDate, val ids: Set<String>)

// What the checks remember. used: the last check time a request was sent for. pausedUntil: epoch
// milliseconds, 0 for no pause. hasEnded: the access no longer works, until the app gives new days.
// isOffered: the app has explained the checks. wasAsked: the runner chose Continue there, and from
// Android 13 on Android has asked about notifications.
// untapped: the day of the last notification, until it is tapped
internal data class CheckState(
    val plan: CheckPlan? = null,
    val used: Slot? = null,
    val notified: Notified? = null,
    val pausedUntil: Long = 0,
    val hasEnded: Boolean = false,
    val isOffered: Boolean = false,
    val wasAsked: Boolean = false,
    val untapped: LocalDate? = null,
) {
    // The used check and the pause stay, so that connecting again allows no third request
    fun withPlan(plan: CheckPlan?) = copy(plan = plan, hasEnded = false)

    // The runner deletes all data, so nothing may stay, not even the used check
    fun reset() = CheckState()

    // Whether the runner was told today about a run that the app hasn't handled yet. handled: null when it
    // can't be read
    fun isRunWaiting(today: LocalDate, handled: Set<String>?): Boolean =
        notified?.date == today && handled != null && !handled.containsAll(notified.ids)

    fun paused(until: Instant, now: Instant): CheckState {
        val end = minOf(until, now + LONGEST_PAUSE)
        return copy(pausedUntil = maxOf(end, pauseEnd(now) ?: end).toEpochMilli())
    }

    // Further away than any pause lasts: the clock went back
    fun pauseEnd(now: Instant): Instant? =
        Instant.ofEpochMilli(pausedUntil).takeIf { it > now && it <= now + LONGEST_PAUSE }

    // When the app hands over new days, so while it is on screen: a check that is due waits
    fun afterApp(now: ZonedDateTime): Outcome =
        if (plan != null && dueSlot(now, plan.days, used) != null) Outcome.At(now.toInstant() + APP_WAIT) else Outcome.Next

    // null: never
    fun timeOf(outcome: Outcome, now: ZonedDateTime): Instant? = when {
        plan == null || hasEnded -> null
        outcome is Outcome.At -> outcome.time
        outcome is Outcome.Next -> nextCheck(now, plan.days, used)?.toInstant()
        else -> null
    }
}

// When to check again. Next: at the next check time. None: not until the app says so
internal sealed interface Outcome {
    data object Next : Outcome
    data object None : Outcome
    data class At(val time: Instant) : Outcome
}

internal val APP_WAIT: Duration = Duration.ofMinutes(15)

internal interface CheckStates {
    // Nothing else reads or changes the state meanwhile, nor posts or removes the notification
    fun <T> locked(use: () -> T): T
    fun read(): CheckState

    // Throws when it could not be saved
    fun change(edit: (CheckState) -> CheckState)
}

internal interface RunNotices {
    val isAllowed: Boolean
    val isAppOnScreen: Boolean

    // day: of the run
    fun post(words: Words, day: LocalDate)
}

// A list of finished runs on the internet
internal interface RunList {
    // Sends one request. Both days are included
    fun ask(oldest: LocalDate, newest: LocalDate): Answer

    // Ends the request under way, and sends none from then on
    fun stop()
}

internal sealed interface Answer {
    data class Runs(val runs: List<ListedActivity>) : Answer
    data class Busy(val until: Instant) : Answer

    // The access no longer works, or not for this
    data object Refused : Answer
    data object Failed : Answer
}

// One look for the run of today. openList: null without access. readHandled: the ids of the runs the app
// is done with; null when they can't be read
internal class RunCheck(
    private val store: CheckStates,
    private val notices: RunNotices,
    private val openList: () -> RunList?,
    private val readHandled: () -> Set<String>?,
) {
    @Volatile
    var isStopped = false
        private set

    @Volatile
    private var list: RunList? = null

    // No notification comes after it, when called under the store's lock
    fun stop() {
        isStopped = true
        list?.stop()
    }

    fun run(now: ZonedDateTime): Outcome = try {
        look(now)
    } catch (e: Exception) {
        // The text of the error could hold something of a run
        Log.w("RunCheck", "The check failed (${e.javaClass.simpleName})")
        Outcome.Next
    }

    private fun look(now: ZonedDateTime): Outcome {
        val today = now.toLocalDate()
        val state = store.read()
        val plan = state.plan ?: return Outcome.None
        if (state.hasEnded || !state.wasAsked || !notices.isAllowed) return Outcome.None
        val slot = dueSlot(now, plan.days, state.used) ?: return Outcome.Next
        if (notices.isAppOnScreen) return Outcome.At(now.toInstant() + APP_WAIT)
        state.pauseEnd(now.toInstant())?.let { end ->
            return Outcome.At(minOf(end, state.timeOf(Outcome.Next, now) ?: end))
        }
        val opened = openList() ?: return Outcome.None
        val handled = readHandled() ?: return Outcome.Next
        val notified = state.notified?.ids.orEmpty()
        if (state.isRunWaiting(today, handled)) return nextDay(now, plan)

        list = opened
        // Before the request, so that a crash or a stop allows no other one
        val isMarked = whileCurrent(plan) { store.change { it.copy(used = slot) } }
        if (!isMarked) return Outcome.Next
        return when (val answer = opened.ask(maxOf(plan.since, today.minusDays(1)), today.plusDays(1))) {
            is Answer.Runs -> {
                val found = answer.runs
                    .mapNotNull { finishedRun(it, now.zone) }
                    .filter { it.id !in handled && it.id !in notified }
                    .filter { isExpected(it, now, plan.since, plan.days) }
                if (found.isNotEmpty() && tell(plan, today, found)) nextDay(now, plan) else Outcome.Next
            }
            is Answer.Busy -> {
                store.change { it.paused(answer.until, now.toInstant()) }
                Outcome.Next
            }
            Answer.Refused -> {
                val isEnded = whileCurrent(plan) { store.change { it.copy(hasEnded = true) } }
                if (isEnded) Outcome.None else Outcome.Next
            }
            Answer.Failed -> Outcome.Next
        }
    }

    // False when the runner is in the app, which finds the run itself, or wants no notification any more
    private fun tell(plan: CheckPlan, today: LocalDate, found: List<FinishedRun>): Boolean = store.locked {
        if (notices.isAppOnScreen || !notices.isAllowed) return@locked false
        whileCurrent(plan) {
            // First, so that a crash allows no second notification
            store.change { it.copy(notified = Notified(today, found.map(FinishedRun::id).toSet()), untapped = today) }
            notices.post(plan.words, today)
        }
    }

    // False, and nothing done, when the check was stopped or the app gave other days since it began
    private fun whileCurrent(plan: CheckPlan, act: () -> Unit): Boolean = store.locked {
        val isCurrent = !isStopped && store.read().plan == plan
        if (isCurrent) act()
        isCurrent
    }

    private fun nextDay(now: ZonedDateTime, plan: CheckPlan): Outcome {
        val later = plan.days.filter { it.date > now.toLocalDate() }
        return nextCheck(now, later, null)?.let { Outcome.At(it.toInstant()) } ?: Outcome.None
    }
}
