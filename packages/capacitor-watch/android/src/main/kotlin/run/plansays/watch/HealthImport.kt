package run.plansays.watch

import android.util.Log
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

// What the app asks for when it connects
private val ASKED = listOf(
    HealthGrant.RUNS,
    HealthGrant.DISTANCE,
    HealthGrant.HEART_RATE,
    HealthGrant.SPEED,
    HealthGrant.ELEVATION,
)
private val LONGEST_SESSION: Duration = Duration.ofDays(7)

// For a workout that was under way when the first day began
private val BEFORE_FIRST_DAY: Duration = Duration.ofDays(1)
private val BEFORE_LAST_PASS: Duration = Duration.ofDays(30)

// How far back Android lets an app read without the permission for the history
private val PAST_WITHOUT_HISTORY: Duration = Duration.ofDays(30)
private val LONGEST_HOLD: Duration = Duration.ofHours(1)

// How long a run that can't be read is tried again, and one that came without some data is read again
private val TRIED_FOR: Duration = Duration.ofDays(1)

// Android allows an app only so many requests in some time, and each run takes several
private const val MOST_AT_ONCE = 50

// The points of all tracks together: the app sends what it takes in at once to the runner's server in one
// piece, which can't be of any size
private const val MOST_POINTS_AT_ONCE = 100_000

// Above it the longest track may no longer fit
private const val FULL_FROM = MOST_POINTS_AT_ONCE - MOST_POINTS

// When a session that could not be read is no longer in the way of anything
private val FORGOTTEN_AFTER: Duration = Duration.ofDays(30)

// How often a run the app never acknowledges can hold back the start of the window
private const val MOST_IN_VAIN = 50
private val NO_DATA = SessionData(emptyList(), emptyList(), emptyList(), emptyList())

internal class NotConnected : Exception()

// Android would take the permissions away again soon after connecting
internal class StillRevoking : Exception()
internal class UnknownAnchor : Exception()

// Whether new runs may be looked for while the app is closed
internal enum class BackgroundReading(val word: String) { ON("on"), ASK("ask"), UNAVAILABLE("unavailable") }

// since: null when it isn't connected. waiting: the runs held back for their distance. past: the runner
// asked for the runs from before that day. offersHistory: there is a permission for those older than 30
// days
internal data class HealthStatus(
    val phone: PhoneHealth,
    val granted: Set<HealthGrant> = emptySet(),
    val since: LocalDate? = null,
    val waiting: Int = 0,
    val past: Boolean = false,
    val offersHistory: Boolean = false,
    val background: BackgroundReading = BackgroundReading.UNAVAILABLE,
) {
    val isConnected get() = since != null
}

// failed: the runs left for a later pass. late: handled runs with data they came without
internal data class FoundRuns(
    val runs: List<HealthRun> = emptyList(),
    val failed: Int = 0,
    val late: List<HealthRun> = emptyList(),
)

internal data class HealthActivity(
    val session: HealthSession,
    val type: String,
    val durationS: Double,
    val distanceM: Double?,
    val avgHr: Double?,
    val maxHr: Double?,
    val ascentM: Double?,
)

// before: the last second in which a past run can end
internal data class PastCount(val total: Int, val before: Instant)

internal data class Deleted(val ids: List<String>, val anchor: String)

// What is remembered while the app's process runs
internal class HealthPass {
    // The runs the app was given and hasn't acknowledged, and what each had
    var given = mapOf<String, Set<RunPart>>()

    // The end of each new run and activity that isn't acknowledged, also of those held back
    var open = mapOf<String, Instant>()

    // When the pass began, null when it missed something
    var readAt: Instant? = null

    // Something was left out because there was too much
    var hasMore = false
    var anchor: String? = null

    // The past runs as last listed, so that each page reads only the data of its own
    var history: List<HealthSession>? = null

    // Those the app was given and hasn't acknowledged, which it can still do after a disconnect
    var past = emptySet<String>()

    // Android asks for the permissions
    var isAsking = false

    // Android takes the permissions away when this process ends
    var isRevoking = false

    fun begin() {
        given = emptyMap()
        open = emptyMap()
        readAt = null
        hasMore = false
    }

    fun forget() {
        begin()
        anchor = null
        history = null
    }
}

