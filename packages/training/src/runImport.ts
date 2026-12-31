import {
  EFFORT_RANGE,
  HR_SAMPLE_RANGE,
  InvalidRequestError,
  chainEnd,
  checkRunRecord,
  countedRuns,
  countsForPaceCheck,
  daysBetween,
  deepEqual,
  importRun,
  importTreadmill,
  isInstant,
  isFromTakeover,
  linkRun,
  logDay,
  logFor,
  logSession,
  logTreadmillRun,
  matchRuns,
  needsSpeeds,
  pacedReps,
  plannedId,
  plannedSnapshot,
  relinkWithReps,
  runByPlannedId,
  sourceOf,
  unlinkLog,
  unlinkRun,
  withCopies,
} from '@plansays/engine';
import type {
  IsoDate,
  Plan,
  RunImport,
  RunPlanned,
  RunRecord,
  RunSession,
  RunSummary,
  SentWorkout,
  SessionLog,
  TreadmillResult,
  TreadmillSpeeds,
} from '@plansays/engine';
import type { ChainState } from './plan.js';
import { shapeBars } from './shape.js';

// How long a sent workout stays recorded, so a run started early can still be imported
export const IMPORT_KEEP_DAYS = 14;

// Plain copies of the shapes the phone reads from Health, so this package never needs the plugin
// t: moving seconds; d: metres so far; hr: average bpm over the 5 s before t
export type FoundTrackPoint = { t: number; d: number; hr?: number };
// name is the source's name, which for Apple sources is the device's name
export type FoundSource = { bundleId: string; name: string };
export type FoundRun = {
  readonly workoutId: string;
  // Absent for a run started in the Workout app
  readonly planId?: string;
  readonly start: string;
  readonly end: string;
  readonly indoor: boolean;
  readonly distanceM: number;
  readonly movingS: number;
  readonly elapsedS: number;
  readonly steps: readonly { durationS: number; distanceM: number }[];
  readonly effort?: number;
  readonly track: readonly FoundTrackPoint[];
  readonly source: FoundSource;
  readonly ascentM?: number;
  readonly descentM?: number;
  // For a run without a heart-rate curve
  readonly avgHr?: number;
  // What our watch app says about a treadmill run it recorded
  readonly treadmill?: TreadmillResult;
};
export type HistoryRun = Omit<FoundRun, 'planId' | 'steps'>;

// A workout sent to the watch, keyed in the sent record by the plan id the watch knows
export type SentEntry = SentWorkout;

// Items name their session by planned id: a move or an undo hands a session's id to another run
export type ImportState = {
  // Imported logs whose effort the Watch rating still sets, while the log equals `entry`,
  // the entry the import last wrote, apart from its session id and date
  readonly fromWatch: readonly {
    plannedId: string;
    workoutId: string;
    date: IsoDate;
    entry: SessionLog;
    // Matched as a run of another app; absent for our own workout and in items from before 0.8.10
    matched?: true;
  }[];
  // Treadmill runs waiting for the speeds the runner typed. planId is the archive id of the plan the
  // run is in, as the plan after it can have a session with the same planned id
  readonly treadmill: readonly {
    planId: string;
    plannedId: string;
    date: IsoDate;
    workoutId?: string;
    effort?: number;
    // From our watch app; an effort alone then logs a run with all of them
    speeds?: TreadmillSpeeds;
  }[];
};

// What the phone reads before an import. date: the local day the run ended, or today when its end
// is not an instant
export type ImportInput = {
  readonly runs: readonly (FoundRun & { date: IsoDate })[];
  // Workouts whose plan stayed unreadable, recorded without a plan
  readonly unreadable: readonly (HistoryRun & { date: IsoDate })[];
  readonly sent: Readonly<Record<string, SentEntry>> | 'unreadable';
  // Records the runs without logging them in the plan
  readonly recordOnly: boolean;
  readonly fromWatch: ImportState['fromWatch'];
  readonly treadmill: ImportState['treadmill'];
  // Health's ratings of the found runs and of the fromWatch and treadmill workouts; empty when
  // recordOnly
  readonly efforts: readonly { workoutId: string; effort?: number }[];
  // The undo entry of a move the import makes in the current plan
  readonly moveEntryId: string;
};

type Key = 'current' | 'next';

