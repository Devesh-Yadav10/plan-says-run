import {
  InvalidRequestError,
  chainEnd,
  checkRunSummary,
  deepEqual,
  dismissActivitySuggestion,
  dismissMissedSuggestion,
  dismissPaceSuggestion,
  dismissSkipSuggestion,
  generatePlan,
  linkRun,
  logDay,
  logFor,
  logSession,
  summarize,
  unlinkLog,
  withCopies,
  withRepKph,
} from '@plansays/engine';
import type {
  ActivityRecord,
  ChangeNote,
  DistanceUnit,
  FitnessCause,
  IsoDate,
  Plan,
  PlanRequest,
  RunRecord,
  RunSummary,
  SessionLog,
  TrackPoint,
} from '@plansays/engine';
import {
  advance,
  dismissGoal,
  lineUp,
  rebuildNext,
  removeLined,
  replaceCurrent,
  setRaceResult,
  withCurrent,
  withNext,
} from './chain.js';
import type { ArchivedPlan } from './archive.js';
import { withBestCopies, withCopiesOf, withoutNames } from './copies.js';
import { linkedRunIds } from './document.js';
import type { TrainingDocument } from './document.js';
import { fitnessAfter } from './fitness.js';
import { chainOf, namingOperation, proposalOf, stayingIn } from './operation.js';
import type { Operation, RunDetailsArgs } from './operation.js';
import { applyProposal, newChainState, recordChange, undoTo, updatePlan } from './plan.js';
import type { ChainState } from './plan.js';
import { applyDeletions, importRuns, runAt, snapshot, withoutPlanned } from './runImport.js';
import type { ImportOutcome } from './runImport.js';
import {
  followersStart,
  withStartTime,
  withTimesBefore,
  withTimesFollowing,
} from './startTimes.js';
import { previewTakeover, withoutTakenCopies } from './takeover.js';

export type Outcome =
  | { readonly kind: 'none' }
  // Data the log could not use, for the phone's log
  | { readonly kind: 'log'; readonly warnings: readonly string[] }
  | ImportOutcome;

const NONE: Outcome = { kind: 'none' };

type Dismissal = Extract<Operation, { op: 'dismissSuggestion' }>;

function dismissed(plan: Plan, op: Dismissal): Plan {
  const { args, today, waiting } = op;
  switch (args.kind) {
    case 'pace':
      return dismissPaceSuggestion(plan, today);
    case 'skip':
      return dismissSkipSuggestion(plan, today);
    case 'missed':
      return dismissMissedSuggestion(plan, today, waiting);
    case 'activity':
      return dismissActivitySuggestion(plan, args.sessionId);
  }
}

// Treadmill speeds logged for a recorded run also go into that run's snapshot; speeds the snapshot
// cannot take leave the run as it is, with a warning
function withLoggedSpeeds(
  runs: readonly RunSummary[],
  log: SessionLog | undefined,
): { runs: readonly RunSummary[]; warnings: string[] } {
  const kept = { runs, warnings: [] };
  if (log?.where !== 'treadmill' || log.repKph === undefined) return kept;
  const record = runs.find((r) => r.id === log.runId);
  if (record?.planned === undefined) return kept;
  let withSpeeds: RunSummary;
  try {
    withSpeeds = checkRunSummary(withRepKph(record, log.repKph, 'treadmill', log.repUnit));
  } catch (e) {
    if (!(e instanceof InvalidRequestError)) throw e;
    // The phone logs it, so it names no run
    return { runs, warnings: ['A run keeps its details without its speeds'] };
  }
  return { runs: runs.map((r) => (r === record ? withSpeeds : r)), warnings: [] };
}

const planCause = (chain: ChainState): FitnessCause => ({
  kind: 'plan',
  planKind: chain.current.plan.request.kind,
});

export class MissingUnitError extends Error {
  override readonly name = 'MissingUnitError';
  constructor() {
    super('A document with a plan has no unit');
  }
}

function unitOf(doc: TrainingDocument): DistanceUnit {
  if (doc.unit === undefined) throw new MissingUnitError();
  return doc.unit;
}

