import type { OperationBody, StrengthApp } from '@plansays/training';
import type { SetupDraft } from './draft';

type StrengthChange = Extract<OperationBody, { op: 'setStrengthApp' }>;

// What the answer about strength changes in the app the runner uses for it. Without strength it
// stays, as the plan that runs now may still use it
export function strengthChange(
  answer: SetupDraft['strength'],
  now: StrengthApp | undefined,
): StrengthChange | undefined {
  if (answer?.mode === 'checklist') {
    return now === undefined ? undefined : { op: 'setStrengthApp', args: {} };
  }
  const experience = answer?.mode === 'openGym' ? answer.experience : undefined;
  if (experience === undefined || experience === now?.experience) return undefined;
  return { op: 'setStrengthApp', args: { strengthApp: { app: 'openGym', experience } } };
}
