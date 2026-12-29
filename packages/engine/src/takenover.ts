import { InvalidRequestError } from './errors.js';
import { getTemplate } from './library.js';
import { sessionId } from './steps.js';
import { TAKEN_MAX_STEP_M } from './tables.js';
import type {
  Effort,
  Plan,
  Purpose,
  RunNameId,
  RunSession,
  RunSteps,
  Session,
  Step,
  TakenKind,
  TakenWorkout,
  TemplateId,
} from './types.js';

const TIME_TRIAL_M = 5000;
// A recorded 5 km is never exactly 5 km
const TIME_TRIAL_TOLERANCE = 0.05;

// A finished workout of the plan before this one: it stays as it was run
export const isTakenOver = (s: Session): boolean => s.kind === 'run' && s.takenOver !== undefined;

// Whether its day is one of those that were finished when the plan took over
export const isBeforeTakeover = (plan: Plan, s: Session): boolean =>
  plan.takeover !== undefined && s.date <= plan.takeover.until;

type Mapped = {
  readonly templateId: TemplateId;
  readonly nameId?: RunNameId; // the template's own when absent
  readonly purpose?: Purpose;
  readonly effort: Effort; // when the workout has no steps
};

const RACE: Mapped = {
  templateId: 'tempo-continuous',
  nameId: 'taken-race',
  purpose: 'raceSpecific',
  effort: 5,
};
// The closest template of each kind, with a plain name where the template's would claim more
const MAPPED: Record<TakenKind, Mapped> = {
  easy: { templateId: 'easy', effort: 2 },
  long: { templateId: 'long-easy', effort: 2 },
  tempo: { templateId: 'tempo-continuous', nameId: 'taken-tempo', effort: 4 },
  intervals: { templateId: 'intervals-800', nameId: 'taken-intervals', effort: 5 },
  sharpener: { templateId: 'sharpener', effort: 5 },
  timeTrial: { templateId: 'time-trial-5k', effort: 5 },
  race: RACE,
  other: { templateId: 'easy', nameId: 'taken-run', effort: 2 },
};

const allSteps = ({ warmup, blocks, cooldown }: RunSteps): Step[] =>
  [warmup, ...blocks.flatMap((b) => b.steps), cooldown].filter((s) => s !== undefined);

function isFiveK({ steps, distanceM }: TakenWorkout): boolean {
  const hard = steps ? allSteps(steps).filter((s) => s.target.effort === 5) : [];
  if (hard.length === 0) {
    return Math.abs(distanceM - TIME_TRIAL_M) <= TIME_TRIAL_TOLERANCE * TIME_TRIAL_M;
  }
  const [step] = hard;
  return hard.length === 1 && step?.goal.type === 'distance' && step.goal.metres === TIME_TRIAL_M;
}

export const TAKEN_KINDS = Object.keys(MAPPED) as readonly TakenKind[];
export const isTakenKind = (kind: unknown): kind is TakenKind =>
  typeof kind === 'string' && Object.hasOwn(MAPPED, kind);

export function takenRun(workout: TakenWorkout, slot: number): RunSession {
  const { kind, date, movingS } = workout;
  // One too short to round to a metre has no distance
  const distanceM = Math.round(workout.distanceM);
  if (!(Number.isFinite(movingS) && movingS > 0) || !(Number.isFinite(distanceM) && distanceM >= 0))
    throw new InvalidRequestError('workouts', 'need a time and a distance');
  const mapped = kind === 'timeTrial' && !isFiveK(workout) ? RACE : MAPPED[kind];
  const template = getTemplate(mapped.templateId);
  const steps: RunSteps = workout.steps ?? {
    blocks: [
      {
        repeat: 1,
        steps: [
          {
            kind: 'run',
            goal:
              distanceM > 0 && distanceM <= TAKEN_MAX_STEP_M
                ? { type: 'distance', metres: distanceM }
                : { type: 'time', seconds: movingS },
            target: { effort: mapped.effort },
          },
        ],
      },
    ],
  };
  return {
    kind: 'run',
    id: sessionId(date, 'run', slot),
    date,
    templateId: template.id,
    nameId: mapped.nameId ?? template.id,
    purpose: mapped.purpose ?? template.purpose,
    quality: template.quality,
    effort: Math.max(...allSteps(steps).map((s) => s.target.effort)) as Effort,
    why: [{ code: 'TAKEN_OVER' }],
    estimatedDurationS: Math.max(1, Math.round(movingS)),
    ...(distanceM > 0 && { estimatedDistanceM: distanceM }),
    ...(steps.warmup && { warmup: steps.warmup }),
    blocks: steps.blocks,
    ...(steps.cooldown && { cooldown: steps.cooldown }),
    takenOver: true,
  };
}
