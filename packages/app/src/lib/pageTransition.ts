import { flushSync } from 'react-dom';
import type { Place } from './navigation';
import { parseHash } from './route';

const root = document.documentElement;

// The transition of the last page change, until its animation has ended
let latest: ViewTransition | undefined;
// The page of the latest transition is not on screen yet: the browser still takes its picture of
// the old one
let waiting = false;
let onEnd: (() => void) | undefined;

export const isChangingPage = (): boolean => waiting;

// Longer than isChangingPage: also while the new page moves in
export const isAnimatingPage = (): boolean => latest !== undefined;

// Calls listener when an animation has ended with no other after it
export function followPageAnimation(listener: () => void): () => void {
  onEnd = listener;
  return () => {
    onEnd = undefined;
  };
}

// A sheet has its own motion, which a moving page would carry along. The loading screen covers the
// page, but the parts that move on their own would show above it
const canAnimate = () =>
  typeof document.startViewTransition === 'function' &&
  !document.hidden &&
  !document.querySelector('.sheet-backdrop, #splash');

const sessionPanel = () => document.querySelector<HTMLElement>('[data-session]');

// The session whose panel is on both pages: on Today, and as the top of its own page
function sharedSession(hash: string): string | undefined {
  const panel = sessionPanel();
  if (!panel || panel.getBoundingClientRect().bottom <= 0) return undefined;
  const { session } = panel.dataset;
  const { route } = parseHash(hash);
  const stays = route.name === 'today' || (route.name === 'workout' && route.id === session);
  return stays ? session : undefined;
}

// No page takes taps while it moves, so a press ends the fade, and a tap on another tab lands
function takeTapsDuring(transition: ViewTransition) {
  const onPress = ({ target, pointerType }: PointerEvent) => {
    transition.skipTransition();
    if (pointerType !== 'mouse' || target !== root) return;
    // A finger's click goes to what is under it by then, a mouse's to the root it was pressed on
    const onClick = (e: MouseEvent) => {
      if (e.target !== root) return;
      document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.tabbar a')?.click();
    };
    window.addEventListener('click', onClick, { once: true });
  };
  window.addEventListener('pointerdown', onPress, { once: true });
}

// Puts another page on screen with show, as a view transition where that is wanted and possible.
// motion.css reads data-nav for the kind of move and data-morph for a panel that grows or shrinks
export function changePage(
  { hash, nav, animated }: Pick<Place, 'hash' | 'nav' | 'animated'>,
  show: () => void,
) {
  const overtakes = waiting;
  waiting = false;
  latest?.skipTransition();
  latest = undefined;
  if (overtakes || !animated || !canAnimate()) {
    show();
    return;
  }
  root.dataset.nav = nav;
  const shared = sharedSession(hash);
  root.toggleAttribute('data-morph', shared !== undefined);
  waiting = true;
  const transition = document.startViewTransition(() => {
    // A later change has put its own page on screen
    if (latest !== transition || !waiting) return;
    waiting = false;
    flushSync(show);
    if (sessionPanel()?.dataset.session !== shared) root.removeAttribute('data-morph');
  });
  latest = transition;
  // Rejects when the transition is skipped, which changes the page all the same
  transition.ready.catch(() => undefined);
  const end = () => {
    if (latest !== transition) return;
    latest = undefined;
    onEnd?.();
  };
  // Also comes when the transition is skipped, and rejects when show throws, which the browser
  // reports itself
  transition.finished.then(end, end);
  if (nav === 'tab') takeTapsDuring(transition);
}
