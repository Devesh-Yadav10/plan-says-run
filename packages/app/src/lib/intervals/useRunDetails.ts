import { useEffect, useState } from 'react';
import type { RunSummary } from '@plansays/engine';
import { makeOperation } from '@plansays/training';
import { localToday } from '../dates';
import { readStorage, readWriteStorage, storageHeld } from '../storage';
import type { TrainingStore } from '../trainingStore';
import { accessStore } from './access';
import { intervalsClient } from './client';
import type { Lap } from './client';
import { canHaveDetails, detailsOf } from './details';
import { activityIdOf } from './foundRun';
import { noDetailsOf, noteNoDetails } from './past';
import type { Pause } from './pause';
import { askingWith, labelOf, stopsAll } from './runs';
import type { Problem } from './runs';
import type { Connection } from './sync';

// none: there is nothing to wait for. noAccess: they can't come until the runner connects or allows
// finished runs. onPhone: only the phone app can fetch them
export type RunDetails = 'none' | 'loading' | 'failed' | 'noAccess' | 'onPhone';
type Fetched = Extract<RunDetails, 'none' | 'failed' | 'noAccess'>;

type Options = {
  available: boolean; // intervals.icu can be connected here
  connection: Connection | undefined;
  pause: Pause;
  dispatchRuns: TrainingStore['dispatchRuns'];
};

const saidOf = (problem: Problem): Fetched =>
  problem === 'ended' || problem === 'notAllowed' ? 'noAccess' : 'failed';

async function fetchDetails(
  run: RunSummary,
  { connection, pause, dispatchRuns }: Options,
): Promise<Fetched> {
  if (connection?.runsSince === undefined) return 'noAccess';
  if (storageHeld()) return 'failed';
  const { ask, problemOf } = askingWith(pause);
  try {
    const key = await accessStore().read();
    if (key === undefined) return 'noAccess';
    const api = intervalsClient(key);
    const id = activityIdOf(run.id);
    const curves = await ask(() => api.curves(id));
    if (curves === 'unknownRun') return 'failed';
    let laps: readonly Lap[] = [];
    let lapsFailed = false;
    try {
      laps = await ask(() => api.laps(id));
    } catch (e) {
      const problem = problemOf(e);
      // A run with a track isn't asked for again, so the curves wait for the laps
      if (stopsAll(e) || problem === 'notAllowed') return saidOf(problem);
      console.warn(`Could not read the laps of a run: ${problem}, ${labelOf(e)}`);
      lapsFailed = true;
    }
    const { steps, track } = detailsOf(run, laps, curves);
    // Without a curve the laps are all there is, so they are asked for again
    if (track.length === 0 && lapsFailed) return 'failed';
    if (storageHeld()) return 'failed';
    if (steps.length > 0 || track.length > 0) {
      const now = new Date();
      const op = makeOperation(
        { op: 'addRunDetails', args: { runId: run.id, steps, track } },
        { today: localToday(now), at: now.toISOString() },
        [],
      );
      if (!(await dispatchRuns(op)).saved) return 'failed';
    }
    if (track.length === 0) noteNoDetails(readWriteStorage, run.id);
    return 'none';
  } catch (e) {
    const problem = problemOf(e);
    if (problem === 'failed') {
      console.error(`Could not read the details of a run from intervals.icu: ${labelOf(e)}`);
    }
    return saidOf(problem);
  }
}

// By run id, so that a page left and opened again waits for the same answer
const running = new Map<string, Promise<Fetched>>();

function fetchOnce(run: RunSummary, options: Options): Promise<Fetched> {
  const fetching =
    running.get(run.id) ?? fetchDetails(run, options).finally(() => running.delete(run.id));
  running.set(run.id, fetching);
  return fetching;
}

// Fetches the laps and curves of a run that came without them, once each time its page is opened.
// What arrives is kept, also when the page was left
export function useRunDetails(run: RunSummary | undefined, options: Options): RunDetails {
  const { available } = options;
  const [none] = useState(() => noDetailsOf(readStorage));
  const [result, setResult] = useState<'loading' | Fetched>();
  const missing = run !== undefined && canHaveDetails(run, none);

  useEffect(() => {
    if (!missing || !available || result !== undefined) return;
    setResult('loading');
    void fetchOnce(run, options).then(setResult);
  });

  if (run === undefined) return 'none';
  if (!available) return missing ? 'onPhone' : 'none';
  if (missing) return result ?? 'loading';
  // The run has its track, which may not be on disk yet
  return result === 'loading' ? 'loading' : 'none';
}
