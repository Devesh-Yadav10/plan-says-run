import type { RunRecord, RunSummary } from '@plansays/engine';
import { recordOf } from '@plansays/training';
import type { Curves, Lap } from './client';
import { isIntervalsRun, trackOf } from './foundRun';

const BY_HAND = 'icu.intervals.manual';

// Whether intervals.icu may have laps and curves of the run that the app doesn't. none: the runs known
// to have no curves there
export const canHaveDetails = (run: RunSummary, none: ReadonlySet<string>): boolean =>
  isIntervalsRun(run.id) && !run.hasTrack && run.source.bundleId !== BY_HAND && !none.has(run.id);

// Without what the engine refuses
export function detailsOf(
  run: RunSummary,
  laps: readonly Lap[],
  curves: Curves | undefined,
): Required<Pick<RunRecord, 'steps' | 'track'>> {
  const indoor = run.location === 'indoor';
  let dropped = 0;
  const record = recordOf(
    {
      workoutId: run.id,
      source: { bundleId: run.source.bundleId, name: run.source.app ?? '' },
      start: run.start,
      end: run.end,
      indoor,
      distanceM: run.distanceM,
      movingS: run.movingS,
      elapsedS: run.elapsedS,
      steps: laps,
      track: curves === undefined ? [] : trackOf(curves, indoor),
    },
    run.date,
    () => dropped++,
  );
  if (dropped > 0) console.warn(`Left out details of a run that make no sense: ${dropped}`);
  return { steps: record?.steps ?? [], track: record?.track ?? [] };
}
