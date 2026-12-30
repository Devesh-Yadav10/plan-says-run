import { weekOn } from './acrossweeks.js';
import { seaLevel } from './conditions.js';
import { InvalidRequestError } from './errors.js';
import {
  countsForPaceCheck,
  doneDays,
  logFor,
  logSession,
  runById,
  runByPlannedId,
} from './log.js';
import { deepEqual, moveSession, relocated, sameWorkout } from './operations.js';
import { matchRecording, treadmillSpeeds } from './recording.js';
import type {
  FoundRun,
  IsoDate,
  MovedFrom,
  Plan,
  RunImport,
  RunLink,
  RunSession,
  SentWorkout,
  SessionLog,
  TreadmillResult,
} from './types.js';
import { watchWorkout } from './watch.js';

// Moves the session to the day it was run. waiting: ids of sessions done on a treadmill whose speeds
// are still to be typed; they stay on their day, as a logged session does. until: as in moveSession
export function onRunDay(
  plan: Plan,
  session: RunSession,
  runDate: IsoDate,
  waiting: readonly string[],
  until?: IsoDate,
): { readonly plan: Plan; readonly session: RunSession; readonly movedFrom?: MovedFrom } {
  if (runDate === session.date || doneDays(plan, waiting).has(runDate)) return { plan, session };
  // Runs swap within a week only: across weeks the runner has to ask for it
  const week = weekOn(plan, runDate);
  const hasRun = week?.sessions.some((s) => s.kind === 'run' && s.date === runDate);
  if (hasRun && week !== weekOn(plan, session.date)) return { plan, session };
  let target: Plan;
  try {
    target = moveSession(plan, session.id, runDate, until, { recorded: true }).proposed;
  } catch (e) {
    if (!(e instanceof InvalidRequestError)) throw e;
    // The day cannot take the session (a race, a tune-up, out of range): the run still counts, on
    // the session's day
    return { plan, session };
  }
  const moved = runById(target, relocated(session, runDate).id);
  if (!moved) throw new Error(`run ${session.id} is gone from its own move`);
  // Its week can plan another workout for that day by now, which is not the one that was run
  if (!sameWorkout(seaLevel(moved), seaLevel(session))) return { plan, session };
  return { plan: target, session: moved, movedFrom: { sessionId: session.id, date: session.date } };
}

// The same for a treadmill run. Heat or altitude can add or take away the paces with the day; whether
// speeds are asked is settled for the session as it was run, so it then stays on its own day
export function onTreadmillDay(...args: Parameters<typeof onRunDay>): ReturnType<typeof onRunDay> {
  const [plan, session] = args;
  const moved = onRunDay(...args);
  return countsForPaceCheck(moved.session) === countsForPaceCheck(session)
    ? moved
    : { plan, session };
}

// A run done before its planned day is logged on that day, even when it is after today
export const logDay = (date: IsoDate, today: IsoDate): IsoDate => (date > today ? date : today);

// Logs a treadmill run with its speeds, when its session needs them. waiting, until: as in onRunDay
export function logTreadmillRun(
  plan: Plan,
  session: RunSession,
  run: Omit<FoundRun, 'steps'> & Pick<SessionLog, 'repKph' | 'repUnit'>,
  today: IsoDate,
  waiting: readonly string[],
  until?: IsoDate,
): RunLink {
  const placed = onTreadmillDay(plan, session, run.date, waiting, until);
  const { id, date } = placed.session;
  const entry: SessionLog = {
    sessionId: id,
    date,
    status: 'done',
    where: 'treadmill',
    runId: run.runId,
    ...(run.effort !== undefined && { effort: run.effort }),
    ...(run.repKph !== undefined && { repKph: run.repKph }),
    ...(run.repUnit !== undefined && { repUnit: run.repUnit }),
  };
  return {
    plan: logSession(placed.plan, entry, logDay(date, today)),
    sessionId: id,
    ...(placed.movedFrom && { movedFrom: placed.movedFrom }),
  };
}

// Decides what to log for a finished run of the workout sent to the watch. waiting, until: as in
// onRunDay
export function importRun(
  plan: Plan,
  sent: SentWorkout,
  run: FoundRun,
  today: IsoDate,
  waiting: readonly string[] = [],
  until?: IsoDate,
): RunImport {
  const session = runByPlannedId(plan, sent.plannedId);
  if (!session) return { kind: 'skipped', reason: 'gone' };
  if (logFor(plan, session.id)) return { kind: 'skipped', reason: 'alreadyLogged' };
  if (sent.workout.location === 'indoor')
    return countsForPaceCheck(session)
      ? { kind: 'treadmill', sessionId: session.id, date: run.date }
      : { kind: 'logged', ...logTreadmillRun(plan, session, run, today, waiting, until) };

  // Neither a move (the id and date) nor the unit it was sent in changes what the runner ran. A field
  // added to WatchWorkout later must be left out here when the sent workout lacks it, or every run
  // sent before the update counts as changed
  const { sessionId: sentId, date: sentDate } = sent.workout;
  const changed = !(['km', 'mi'] as const).some((unit) =>
    deepEqual(
      { ...watchWorkout(session, 'outdoor', unit), sessionId: sentId, date: sentDate },
      sent.workout,
    ),
  );
  const placed = onRunDay(plan, session, run.date, waiting, until);
  const { id, date } = placed.session;
  const match =
    !changed && countsForPaceCheck(placed.session)
      ? matchRecording(placed.session, { steps: run.steps })
      : undefined;
  const entry: SessionLog = {
    sessionId: id,
    date,
    status: 'done',
    where: 'outdoors',
    runId: run.runId,
    ...(run.effort !== undefined && { effort: run.effort }),
    ...(match && 'repKph' in match && { repKph: match.repKph }),
  };
  return {
    kind: 'logged',
    plan: logSession(placed.plan, entry, logDay(date, today)),
    sessionId: id,
    ...(placed.movedFrom && { movedFrom: placed.movedFrom }),
  };
}

// The same for a run of our watch app, which knows its session and speeds. It waits only for what the
// watch could not tell: the effort, or the speeds of reps that were not run
export function importTreadmill(
  plan: Plan,
  result: TreadmillResult,
  run: Omit<FoundRun, 'steps'>,
  today: IsoDate,
  waiting: readonly string[] = [],
  until?: IsoDate,
): RunImport {
  const session = runByPlannedId(plan, result.plannedId);
  if (!session) return { kind: 'skipped', reason: 'gone' };
  if (logFor(plan, session.id)) return { kind: 'skipped', reason: 'alreadyLogged' };
  const log = (speeds: Pick<SessionLog, 'repKph' | 'repUnit'>): RunImport => ({
    kind: 'logged',
    ...logTreadmillRun(plan, session, { ...run, ...speeds }, today, waiting, until),
  });
  if (!countsForPaceCheck(session)) return log({});
  const speeds = treadmillSpeeds(session, result);
  if (speeds?.isComplete && run.effort !== undefined) return log(speeds);
  return {
    kind: 'treadmill',
    sessionId: session.id,
    date: run.date,
    ...(speeds && { speeds }),
  };
}
