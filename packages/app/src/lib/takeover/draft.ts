import { recommendStyle, withUnit } from '@plansays/engine';
import type {
  DistanceUnit,
  IsoDate,
  PlanRequest,
  RaceResult,
  Style,
  TakeoverInput,
} from '@plansays/engine';
import type { StrengthApp, TakeoverPlan } from '@plansays/training';
import { addDays } from '../dates';
import { draftToRequest, emptyDraft, requestToDraft, strengthMode } from '../setup/draft';
import type { SetupDraft } from '../setup/draft';
import { answerGiven } from '../setup/steps';
import type { AnswerStep } from '../setup/steps';

type RaceRequest = TakeoverInput['request'];

const RECENT_DAYS = 28;
const ANY_STYLE: Style = { volume: 'steady', difficulty: 'comfortable' };

function strengthDraft(
  strength: TakeoverPlan['strength'],
  strengthApp: StrengthApp | undefined,
): NonNullable<SetupDraft['strength']> {
  if (strength?.enabled !== true) return { mode: 'off' };
  return {
    ...strengthMode(strengthApp),
    legDay: 'withHardRuns',
    focus: 'running',
    minutes: 30,
    ...strength,
  };
}

const newest = (results: readonly RaceResult[]): RaceResult | undefined =>
  [...results].sort((a, b) => b.date.localeCompare(a.date))[0];

const weekOf = ({ runsPerWeek, availableDays, longRunDay }: TakeoverPlan) => ({
  ...(runsPerWeek !== undefined && { runsPerWeek }),
  ...(availableDays && { availableDays }),
  ...(longRunDay && { longRunDay }),
});

// Of the results only the newest, as with two the engine takes the one nearest to the race distance
function fitnessOf({ results, weeklyVolumeKm, longestRunKm }: TakeoverPlan) {
  const result = newest(results);
  return {
    ...(result && { result }),
    ...(weeklyVolumeKm !== undefined && { weeklyVolumeKm }),
    ...(longestRunKm !== undefined && { longestRunKm }),
  };
}

const fromFile = (
  plan: TakeoverPlan,
  strengthApp: StrengthApp | undefined,
): Partial<SetupDraft> => ({
  you: plan.level === undefined ? {} : { level: plan.level },
  week: weekOf(plan),
  fitness: fitnessOf(plan),
  strength: strengthDraft(plan.strength, strengthApp),
});

// The answers for a plan taken over from another app. here: the request of the plan in this app; it
// has what the file lacks. isAgain: that one took over the same plan before, so its answers stay.
// strengthApp: where the runner does strength now
export function takeoverDraft(
  plan: TakeoverPlan,
  mode: 'first' | 'new',
  here?: PlanRequest,
  isAgain = false,
  strengthApp?: StrengthApp,
): SetupDraft {
  const takeover = { source: plan.sourceId };
  if (here && isAgain && here.kind === 'race') {
    const { fitness, race, ...rest } = requestToDraft(here, strengthApp);
    const result = newest([...plan.results, ...here.fitness.results]);
    return {
      ...rest,
      mode,
      takeover,
      race: { ...race, date: here.race.date },
      fitness: { ...fitness, result: result ?? 'none' },
    };
  }
  const { you, ...file } = fromFile(plan, strengthApp);
  const runner = here?.runner;
  return {
    ...emptyDraft(mode),
    kind: 'race',
    takeover,
    ...(plan.race && { race: plan.race }),
    ...file,
    you: {
      ...you,
      ...(runner && { injuryHistory: runner.injuryHistory }),
      ...(runner?.injuryNotes !== undefined && { injuryNotes: runner.injuryNotes }),
      ...(runner?.age !== undefined && { age: runner.age }),
    },
    ...(here?.kind === 'race' && { style: here.style }),
  };
}

// The answers for a file chosen again, or a newer one of the same plan. fresh: what it says; the
// runner's own answers in `kept` go before it
export function withAnswers(fresh: SetupDraft, kept: SetupDraft): SetupDraft {
  const { takeover, you, style } = kept;
  if (takeover === undefined || takeover.source !== fresh.takeover?.source) return fresh;
  const own = (step: 'race' | 'you' | 'week' | 'fitness' | 'strength') =>
    takeover.answered?.includes(step) === true && kept[step] !== undefined;
  return {
    ...fresh,
    takeover,
    ...(own('race') && { race: kept.race }),
    // The review itself asks for injuries
    you: own('you') ? { ...you } : { ...you, ...fresh.you, ...injuriesOf(you) },
    ...(own('week') && { week: kept.week }),
    ...(own('fitness') && { fitness: kept.fitness }),
    ...(own('strength') && { strength: kept.strength }),
    ...(style !== undefined && { style }),
  };
}

const injuriesOf = (you: SetupDraft['you']): SetupDraft['you'] =>
  you?.injuryHistory === undefined ? {} : { injuryHistory: you.injuryHistory };

const ASKED: readonly AnswerStep[] = ['race', 'you', 'week', 'fitness', 'strength'];

// The steps still to answer before a plan can be made
export function missingAnswers(draft: SetupDraft): AnswerStep[] {
  // The runs say how much was run lately; the review shows it
  const { result, longer } = draft.fitness ?? {};
  const fitness = {
    weeklyVolumeKm: 0,
    longestRunKm: 0,
    ...(result && { result }),
    ...(longer && { longer }),
  };
  return ASKED.filter((step) => !answerGiven({ ...draft, fitness }, step));
}

// The style we recommend for the other answers
export const suggestedStyle = (draft: SetupDraft, startDate: IsoDate): Style =>
  recommendStyle(draftToRequest({ ...draft, startDate, style: ANY_STYLE })).style;

// Throws while an answer is missing
export function takeoverRequest(
  draft: SetupDraft,
  plan: Pick<TakeoverPlan, 'start'>,
  unit: DistanceUnit,
): RaceRequest {
  const startDate = plan.start;
  const request = withUnit(
    draftToRequest({ ...draft, startDate, style: draft.style ?? suggestedStyle(draft, startDate) }),
    unit,
  );
  if (request.kind !== 'race') throw new Error('Only a race plan can be taken over');
  return request;
}

const toTenth = (metres: number): number => Math.round(metres / 100) / 10;

// The answers of a normal new plan, for a plan of the other app that is over or not begun.
// runs: those stored and brought, each once, as doneFor gives them
export function prefilledDraft(
  plan: TakeoverPlan | undefined,
  runs: TakeoverInput['done'],
  mode: 'first' | 'new',
  today: IsoDate,
  strengthApp?: StrengthApp,
): SetupDraft {
  if (plan === undefined) return emptyDraft(mode);
  const { fitness, ...file } = fromFile(plan, strengthApp);
  const since = addDays(today, -RECENT_DAYS);
  const recent = runs.filter((r) => r.date > since && r.date <= today).map((r) => r.distanceM);
  const total = recent.reduce((sum, m) => sum + m, 0);
  return {
    ...emptyDraft(mode),
    ...(plan.status === 'ahead' && {
      kind: 'race',
      startDate: plan.start,
      ...(plan.race && { race: plan.race }),
    }),
    ...file,
    fitness: {
      ...fitness,
      ...(total > 0 && {
        weeklyVolumeKm: toTenth(total / (RECENT_DAYS / 7)),
        longestRunKm: toTenth(Math.max(...recent)),
      }),
    },
  };
}
