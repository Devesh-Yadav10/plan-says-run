import { LiveRun } from '@plansays/capacitor-watch';
import type { LiveMessage, LivePress, LiveRunEnd, LiveRunPlugin } from '@plansays/capacitor-watch';
import { errorName } from '../wipe/launch';
import { LOST_AFTER_MS } from './liveView';
import type { Press } from './liveView';

const ANSWER_LIMIT_MS = 3000;
// The watch can have ended the run out of reach, so without news it isn't offered for ever
const GONE_AFTER_MS = 60 * 60_000;
const SECOND_TAP_MS = 1000;
const CLOCK_JUMP_MS = 1000;

// run: its id, or 'none'; undefined until the phone has answered
// at: when the message was sent, on the clock of this phone
export type LiveRunState =
  | { readonly run: undefined | 'none'; readonly message?: undefined }
  | {
      readonly run: string;
      readonly message: LiveMessage;
      readonly at: number;
      readonly presses: readonly Press[];
    };

export interface LiveRunSource {
  readonly state: () => LiveRunState;
  readonly subscribe: (listener: () => void) => () => void;
  // Listens to the phone until the returned function is called
  readonly start: () => () => void;
  // seen: the message the runner pressed on
  readonly press: (kind: LivePress, seen: LiveMessage) => void;
  readonly setPage: (shown: boolean) => void;
  readonly setWords: (words: { title: string; body: string }) => void;
}

const failed = (what: string) => (e: unknown) =>
  console.error(`Live run: could not ${what}: ${errorName(e)}`);

const isLostError = (e: unknown) => e instanceof Error && 'code' in e && e.code === 'lost';

const canShow = ({ version, steps, state }: LiveMessage) =>
  version === 1 && steps[state.stepIndex] !== undefined;

// The run on the watch, as the watch last told it. Nothing here changes the run: a press goes to the watch,
// and shows once the watch has sent the run with it
export function createLiveRun(plugin: LiveRunPlugin = LiveRun): LiveRunSource {
  let state: LiveRunState = { run: undefined };
  const listeners = new Set<() => void>();
  // Runs that ended or gave way to another, of which nothing is taken any more
  const over = new Set<string>();
  // The quickest way of a message from the clock of the watch to that of the phone. A slower one would
  // turn the time on the page back
  let quickest: number | undefined;
  let goneTimer: ReturnType<typeof setTimeout> | undefined;
  let taken = 0;
  let pressed = 0;
  // When each button was last pressed, without − and +. Pause and Go on are one
  const lastPress = new Map<LivePress, number>();

  const set = (next: LiveRunState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const setNone = () => {
    clearTimeout(goneTimer);
    if (state.run !== 'none') set({ run: 'none' });
  };

  const take = (message: LiveMessage, ageMs = 0) => {
    const { runId, number, sentAt, ended } = message;
    if (!canShow(message)) {
      console.error('Live run: left out a message this version cannot show');
      return;
    }
    if (over.has(runId)) return;
    const same = state.message && state.run === runId ? state : undefined;
    if (same && number <= same.message.number) return;
    // The phone can still hold the run before this one
    if (state.message && !same && sentAt < state.message.sentAt) return;
    taken += 1;
    if (state.message && !same) over.add(state.run);
    if (ended !== undefined) {
      over.add(runId);
      setNone();
      return;
    }
    if (ageMs >= GONE_AFTER_MS) {
      setNone();
      return;
    }
    const way = Date.now() - ageMs - sentAt;
    const isJump = quickest !== undefined && way - quickest > CLOCK_JUMP_MS;
    quickest = !same || isJump || quickest === undefined ? way : Math.min(quickest, way);
    clearTimeout(goneTimer);
    goneTimer = setTimeout(setNone, GONE_AFTER_MS - ageMs);
    set({
      run: runId,
      message,
      at: sentAt + quickest,
      presses: same?.presses ?? [],
    });
  };

  // It says nothing about another run
  const takeEnd = ({ runId }: LiveRunEnd) => {
    if (state.message && state.run !== runId) return;
    over.add(runId);
    setNone();
  };

  const ask = async () => {
    const before = taken;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new DOMException('The phone did not answer', 'TimeoutError')),
        ANSWER_LIMIT_MS,
      );
    });
    try {
      const { message, ageMs } = await Promise.race([plugin.current(), expired]);
      if (message) take(message, ageMs);
      else if (taken === before) setNone();
    } catch (e) {
      failed('ask for it')(e);
    } finally {
      clearTimeout(timer);
      // Nobody waits any longer for whether there is one
      if (state.run === undefined) setNone();
    }
  };

  const changePresses = (change: (presses: readonly Press[]) => readonly Press[]) => {
    if (state.message) set({ ...state, presses: change(state.presses) });
  };

  const setPage = (shown: boolean) =>
    void plugin.setPage({ shown }).catch(failed('keep the screen on'));

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start() {
      // iOS may have ended the page while it kept the screen on
      setPage(false);
      const handle = plugin
        .addListener('liveRun', (message) =>
          'state' in message ? take(message) : takeEnd(message),
        )
        .catch((e: unknown) => {
          failed('listen to it')(e);
          return undefined;
        });
      void ask();
      // Messages don't reach a page that sleeps in the background
      const onVisible = () => {
        if (document.visibilityState === 'visible') void ask();
      };
      document.addEventListener('visibilitychange', onVisible);
      return () => {
        clearTimeout(goneTimer);
        document.removeEventListener('visibilitychange', onVisible);
        handle.then((h) => h?.remove()).catch(failed('stop listening to it'));
      };
    },
    press(kind, seen) {
      const now = Date.now();
      if (!state.message || now - state.at >= LOST_AFTER_MS) return;
      const button = kind === 'resume' ? 'pause' : kind;
      if (kind !== 'faster' && kind !== 'slower') {
        // The second tap of a double one would skip another step, or end the pause just begun
        if (now - (lastPress.get(button) ?? -Infinity) < SECOND_TAP_MS) return;
        lastPress.set(button, now);
      }
      const key = (pressed += 1);
      const drop = () => changePresses((all) => all.filter((press) => press.key !== key));
      changePresses((all) => [...all, { key, kind }]);
      setTimeout(drop, ANSWER_LIMIT_MS);
      plugin
        .send({ kind, stepIndex: seen.state.stepIndex, number: seen.number })
        .then(({ id }) =>
          changePresses((all) =>
            all.map((press) => (press.key === key ? { ...press, id } : press)),
          ),
        )
        .catch((e: unknown) => {
          drop();
          lastPress.delete(button);
          // The page says so by itself
          if (!isLostError(e)) failed(`send ${kind}`)(e);
        });
    },
    setPage,
    setWords: (words) => void plugin.setWords(words).catch(failed('hand over the notification')),
  };
}
