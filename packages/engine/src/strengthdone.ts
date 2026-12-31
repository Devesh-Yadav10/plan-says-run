import { copyGroups } from './overlap.js';
import type { ActivityRecord, IsoDate, Plan, StrengthSession } from './types.js';

// What a planned strength session was done with. others: the day's further strength workouts, each once
export type StrengthDone = {
  readonly durationS: number;
  readonly avgHr?: number;
  readonly others: readonly ActivityRecord[];
};

const longestFirst = (a: ActivityRecord, b: ActivityRecord): number => b.durationS - a.durationS;

// The longest strength workout of the day is the planned one. A phone and a watch can both record it,
// and only one of them the heart rate
export function strengthDone(
  session: Pick<StrengthSession, 'date'>,
  activities: readonly ActivityRecord[],
): StrengthDone | undefined {
  const ofDay = activities.filter((a) => a.type === 'strength' && a.date === session.date);
  const groups = copyGroups(ofDay.sort(longestFirst)).map((copies) => copies.sort(longestFirst));
  const [copies, ...others] = groups;
  const [longest] = copies ?? [];
  if (!copies || !longest) return undefined;
  const avgHr = copies.find((a) => a.avgHr !== undefined)?.avgHr;
  const listed = new Set(others.map(([first]) => first));
  return {
    durationS: longest.durationS,
    ...(avgHr !== undefined && { avgHr }),
    others: activities.filter((a) => listed.has(a)),
  };
}

// For `waiting` of a move: a run that moves leaves these on their day
export const doneStrengthIds = (
  plan: Plan,
  activities: readonly ActivityRecord[],
  today: IsoDate,
): string[] =>
  plan.weeks
    .flatMap((w) => w.sessions)
    .filter((s) => s.kind === 'strength' && s.date <= today && strengthDone(s, activities))
    .map((s) => s.id);