function written(
  doc: TrainingDocument,
  after: ChainState,
  today: IsoDate,
  cause: FitnessCause = planCause(after),
  undone: readonly string[] = [],
): TrainingDocument {
  return {
    ...doc,
    chain: after,
    fitness: fitnessAfter(doc.fitness, after.current.plan, cause, today, undone),
  };
}

// archivedAt is the instant on the operation, so a change made offline can archive a plan earlier
// than one archived before it arrived. Stable: a new entry stays ahead of an older one at its instant
const newestArchivedFirst = (list: ArchivedPlan[]): ArchivedPlan[] =>
  list.sort((a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt));

// The first plan, or a plan replacing the current one, which is archived
function started(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'startPlan' | 'takeOver' }>,
  makePlan: () => Plan,
  lined?: PlanRequest,
): TrainingDocument {
  const { id, unit } = op.args;
  // A plan's id keys its archive entry, so it is new
  if (id === doc.chain?.currentId || doc.pastPlans.some((e) => e.id === id)) {
    throw new InvalidRequestError('id', 'is already the id of a plan');
  }
  const plan = makePlan();
  if (doc.chain === undefined) {
    return { ...written(doc, rebuildNext(newChainState(plan, id), unit), op.today), unit };
  }
  const { state, archived } = replaceCurrent(doc.chain, plan, id, op.at, unit, lined);
  // A plan archived before, whose chain was not saved after it, is archived again
  const kept = doc.pastPlans.filter((e) => e.id !== archived.id);
  const pastPlans = newestArchivedFirst([archived, ...kept]);
  return { ...written(doc, state, op.today), pastPlans, unit };
}

// A plan made elsewhere goes on here: as a new plan, or as an update of the one that took it over before,
// which the runner can undo
function tookOver(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'takeOver' }>,
): TrainingDocument {
  const { input, unit, entryId } = op.args;
  const { chain } = doc;
  const { plan, isAgain } = previewTakeover(doc, input, op.today, op.waiting);
  // A plan lined up stays while it starts after the race
  const lined =
    chain?.lined && chain.lined.startDate > input.request.race.date ? chain.lined : undefined;
  if (chain === undefined || !isAgain) {
    return withTimesBefore(
      started(doc, op, () => plan, lined),
      op.today,
    );
  }
  // The same file once more
  if (deepEqual(plan, chain.current.plan)) return doc;
  checkNewEntry(doc, chain, entryId, 'entryId');
  const note: ChangeNote = { kind: 'takeOver' };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { lined: before, ...rest } = chain;
  const after = withCurrent(
    { ...rest, ...(lined && { lined }) },
    recordChange(chain.current, plan, { id: entryId, note }, op.at),
    unit,
  );
  const cause: FitnessCause = { kind: 'change', note, changeId: entryId };
  return withTimesFollowing(doc, { ...written(doc, after, op.today, cause), unit });
}

const newestEndFirst = <T extends { end: string }>(list: T[]): T[] =>
  list.sort((a, b) => Date.parse(b.end) - Date.parse(a.end));

// A record replaces the summary with its id; of records with one id, the last is kept
function withRuns(runs: readonly RunSummary[], records: readonly RunRecord[]): RunSummary[] {
  const latest = new Map(records.map((r) => [r.id, r]));
  const kept = runs.filter((r) => !latest.has(r.id));
  return newestEndFirst([...kept, ...[...latest.values()].map(summarize)]);
}

// The records a recordRuns stores. One without a track leaves a run already held as it is: another
// device listed the run, which may have its details by now
export function recordsToStore(
  doc: TrainingDocument,
  records: readonly RunRecord[],
): readonly RunRecord[] {
  const held = new Set(doc.runs.map((r) => r.id));
  return records.filter((r) => r.track.length > 0 || !held.has(r.id));
}

