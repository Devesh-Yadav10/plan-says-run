import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrainingDocument } from '@plansays/training';
import { localToday } from '../dates';
import { createNewestQueue } from '../newestQueue';
import { readWriteStorage, storageHeld } from '../storage';
import { useToday } from '../useToday';
import { errorName } from '../wipe/launch';
import { accessStore } from './access';
import { intervalsClient } from './client';
import type { Pause } from './pause';
import { createRunsCheck } from './runs';
import type { ImportFound, RunsResult } from './runs';
import type { Connection } from './sync';

export type RunsState =
  { readonly kind: 'off' | 'notAllowed' | 'checking' | 'unreadable' } | RunsResult;

export type RunsSync = {
  state: RunsState;
  // No check has to run, or the first since launch has ended, however it ended
  settled: boolean;
  // Or a check is due and waits for the app to be opened. Also before the app re-renders with it
  isChecking(): boolean;
  check(): void; // also within 15 minutes of the last one
};

type Options = {
  connection: Connection | undefined; // a new object after each connect
  enabled: boolean; // not during the welcome
  unread: boolean; // part of the training can't be read
  // The newest document, also before the app re-renders with it
  doc: () => TrainingDocument;
  importFound: ImportFound;
  pause: Pause;
  // Runs once no check runs or waits any more
  onCheckEnd: () => void;
};

const isHidden = () => document.visibilityState !== 'visible';

// Brings new finished runs in from intervals.icu: on start, on return to the app and on a new day when
// the last check is 15 minutes old, and at once after a connect. Only while the app is open: Health
// also starts it in the background
export function useIntervalsRuns(options: Options): RunsSync {
  const { connection, enabled, unread, pause } = options;
  const isAllowed = connection?.runsSince !== undefined;
  const active = enabled && !unread && isAllowed;
  const today = useToday();
  const latest = useRef({ ...options, active });
  latest.current = { ...options, active };

  // Those the app holds but could not save, which a check must not take for handled
  const unsaved = useRef(new Set<string>());
  const [runs] = useState(() =>
    createRunsCheck({
      client: intervalsClient,
      access: accessStore(),
      storage: readWriteStorage,
      pause,
      today: () => localToday(new Date()),
      now: () => Date.now(),
      knownIds: () => {
        const ids = latest.current.doc().runs.map((r) => r.id);
        return new Set(ids.filter((id) => !unsaved.current.has(id)));
      },
      async importFound(found, isCurrent) {
        for (const { workoutId } of found) unsaved.current.add(workoutId);
        await latest.current.importFound(found, isCurrent);
        for (const { workoutId } of found) unsaved.current.delete(workoutId);
      },
    }),
  );
  const [enqueue] = useState(() => createNewestQueue());
  // of: the connection it is about
  const [last, setLast] = useState<{ of: Connection | undefined; result: RunsResult | undefined }>(
    () => ({ of: connection, result: runs.last() }),
  );
  const [checking, setChecking] = useState(false);
  const [settled, setSettled] = useState(false);
  const open = useRef(0); // the checks that run or wait
  // Kept when a newer request takes the place of the one that asked for it, or the app is hidden
  const forced = useRef(false);
  const isWanted = useCallback(
    () => latest.current.active && !storageHeld() && (forced.current || runs.isDue()),
    [runs],
  );
  const isPutOff = useCallback(() => isHidden() && isWanted(), [isWanted]);

  const request = useCallback(
    (force: boolean) => {
      const { active, connection } = latest.current;
      const since = connection?.runsSince;
      if (!active || since === undefined || storageHeld()) return;
      if (force) forced.current = true;
      if (isHidden() || !isWanted()) return;
      const isCurrent = () =>
        latest.current.active && latest.current.connection === connection && !storageHeld();
      open.current++;
      setChecking(true);
      void enqueue(async () => {
        // The one before may have done it
        if (!isCurrent() || isHidden() || !isWanted()) return;
        forced.current = false;
        const result = await runs.check(since, isCurrent);
        if (result !== undefined) setLast({ of: connection, result });
      })
        .catch((e: unknown) =>
          console.error(`The check for runs at intervals.icu failed: ${errorName(e)}`),
        )
        .finally(() => {
          if (--open.current > 0) return;
          setChecking(false);
          if (isPutOff()) return;
          setSettled(true);
          latest.current.onCheckEnd();
        });
    },
    [runs, enqueue, isWanted, isPutOff],
  );

  // First, and never added again, so a return to the app starts the check before anything else hears
  // of it and asks whether one runs
  useEffect(() => {
    const onVisible = () => {
      if (isHidden()) return;
      request(false);
      if (latest.current.active && open.current === 0) setSettled(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [request]);

  // The time of the last check is not of a connection made since the launch
  const checkedFor = useRef(connection);
  useEffect(() => {
    if (!active) return;
    request(connection !== checkedFor.current);
    checkedFor.current = connection;
    if (open.current === 0 && !isPutOff()) setSettled(true);
  }, [active, connection, today, request, isPutOff]);

  const state = ((): RunsState => {
    if (connection === undefined) return { kind: 'off' };
    if (!isAllowed) return { kind: 'notAllowed' };
    if (unread) return { kind: 'unreadable' };
    if (checking || last.of !== connection) return { kind: 'checking' };
    return last.result ?? { kind: settled ? 'failed' : 'checking' };
  })();

  return {
    state,
    settled: !active || settled,
    isChecking: useCallback(() => open.current > 0 || isPutOff(), [isPutOff]),
    check: useCallback(() => request(true), [request]),
  };
}
