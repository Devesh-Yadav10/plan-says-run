import { benchmarkRequest } from './requests.js';
import { generatePlan, withSessions } from '../generate.js';
import { takenRun } from '../takenover.js';
import type { IsoDate, Plan, RunSession, SessionLog, TakenKind, TakenWorkout } from '../types.js';

export const UNTIL: IsoDate = '2026-12-28';

const kindOf = (s: RunSession): TakenKind => {
  if (s.templateId.startsWith('long')) return 'long';
  return s.quality ? 'intervals' : 'easy';
};

export const workout = (date: IsoDate, over: Partial<TakenWorkout> = {}): TakenWorkout => ({
  runId: `run-${date}`,
  date,
  kind: 'easy',
  distanceM: 8000,
  movingS: 2880,
  indoor: false,
  ...over,
});

// The benchmark plan with every run up to Monday of week 6 held as a run of another plan
export function takenPlan(): Plan {
  const plan = generatePlan(benchmarkRequest());
  const log: SessionLog[] = [];
  const weeks = plan.weeks.map((w) => {
    if (w.startDate > UNTIL) return w;
    const sessions = w.sessions.flatMap((s) => {
      if (s.date > UNTIL) return [s];
      if (s.kind !== 'run') return [];
      const taken = takenRun(
        workout(s.date, {
          kind: kindOf(s),
          distanceM: s.estimatedDistanceM as number,
          movingS: s.estimatedDurationS,
        }),
        1,
      );
      log.push({
        sessionId: taken.id,
        date: s.date,
        status: 'done',
        where: 'outdoors',
        runId: `run-${s.date}`,
      });
      return [taken];
    });
    return withSessions({ ...w, adjustment: 'takenOver' }, sessions);
  });
  return {
    ...plan,
    weeks,
    log,
    takeover: {
      source: 'plan-1',
      until: UNTIL,
      resume: { week: 6, volumeS: 14_000, longRunS: 5400 },
    },
  };
}