export type ImportOutcome = {
  readonly kind: 'import';
  // Moves in the current plan; a move in the follower has no undo, as the follower has no history
  readonly moved: readonly { sessionId: string; fromDate: IsoDate }[];
  readonly imported: readonly { key: Key; sessionId: string; date: IsoDate }[];
  readonly newTreadmill: readonly { key: Key; sessionId: string; date: IsoDate }[];
  // Runs the import could not log, by workout id, with the day they were run
  readonly unlogged: readonly { workoutId: string; date: IsoDate }[];
  // Sessions logged or re-logged, in order
  readonly logged: readonly string[];
  readonly handledWorkoutIds: readonly string[];
  readonly handledPlanIds: readonly string[];
  // At most one per acknowledged run, with its track; none when the core fields are invalid
  readonly records: readonly RunRecord[];
  // The sent record is unreadable and found runs were held back for it
  readonly waiting: boolean;
  // The import changed the follower in place
  readonly followerChanged: boolean;
  readonly state: ImportState;
  // Data the import dropped or could not use, for the phone's log
  readonly warnings: readonly string[];
};

// The import logged these sessions itself, so a missing one means its contract broke
export class ImportInvariantError extends Error {
  override readonly name = 'ImportInvariantError';
}

export function runAt(plan: Plan, id: string): RunSession {
  const session = plan.weeks.flatMap((w) => w.sessions).find((s) => s.id === id);
  if (session?.kind !== 'run') throw new ImportInvariantError(`No run ${id} after the import`);
  return session;
}

function logOf(plan: Plan, sessionId: string): SessionLog {
  const log = logFor(plan, sessionId);
  if (log === undefined) throw new ImportInvariantError(`No log for ${sessionId} after the import`);
  return log;
}

// The snapshot keeps the shape, so the run's row still shows it after the plan changes
export const snapshot = (
  plan: Plan,
  session: RunSession,
  log: SessionLog | undefined,
): RunPlanned => ({
  ...plannedSnapshot(session, log),
  shape: shapeBars(session, plan.profile),
});

export function withoutPlanned<T extends RunRecord | RunSummary>(run: T): Omit<T, 'planned'> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { planned, ...rest } = run;
  return rest;
}

const inRange = (v: number, range: { min: number; max: number }) =>
  v >= range.min && v <= range.max;

// A Watch rating as the log takes it: whole, from 1 to 10; undefined otherwise
function effortOf(rating: number | undefined): number | undefined {
  if (rating === undefined) return undefined;
  const whole = Math.round(rating);
  return inRange(whole, EFFORT_RANGE) ? whole : undefined;
}

type Warn = (message: string) => void;

// Fixes values the engine would reject so one bad field does not lose the run: the effort is
// rounded (half up) or dropped, and a heart rate outside the plausible range keeps the point
// without its heart rate.
function normalised<T extends HistoryRun>(run: T, warn: Warn): T {
  const { effort: rating, ...rest } = run;
  const effort = effortOf(rating);
  if (rating !== undefined && effort === undefined) {
    warn(`Dropping the effort of the run ${run.workoutId}`);
  }
  const implausible = (p: FoundTrackPoint) => p.hr !== undefined && !inRange(p.hr, HR_SAMPLE_RANGE);
  const dropped = run.track.filter(implausible).length;
  if (dropped > 0) warn(`Dropping ${dropped} heart rates of the run ${run.workoutId}`);
  const track: readonly FoundTrackPoint[] = run.track.map((p) =>
    implausible(p) ? { t: p.t, d: p.d } : p,
  );
  return { ...rest, ...(effort !== undefined && { effort }), track } as T;
}

const isIn = (field: string, key: string) =>
  field === key || field.startsWith(`${key}[`) || field.startsWith(`${key}.`);

