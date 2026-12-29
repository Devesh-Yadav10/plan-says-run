import { easeOff, goAway, slotOf } from './adjust.js';
import { plannedDate } from './acrossweeks.js';
import { withConditions } from './conditions.js';
import { daysBetween, mondayOf, windowEnd } from './dates.js';
import { EngineError } from './errors.js';
import { logFor, runById, runByPlannedId } from './log.js';
import { plannedId } from './operations.js';
import { addActivity } from './plannedactivity.js';
import { sessionId } from './steps.js';
import { isTakenOver } from './takenover.js';
import { addTuneUp } from './tuneup.js';
import type {
  IsoDate,
  Plan,
  PlanRequest,
  Proposal,
  RunSession,
  Session,
  SessionLog,
  TakenWorkout,
  TuneUpSession,
} from './types.js';

type RaceRequest = Extract<PlanRequest, { kind: 'race' }>;

// The plan here that took over the same one before. waiting: ids of its sessions done on a treadmill
// whose speeds are still to be typed
export type PlanHere = { readonly plan: Plan; readonly waiting: readonly string[] };

const sessionsOf = (plan: Plan): Session[] => plan.weeks.flatMap((w) => w.sessions);

// The session in the first slot from its own on whose id and planned id are both free
export function inFreeSlot<S extends Session>(s: S, used: ReadonlySet<string>): S {
  let slot = slotOf(s.id);
  const idsIn = (at: number) => [s.date, plannedDate(s)].map((day) => sessionId(day, s.kind, at));
  while (idsIn(slot).some((id) => used.has(id))) slot++;
  return slot === slotOf(s.id) ? s : { ...s, id: sessionId(s.date, s.kind, slot) };
}

// The run on a day that is not to come. Its planned day stays known while the plan has it
function asRun(s: RunSession, request: Pick<RaceRequest, 'startDate' | 'race'>, today: IsoDate) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { movedFrom, ...run } =
    s.date > today ? { ...s, date: today, id: sessionId(today, 'run', slotOf(s.id)) } : s;
  const planned = plannedDate(s);
  const isInPlan = planned >= request.startDate && mondayOf(planned) <= mondayOf(request.race.date);
  return isInPlan && planned !== run.date ? { ...run, movedFrom: planned } : run;
}

export type KeptRuns = {
  readonly runs: readonly RunSession[];
  readonly log: readonly SessionLog[];
  readonly workouts: readonly TakenWorkout[]; // those that are new, or take the place of what they were
};

// What is done in the plan here stays, and wins on its day; a workout taken over before stays also when
// it is no longer among `workouts`
export function keptRuns(
  { plan, waiting }: PlanHere,
  workouts: readonly TakenWorkout[],
  request: RaceRequest,
  today: IsoDate,
): KeptRuns {
  const done = sessionsOf(plan)
    .filter((s): s is RunSession => s.kind === 'run' && s.date >= request.startDate)
    .filter((s) => waiting.includes(s.id) || logFor(plan, s.id)?.status === 'done');
  const runIdOf = (s: RunSession) => logFor(plan, s.id)?.runId;
  const ours = done.filter((s) => !isTakenOver(s));
  const oursOn = new Set(ours.map((s) => (s.date > today ? today : s.date)));
  const oursRan = new Set(ours.flatMap((s) => runIdOf(s) ?? []));
  const taken = workouts.filter((w) => !oursOn.has(w.date) && !oursRan.has(w.runId));
  const isAgain = (s: RunSession): boolean => {
    const runId = runIdOf(s);
    // Without its run, which was deleted, only the day tells
    return taken.some((w) => (runId === undefined ? w.date === s.date : w.runId === runId));
  };
  const used = new Set<string>();
  const runs: RunSession[] = [];
  const log: SessionLog[] = [];
  for (const s of done.filter((x) => !isTakenOver(x) || !isAgain(x))) {
    const kept = inFreeSlot(asRun(s, request, today), used);
    used.add(kept.id).add(plannedId(kept));
    runs.push(kept);
    const entry = logFor(plan, s.id);
    if (entry) log.push({ ...entry, sessionId: kept.id, date: kept.date });
  }
  return { runs, log, workouts: taken };
}

// The slots of the workouts taken over before, by their run: a session keeps its id, so its log finds it
// when the update is undone
export function takenSlots(plan: Plan): ReadonlyMap<string, number> {
  return new Map(
    sessionsOf(plan)
      .filter(isTakenOver)
      .flatMap((s): [string, number][] => {
        const runId = logFor(plan, s.id)?.runId;
        return runId === undefined ? [] : [[runId, slotOf(s.id)]];
      }),
  );
}

// Logs of runs `from` has as skipped that `plan` holds on the same day, without a log
export function skipsFrom(from: Plan, plan: Plan): SessionLog[] {
  return (from.log ?? []).flatMap((entry): SessionLog[] => {
    const was = entry.status === 'skipped' ? runById(from, entry.sessionId) : undefined;
    const now = was && runByPlannedId(plan, plannedId(was));
    if (!now || now.date !== was.date || isTakenOver(now) || logFor(plan, now.id)) return [];
    return [{ ...entry, sessionId: now.id }];
  });
}

// Places what the runner planned in `here` from today on in `plan` too, in the order it was made. What
// no longer fits is left out
export function placedAgain(plan: Plan, { plan: here, waiting }: PlanHere, today: IsoDate): Plan {
  const records = here.adjustments ?? [];
  const conditions = records.filter((r) => r.kind === 'heat' || r.kind === 'altitude');
  const conditioned =
    conditions.length === 0
      ? plan
      : withConditions({ ...plan, adjustments: [...(plan.adjustments ?? []), ...conditions] });
  const tuneUps = sessionsOf(here)
    .filter((s): s is TuneUpSession => s.kind === 'tuneUp' && s.date >= today)
    .map(({ date, distanceM, name, targetTimeS, goal }) => (p: Plan) => {
      const race = {
        date,
        distanceM,
        ...(name !== undefined && { name }),
        ...(goal && { goalTimeS: targetTimeS }),
      };
      return addTuneUp(p, race, today, waiting);
    });
  const fromToday = (start: IsoDate): IsoDate => (start < today ? today : start);
  const others = records.map((r) => (p: Plan): Proposal | undefined => {
    if (r.kind === 'away' && r.trip.end >= today) {
      return goAway(p, { ...r.trip, start: fromToday(r.trip.start) }, today, waiting);
    }
    if (r.kind === 'easing' && windowEnd(r.window) >= today) {
      const start = fromToday(r.window.start);
      const days = daysBetween(start, windowEnd(r.window)) + 1;
      return easeOff(p, { start, days }, today, waiting);
    }
    if (r.kind === 'activity' && r.date >= today) {
      const { date, type, minutes, effort } = r;
      const activity = { date, type, minutes, ...(effort !== undefined && { effort }) };
      return addActivity(p, activity, today, waiting);
    }
    return undefined;
  });
  return [...tuneUps, ...others].reduce((p, place) => {
    try {
      return place(p)?.proposed ?? p;
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      return p;
    }
  }, conditioned);
}
