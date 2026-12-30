import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { IsoDate } from '@plansays/engine';
import { goToHash } from '../navigation';
import { phone } from '../phone';
import { parseHash, toHash } from '../route';
import { storageOnHold } from '../storage';
import { useText } from '../text';
import { createLiveRun } from './liveRun';
import type { LiveRunSource, LiveRunState } from './liveRun';

// The run on the Apple Watch. Its page opens by itself once per run, as soon as the app is in front.
// mayOpen: not while the app shows the welcome
// run: as in LiveRunState, 'none' on every other device. Messages don't render the caller, only another run
export function useLiveRun(
  today: IsoDate,
  mayOpen: boolean,
): { live: LiveRunSource; run: LiveRunState['run'] } {
  const { appleWatch } = phone();
  const [live] = useState(createLiveRun);
  const run = useSyncExternalStore(live.subscribe, () => live.state().run);
  const { notification } = useText().live;
  const opened = useRef<string>(undefined);

  useEffect(() => (appleWatch ? live.start() : undefined), [appleWatch, live]);
  useEffect(() => {
    if (appleWatch) live.setWords(notification);
  }, [appleWatch, live, notification]);

  useEffect(() => {
    if (run === undefined || run === 'none' || !mayOpen) return;
    const open = () => {
      // During a restore or a delete nothing may leave the page
      if (opened.current === run || document.visibilityState !== 'visible' || storageOnHold()) {
        return;
      }
      const isOpen = () => parseHash(window.location.hash).route.name === 'live';
      if (!isOpen()) goToHash(toHash({ name: 'live' }, today));
      // Not while setup closes, which goes back through its steps. The next hash tries again
      if (isOpen()) opened.current = run;
    };
    open();
    window.addEventListener('hashchange', open);
    document.addEventListener('visibilitychange', open);
    return () => {
      window.removeEventListener('hashchange', open);
      document.removeEventListener('visibilitychange', open);
    };
  }, [run, mayOpen, today]);

  return { live, run: appleWatch ? run : 'none' };
}