// The record with as much of the watch's data as the engine accepts: a record rejected for its
// track is kept without it, one rejected for its steps or snapshot without both, one rejected
// for its climbing or its average heart rate without that. undefined, with a warning, when the core
// (id, times, distance) fails.
export function recordOf(
  run: FoundRun | HistoryRun,
  date: IsoDate,
  warn: Warn,
  planned?: RunPlanned,
): RunRecord | undefined {
  const { treadmill } = run;
  // A step skipped in a pause was not run, and a record takes no step without a time
  const steps =
    treadmill?.steps.filter((s) => s.durationS > 0) ?? ('steps' in run ? run.steps : []);
  const core = {
    id: run.workoutId,
    source: sourceOf(run.source),
    start: run.start,
    end: run.end,
    date,
    location: run.indoor || treadmill ? 'indoor' : 'outdoor',
    distanceM: run.distanceM,
    ...(treadmill && { distanceFrom: 'speed' }),
    movingS: run.movingS,
    elapsedS: run.elapsedS,
    ...(run.effort !== undefined && { effort: run.effort }),
  };
  let extras = {
    ...(steps.length > 0 && { steps }),
    ...(planned !== undefined && { planned }),
  };
  let climb = {
    ...(run.ascentM !== undefined && { ascentM: run.ascentM }),
    ...(run.descentM !== undefined && { descentM: run.descentM }),
  };
  let average = { ...(run.avgHr !== undefined && { avgHr: run.avgHr }) };
  let track = run.track;
  // At most one retry each for the track, the steps, the climbing and the average heart rate
  for (let tries = 0; tries < 5; tries++) {
    try {
      return checkRunRecord({ ...core, ...extras, ...climb, ...average, track });
    } catch (e) {
      if (!(e instanceof InvalidRequestError)) throw e;
      if (isIn(e.field, 'run.track')) {
        warn(`Keeping the run ${run.workoutId} without its track: ${e.message}`);
        track = [];
      } else if (isIn(e.field, 'run.steps') || isIn(e.field, 'run.planned')) {
        warn(`Keeping the run ${run.workoutId} without its steps: ${e.message}`);
        extras = {};
      } else if (isIn(e.field, 'run.ascentM') || isIn(e.field, 'run.descentM')) {
        warn(`Keeping the run ${run.workoutId} without its climbing: ${e.message}`);
        climb = {};
      } else if (isIn(e.field, 'run.avgHr')) {
        warn(`Keeping the run ${run.workoutId} without its average heart rate: ${e.message}`);
        average = {};
      } else {
        warn(`Keeping no record of the run ${run.workoutId}: ${e.message}`);
        return undefined;
      }
    }
  }
  throw new ImportInvariantError(`The record of ${run.workoutId} stayed invalid`);
}

// planId: the archive id of `plan`
export function pruneImportState(
  state: ImportState,
  plan: Plan,
  planId: string,
  today: IsoDate,
): ImportState {
  const recent = (item: { date: IsoDate }) => daysBetween(item.date, today) <= IMPORT_KEEP_DAYS;
  return {
    fromWatch: state.fromWatch.filter(recent),
    // An item whose session is gone stays: an undo can bring the session back
    treadmill: state.treadmill.filter((t) => {
      if (!recent(t)) return false;
      const session = t.planId === planId ? runByPlannedId(plan, t.plannedId) : undefined;
      return !(session && logFor(plan, session.id));
    }),
  };
}

// Only runs Plan Says Run holds a record for are acted on; their logs stay done without the link
export function applyDeletions(
  plan: Plan,
  runIds: readonly string[],
  deletedIds: readonly string[],
): { plan: Plan; removed: string[] } {
  const held = new Set(runIds);
  const removed = [...new Set(deletedIds)].filter((id) => held.has(id));
  return { plan: removed.reduce((p, id) => unlinkRun(p, id), plan), removed };
}

// Undo of the import's move re-dates the log without changing it
const isAsWritten = (log: SessionLog, entry: SessionLog): boolean =>
  deepEqual({ ...log, sessionId: entry.sessionId, date: entry.date }, entry);

// Done with a workout of ours: sent to the watch, or recorded by our watch app
export const isOurs = (run: Pick<FoundRun, 'planId' | 'treadmill'>): boolean =>
  run.planId !== undefined || run.treadmill !== undefined;

// Whether a waiting run needs only its effort. The session can get other reps while the run waits
export const hasAllSpeeds = (session: RunSession, speeds: TreadmillSpeeds | undefined): boolean =>
  speeds?.isComplete === true && speeds.repKph.length === pacedReps(session, 'km').length;

// Those of our watch app after the others, the longest first: it gets a session done twice
const byLength = (runs: ImportInput['runs']): ImportInput['runs'] => [
  ...runs.filter((r) => r.treadmill === undefined),
  ...runs.filter((r) => r.treadmill !== undefined).sort((a, b) => b.distanceM - a.distanceM),
];

type StoredRun = Pick<
  RunSummary,
  'id' | 'start' | 'end' | 'steps' | 'location' | 'distanceM' | 'planned'
>;

