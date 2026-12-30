import type { DistanceUnit, RepVerdict, RunNameId, RunRecord } from '@plansays/engine';
import type { Format } from '../../format.js';
import { paceTarget } from '../../repSpeeds.js';
import { splitChange, splitName } from '../../splits.js';
import { RUN_GONE } from '../problems.js';
import { runName } from '../runNames.js';
import type { PlanText } from './plan.js';

const VERDICTS: Record<RepVerdict, string> = {
  inBand: 'in range',
  fast: 'fast',
  slow: 'slow',
};

const SPLIT_UNITS: Record<DistanceUnit, string> = { km: 'Km', mi: 'Mile' };

// The page of a run
export function progressRunText(f: Format, { details, session: { figure, page } }: PlanText) {
  return {
    location: { outdoor: page.where.outdoor, indoor: 'Indoor' } satisfies Record<
      RunRecord['location'],
      string
    >,
    figure: {
      distance: figure.distance,
      time: figure.time,
      averagePace: 'Avg pace',
      averageHr: 'Avg HR',
      effort: figure.effort,
      climb: 'Climb',
      descent: 'Descent',
    },
    effort: (effort: number) => f.measureParts(String(effort), '/10'),
    planned: 'Planned',
    trackUnreadable: "This run's details couldn't be read.",
    // Of a run from intervals.icu, which come later
    details: {
      loading: 'Getting the laps and heart rate…',
      failed:
        "The details of this run couldn't be fetched from intervals.icu. Open it again later to retry.",
      // Not connected, or finished runs are not allowed
      noAccess:
        "The details of this run couldn't be fetched from intervals.icu. Check the connection in Settings.",
      onPhone: 'The details of this run come when you open it on your phone.',
    },
    source: 'Source',
    // Under the figures of a treadmill run whose distance is worked out from the speed
    speedNote: 'The distance comes from the speed you set.',
    missing: RUN_GONE,

    // The reps of a planned run
    reps: {
      heading: 'Plan vs actual',
      column: { rep: 'Rep', pace: figure.pace, target: 'Target', result: 'Result' },
      // Under column.rep
      name: (n: number) => `Rep ${n}`,
      target: paceTarget(f),
      verdict: VERDICTS,
    },

    splits: {
      heading: 'Splits',
      unit: SPLIT_UNITS,
      pace: figure.pace,
      hr: 'HR',
      name: splitName(f),
      change: splitChange(f),
    },

    bestEfforts: {
      heading: 'Best efforts',
      record: 'Your record',
      indoorNote: "The distance comes from your watch, so these don't count as records.",
      speedNote: "The distance comes from the speed you set, so these don't count as records.",
    },

    heartRate: {
      heading: figure.heartRate,
      average: 'Avg',
      max: 'Max',
      // For screen readers. over: what the line runs along
      chart: (over: 'distance' | 'time', average: number, max: number): string =>
        over === 'distance'
          ? `Heart rate over distance, average ${f.heartRate(average)}, max ${f.heartRate(max)}`
          : `Heart rate over time, average ${f.heartRate(average)}, max ${f.heartRate(max)}`,
    },

    zones: {
      heading: details.hrZones,
      // Beside the time in it; screen readers get the full name
      short: (zone: number) => `Z${zone}`,
      name: details.hrZone,
      share: (percent: number) => `${percent}%`,
      edit: 'Edit zones',
      setUp: 'Set your max heart rate',
    },

    link: 'Link to a planned run',
    unlink: {
      from: (planned: RunNameId) => `Unlink from ${runName(planned)}`,
      title: 'Unlink this run?',
      // ownLog: the runner made the log, so it stays
      body: (planned: RunNameId, ownLog: boolean): string =>
        ownLog
          ? `${runName(planned)} stays done, with the log you made. The run stays in Activity.`
          : `${runName(planned)} will be open again. The run stays in Activity.`,
      confirm: 'Unlink',
    },

    delete: {
      open: 'Delete run',
      title: 'Delete this run?',
      // linked: to a session of the plan
      body: (linked: boolean): string =>
        linked
          ? 'Its track and heart rate are removed. The session stays done.'
          : 'Its track and heart rate are removed.',
      confirm: 'Delete',
    },
  };
}