function withRecordedRuns(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'recordRuns' }>,
): TrainingDocument {
  const records = recordsToStore(doc, op.args.records);
  if (records.length === 0) return doc;
  const held = new Map(doc.runs.map((r) => [r.id, r]));
  // A run read again stays the planned run it was
  const named = records.map((r) => {
    const planned = r.planned ?? held.get(r.id)?.planned;
    return planned === undefined ? r : { ...r, planned };
  });
  return { ...doc, runs: withRuns(doc.runs, named) };
}

// The track an addRunDetails stores: none when the run is gone or keeps the one it has
export function trackToStore(
  doc: TrainingDocument,
  { runId, track, replacesTrack }: RunDetailsArgs,
): readonly TrackPoint[] {
  const run = doc.runs.find((r) => r.id === runId);
  return run === undefined || (run.hasTrack && replacesTrack !== true) ? [] : track;
}

// What the run has by now stays, so the details of a second device change nothing
function withRunDetails(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'addRunDetails' }>,
): TrainingDocument {
  const { runId, steps, distanceM, ascentM, avgHr, replacesTrack } = op.args;
  const run = doc.runs.find((r) => r.id === runId);
  if (run === undefined) return doc;
  // Laps and a curve alone are for a run without a curve
  const completes = [distanceM, ascentM, avgHr, replacesTrack].some((v) => v !== undefined);
  if (run.hasTrack && !completes) return doc;
  const missing = {
    ...(run.steps === undefined && steps.length > 0 && { steps }),
    ...(run.distanceM === 0 && distanceM !== undefined && distanceM > 0 && { distanceM }),
    ...(run.ascentM === undefined && ascentM !== undefined && { ascentM }),
    ...(run.avgHr === undefined && avgHr !== undefined && { avgHr }),
  };
  const track = trackToStore(doc, op.args);
  if (track.length === 0 && Object.keys(missing).length === 0) return doc;
  const completed = { ...run, ...missing };
  // Without a new track the bests stay those of the stored one
  const detailed = checkRunSummary(
    track.length > 0 ? summarize({ ...completed, track }) : completed,
  );
  return { ...doc, runs: doc.runs.map((r) => (r === run ? detailed : r)) };
}

// A record replaces the activity with its id in place
function withActivities(
  activities: readonly ActivityRecord[],
  records: readonly ActivityRecord[],
): ActivityRecord[] {
  const byId = new Map(activities.map((a) => [a.id, a]));
  for (const record of records) byId.set(record.id, record);
  return newestEndFirst(withoutTakenCopies([...byId.values()]));
}

function withoutRuns(
  stored: TrainingDocument,
  op: Extract<Operation, { op: 'deleteRuns' }>,
): TrainingDocument {
  const held = stored.runs.map((r) => r.id);
  const gone = new Set(op.args.ids);
  if (!held.some((id) => gone.has(id))) return stored;
  const doc = withCopiesOf(stored, gone);
  const runs = doc.runs.filter((r) => !gone.has(r.id));
  const { chain } = doc;
  if (chain === undefined) return { ...doc, runs };
  const unlinked = (plan: Plan) => applyDeletions(plan, held, op.args.ids).plan;
  let after = withCurrent(
    chain,
    updatePlan(chain.current, unlinked(chain.current.plan)),
    unitOf(doc),
  );
  if (after.next !== undefined) {
    const next = unlinked(after.next.plan);
    if (next !== after.next.plan) after = withNext(after, next);
  }
  return { ...written(doc, after, op.today), runs };
}

// A history holds each id once, and the fitness log keeps a change's id after its entry has left
// the history, whether past the cap or with a replaced plan
function checkNewEntry(doc: TrainingDocument, chain: ChainState, id: string, field: string): void {
  if (chain.current.history.some((e) => e.id === id)) {
    throw new InvalidRequestError(field, 'is already in the history');
  }
  if (doc.fitness.some((e) => e.cause.kind === 'change' && e.cause.changeId === id)) {
    throw new InvalidRequestError(field, 'is already the id of a change');
  }
}

