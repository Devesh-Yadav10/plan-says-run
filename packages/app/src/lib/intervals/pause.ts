import { errorName } from '../wipe/launch';

// One of the limits of intervals.icu counts the last 15 minutes
const DEFAULT_MS = 15 * 60_000;
const MOST_MS = 24 * 60 * 60_000;

// After too many requests nothing is asked for a while, whether it was sending or fetching
export type Pause = {
  isOn(): Promise<boolean>;
  // ms: as long as intervals.icu asks for, when it says
  start(ms?: number): void;
};

// The pause the background job keeps too, as the time it ends
export type SharedPause = {
  read(): Promise<number>;
  write(until: number): Promise<void>;
};

const warn = (what: string) => (e: unknown) =>
  console.warn(`Could not ${what} the shared pause: ${errorName(e)}`);

export const createPause = (now: () => number, shared?: SharedPause): Pause => {
  let until = 0;
  // Further away than any pause lasts: the clock went back
  const isAhead = (end: number) => now() < end && end - now() <= MOST_MS;
  return {
    async isOn() {
      const other = await shared?.read().catch((e: unknown) => void warn('read')(e));
      // Its own after the read, as one can start meanwhile
      return isAhead(until) || isAhead(other ?? 0);
    },
    start(ms = DEFAULT_MS) {
      const next = now() + Math.min(ms, MOST_MS);
      until = isAhead(until) ? Math.max(until, next) : next;
      void shared?.write(until).catch(warn('write'));
    },
  };
};
