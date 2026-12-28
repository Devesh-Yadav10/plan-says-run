// One of the limits of intervals.icu counts the last 15 minutes
const DEFAULT_MS = 15 * 60_000;
const MOST_MS = 24 * 60 * 60_000;

// After too many requests nothing is asked for a while, whether it was sending or fetching
export type Pause = {
  isOn(): boolean;
  // ms: as long as intervals.icu asks for, when it says
  start(ms?: number): void;
};

export const createPause = (now: () => number): Pause => {
  let until = 0;
  // Further away than any pause lasts: the clock went back
  const isOn = () => now() < until && until - now() <= MOST_MS;
  return {
    isOn,
    start(ms = DEFAULT_MS) {
      const next = now() + Math.min(ms, MOST_MS);
      until = isOn() ? Math.max(until, next) : next;
    },
  };
};
