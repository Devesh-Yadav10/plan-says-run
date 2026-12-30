import {
  InvalidRequestError,
  checkTreadmillResult,
  countsForPaceCheck,
  isInstant,
  logFor,
  paceCheck,
  plannedId,
} from '@plansays/engine';
import type { IsoDate, Plan, RunSummary, TrackPoint } from '@plansays/engine';
import type { Text } from '@plansays/text';
import { ImportInvariantError, hasAllSpeeds, isOurs, recordOf, runAt } from '@plansays/training';
import type {
  ImportInput,
  ImportOutcome,
  ImportState,
  OperationBody,
  TrainingDocument,
} from '@plansays/training';
import type { NativeFoundRun, Notice, RunImportPlugin } from '@plansays/capacitor-watch';
import { isValidIsoDate, localToday } from '../dates';
import { isIntervalsRun } from '../intervals/foundRun';
import type { PlanStorage } from '../planStore';
import { toHash } from '../route';
import { readSent } from '../watch/sync';
import { loadImportState } from './importState';

type Deps = {
  plugin: Pick<RunImportPlugin, 'foundRuns' | 'efforts'>;
  storage: Pick<PlanStorage, 'getItem' | 'setItem'>;
  // An import state not written yet, newer than the stored one
  unsaved: ImportState | undefined;
};

// The day the run ended, where it was run when that is known, else on this phone
export function dated<T extends { readonly end: string; readonly date?: string }>(
  run: T,
  today: IsoDate,
): T & { date: IsoDate } {
  if (run.date !== undefined && isValidIsoDate(run.date)) return { ...run, date: run.date };
  return { ...run, date: isInstant(run.end) ? localToday(new Date(run.end)) : today };
}

// A result that makes no sense is left out, so the run still comes in, as one of another app
function withCheckedTreadmill<T extends Pick<NativeFoundRun, 'workoutId' | 'treadmill'>>(
  run: T,
): T {
  if (run.treadmill === undefined) return run;
  try {
    checkTreadmillResult(run.treadmill);
    return run;
  } catch (e) {
    if (!(e instanceof InvalidRequestError)) throw e;
    console.warn(`Leaving out the treadmill result of the run ${run.workoutId}: ${e.message}`);
    const rest = { ...run };
    delete rest.treadmill;
    return rest;
  }
}

const hasHeartRate = (track: readonly TrackPoint[]) => track.some((p) => p.hr !== undefined);

// What a run read again has for the one the app holds. track: the stored one of `held`, when it has
// one. Its curve gives way only for the first with a heart rate. undefined when the run makes no sense
export function lateDetails(
  run: NativeFoundRun,
  held: RunSummary,
  track: readonly TrackPoint[] | undefined,
): Extract<OperationBody, { op: 'addRunDetails' }>['args'] | undefined {
  const record = recordOf(run, held.date, () =>
    console.warn('Left out details of a run that make no sense'),
  );
  if (record === undefined) return undefined;
  const replacesTrack = held.hasTrack && hasHeartRate(record.track) && !hasHeartRate(track ?? []);
  return {
    runId: held.id,
    steps: record.steps ?? [],
    track: held.hasTrack && !replacesTrack ? [] : record.track,
    distanceM: record.distanceM,
    ...(record.ascentM !== undefined && { ascentM: record.ascentM }),
    ...(record.avgHr !== undefined && { avgHr: record.avgHr }),
    ...(replacesTrack && { replacesTrack }),
  };
}

// What an import needs from Health and the phone: the found runs with the day each ended, the sent
// record, the import state and the Watch ratings. The ratings are read for every found run and every
// workout the state names, except in record-only mode, which changes no log. Not for those from
// intervals.icu: Health refuses a whole request for one id it can't have given.
// late: runs handled before, with data they came without.
// The move's undo entry id is left to the sender, made when it sends the import.
export async function gatherImport(
  deps: Deps,
  today: IsoDate,
  recordOnly: boolean,
): Promise<{
  input: Omit<ImportInput, 'moveEntryId'>;
  failed: number;
  late?: readonly NativeFoundRun[];
}> {
  const { sent, readable } = readSent(deps.storage);
  if (!readable) {
    console.warn(
      'The record of workouts sent to the watch is unreadable; runs wait for a later pass',
    );
  }
  const { fromWatch, treadmill } = deps.unsaved ?? loadImportState(deps.storage);
  const { runs, failed, unreadable, late } = await deps.plugin.foundRuns();
  const workoutIds = [
    ...new Set([
      ...runs.map((r) => r.workoutId),
      ...fromWatch.map((f) => f.workoutId),
      ...treadmill.flatMap((t) => (t.workoutId === undefined ? [] : [t.workoutId])),
    ]),
  ].filter((id) => !isIntervalsRun(id));
  const { efforts } =
    recordOnly || workoutIds.length === 0
      ? { efforts: [] }
      : await deps.plugin.efforts({ workoutIds });
  return {
    input: {
      runs: runs.map((run) => dated(withCheckedTreadmill(run), today)),
      unreadable: unreadable.map(withCheckedTreadmill).map((run) => {
        const ended = Date.parse(run.end);
        return { ...run, date: Number.isNaN(ended) ? today : localToday(new Date(ended)) };
      }),
      // The language is the phone's own note; the import does not read it
      sent: readable
        ? Object.fromEntries(
            Object.entries(sent).map(([planId, { plannedId, workout }]) => [
              planId,
              { plannedId, workout },
            ]),
          )
        : 'unreadable',
      recordOnly,
      fromWatch,
      treadmill,
      efforts,
    },
    failed,
    ...(late && { late }),
  };
}

