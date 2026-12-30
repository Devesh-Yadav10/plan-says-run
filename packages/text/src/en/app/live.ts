import type { StepCode } from '@plansays/engine';
import type { Rich } from '../../rich.js';

const NEXT: Record<StepCode, string> = {
  run: 'Next: run',
  walk: 'Next: walk',
  recover: 'Next: recovery',
  warmup: 'Next: warm-up',
  cooldown: 'Next: cool-down',
};

const SOON: Record<StepCode, string> = {
  run: 'Run in',
  walk: 'Walk in',
  recover: 'Recovery in',
  warmup: 'Warm-up in',
  cooldown: 'Cool-down in',
};

// The page of a treadmill run on the watch, iPhone only. The watch app says the same words: Localizable.xcstrings
export const LIVE = {
  paused: 'Paused',
  extra: 'After the plan',
  planDone: 'Plan done',
  rep: (n: number, of: number): string => `Rep ${n} of ${of}`,
  // unit: "km/h", under the speed. during: how long the next step lasts, "800 m" or "2:00"
  limit: (unit: string): string => `${unit} at most`,
  now: (unit: string): string => `${unit} now`,
  during: (unit: string, goal: string): string => `${unit} for ${goal}`,
  backTo: (speed: string): string => `Back to ${speed}`,
  // The value is drawn much larger than the words
  left: (value: string): Rich<'strong'> => [{ mark: 'strong', text: value }, ' left'],
  more: (value: string): Rich<'strong'> => [{ mark: 'strong', text: value }, ' more'],
  soFar: (value: string): Rich<'strong'> => [{ mark: 'strong', text: value }, ' so far'],
  next: NEXT,
  // Before the seconds until then
  soon: SOON,
  // For a screen reader, on the bar of the whole workout
  workoutDone: (percent: number): string => `${percent}% of the workout done`,
  // For a screen reader, on the buttons − and +
  slower: 'Slower',
  faster: 'Faster',
  pause: 'Pause',
  resume: 'Go on',
  nextStep: 'Next step',
  lost: ['No connection to your watch.', 'It keeps recording your run.'],
  finish: 'Finish on your watch, or keep running there.',
  // The row on Today that opens the page again
  row: { title: 'Treadmill run in progress', sub: 'Speed, distance and buttons' },
  // When the app isn't open
  notification: {
    title: 'Your treadmill run has started',
    body: 'Tap to see your speed and what is left.',
  },
};