// Writes a plan with runs logged in it. A session moved to the day it was run gets an undo entry;
// moved: the session after the move, and its day before
function withRunsLogged(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'importRuns' | 'linkRun' }>,
  plan: Plan,
  moved: ImportOutcome['moved'][number] | undefined,
): { after: ChainState; cause?: FitnessCause } {
  const chain = chainOf(doc);
  const unit = unitOf(doc);
  if (moved === undefined) {
    return { after: withCurrent(chain, updatePlan(chain.current, plan), unit) };
  }
  const { nameId, date } = runAt(plan, moved.sessionId);
  const { fromDate } = moved;
  const note: ChangeNote = { kind: 'movedToRunDay', session: nameId, fromDate, toDate: date };
  const entry = { id: op.args.moveEntryId, note };
  checkNewEntry(doc, chain, entry.id, 'moveEntryId');
  return {
    after: withCurrent(chain, recordChange(chain.current, plan, entry, op.at), unit),
    cause: { kind: 'change', note, changeId: entry.id },
  };
}

// A follower the import changed is kept as it left it
function imported(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'importRuns' }>,
): { doc: TrainingDocument; outcome: ImportOutcome } {
  const chain = chainOf(doc);
  const linkedIds = linkedRunIds(doc);
  const { current, next, outcome, replaced } = importRuns(
    chain,
    op.args,
    op.today,
    doc.runs,
    linkedIds,
    (plan) => stayingIn(plan, doc, { ...op, waiting: [] }),
  );
  let after = chain;
  let cause: FitnessCause | undefined;
  if (current !== chain.current.plan) {
    ({ after, cause } = withRunsLogged(doc, op, current, outcome.moved[0]));
  }
  if (next !== undefined) after = withNext(after, next);
  const base = after === chain ? doc : written(doc, after, op.today, cause);
  const held = doc.runs.map((r) => (replaced.has(r.id) ? withoutPlanned(r) : r));
  // A run that waited gets the speeds it is logged with now
  let runs: readonly RunSummary[] = withRuns(held, outcome.records);
  const warnings = [...outcome.warnings];
  for (const id of outcome.logged) {
    for (const plan of [current, next]) {
      const updated = withLoggedSpeeds(runs, plan && logFor(plan, id));
      runs = updated.runs;
      warnings.push(...updated.warnings);
    }
  }
  return { doc: { ...base, runs }, outcome: { ...outcome, warnings } };
}

function logged(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'logSession' }>,
): { doc: TrainingDocument; outcome: Outcome } {
  const chain = chainOf(doc);
  const { entry } = op.args;
  // The speeds of a run done on the treadmill before its planned day
  const day = op.waiting.includes(entry.sessionId) ? logDay(entry.date, op.today) : op.today;
  const plan = logSession(chain.current.plan, entry, day);
  const after = withCurrent(chain, updatePlan(chain.current, plan), unitOf(doc));
  const { runs, warnings } = withLoggedSpeeds(doc.runs, logFor(plan, entry.sessionId));
  return { doc: { ...written(doc, after, op.today), runs }, outcome: { kind: 'log', warnings } };
}

// The run keeps the planned name and shape, as an imported one does
function linked(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'linkRun' }>,
): TrainingDocument {
  const { runId, sessionId, treadmill } = op.args;
  const { current, next } = chainOf(doc);
  const { plan } = current;
  const run = doc.runs.find((r) => r.id === runId);
  if (run === undefined)
    throw new InvalidRequestError('runId', 'is not a stored run', { code: 'link-no-run' });
  const linkedIds = linkedRunIds(doc);
  if (linkedIds.has(runId)) {
    throw new InvalidRequestError('runId', 'is already linked to a session', {
      code: 'link-run-taken',
    });
  }
  if (withCopies(doc.runs, linkedIds).has(runId)) {
    throw new InvalidRequestError('runId', 'is a copy of a run linked to a session', {
      code: 'link-run-copy',
    });
  }
  if (op.waiting.includes(sessionId)) {
    throw new InvalidRequestError('sessionId', 'is waiting for its treadmill speeds', {
      code: 'link-session-waiting',
    });
  }
  const until = next && chainEnd(plan, next.plan);
  const link = linkRun(plan, sessionId, run, op.today, treadmill, stayingIn(plan, doc, op), until);
  const { sessionId: linkedId, movedFrom } = link;
  const moved = movedFrom && { sessionId: linkedId, fromDate: movedFrom.date };
  const { after, cause } = withRunsLogged(doc, op, link.plan, moved);
  const planned = snapshot(link.plan, runAt(link.plan, linkedId), logFor(link.plan, linkedId));
  const withPlanned = checkRunSummary({ ...run, planned });
  const runs = doc.runs.map((r) => (r === run ? withPlanned : r));
  return { ...written(doc, after, op.today, cause), runs };
}