const workoutRoute = (sessionId: string, date: IsoDate) =>
  toHash({ name: 'workout', id: sessionId }, date);

// A notice per session: the effort question, a run of another app marked as done, the treadmill
// speeds that are still missing, a run that couldn't be logged, and a pace suggestion the import
// brought or turned.
// found: the runs the import was given
export function noticesOf(
  before: TrainingDocument,
  after: TrainingDocument,
  outcome: ImportOutcome,
  today: IsoDate,
  text: Text,
  found: ImportInput['runs'],
): Notice[] {
  const chain = after.chain;
  if (before.chain === undefined || chain === undefined) {
    throw new ImportInvariantError('No plan around the import');
  }
  const planOf = (key: 'current' | 'next'): Plan => {
    const plan = key === 'current' ? chain.current.plan : chain.next?.plan;
    if (plan === undefined) throw new ImportInvariantError(`No ${key} plan after the import`);
    return plan;
  };
  const notices = new Map<string, Notice>();
  const words = text.health.notification;
  const notice = (sessionId: string, said: Pick<Notice, 'title' | 'body'>, route: string) =>
    notices.set(sessionId, { id: `run-${sessionId}`, ...said, route });
  const fromOtherApps = new Set(found.filter((r) => !isOurs(r)).map((r) => r.workoutId));
  const matched = new Set<string>();
  for (const { key, sessionId, date } of outcome.imported) {
    const plan = planOf(key);
    const session = runAt(plan, sessionId);
    if (!countsForPaceCheck(session)) continue;
    const log = logFor(plan, sessionId);
    const asksEffort = log?.effort === undefined;
    if (log?.runId !== undefined && fromOtherApps.has(log.runId)) {
      matched.add(sessionId);
      notice(sessionId, words.matched(session.nameId, asksEffort), workoutRoute(sessionId, date));
    } else if (asksEffort) {
      notice(sessionId, words.effort(session.nameId), workoutRoute(sessionId, date));
    }
  }
  for (const { key, sessionId, date } of outcome.newTreadmill) {
    const session = runAt(planOf(key), sessionId);
    const planId = key === 'current' ? chain.currentId : chain.next?.id;
    const waits = outcome.state.treadmill.find(
      (t) => t.planId === planId && t.plannedId === plannedId(session),
    );
    const isMatch = waits?.workoutId !== undefined && fromOtherApps.has(waits.workoutId);
    const said = hasAllSpeeds(session, waits?.speeds)
      ? words.effort(session.nameId)
      : words.treadmill(session.nameId, isMatch);
    notice(sessionId, said, workoutRoute(sessionId, date));
  }
  for (const { workoutId, date } of outcome.unlogged) {
    notices.set(`unlogged-${workoutId}`, {
      id: `unlogged-${workoutId}`,
      ...words.unlogged,
      route: toHash({ name: 'plan' }, date),
    });
  }
  const was = paceCheck(before.chain.current.plan, today)?.suggestion;
  const now = paceCheck(chain.current.plan, today)?.suggestion;
  const last = outcome.logged.at(-1);
  if (last !== undefined && now !== undefined && now.direction !== was?.direction) {
    const said = words.paces[now.direction];
    const route = toHash({ name: 'today' }, today);
    // In place of the effort question, but beside the news that a run was marked as done
    if (matched.has(last)) notices.set(`paces-${last}`, { id: `paces-${last}`, ...said, route });
    else notice(last, said, route);
  }
  return [...notices.values()];
}
