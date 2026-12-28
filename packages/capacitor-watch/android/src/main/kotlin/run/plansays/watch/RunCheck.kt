package run.plansays.watch

import android.util.Log
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZonedDateTime

// A run the runner was told about
internal data class Told(override val id: String, val source: CheckSource, override val span: Span) : TimedRun

// The runs the runner was last told about, and the day of that
internal data class Notified(val date: LocalDate, val runs: List<Told>)

// What the checks remember. used: the last check time each source was asked for. pausedUntil: epoch
// milliseconds, 0 for no pause. hasEnded: the access no longer works, until the app gives new days. The
// two are of intervals.icu alone.
// isOffered: the app has explained the checks. wasAsked: the runner chose Continue there, and from
// Android 13 on Android has asked about notifications.
// untapped: the day of the last notification, until it is tapped
internal data class CheckState(
    val plan: CheckPlan? = null,
    val used: Map<CheckSource, Slot> = emptyMap(),
    val notified: Notified? = null,
    val pausedUntil: Long = 0,
    val hasEnded: Boolean = false,
    val isOffered: Boolean = false,
    val wasAsked: Boolean = false,
    val untapped: LocalDate? = null,
) {
    // The used check and the pause stay, so that connecting again allows no third request
    fun withPlan(plan: CheckPlan) = copy(plan = plan, hasEnded = false)

    // Today's notification stays, or connecting again could bring a second one
    fun withoutPlan(today: LocalDate) =
        copy(plan = null, hasEnded = false, notified = notified?.takeIf { it.date == today })

    // The runner deletes all data, so nothing may stay, not even the used check
    fun reset() = CheckState()

    private fun toldOn(day: LocalDate): List<Told> = notified?.takeIf { it.date == day }?.runs.orEmpty()

    // Whether the runner was told today about a run that the app hasn't taken in yet, nor a copy of it.
    // handled: the ids the app is done with, of each source
    fun isRunWaiting(today: LocalDate, handled: Map<CheckSource, Set<String>>): Boolean =
        toldOn(today).any { told ->
            told.id !in handled[told.source].orEmpty() && plan?.held.orEmpty().none { areCopies(it, told.span) }
        }

    // Whether the app finds a run it doesn't have when it asks intervals.icu. handled: null when they can't
    // be read
    fun isRunAtIntervals(today: LocalDate, handled: Set<String>?): Boolean =
        handled != null && toldOn(today).any { it.source == CheckSource.INTERVALS && it.id !in handled }

    // With those of today before, as a copy can still come from the other source
    fun told(today: LocalDate, runs: List<Told>) =
        copy(notified = Notified(today, toldOn(today) + runs), untapped = today)

    fun paused(until: Instant, now: Instant): CheckState {
        val end = minOf(until, now + LONGEST_PAUSE)
        return copy(pausedUntil = maxOf(end, pauseEnd(now) ?: end).toEpochMilli())
    }

    // Further away than any pause lasts: the clock went back
    fun pauseEnd(now: Instant): Instant? =
        Instant.ofEpochMilli(pausedUntil).takeIf { it > now && it <= now + LONGEST_PAUSE }

    // When the app hands over new days, so while it is on screen: a check that is due waits
    fun afterApp(source: CheckSource, now: ZonedDateTime): Outcome {
        val isDue = plan != null && dueSlot(source.times, now, plan.days, used[source]) != null
        return if (isDue) Outcome.At(now.toInstant() + APP_WAIT) else Outcome.Next
    }

    // null: never
    fun timeOf(source: CheckSource, outcome: Outcome, now: ZonedDateTime): Instant? = when {
        plan == null -> null
        source == CheckSource.INTERVALS && (hasEnded || plan.since == null) -> null
        outcome is Outcome.At -> outcome.time
        outcome is Outcome.Next -> nextCheck(source.times, now, plan.days, used[source])?.toInstant()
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

// A source of finished runs
internal interface RunList {
    // The first day whose runs the app takes in
    val since: LocalDate

    // Both days are included. newOnes: the ids of the runs that can be told about, so that no more than
    // needed is read
    fun ask(oldest: LocalDate, newest: LocalDate, newOnes: (List<TimedRun>) -> Set<String>): Answer

    // Ends what is under way, and asks nothing from then on
    fun stop()
}

internal sealed interface Answer {
    data class Runs(val runs: List<FinishedRun>) : Answer
    data class Busy(val until: Instant) : Answer

    // The access no longer works, or not for this
    data object Refused : Answer
    data object Failed : Answer
}

// One look for the run of today. openList: null without access. readHandled: the ids of the runs the app
// is done with; null when they can't be read
internal class RunCheck(
    private val source: CheckSource,
    private val store: CheckStates,
    private val notices: RunNotices,
    private val openList: (CheckPlan, ZonedDateTime) -> RunList?,
    private val readHandled: (CheckSource) -> Set<String>?,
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
        val hasEnded = source == CheckSource.INTERVALS && state.hasEnded
        if (hasEnded || !state.wasAsked || !notices.isAllowed) return Outcome.None
        val slot = dueSlot(source.times, now, plan.days, state.used[source]) ?: return Outcome.Next
        if (notices.isAppOnScreen) return Outcome.At(now.toInstant() + APP_WAIT)
        val pauseEnd = if (source == CheckSource.INTERVALS) state.pauseEnd(now.toInstant()) else null
        if (pauseEnd != null) {
            val next = state.timeOf(source, Outcome.Next, now) ?: pauseEnd
            return Outcome.At(minOf(pauseEnd, next))
        }
        val opened = openList(plan, now) ?: return Outcome.None
        val handled = handledNow(state) ?: return Outcome.Next
        if (state.isRunWaiting(today, handled)) return nextDay(now, plan)

        list = opened
        // Before asking, so that a crash or a stop allows no other one
        val isMarked = whileCurrent(plan) { store.change { it.copy(used = it.used + (source to slot)) } }
        if (!isMarked) return Outcome.Next
        val answer = opened.ask(maxOf(opened.since, today.minusDays(1)), today.plusDays(1)) { runs ->
            val new = newRuns(runs, state, handled)
            runs.filter { it.id in new && it.endedOn(today, now.zone) }.map { it.id }.toSet()
        }
        return when (answer) {
            is Answer.Runs -> tell(plan, now, answer.runs) { isExpected(it, now, opened.since, plan.days) }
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

    // Of this source and of those the runner was told about; null when one can't be read
    private fun handledNow(state: CheckState): Map<CheckSource, Set<String>>? {
        val sources = state.notified?.runs.orEmpty().map { it.source }.toSet() + source
        return sources.associateWith { readHandled(it) ?: return null }
    }

    private fun newRuns(runs: List<TimedRun>, state: CheckState, handled: Map<CheckSource, Set<String>>): Set<String> {
        val told = state.notified?.runs.orEmpty()
        return newRuns(
            runs,
            knownIds = handled.getValue(source) + told.map { it.id },
            known = told.map { it.span } + state.plan?.held.orEmpty(),
        )
    }

    // None when the runner is in the app, which finds the run itself, or wants no notification any more.
    // The state is read again, as the check of the other source can have told about the run meanwhile
    private fun tell(
        plan: CheckPlan,
        now: ZonedDateTime,
        listed: List<FinishedRun>,
        isExpected: (FinishedRun) -> Boolean,
    ): Outcome = store.locked {
        if (notices.isAppOnScreen || !notices.isAllowed) return@locked Outcome.Next
        val today = now.toLocalDate()
        var outcome: Outcome = Outcome.Next
        whileCurrent(plan) {
            val state = store.read()
            val handled = handledNow(state) ?: return@whileCurrent
            if (state.isRunWaiting(today, handled)) {
                outcome = nextDay(now, plan)
                return@whileCurrent
            }
            val new = newRuns(listed, state, handled)
            val found = listed.filter { it.id in new && isExpected(it) }
            if (found.isEmpty()) return@whileCurrent
            // First, so that a crash allows no second notification
            store.change { it.told(today, found.map { run -> Told(run.id, source, run.span) }) }
            notices.post(plan.words, today)
            outcome = nextDay(now, plan)
        }
        outcome
    }

    // False, and nothing done, when the check was stopped or the app gave other days since it began
    private fun whileCurrent(plan: CheckPlan, act: () -> Unit): Boolean = store.locked {
        val isCurrent = !isStopped && store.read().plan == plan
        if (isCurrent) act()
        isCurrent
    }

    private fun nextDay(now: ZonedDateTime, plan: CheckPlan): Outcome {
        val later = plan.days.filter { it.date > now.toLocalDate() }
        return nextCheck(source.times, now, later, null)?.let { Outcome.At(it.toInstant()) } ?: Outcome.None
    }
}