function unlinked(
  doc: TrainingDocument,
  op: Extract<Operation, { op: 'unlinkRun' }>,
): TrainingDocument {
  const { runId } = op.args;
  const chain = chainOf(doc);
  const { plan } = chain.current;
  const isLogged = plan.log?.some((l) => l.runId === runId) ?? false;
  // A run that waits for its treadmill speeds has its planned name but no log yet
  const waits =
    op.waiting.length > 0 &&
    !linkedRunIds(doc).has(runId) &&
    doc.runs.some((r) => r.id === runId && r.planned !== undefined);
  if (!isLogged && !waits) {
    throw new InvalidRequestError('runId', 'is not linked to a session of the plan', {
      code: 'run-not-linked',
    });
  }
  const after = withCurrent(chain, updatePlan(chain.current, unlinkLog(plan, runId)), unitOf(doc));
  // An imported copy got the planned name too; one another log names keeps it
  const stillLinked = linkedRunIds({ ...doc, chain: after });
  const copies = withCopies(doc.runs, new Set([runId]));
  const runs = doc.runs.map((r) =>
    copies.has(r.id) && !stillLinked.has(r.id) ? withoutPlanned(r) : r,
  );
  return { ...written(doc, after, op.today), runs };
}

function withStrengthApp(
  doc: TrainingDocument,
  { args: { strengthApp } }: Extract<Operation, { op: 'setStrengthApp' }>,
): TrainingDocument {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { strengthApp: before, ...rest } = doc;
  return { ...rest, ...(strengthApp !== undefined && { strengthApp }) };
}

type ChainOperation = Exclude<
  Operation,
  {
    op:
      | 'logSession'
      | 'startPlan'
      | 'takeOver'
      | 'setUnit'
      | 'setHr'
      | 'setStrengthApp'
      | 'setStartTime'
      | 'recordRuns'
      | 'deleteRuns'
      | 'addRunDetails'
      | 'linkRun'
      | 'unlinkRun'
      | 'recordActivities'
      | 'deleteActivities'
      | 'importRuns';
  }
>;

