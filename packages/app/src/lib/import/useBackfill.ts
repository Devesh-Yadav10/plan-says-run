import { useCallback, useEffect, useRef, useState } from 'react';
import { RunImport } from '@plansays/capacitor-watch';
import { makeOperation } from '@plansays/training';
import { localToday } from '../dates';
import { isDisconnected } from '../health/connected';
import { isTrainingReplaced } from '../health/forget';
import { phone } from '../phone';
import { RUN_SUMMARIES_KEY } from '../runStore';
import { flushStorage, readWriteStorage } from '../storage';
import type { TrainingStore } from '../trainingStore';
import { errorName } from '../wipe/launch';
import { BACKFILL_KEY, backfillPage, loadBackfill, saveBackfill } from './backfill';
import type { BackfillState } from './backfill';
import { isLockedError } from './importStatus';

// Health Connect limits how much an app may ask, so each return to the app must not ask again
const PAUSE_AFTER_FAILURE_MS = 15 * 60_000;

type Options = {
  // The iPhone with the Health history access asked, or Android once the runner asked for past runs
  active: boolean;
  // The ids of the run records, also those not on disk yet
  storedIds: readonly string[];
  dispatchRuns: TrainingStore['dispatchRuns'];
  runsUnwritten: TrainingStore['runsUnwritten'];
};

// Reads the runs from before Plan Says Run in Apple Health or Health Connect, a page at a time, on start
// and on resume until all are read. A failure stops it until the next start or resume, on Android one at
// least 15 minutes later. There each run is acknowledged, so that one the runner deletes stays away.
export function useBackfill({ active, storedIds, dispatchRuns, runsUnwritten }: Options): {
  progress: { read: number; total: number; at?: string } | undefined;
  done: boolean;
  failed: boolean;
  // Goes on after a failure
  goOn(): void;
  // Looks from the start again, also when it was done
  restart(): void;
  // The connection it read from is gone
  forget(): void;
} {
  const { health } = phone();
  const [state, setState] = useState(() => loadBackfill(readWriteStorage));
  const [failed, setFailed] = useState(false);
  const current = useRef<BackfillState | undefined>(state);
  const storedIdsRef = useRef(storedIds);
  storedIdsRef.current = storedIds;
  const dispatchRunsRef = useRef(dispatchRuns);
  dispatchRunsRef.current = dispatchRuns;
  const runsUnwrittenRef = useRef(runsUnwritten);
  runsUnwrittenRef.current = runsUnwritten;
  // Records saved by pages the app may not have re-rendered with yet
  const saved = useRef(new Set<string>());

  // True while pages run; `again` asks for another round once they stop
  const busy = useRef(false);
  const again = useRef(false);
  const stopped = useRef(false);
  // A page that began before the last clear moves no cursor
  const clears = useRef(0);
  const [round, setRound] = useState(0);
  // Android only: when the last page failed
  const failedAt = useRef<number>(undefined);

  // Android lets an app read only while it is on the screen
  const isHidden = useCallback(
    () => health === 'connect' && document.visibilityState !== 'visible',
    [health],
  );

  // The records are on disk before the cursor moves past them; reports whether pages remain
  const page = useCallback(async (): Promise<boolean> => {
    const begun = clears.current;
    const {
      records,
      ids,
      state: next,
    } = await backfillPage(
      RunImport,
      current.current,
      new Set([...storedIdsRef.current, ...saved.current]),
    );
    // None found is not stored: access may come later, so the next start or resume counts again. Android
    // says whether there is access
    if (next.total === 0 && health !== 'connect') {
      current.current = undefined;
      setState(next);
      setFailed(false);
      return false;
    }
    // A skipped run may be held only in memory, so its save is tried again before the cursor moves
    if (records.length > 0 || runsUnwrittenRef.current()) {
      const now = new Date();
      const op = makeOperation(
        { op: 'recordRuns', args: { records } },
        { today: localToday(now), at: now.toISOString() },
        [],
      );
      if (!(await dispatchRunsRef.current(op)).saved) {
        throw new Error('The past runs were not saved');
      }
      for (const r of records) saved.current.add(r.id);
      await flushStorage([RUN_SUMMARIES_KEY]);
    }
    // The training that takes the place of this one reads them from the start
    if (isTrainingReplaced()) return false;
    if (health === 'connect' && ids.length > 0) {
      await RunImport.markHandled({ workoutIds: ids });
      if (isTrainingReplaced()) return false;
    }
    if (begun !== clears.current) return true;
    if (!saveBackfill(readWriteStorage, next)) throw new Error('The backfill state was not saved');
    await flushStorage([BACKFILL_KEY]);
    if (begun !== clears.current) return true;
    current.current = next;
    setState(next);
    setFailed(false);
    return !next.done;
  }, [health]);

  const run = useCallback(async () => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      do {
        again.current = false;
        const begun = clears.current;
        try {
          while (!stopped.current && !isHidden() && (await page()));
        } catch (e) {
          // Asked first, as the connection can be forgotten meanwhile
          const isOff = !isHidden() && !isLockedError(e) && (await isDisconnected());
          if (begun !== clears.current) {
            again.current = true;
          } else if (isHidden()) {
            console.info('Reading past runs waits for the app to be opened');
          } else if (isLockedError(e)) {
            console.info('Reading past runs waits for the phone to unlock');
          } else if (!isOff) {
            console.error(`Reading past runs failed: ${errorName(e)}`);
            setFailed(true);
            if (health === 'connect') {
              failedAt.current = Date.now();
              again.current = false;
            }
          }
        }
      } while (again.current && !stopped.current && current.current?.done !== true);
    } finally {
      busy.current = false;
    }
  }, [page, isHidden, health]);

  const runByItself = useCallback(() => {
    const { current: at } = failedAt;
    if (at === undefined || Date.now() - at >= PAUSE_AFTER_FAILURE_MS) void run();
  }, [run]);

  const done = state?.done ?? false;
  const finished = done && (health === 'connect' || state?.total !== 0);

  useEffect(() => {
    if (!active || finished) return;
    stopped.current = false;
    runByItself();
    const onVisible = () => {
      if (document.visibilityState === 'visible') runByItself();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped.current = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, finished, round, runByItself]);

  const forget = useCallback(() => {
    clears.current++;
    current.current = undefined;
    failedAt.current = undefined;
    readWriteStorage.removeItem(BACKFILL_KEY);
    setState(undefined);
    setFailed(false);
  }, []);

  return {
    progress: state && {
      read: state.read,
      total: state.total,
      ...(state.at !== undefined && { at: state.at }),
    },
    done,
    failed,
    goOn: useCallback(() => {
      failedAt.current = undefined;
      setFailed(false);
      void run();
    }, [run]),
    restart: useCallback(() => {
      forget();
      setRound((prev) => prev + 1);
    }, [forget]),
    forget,
  };
}
