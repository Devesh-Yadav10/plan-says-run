package run.plansays.watch

import java.time.Duration
import java.time.LocalDate
import java.time.ZonedDateTime

// null when new runs may not be looked for: not connected, or not allowed while the app is closed. state:
// of the import, which this never changes
internal fun healthRunList(source: HealthSource, state: HealthState, turn: Turn, now: ZonedDateTime): RunList? {
    val since = state.since ?: return null
    if (source.phone != PhoneHealth.READY || !source.offersBackground) return null
    val granted = source.granted()
    if (HealthGrant.RUNS !in granted || HealthGrant.BACKGROUND !in granted) return null
    return HealthRunList(source, state, since, granted, turn, now)
}

// The runs in Health Connect
private class HealthRunList(
    private val source: HealthSource,
    private val state: HealthState,
    override val since: LocalDate,
    private val granted: Set<HealthGrant>,
    private val turn: Turn,
    private val now: ZonedDateTime,
) : RunList {
    // Android limits how much is read, so the data only of runs that can be told about
    override fun ask(oldest: LocalDate, newest: LocalDate, newOnes: (List<TimedRun>) -> Set<String>): Answer {
        val runs = source.sessionsEndedFrom(startOf(oldest), startOf(since))
            .filter { healthActivityType(it.type) == null }
        val new = newOnes(runs)
        val finished = readAll(runs.filter { it.id in new })
        return Answer.Runs(runs.mapNotNull { finished[it.id] })
    }

    private fun startOf(day: LocalDate) = day.atStartOfDay(now.zone).toInstant()

    // By their ids. One run can take all the time, so those that did or are long come last
    private fun readAll(runs: List<HealthSession>): Map<String, FinishedRun> {
        val finished = mutableMapOf<String, FinishedRun>()
        var failure: Exception? = null
        val order = compareBy<HealthSession>(
            { it.id in state.failed },
            { Duration.between(it.span.start, it.span.end) },
        )
        for (session in runs.sortedWith(order)) {
            if (!turn.hasTime) break
            try {
                read(session)?.let { finished[it.id] = it }
            } catch (e: Exception) {
                if (!isUsedUp(e)) throw e
                failure = e
            }
        }
        if (finished.isEmpty()) failure?.let { throw it }
        return finished
    }

    // null: one the app would not take in yet either
    private fun read(session: HealthSession): FinishedRun? {
        val run = healthRun(session, source.dataOrNull(session, granted) ?: return null, now.zone)
        val seenAt = state.held[session.id] ?: now.toInstant()
        if (HealthGrant.DISTANCE in granted && run.distanceM == 0.0 && isHeld(seenAt, now.toInstant())) return null
        return FinishedRun(
            id = session.id,
            countedDay = session.span.end.atZone(now.zone).toLocalDate(),
            span = session.span,
            movingS = run.movingS,
            distanceM = run.distanceM,
            isAnalyzed = true,
        )
    }

    override fun stop() = turn.stop()
}
