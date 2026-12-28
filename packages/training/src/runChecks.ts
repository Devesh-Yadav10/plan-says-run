import {
  chainEnd,
  countsForPaceCheck,
  daysBetween,
  isInstant,
  leastToMatch,
  logFor,
} from '@plansays/engine';
import type { IsoDate, LeastRun, Plan, RunSession, RunSummary } from '@plansays/engine';
import type { ChainState } from './plan.js';

const DAYS_AHEAD = 14;

export type CheckDay = { readonly date: IsoDate; readonly least: LeastRun };

// The open sessions whose run asks the effort, from today to 14 days on, by day; two on one day give
// two entries. waiting: ids of sessions whose run waits for its treadmill speeds
export function checkDays(
  chain: ChainState,
  today: IsoDate,
  waiting: readonly string[],
): CheckDay[] {
  const { current, next } = chain;
  // As the import matches: the current plan's sessions after its chain end give way to the follower
  const end = next && chainEnd(current.plan, next.plan);
  const openIn = (plan: Plan, until?: IsoDate): RunSession[] =>
    plan.weeks
      .flatMap((w) => w.sessions)
      .filter((s): s is RunSession => s.kind === 'run')
      .filter((s) => until === undefined || s.date <= until)
      .filter((s) => !logFor(plan, s.id) && countsForPaceCheck(s));
  return [...openIn(current.plan, end), ...(next ? openIn(next.plan) : [])]
    .filter((s) => {
      const ahead = daysBetween(today, s.date);
      return ahead >= 0 && ahead <= DAYS_AHEAD && !waiting.includes(s.id);
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({ date: s.date, least: leastToMatch(s) }));
}

export type HeldRun = { readonly start: string; readonly end: string };

// The runs the app has from yesterday on, so that no check tells about a copy of one. In UTC, as an older
// Android reads no other time
export const heldRuns = (
  runs: readonly Pick<RunSummary, 'date' | 'start' | 'end'>[],
  today: IsoDate,
): HeldRun[] =>
  runs
    .filter((r) => Math.abs(daysBetween(r.date, today)) <= 1)
    .filter((r) => isInstant(r.start) && isInstant(r.end))
    .map((r) => ({
      start: new Date(r.start).toISOString(),
      end: new Date(r.end).toISOString(),
    }));
