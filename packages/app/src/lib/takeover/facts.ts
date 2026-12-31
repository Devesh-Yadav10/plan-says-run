import type { DistanceUnit, IsoDate, PlanRequest } from '@plansays/engine';
import type { AnswerSource, Text } from '@plansays/text';
import type { StrengthApp, TakeoverPlan } from '@plansays/training';
import { builtFrom } from '../setup/builtFrom';
import type { SetupDraft } from '../setup/draft';
import type { AnswerStep } from '../setup/steps';
import { suggestedStyle, takeoverDraft } from './draft';

export type TakeoverFact = {
  readonly step: AnswerStep;
  readonly text: string;
  // undefined for the runner's own answer
  readonly source: AnswerSource | undefined;
};

type Context = {
  readonly unit: DistanceUnit;
  readonly text: Text;
  readonly strengthApp: StrengthApp | undefined;
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// What the plan is built from, with where each answer comes from. The start is that of the plan
// before, and the weekly distance has its own row, so neither is here
export function takeoverFacts(
  plan: TakeoverPlan,
  draft: SetupDraft,
  here: PlanRequest | undefined,
  isAgain: boolean,
  { unit, text, strengthApp }: Context,
): TakeoverFact[] {
  const mode = draft.mode === 'first' ? 'first' : 'new';
  const first = takeoverDraft(plan, mode, here, isAgain, strengthApp);
  const startDate: IsoDate = plan.start;
  const isAsked = draft.you?.injuryHistory === undefined;
  const you = { injuryHistory: false, ...draft.you };
  const result = draft.fitness?.result;
  const fitness = result === undefined ? {} : { result };
  const answered: SetupDraft = { ...draft, you, startDate, fitness };
  const suggested = suggestedStyle(answered, startDate);
  const style = draft.style ?? suggested;

  const fromFirst: AnswerSource = isAgain ? 'planHere' : 'file';
  const sourceOf = (step: AnswerStep): AnswerSource | undefined => {
    switch (step) {
      case 'race':
      case 'you':
      case 'week':
      case 'strength':
        return same(draft[step], first[step]) ? fromFirst : undefined;
      case 'fitness':
        if (plan.results.some((r) => same(r, result))) return 'file';
        return same(result, first.fitness?.result) ? fromFirst : undefined;
      case 'style':
        if (same(style, suggested)) return 'suggestion';
        return same(style, first.style) ? 'planHere' : undefined;
      default:
        return undefined;
    }
  };
  return builtFrom({ ...answered, style }, unit, text)
    .filter(({ step }) => step !== 'start' && !(step === 'you' && isAsked))
    .map((fact) => ({ ...fact, source: sourceOf(fact.step) }));
}