function changed(doc: TrainingDocument, op: ChainOperation): TrainingDocument {
  const chain = chainOf(doc);
  const unit = unitOf(doc);
  const rewritten = (plan: Plan): ChainState =>
    withCurrent(chain, updatePlan(chain.current, plan), unit);

  switch (op.op) {
    case 'undo': {
      const { history } = chain.current;
      const i = history.findIndex((e) => e.id === op.args.entryId);
      if (i < 0)
        throw new InvalidRequestError('entryId', 'no change with this id', {
          code: 'change-not-found',
        });
      const after = withCurrent(chain, undoTo(chain.current, op.args.entryId, op.waiting), unit);
      const undone = history.slice(0, i + 1).map((e) => e.id);
      return withoutNames(doc, written(doc, after, op.today, planCause(after), undone));
    }
    case 'dismissSuggestion':
      return written(doc, rewritten(dismissed(chain.current.plan, op)), op.today);
    case 'lineUp':
      return written(doc, lineUp(chain, op.args.request, op.today, unit), op.today);
    case 'removeLined':
      return written(doc, removeLined(chain, unit), op.today);
    case 'dismissGoal':
      return written(doc, dismissGoal(chain), op.today);
    case 'setRaceResult': {
      const { result } = op.args;
      const after = setRaceResult(chain, result, op.today, op.waiting, unit);
      // During the recovery the race plan is archived already, so its entry takes the result too
      const { raceId } = chain;
      const onRace = chain.current.plan.request.kind === 'recovery' && raceId !== undefined;
      const pastPlans = onRace
        ? doc.pastPlans.map((e) =>
            e.id === raceId && e.plan.request.kind === 'race' ? { ...e, raceResult: result } : e,
          )
        : doc.pastPlans;
      return { ...written(doc, after, op.today, { kind: 'raceResult' }), pastPlans };
    }
    case 'advance': {
      const advanced = advance(chain, op.today, op.at, unit);
      const { state, archived } = advanced;
      if (state === chain) return doc;
      // A plan archived before, whose chain was not saved after it, is archived again
      const ids = new Set(archived.map((e) => e.id));
      const after = {
        ...written(doc, state, op.today),
        pastPlans: newestArchivedFirst(
          [...archived].reverse().concat(doc.pastPlans.filter((e) => !ids.has(e.id))),
        ),
      };
      const start = followersStart(chain, advanced);
      return start === undefined ? after : withTimesBefore(after, start);
    }
    default: {
      checkNewEntry(doc, chain, op.entry.id, 'entry.id');
      const proposal = proposalOf(doc, op, { today: op.today }, op.waiting, op.engineVersion);
      const current = applyProposal(chain.current, proposal, op.entry, op.at);
      const cause: FitnessCause = { kind: 'change', note: op.entry.note, changeId: op.entry.id };
      return written(doc, withCurrent(chain, current, unit), op.today, cause);
    }
  }
}

export const applyOperation = (
  doc: TrainingDocument,
  op: Operation,
): { doc: TrainingDocument; outcome: Outcome } => namingOperation(op.op, () => applied(doc, op));

function applied(
  doc: TrainingDocument,
  op: Operation,
): { doc: TrainingDocument; outcome: Outcome } {
  switch (op.op) {
    case 'startPlan':
      return {
        doc: withTimesBefore(
          started(doc, op, () => generatePlan(op.args.request)),
          op.today,
        ),
        outcome: NONE,
      };
    case 'takeOver':
      return { doc: withBestCopies(tookOver(doc, op)), outcome: NONE };
    case 'setUnit': {
      const { unit } = op.args;
      const { chain } = doc;
      if (chain === undefined) return { doc: { ...doc, unit }, outcome: NONE };
      const after = withCurrent(chain, chain.current, unit);
      return { doc: { ...written(doc, after, op.today), unit }, outcome: NONE };
    }
    case 'setHr':
      return { doc: { ...doc, hr: op.args.setting }, outcome: NONE };
    case 'setStrengthApp':
      return { doc: withStrengthApp(doc, op), outcome: NONE };
    case 'setStartTime':
      return { doc: withStartTime(doc, op), outcome: NONE };
    case 'recordRuns':
      return { doc: withBestCopies(withRecordedRuns(doc, op)), outcome: NONE };
    case 'deleteRuns':
      return { doc: withoutRuns(doc, op), outcome: NONE };
    case 'addRunDetails':
      return { doc: withBestCopies(withRunDetails(doc, op)), outcome: NONE };
    case 'linkRun':
      return { doc: linked(doc, op), outcome: NONE };
    case 'unlinkRun':
      return { doc: unlinked(doc, op), outcome: NONE };
    case 'recordActivities': {
      const activities = withActivities(doc.activities, op.args.records);
      return { doc: { ...doc, activities }, outcome: NONE };
    }
    case 'deleteActivities': {
      const gone = new Set(op.args.ids);
      const activities = doc.activities.filter((a) => !gone.has(a.id));
      return { doc: { ...doc, activities }, outcome: NONE };
    }
    case 'importRuns': {
      const { doc: after, outcome } = imported(doc, op);
      return { doc: withBestCopies(after), outcome };
    }
    case 'logSession':
      return logged(doc, op);
    default:
      return { doc: withTimesFollowing(doc, changed(doc, op)), outcome: NONE };
  }
}