// Ended then or later. firstDay: when it was connected, before which nothing more than needed is read
internal fun HealthSource.sessionsEndedFrom(from: Instant, firstDay: Instant? = null): List<HealthSession> =
    sessions(maxOf(from - LONGEST_SESSION, firstDay?.minus(BEFORE_FIRST_DAY) ?: Instant.MIN))
        .filter { it.span.end >= from && it.span.end > it.span.start }
        .filter { Duration.between(it.span.start, it.span.end) <= LONGEST_SESSION }

internal fun HealthSource.dataOrNull(session: HealthSession, granted: Set<HealthGrant>): SessionData? = try {
    data(session, granted)
} catch (e: Exception) {
    if (isAboutAll(e)) throw e
    Log.w("HealthImport", "The data of a session was not read (${e.javaClass.simpleName})")
    null
}

// Whether a run without distance, first seen then, still waits for it
internal fun isHeld(seenAt: Instant, now: Instant) = now < seenAt + LONGEST_HOLD

// The passes over Health Connect. hasTime: whether one more run can be read
internal class HealthImport(
    private val source: HealthSource,
    private val states: HealthStates,
    private val pass: HealthPass,
    private val now: Instant,
    private val zone: ZoneId,
    private val hasTime: () -> Boolean = { true },
) {
    fun status(): HealthStatus {
        val phone = source.phone
        if (phone != PhoneHealth.READY) return HealthStatus(phone)
        val granted = grantedNow()
        val state = states.read()
        val status = HealthStatus(
            phone,
            granted,
            offersHistory = source.offersHistory,
            background = when {
                !source.offersBackground -> BackgroundReading.UNAVAILABLE
                HealthGrant.BACKGROUND in granted -> BackgroundReading.ON
                else -> BackgroundReading.ASK
            },
        )
        if (state.since == null) return status
        val waiting = state.held.values.count { isHeld(it, now) }
        return status.copy(since = state.since, waiting = waiting, past = state.past)
    }

    // Runs taken away in Android's settings end the connection, so that allowing them there again
    // doesn't bring in the time between
    private fun grantedNow(): Set<HealthGrant> {
        val granted = source.granted()
        if (HealthGrant.RUNS !in granted && states.read().since != null) forgetConnection()
        return granted
    }

    private fun forgetConnection() {
        states.change(HealthState::disconnected)
        pass.forget()
    }

    // null: not connected
    private fun grantedWhenConnected(): Set<HealthGrant>? {
        if (states.read().since == null || source.phone != PhoneHealth.READY) return null
        return grantedNow().takeIf { HealthGrant.RUNS in it }
    }

    private fun grantedOrThrow() = grantedWhenConnected() ?: throw NotConnected()

    // Before connecting: what Android has to ask for. connect or stopAsking follows
    fun missing(): Set<HealthGrant> {
        if (source.phone != PhoneHealth.READY) return emptySet()
        val granted = grantedNow()
        // Without any left, Android is done
        if (granted.isEmpty()) pass.isRevoking = false
        if (pass.isRevoking) throw StillRevoking()
        pass.isAsking = true
        return ASKED.toSet() - granted
    }

    // Android could not ask
    fun stopAsking() {
        pass.isAsking = false
    }

    // After Android has asked
    fun connect(): HealthStatus {
        stopAsking()
        if (source.phone == PhoneHealth.READY && HealthGrant.RUNS in grantedNow() && states.read().since == null) {
            val token = firstToken()
            states.change { it.connected(now.atZone(zone).toLocalDate(), token) }
        }
        return status()
    }

    // Without one, the next look for deleted runs takes it
    private fun firstToken(): String? = try {
        source.newToken()
    } catch (e: Exception) {
        Log.w("HealthImport", "No first token (${e.javaClass.simpleName})")
        null
    }

    // What Android has to ask for so that all past runs can be read. The wish counts whatever the answer
    fun wantPast(): Set<HealthGrant> {
        val granted = grantedOrThrow()
        states.change { it.copy(past = true) }
        return if (HealthGrant.HISTORY in granted || !source.offersHistory) emptySet() else setOf(HealthGrant.HISTORY)
    }

    // What Android has to ask for so that runs can be looked for while the app is closed
    fun missingForBackground(): Set<HealthGrant> {
        val granted = grantedOrThrow()
        return if (HealthGrant.BACKGROUND in granted || !source.offersBackground) emptySet()
        else setOf(HealthGrant.BACKGROUND)
    }

    // The answer to a question may never come, as when Android ended the screen meanwhile
    fun disconnect(): HealthStatus {
        stopAsking()
        forgetConnection()
        giveBack()
        return status()
    }

    // Later where Android can't undo it, so that the runner can connect again until then
    private fun giveBack() {
        if (source.phone != PhoneHealth.READY) return
        if (source.revokesAtOnce) source.revoke() else states.change { it.copy(mustRevoke = true) }
    }

    // The app is no longer on the screen, which Android's question does as well
    fun leave() {
        if (pass.isAsking || !states.read().mustRevoke) return
        if (source.phone == PhoneHealth.READY && source.granted().isNotEmpty()) {
            // First, as it can work without an answer
            pass.isRevoking = true
            source.revoke()
        }
        states.change { it.copy(mustRevoke = false) }
    }

    fun reset() {
        stopAsking()
        states.change { HealthState() }
        pass.forget()
        pass.past = emptySet()
        try {
            giveBack()
        } catch (e: Exception) {
            Log.w("HealthImport", "The permissions stay (${e.javaClass.simpleName})")
        }
    }

    fun foundRuns(): FoundRuns {
        pass.begin()
        val granted = grantedWhenConnected() ?: return FoundRuns()
        val state = states.read()
        val (old, new) = sessions(state)
            .filter { healthActivityType(it.type) == null }
            .partition { it.id in state.handled }
        val held = state.held.filterKeys { id -> new.any { it.id == id } }.toMutableMap()
        val reading = Reading(state, granted)
        val runs = reading.runs(new) { session, data -> newRun(session, data, granted, held) }
        val left = reading.left
        val failed = reading.missed
        val fillable = old.filter { session -> state.recent[session.id]?.let(::isRecent) == true }
        val late = reading.runs(fillable) { session, data ->
            data?.let { healthRun(session, it, zone) }
                ?.takeUnless { state.recent.getValue(session.id).parts.containsAll(partsOf(it)) }
        }
        if (held != state.held || reading.failed != state.failed) {
            states.change { it.copy(held = held, failed = reading.failed) }
        }
        pass.given = (runs + late).associate { it.session.id to partsOf(it) }
        pass.open = new.filter { it.id in held || it.id in pass.given }.associate { it.id to it.span.end }
        pass.hasMore = left > 0
        if (failed == 0 && left == 0) pass.readAt = now
        return FoundRuns(runs.sortedBy { it.session.span.end }, failed, late)
    }

    // null when it is held back for its distance, which is noted in held
    private fun newRun(
        session: HealthSession,
        data: SessionData?,
        granted: Set<HealthGrant>,
        held: MutableMap<String, Instant>,
    ): HealthRun? {
        val run = healthRun(session, data ?: NO_DATA, zone)
        if (data == null || HealthGrant.DISTANCE !in granted || run.distanceM > 0) {
            held -= session.id
            return run
        }
        val seenAt = firstTime(held[session.id])
        held[session.id] = seenAt
        return run.takeUnless { isHeld(seenAt, now) }
    }

    // before: when it was noted, which a clock set back can put ahead of now
    private fun firstTime(before: Instant?): Instant = minOf(before ?: now, now)

    // The sessions of one call, until there were too many or the time was over. failed: as in the state.
    // missed: how many could not be read and are left for a later pass. left: how many the last each didn't
    // get to
    private inner class Reading(state: HealthState, private val granted: Set<HealthGrant>) {
        var failed = state.failed.filterValues { now < it + FORGOTTEN_AFTER }
            private set
        var missed = 0
            private set
        var left = 0
            private set
        var usedUp: Exception? = null
            private set
        private var points = 0
        private var room = MOST_AT_ONCE

        fun runs(sessions: List<HealthSession>, runOf: (HealthSession, SessionData?) -> HealthRun?): List<HealthRun> {
            val runs = mutableListOf<HealthRun>()
            each(sessions) { session, data ->
                val run = runOf(session, data) ?: return@each
                runs += run
                points += run.track.size
            }
            return runs
        }

        // data: null when it could not be read for a day
        fun each(sessions: List<HealthSession>, use: (HealthSession, data: SessionData?) -> Unit) {
            left = 0
            // One that failed before can take all the time, so the others come first
            sessions.sortedBy { it.id in failed }.forEachIndexed { i, session ->
                if (usedUp != null || room == 0 || !hasTime() || points > FULL_FROM) {
                    left = sessions.size - i
                    return
                }
                room--
                val data = read(session)
                if (data != null) {
                    failed -= session.id
                } else {
                    val since = firstTime(failed[session.id])
                    failed += session.id to since
                    if (now < since + TRIED_FOR) {
                        missed++
                        return@forEachIndexed
                    }
                }
                use(session, data)
            }
        }

        private fun read(session: HealthSession): SessionData? = try {
            source.dataOrNull(session, granted)
        } catch (e: Exception) {
            if (!isUsedUp(e)) throw e
            Log.w("HealthImport", "Android gives no more for now (${e.javaClass.simpleName})")
            usedUp = e
            null
        }
    }

    // Ended on the first day or later, the oldest first. A long break is made up for from 30 days before
    // the last pass that worked, or from the oldest run that one left open
    private fun sessions(state: HealthState): List<HealthSession> {
        val firstDay = state.since?.atStartOfDay(zone)?.toInstant() ?: return emptyList()
        val start = state.lastPass?.let { minOf(it, now) - BEFORE_LAST_PASS } ?: firstDay
        val oldestOpen = state.open.values.filter { it.passes < MOST_IN_VAIN }.minOfOrNull { it.end } ?: start
        val from = maxOf(firstDay, minOf(start, oldestOpen))
        return source.sessionsEndedFrom(from, firstDay).sortedBy { it.span.end }
    }

    private fun isRecent(run: GivenRun) = now < run.at + TRIED_FOR

    fun foundActivities(): List<HealthActivity> {
        // The pass worked only when this does too
        val readAt = pass.readAt
        pass.readAt = null
        val granted = grantedWhenConnected() ?: return emptyList()
        val state = states.read()
        val new = sessions(state).filter { it.id !in state.handled && healthActivityType(it.type) != null }
        val activities = mutableListOf<HealthActivity>()
        val reading = Reading(state, granted)
        reading.each(new) { session, data -> activities += activityOf(session, data ?: NO_DATA) }
        if (reading.failed != state.failed) states.change { it.copy(failed = reading.failed) }
        // There is no count of the missed ones to tell it by
        if (activities.isEmpty()) reading.usedUp?.let { throw it }
        pass.open += activities.associate { it.session.id to it.session.span.end }
        if (reading.left > 0) pass.hasMore = true
        else if (reading.missed == 0) pass.readAt = readAt
        return activities.sortedBy { it.session.span.end }
    }

    private fun activityOf(session: HealthSession, data: SessionData): HealthActivity {
        val run = healthRun(session, data, zone)
        val beats = data.heart
            .filter { it.bpm in BPM && it.time >= session.span.start && it.time <= session.span.end }
            .map { it.bpm.toDouble() }
        return HealthActivity(
            session = session,
            type = checkNotNull(healthActivityType(session.type)),
            durationS = run.movingS,
            distanceM = run.distanceM.takeIf { it > 0 },
            avgHr = if (beats.isEmpty()) null else beats.average(),
            maxHr = beats.maxOrNull(),
            ascentM = run.ascentM?.takeIf { it > 0 },
        )
    }

    // The runs that ended before the first day, so that each is either a past or a new one
    fun pastCount(): PastCount {
        val granted = grantedOrThrow()
        val history = listPast(granted)
        val handled = states.read().handled
        return PastCount(history.count { it.id !in handled }, firstDay().minusSeconds(1))
    }

    // The newest first. Fewer than the limit when the time is short, none only when none are left
    fun pastRuns(before: Instant, excluding: Set<String>, limit: Int): List<HealthRun> {
        val granted = grantedOrThrow()
        val handled = states.read().handled
        val last = before.truncatedTo(ChronoUnit.SECONDS)
        val left = (pass.history ?: listPast(granted))
            .filter { it.id !in handled && it.id !in excluding }
            .filter { it.span.end.truncatedTo(ChronoUnit.SECONDS) <= last }
        val runs = mutableListOf<HealthRun>()
        var points = 0
        for (session in left.take(limit)) {
            if (runs.isNotEmpty() && (!hasTime() || points > FULL_FROM)) break
            val data = try {
                source.dataOrNull(session, granted)
            } catch (e: Exception) {
                if (!isUsedUp(e)) throw e
                // The next page begins with it
                if (runs.isNotEmpty()) break
                if (!isGivenUp(session.id)) throw e
                null
            }
            val run = healthRun(session, data ?: NO_DATA, zone)
            runs += run
            points += run.track.size
        }
        pass.past += runs.map { it.session.id }
        return runs
    }

    // Whether a past run could not be read for a day. The pages have an order, so it holds up those after it
    private fun isGivenUp(id: String): Boolean {
        val since = firstTime(states.read().failed[id])
        states.change { it.copy(failed = it.failed + (id to since)) }
        return now >= since + TRIED_FOR
    }

    private fun listPast(granted: Set<HealthGrant>): List<HealthSession> {
        val firstDay = firstDay()
        val from = if (HealthGrant.HISTORY in granted) Instant.EPOCH else firstDay - PAST_WITHOUT_HISTORY
        return source.sessionsEndedFrom(from)
            .filter { it.span.end < firstDay && healthActivityType(it.type) == null }
            .sortedByDescending { it.span.end }
            .also { pass.history = it }
    }

    private fun firstDay(): Instant = checkNotNull(states.read().since).atStartOfDay(zone).toInstant()

    // Whether another pass finds more at once
    fun markHandled(ids: List<String>): Boolean {
        val done = ids.toSet()
        if (ids.isNotEmpty() && pass.past.containsAll(ids)) {
            // Not of a pass, which may be under way
            states.change { it.copy(failed = it.failed - done, handled = it.handled + done) }
            pass.past -= done
            return false
        }
        if (states.read().since == null) return false
        states.change { state ->
            val given = ids.mapNotNull { id ->
                pass.given[id]?.let { parts -> id to GivenRun(state.recent[id]?.at ?: now, parts) }
            }
            state.copy(
                lastPass = pass.readAt ?: state.lastPass,
                held = state.held - done,
                failed = state.failed - done,
                recent = (state.recent + given)
                    .filterValues { isRecent(it) && !it.parts.containsAll(RunPart.entries) },
                handled = state.handled + done,
                // Of the pass that lastPass is of
                open = if (pass.readAt == null) state.open - done else openAfter(state, done),
            )
        }
        pass.given -= done
        pass.open -= done
        // Something was handled, so that this comes to an end
        return pass.hasMore && ids.isNotEmpty()
    }

    // A run held back for its distance wasn't given to the app
    private fun openAfter(state: HealthState, done: Set<String>): Map<String, OpenSession> =
        (pass.open - done).mapValues { (id, end) ->
            val before = state.open[id]?.passes ?: 0
            OpenSession(end, if (state.held[id]?.let { isHeld(it, now) } == true) before else before + 1)
        }

    fun forget(ids: List<String>) = states.change { state ->
        state.copy(
            failed = state.failed - ids.toSet(),
            recent = state.recent - ids.toSet(),
            handled = state.handled - ids.toSet(),
        )
    }

    fun deletedRuns(): Deleted {
        grantedOrThrow()
        val deleted = deletedSince(states.read().token) ?: Deleted(emptyList(), source.newToken())
        pass.anchor = deleted.anchor
        pass.history = pass.history?.filter { it.id !in deleted.ids }
        return deleted
    }

    // null when the token is missing or has expired: what was deleted meanwhile stays unknown
    private fun deletedSince(token: String?): Deleted? {
        var next = token ?: return null
        val ids = mutableListOf<String>()
        do {
            val page = source.deletions(next) ?: return null
            ids += page.ids
            next = page.next
        } while (page.hasMore)
        return Deleted(ids, next)
    }

    fun confirmDeleted(anchor: String) {
        if (anchor != pass.anchor) throw UnknownAnchor()
        states.change { it.copy(token = anchor) }
    }

    fun nameOf(packageName: String): String = source.nameOf(packageName)?.takeIf(String::isNotBlank) ?: "Health Connect"
}

private fun partsOf(run: HealthRun): Set<RunPart> = buildSet {
    if (run.distanceM > 0) add(RunPart.DISTANCE)
    if (run.avgHr != null || run.track.any { it.hr != null }) add(RunPart.HEART_RATE)
    if (run.ascentM != null) add(RunPart.CLIMB)
    if (run.steps.isNotEmpty()) add(RunPart.LAPS)
}
