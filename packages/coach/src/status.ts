import { isTakenOver, logFor, strengthDone } from '@plansays/engine';
import type { Plan, Session } from '@plansays/engine';
import type { CoachContext } from './tool.js';

type Status = {
  readonly status: 'done' | 'skipped' | 'planned';
  // How long a strength session took
  readonly recordedS: number | null;
};

export function statusOf({ data, grants }: CoachContext, plan: Plan, s: Session): Status {
  // Only a recorded workout tells that strength is done, which is runs data
  const done =
    s.kind === 'strength' && grants.runs !== 'none'
      ? strengthDone(s, data.doc.activities)
      : undefined;
  if (done) return { status: 'done', recordedS: done.durationS };
  return { status: logFor(plan, s.id)?.status ?? 'planned', recordedS: null };
}

export function statusText(ctx: CoachContext, plan: Plan, s: Session): string {
  const { status, recordedS } = statusOf(ctx, plan, s);
  if (recordedS !== null) return `${status}, ${ctx.text.format.raceTime(recordedS)}`;
  const log = logFor(plan, s.id);
  if (log && isTakenOver(s)) return `${status}, from the plan before`;
  return log?.status === 'skipped' && log.skipReason ? `skipped (${log.skipReason})` : status;
}