// The runs of other apps that may be a planned run, one of each group of copies. A copy of a stored
// run was matched, unlinked or left alone before, unless a takeover brought that run and no plan has
// it, and a copy of a run of a sent workout is that
// workout's. The session of a held back run is not known yet, so nothing is matched on its day
function runsToMatch(
  unplanned: readonly RunRecord[],
  input: ImportInput,
  stored: readonly StoredRun[],
  linked: ReadonlySet<string>,
  heldDays: ReadonlySet<IsoDate>,
) {
  if (unplanned.length === 0) return [];
  const others = [...input.runs.filter(isOurs), ...input.unreadable]
    .filter((r) => isInstant(r.start) && isInstant(r.end))
    .map(({ workoutId, start, end }) => ({ id: workoutId, start, end }));
  const settled = stored.filter((r) => !isFromTakeover(r) || linked.has(r.id));
  const known = [...settled, ...others];
  const copies = withCopies([...known, ...unplanned], new Set(known.map((r) => r.id)));
  return countedRuns(
    unplanned
      .filter((r) => !copies.has(r.id) && !heldDays.has(r.date))
      .map((r) => ({ ...r, hasTrack: r.track.length > 0 })),
  );
}

// The plan side of a run import: logs the finished runs the watch found and refreshes Watch
// efforts. A run is logged in the plan of the chain that holds its planned session. In record-only
// mode every run is recorded and none is logged. A found run whose record is already stored (a
// restore on a new phone) is acknowledged without a record unless the import logs it from a sent
// workout. A new run of another app is logged as the planned run of its day it fits.
// A run of our watch app names its session, so it needs no sent workout. Read again, it changes nothing once
// it is linked, or was unlinked by hand.
// A treadmill run that waited for speeds its session doesn't need is logged without being asked for.
// A copy with laps takes the session over from one without, while the log is as the import wrote it.
// stored: the runs the document holds; linked: the runs a log names, also one of a past plan.
// doneStrength: the ids of a plan's strength that is done, which a run that moves leaves on its day.
// Returns the plans as the import left them; replaced: the runs of other apps whose session our own
// workout or a copy with laps took over.
export function importRuns(
  chain: ChainState,
  input: ImportInput,
  today: IsoDate,
  stored: readonly StoredRun[],
  linked: ReadonlySet<string>,
  doneStrength: (plan: Plan) => readonly string[] = () => [],
): { current: Plan; next?: Plan; outcome: ImportOutcome; replaced: ReadonlySet<string> } {
  const recorded = new Map(stored.map((r) => [r.id, r]));
  const readable = input.sent !== 'unreadable';
  const sent = input.sent === 'unreadable' ? {} : input.sent;
  const { recordOnly } = input;
  const ids = { current: chain.currentId, next: chain.next?.id };
  const start = { current: chain.current.plan, next: chain.next?.plan };
  // The plan ids the watch knows for each planned session
  const planIdsOf = new Map<string, string[]>();
  for (const [planId, { plannedId }] of Object.entries(sent)) {
    const held = planIdsOf.get(plannedId);
    if (held === undefined) planIdsOf.set(plannedId, [planId]);
    else held.push(planId);
  }
  let fromWatch = [...input.fromWatch];
  let treadmill = [...input.treadmill];
  const treadmillKey = (planId: string, plannedId: string) => JSON.stringify([planId, plannedId]);
  const waitingTreadmill = new Set(treadmill.map((t) => treadmillKey(t.planId, t.plannedId)));
  const plans = { ...start };
  const planOf = (key: Key): Plan => {
    const held = plans[key];
    if (held === undefined) throw new ImportInvariantError(`No ${key} plan in the import`);
    return held;
  };
  // The current plan's sessions after its chain end give way to the follower, as on the watch
  const end = start.next && chainEnd(start.current, start.next);
  const holderOf = (planned: string): Key | undefined => {
    const session = runByPlannedId(plans.current, planned);
    if (session !== undefined && (end === undefined || session.date <= end)) return 'current';
    return plans.next && runByPlannedId(plans.next, planned) ? 'next' : undefined;
  };
  const warnings: string[] = [];
  const warn: Warn = (message) => warnings.push(message);
  const moved: ImportOutcome['moved'][number][] = [];
  const handledWorkoutIds: string[] = [];
  const handledPlanIds = new Set<string>();
  const records: RunRecord[] = [];
  // undefined when no record could be made
  const record = (run: FoundRun | HistoryRun, date: IsoDate, planned?: RunPlanned) => {
    const made = recordOf(run, date, warn, planned);
    if (made !== undefined) records.push(made);
    return made;
  };
  const imported: ImportOutcome['imported'][number][] = [];
  const newTreadmill: ImportOutcome['newTreadmill'][number][] = [];
  const unlogged: ImportOutcome['unlogged'][number][] = [];
  const logged: string[] = [];
  // Runs of other apps, which may be a planned run; and the days of the runs held back
  const unplanned: RunRecord[] = [];
  const unplannedIds = new Set<string>();
  const heldDays = new Set<IsoDate>();
  const replaced = new Set<string>();
  // The first rating Health has for each workout
  const ratings = new Map<string, number | undefined>();
  for (const { workoutId, effort } of input.efforts) {
    if (!ratings.has(workoutId)) ratings.set(workoutId, effort);
  }
  const ratingOf = (workoutId: string | undefined) =>
    workoutId === undefined ? undefined : effortOf(ratings.get(workoutId));

  const idOf = (key: Key): string => {
    const id = ids[key];
    if (id === undefined) throw new ImportInvariantError(`No id of the ${key} plan`);
    return id;
  };
  // The sessions of a plan whose run still needs its treadmill speeds, and the strength that is done
  const waitingIn = (key: Key): string[] => [
    ...doneStrength(planOf(key)),
    ...planOf(key)
      .weeks.flatMap((w) => w.sessions)
      .filter(
        (s) => s.kind === 'run' && waitingTreadmill.has(treadmillKey(idOf(key), plannedId(s))),
      )
      .map((s) => s.id),
  ];
  // The run of an earlier import that gives its session to this one, unless the runner changed its
  // log. A sent workout is forgotten once its run is handled, so one that still has a run coming was
  // not logged from our own workout: only another app's run can hold its session. Our watch app can
  // record a session twice, as after a false start: the longer run then counts, unless the speeds of
  // the other are logged
  const matchedBefore = (key: Key, planned: string, run: FoundRun): string | undefined => {
    const { workoutId } = run;
    const session = runByPlannedId(planOf(key), planned);
    const log = session && logFor(planOf(key), session.id);
    const item = log
      ? input.fromWatch.find((f) => f.workoutId === log.runId && isAsWritten(log, f.entry))
      : input.treadmill.find((t) => t.planId === idOf(key) && t.plannedId === planned);
    if (item?.workoutId === undefined || item.workoutId === workoutId) return undefined;
    if (replaced.has(item.workoutId)) return undefined;
    const other = recorded.get(item.workoutId);
    if (run.treadmill && other && !('matched' in item)) {
      const isCopy = withCopies([other, { ...run, id: workoutId }], new Set([workoutId])).has(
        other.id,
      );
      const isLonger = run.distanceM > other.distanceM && log?.repKph === undefined;
      if (!isCopy && !isLonger) return undefined;
    }
    return item.workoutId;
  };
  // Notes a session `plan` logs with the run, also in place of another run
  const noteRelogged = (
    plan: Plan,
    sessionId: string,
    workoutId: string,
    date: IsoDate,
    matched: boolean,
  ) => {
    const planned = plannedId(runAt(plan, sessionId));
    fromWatch = fromWatch.filter((f) => f.plannedId !== planned);
    fromWatch.push({
      plannedId: planned,
      workoutId,
      date,
      entry: logOf(plan, sessionId),
      ...(matched && { matched }),
    });
    logged.push(sessionId);
  };
  // The same for a session the runner is told about
  const noteLogged = (
    key: Key,
    plan: Plan,
    sessionId: string,
    workoutId: string,
    date: IsoDate,
    matched: boolean,
  ) => {
    noteRelogged(plan, sessionId, workoutId, date, matched);
    imported.push({ key, sessionId, date });
  };
  // Notes a session whose run needs its treadmill speeds
  const noteWaiting = (
    key: Key,
    session: RunSession,
    run: { workoutId: string; effort?: number | undefined },
    date: IsoDate,
    speeds?: TreadmillSpeeds,
  ) => {
    const planId = idOf(key);
    const planned = plannedId(session);
    if (waitingTreadmill.has(treadmillKey(planId, planned))) return;
    waitingTreadmill.add(treadmillKey(planId, planned));
    treadmill.push({
      planId,
      plannedId: planned,
      date,
      workoutId: run.workoutId,
      ...(run.effort !== undefined && { effort: run.effort }),
      ...(speeds && { speeds }),
    });
    newTreadmill.push({ key, sessionId: session.id, date });
  };

  // Recorded without a plan, so the run is not lost; only logging it is given up
  for (const found of input.unreadable) {
    const { date, ...run } = normalised(found, warn);
    handledWorkoutIds.push(run.workoutId);
    if (recorded.has(run.workoutId)) continue;
    warn(`Not logging the workout ${run.workoutId}: its plan stayed unreadable`);
    if (!Number.isNaN(Date.parse(run.end))) record(run, date);
    if (!recordOnly) unlogged.push({ workoutId: run.workoutId, date });
  }
  for (const found of byLength(input.runs)) {
    const { date, ...run } = normalised(found, warn);
    const { treadmill: result } = run;
    const hasEnd = isInstant(run.end);
    const entry = run.planId === undefined ? undefined : sent[run.planId];
    const planned = result?.plannedId ?? entry?.plannedId;
    // Logged as its planned run, or held until the sent record can be read
    const logs = isOurs(run) && !recordOnly && (planned !== undefined || !readable);
    const held = recorded.get(run.workoutId);
    const isSettled = result !== undefined && (linked.has(run.workoutId) || !held?.planned);
    if (held && (!logs || !hasEnd || isSettled)) {
      handledWorkoutIds.push(run.workoutId);
      continue;
    }
    if (!hasEnd) {
      warn(`Skipping the run ${run.workoutId}: its end is not a date`);
      handledWorkoutIds.push(run.workoutId);
      if (isOurs(run) && !recordOnly) {
        unlogged.push({ workoutId: run.workoutId, date });
      }
      continue;
    }
    // A run of another app has no sent workout; it is matched after the runs that have one
    if (!isOurs(run) || recordOnly) {
      handledWorkoutIds.push(run.workoutId);
      // The first of two with one id counts
      if (unplannedIds.has(run.workoutId)) continue;
      unplannedIds.add(run.workoutId);
      const made = record(run, date);
      if (made !== undefined && !recordOnly) unplanned.push(made);
      continue;
    }
    if (planned === undefined) {
      // Without the record the run may still match a sent workout: keep it for a later import
      if (!readable) {
        heldDays.add(date);
        continue;
      }
      warn(`No sent workout for the run ${run.workoutId} (plan id ${run.planId})`);
      handledWorkoutIds.push(run.workoutId);
      unlogged.push({ workoutId: run.workoutId, date });
      record(run, date);
      continue;
    }
    handledWorkoutIds.push(run.workoutId);
    for (const planId of planIdsOf.get(planned) ?? []) handledPlanIds.add(planId);
    const key = holderOf(planned);
    // No plan of the chain holds the session any more
    if (key === undefined) {
      unlogged.push({ workoutId: run.workoutId, date });
      record(run, date);
      continue;
    }
    const matched = matchedBefore(key, planned, run);
    let plan = matched === undefined ? planOf(key) : unlinkLog(planOf(key), matched);
    let taken: RunImport;
    try {
      const { workoutId: runId, steps } = run;
      const effort = run.effort ?? ratingOf(runId);
      const done = { runId, date, ...(effort !== undefined && { effort }) };
      const context = [today, waitingIn(key), key === 'current' ? end : undefined] as const;
      taken = result
        ? importTreadmill(plan, result, done, ...context)
        : importRun(plan, entry as SentEntry, { ...done, steps }, ...context);
    } catch (e) {
      if (!(e instanceof InvalidRequestError)) throw e;
      // Acked anyway, so data the engine rejects cannot stop every later import
      warn(`Skipping the run ${run.workoutId}: ${e.message}`);
      unlogged.push({ workoutId: run.workoutId, date });
      record(run, date);
      continue;
    }
    if (matched !== undefined && taken.kind !== 'skipped') {
      replaced.add(matched);
      treadmill = treadmill.filter((t) => t.workoutId !== matched);
      waitingTreadmill.delete(treadmillKey(idOf(key), planned));
    }
    if (taken.kind === 'skipped' && taken.reason === 'gone') {
      unlogged.push({ workoutId: run.workoutId, date });
      record(run, date);
    }
    if (taken.kind === 'skipped' && taken.reason === 'alreadyLogged') {
      const session = runByPlannedId(plan, planned);
      if (session === undefined) {
        throw new ImportInvariantError(`No run ${planned} for an already logged run`);
      }
      const log = logFor(plan, session.id);
      const kept = record(run, date, snapshot(plan, session, log));
      // A log written by hand, or before records, gets its run so the run can be opened
      if (kept !== undefined && log?.status === 'done' && log.runId === undefined) {
        try {
          plan = logSession(
            plan,
            { ...log, runId: run.workoutId, runAttached: true },
            logDay(log.date, today),
          );
        } catch (e) {
          if (!(e instanceof InvalidRequestError)) throw e;
          warn(`Leaving the log of ${session.id} unlinked from ${run.workoutId}: ${e.message}`);
        }
      }
    }
    if (taken.kind === 'logged') {
      const { sessionId } = taken;
      plan = taken.plan;
      // A log carries a run id only when the run's record is kept
      if (!record(run, date, snapshot(plan, runAt(plan, sessionId), logOf(plan, sessionId)))) {
        plan = unlinkRun(plan, run.workoutId);
      }
      if (taken.movedFrom !== undefined && key === 'current') {
        moved.push({ sessionId, fromDate: taken.movedFrom.date });
      }
      noteLogged(key, plan, sessionId, run.workoutId, date, false);
    } else if (taken.kind === 'treadmill') {
      const session = runAt(plan, taken.sessionId);
      // The speeds come later, when the runner enters them
      record(run, date, { ...snapshot(plan, session, undefined), where: 'treadmill' });
      noteWaiting(key, session, run, taken.date, taken.speeds);
    }
    plans[key] = plan;
  }

  const candidates = runsToMatch(unplanned, input, stored, linked, heldDays).filter(
    (r) => !linked.has(r.id),
  );
  for (const key of ['current', 'next'] as const) {
    if (candidates.length === 0 || plans[key] === undefined) continue;
    const until = key === 'current' ? end : undefined;
    const matches = matchRuns(planOf(key), candidates, waitingIn(key), until);
    for (const run of candidates) {
      const sessionId = matches.get(run.id);
      if (sessionId === undefined) continue;
      const plan = planOf(key);
      const session = runAt(plan, sessionId);
      const asksSpeeds = needsSpeeds(session, run);
      try {
        const after = asksSpeeds
          ? plan
          : linkRun(plan, sessionId, run, today, undefined, waitingIn(key), until).plan;
        const planned = asksSpeeds
          ? { ...snapshot(plan, session, undefined), where: 'treadmill' as const }
          : snapshot(after, session, logOf(after, sessionId));
        const at = records.findIndex((r) => r.id === run.id);
        records[at] = checkRunRecord({ ...records[at], planned });
        plans[key] = after;
      } catch (e) {
        if (!(e instanceof InvalidRequestError)) throw e;
        warn(`Leaving the run ${run.id} without its planned run ${sessionId}: ${e.message}`);
        continue;
      }
      if (asksSpeeds) {
        noteWaiting(key, session, { workoutId: run.id, effort: run.effort }, run.date);
      } else {
        noteLogged(key, planOf(key), sessionId, run.id, run.date, true);
      }
    }
  }

  // A copy with laps takes over from one without, whichever of them came first
  const withLaps = unplanned.filter(
    (r) => r.steps !== undefined && !linked.has(r.id) && !heldDays.has(r.date),
  );
  // Logs the session of `item` with the run, a copy of the run it is logged with
  const takeOver = (item: ImportState['fromWatch'][number], key: Key, run: RunRecord): boolean => {
    try {
      const relinked = relinkWithReps(planOf(key), item.workoutId, run, today);
      if (relinked === undefined) return false;
      const { plan, sessionId } = relinked;
      const planned = snapshot(plan, runAt(plan, sessionId), logOf(plan, sessionId));
      const at = records.findIndex((r) => r.id === run.id);
      records[at] = checkRunRecord({ ...records[at], planned });
      plans[key] = plan;
      noteRelogged(plan, sessionId, run.id, run.date, true);
    } catch (e) {
      if (!(e instanceof InvalidRequestError)) throw e;
      warn(`Leaving the session of ${item.workoutId} without the laps of ${run.id}: ${e.message}`);
      return false;
    }
    replaced.add(item.workoutId);
    const before = records.findIndex((r) => r.id === item.workoutId);
    if (before >= 0) records[before] = withoutPlanned(records[before] as RunRecord);
    return true;
  };
  if (withLaps.length > 0) {
    const all = [...stored, ...records];
    const withoutLaps = new Set(
      [...stored, ...unplanned].filter((r) => r.steps === undefined).map((r) => r.id),
    );
    for (const item of fromWatch) {
      // Our own workout can come without steps too, and keeps its session
      if (!item.matched || !withoutLaps.has(item.workoutId)) continue;
      const key = holderOf(item.plannedId);
      if (key === undefined) continue;
      const session = runByPlannedId(planOf(key), item.plannedId);
      const log = session && logFor(planOf(key), session.id);
      if (log === undefined || !isAsWritten(log, item.entry)) continue;
      const copies = withCopies(all, new Set([item.workoutId]));
      withLaps.some((run) => copies.has(run.id) && takeOver(item, key, run));
    }
  }

  const linkedOrCopy = treadmill.length === 0 ? linked : withCopies(stored, linked);
  // Logs a run that waits for nothing any more: its session needs no speeds, as with one from before
  // 0.8.14, or our watch app gave them all and the effort is there now. Not one that was unlinked or
  // deleted since, as on another device: its record then has no planned run
  const logWaiting = (item: ImportState['treadmill'][number]): boolean => {
    const { planId, workoutId, date, effort, speeds } = item;
    if (workoutId === undefined || linkedOrCopy.has(workoutId)) return false;
    if (recorded.get(workoutId)?.planned === undefined) return false;
    const key = holderOf(item.plannedId);
    if (key === undefined || idOf(key) !== planId) return false;
    const plan = planOf(key);
    const session = runByPlannedId(plan, item.plannedId);
    if (session === undefined || logFor(plan, session.id)) return false;
    const asksSpeeds = countsForPaceCheck(session);
    if (asksSpeeds && (effort === undefined || !hasAllSpeeds(session, speeds))) return false;
    const run = {
      runId: workoutId,
      date,
      ...(effort !== undefined && { effort }),
      ...(asksSpeeds && speeds),
    };
    const until = key === 'current' ? end : undefined;
    try {
      const after = logTreadmillRun(plan, session, run, today, waitingIn(key), until);
      plans[key] = after.plan;
      if (after.movedFrom !== undefined && key === 'current') {
        moved.push({ sessionId: after.sessionId, fromDate: after.movedFrom.date });
      }
      noteRelogged(after.plan, after.sessionId, workoutId, date, false);
    } catch (e) {
      if (!(e instanceof InvalidRequestError)) throw e;
      warn(`Leaving the treadmill run ${workoutId} unlogged: ${e.message}`);
      return false;
    }
    return true;
  };

  const treadmillIds = treadmill.flatMap((t) => (t.workoutId === undefined ? [] : [t.workoutId]));
  const workoutIds = [...fromWatch.map((f) => f.workoutId), ...treadmillIds];
  // Record-only mode changes no log
  if (workoutIds.length > 0 && !recordOnly) {
    for (const [i, item] of treadmill.entries()) {
      const rating = ratingOf(item.workoutId);
      if (rating !== undefined) treadmill[i] = { ...item, effort: rating };
    }
    treadmill = treadmill.filter((item) => !logWaiting(item));
    fromWatch = fromWatch.flatMap((item) => {
      const key = holderOf(item.plannedId);
      if (key === undefined) return [];
      const plan = planOf(key);
      const session = runByPlannedId(plan, item.plannedId);
      const log = session && logFor(plan, session.id);
      // The runner changed or removed the log the import wrote: the Watch no longer owns it.
      const unchanged = log !== undefined && isAsWritten(log, item.entry);
      if (session === undefined || log === undefined || !unchanged) return [];
      const rating = ratingOf(item.workoutId);
      if (rating === undefined || rating === log.effort) return [item];
      try {
        // Undo can leave the log of a run done early on its later planned day
        plans[key] = logSession(plan, { ...log, effort: rating }, logDay(log.date, today));
      } catch (e) {
        if (!(e instanceof InvalidRequestError)) throw e;
        warn(`Ignoring the watch effort of ${item.workoutId}: ${e.message}`);
        return [item];
      }
      logged.push(session.id);
      return [{ ...item, entry: logOf(planOf(key), session.id) }];
    });
  }

  const followerChanged = plans.next !== start.next;
  return {
    current: plans.current,
    ...(followerChanged && plans.next && { next: plans.next }),
    replaced,
    outcome: {
      kind: 'import',
      moved,
      imported,
      newTreadmill,
      unlogged,
      logged,
      handledWorkoutIds,
      handledPlanIds: [...handledPlanIds],
      records,
      waiting: heldDays.size > 0,
      followerChanged,
      // Items of other plans stay, so a follower's are kept until it is current
      state: pruneImportState({ fromWatch, treadmill }, plans.current, ids.current, today),
      warnings,
    },
  };
}
