import type { LiveMessage, LiveState } from '@plansays/capacitor-watch';
import recorded from '../../../treadmill-run/fixtures/state.json' with { type: 'json' };

// As the watch writes it: rep 3 of 6, 11.8 km/h set in place of 12.1, 606.8 m left
export const RECORDED = recorded as LiveMessage;

type Changes = Partial<Omit<LiveMessage, 'state'>> & { state?: Partial<LiveState> };

export const liveMessage = ({ state, ...rest }: Changes = {}): LiveMessage => ({
  ...RECORDED,
  ...rest,
  state: { ...RECORDED.state, ...state },
});

const without = <T extends object, K extends keyof T>(from: T, ...keys: K[]): Omit<T, K> =>
  Object.fromEntries(Object.entries(from).filter(([key]) => !keys.includes(key as K))) as Omit<
    T,
    K
  >;

// In the first step: an easy run of one step at its limit
export const easyMessage = (): LiveMessage => ({
  ...RECORDED,
  steps: [
    {
      step: 'run',
      goal: { type: 'distance', metres: 7500 },
      kph: 10,
      isLimit: true,
      effort: 2,
    },
  ],
  state: {
    ...without(RECORDED.state, 'next'),
    stepIndex: 0,
    kph: 10,
    plannedKph: 10,
    metres: 2550,
    movingS: 918,
    stepMetres: 2550,
    stepS: 918,
    leftMetres: 4950,
  },
});

// In the walk after rep 3
export const walkMessage = (state: Partial<LiveState> = {}): LiveMessage => ({
  ...RECORDED,
  state: {
    ...without(RECORDED.state, 'plannedKph', 'leftMetres'),
    stepIndex: 6,
    kph: 5,
    stepMetres: 50,
    stepS: 36,
    leftS: 84,
    next: { stepIndex: 7, kph: 11.8 },
    ...state,
  },
});

// The walk without an end: until the runner presses Next step
export const openMessage = (): LiveMessage => {
  const { state, steps, ...rest } = walkMessage();
  return {
    ...rest,
    steps: steps.map((step, i) => (i === 6 ? { ...step, goal: { type: 'open' } } : step)),
    state: without(state, 'leftS'),
  };
};

// After the last step; running on when phase is extra
export const afterPlan = (
  phase: 'planDone' | 'extra' | 'paused',
  state: Partial<LiveState> = {},
): LiveMessage => ({
  ...RECORDED,
  state: {
    ...without(RECORDED.state, 'plannedKph', 'leftMetres', 'next'),
    phase,
    stepIndex: RECORDED.steps.length - 1,
    kph: 10,
    metres: 8629.6,
    movingS: 3130,
    stepMetres: phase === 'planDone' ? 1000 : 0,
    stepS: phase === 'planDone' ? 360 : 0,
    planDoneAt: RECORDED.sentAt - 1000,
    ...state,
  },
});
