import {
  EngineError,
  InvalidRequestError,
  PlanTooLongError,
  PlanTooShortError,
} from '@plansays/engine';
import type { DistanceUnit, IsoDate, TakeoverInput } from '@plansays/engine';
import type { Text } from '@plansays/text';
import { doneFor, previewTakeover } from '@plansays/training';
import type { Takeover, TrainingDocument } from '@plansays/training';
import { faultOf } from '../problemMessage';
import type { SetupDraft } from '../setup/draft';
import { setupMessage } from '../setup/errors';
import { stepForField } from '../setup/steps';
import type { AnswerStep } from '../setup/steps';
import { missingAnswers, takeoverRequest } from './draft';

// open: answers are missing without which there is no plan to show. fault: what to log for an error
// the runner can't fix
export type TakeoverReview =
  | { readonly kind: 'open' }
  | {
      readonly kind: 'refused';
      readonly message: string;
      readonly step: AnswerStep | 'distance';
      readonly fault?: string | undefined;
    }
  | ({ readonly kind: 'ok'; readonly input: TakeoverInput } & ReturnType<typeof previewTakeover>);

export type ReviewContext = {
  readonly unit: DistanceUnit;
  readonly today: IsoDate;
  // The treadmill runs that wait for their speeds
  readonly waiting: readonly string[];
  readonly text: Text;
};

function stepOf(e: EngineError): AnswerStep | 'distance' {
  if (e instanceof PlanTooLongError || e instanceof PlanTooShortError) return 'race';
  if (!(e instanceof InvalidRequestError)) return 'you';
  if (e.field === 'fromKm') return 'distance';
  const step = stepForField(e.field.replace(/^request\./, ''), 'race');
  // The start is that of the plan before, so another race is all that can help
  return step === 'start' ? 'race' : step;
}

// What the answers make of the plan, before anything is stored. An unanswered injury question counts
// as no here; the plan can't be created before it is answered
export function reviewTakeover(
  takeover: Takeover,
  draft: SetupDraft,
  doc: TrainingDocument,
  { unit, today, waiting, text }: ReviewContext,
): TakeoverReview {
  const { plan } = takeover;
  if (plan === undefined) throw new Error('There is no plan to take over');
  const answered = { ...draft, you: { injuryHistory: false, ...draft.you } };
  if (missingAnswers(answered).length > 0) return { kind: 'open' };
  const { fromKm, easeBack = true } = draft.takeover ?? {};
  try {
    const input: TakeoverInput = {
      request: takeoverRequest(answered, plan, unit),
      sourceId: plan.sourceId,
      workouts: plan.workouts,
      ...doneFor(doc, takeover),
      easeBack: false,
      ...(fromKm !== undefined && { fromKm }),
    };
    const preview = (asked: TakeoverInput) => ({
      kind: 'ok' as const,
      input: asked,
      ...previewTakeover(doc, asked, today, waiting),
    });
    const straightOn = preview(input);
    // A shorter pause is no reason to ask
    const isPause = straightOn.warnings.some((w) => w.code === 'TAKEOVER_PAUSE');
    return isPause && easeBack ? preview({ ...input, easeBack: true }) : straightOn;
  } catch (e) {
    if (!(e instanceof EngineError)) throw e;
    return {
      kind: 'refused',
      message: setupMessage(e, text, unit),
      step: stepOf(e),
      fault: faultOf(e),
    };
  }
}
