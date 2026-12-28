import { useCallback, useEffect, useRef, useState } from 'react';
import type { IsoDate } from '@plansays/engine';
import { makeOperation } from '@plansays/training';
import type { TrainingDocument } from '@plansays/training';
import { localToday } from '../dates';
import { RUN_SUMMARIES_KEY } from '../runStore';
import { flushStorage, readWriteStorage, storageHeld } from '../storage';
import type { TrainingStore } from '../trainingStore';
import { accessStore } from './access';
import { intervalsClient } from './client';
import { createPastRuns } from './past';
import type { PageResult, PastConnection, PastPlace } from './past';
import type { Pause } from './pause';
import type { Connection } from './sync';

// notStarted: the start could not be saved, so nothing goes on by itself
type Problem = 'offline' | 'failed' | 'ended' | 'notStarted';

// off: finished runs are not allowed, or nothing can be added now. before: the day new runs start
export type PastState =
  | { readonly kind: 'off' }
  | ({ readonly kind: PastPlace['status'] | Problem; readonly before: IsoDate } & Omit<
      PastPlace,
      'status'
    >);

export type PastSync = {
  state: PastState;
  start(): void; // goes on, or looks again when it is done
  stop(): void;
  // Goes on when it still has to, such as after storage was held
  check(): void;
};

type Options = {
  connection: Connection | undefined; // a new object after each connect
  enabled: boolean; // not during the welcome
  unread: boolean; // part of the training can't be read
  // The newest document, also before the app re-renders with it
  doc: () => TrainingDocument;
  dispatchRuns: TrainingStore['dispatchRuns'];
  runsUnwritten: TrainingStore['runsUnwritten'];
  pause: Pause;
};

const isHidden = () => document.visibilityState !== 'visible';

// Without the name, as it is stored with the place
function pastOf(connection: Connection | undefined): PastConnection | undefined {
  if (connection?.runsSince === undefined) return undefined;
  const { runsSince, id } = connection;
  return { runsSince, ...(id !== undefined && { id }) };
}

function problemOf(result: PageResult | undefined): Problem | undefined {
  if (result === undefined || result === 'more' || result === 'done') return undefined;
  return result === 'notAllowed' ? 'ended' : result;
}

// Adds the runs from before the day new ones are fetched, once the runner asks for them: page after
// page while the app is open, and on by itself at the next start or return. A problem ends it until then
export function usePastRuns(options: Options): PastSync {
  const { connection, enabled, unread, pause } = options;
  const runsSince = connection?.runsSince;
  const active = enabled && !unread && runsSince !== undefined;
  const latest = useRef({ ...options, active });
  latest.current = { ...options, active };

  const [reader] = useState(() =>
    createPastRuns({
      client: intervalsClient,
      access: accessStore(),
      storage: readWriteStorage,
      pause,
      runs: () => latest.current.doc().runs,
      async save(records) {
        const { dispatchRuns, runsUnwritten } = latest.current;
        if (records.length === 0 && !runsUnwritten()) return;
        const now = new Date();
        const op = makeOperation(
          { op: 'recordRuns', args: { records } },
          { today: localToday(now), at: now.toISOString() },
          [],
        );
        if (!(await dispatchRuns(op)).saved) throw new Error('The past runs were not saved');
        await flushStorage([RUN_SUMMARIES_KEY]);
      },
    }),
  );

  // problem: what ended the pages
  const look = useCallback(
    (problem?: Problem) => {
      const { connection } = latest.current;
      const of = pastOf(connection);
      return { of: connection, place: of && reader.place(of), problem };
    },
    [reader],
  );
  const [last, setLast] = useState(() => look());
  const show = useCallback((problem?: Problem) => setLast(look(problem)), [look]);

  // True while pages run; `again` asks for another round once they stop
  const busy = useRef(false);
  const again = useRef(false);

  const readPages = useCallback(async () => {
    const { connection } = latest.current;
    const of = pastOf(connection);
    if (of === undefined) return;
    const isCurrent = () =>
      latest.current.active && latest.current.connection === connection && !storageHeld();
    const isWanted = () => isCurrent() && !isHidden() && reader.place(of).status === 'reading';
    if (isWanted()) show();
    let result: PageResult | undefined = 'more';
    while (result === 'more' && isWanted()) {
      again.current = false;
      result = await reader.page(of, isCurrent);
      show(problemOf(result));
    }
  }, [reader, show]);

  const run = useCallback(async () => {
    // So that a new connection never goes on unasked
    if (latest.current.connection === undefined) reader.stop();
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      do {
        again.current = false;
        await readPages();
      } while (again.current);
    } finally {
      busy.current = false;
    }
  }, [reader, readPages]);

  const check = useCallback(() => {
    void run();
    show();
  }, [run, show]);
  useEffect(() => check(), [active, connection, check]);

  useEffect(() => {
    const onVisible = () => {
      if (!isHidden()) void run();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [run]);

  const { place, problem } = last.of === connection ? last : look();
  const state = ((): PastState => {
    if (!active || place === undefined) return { kind: 'off' };
    const { status, ...rest } = place;
    return { kind: problem ?? status, ...rest, before: runsSince };
  })();

  return {
    state,
    start: useCallback(() => {
      const { active, connection } = latest.current;
      const of = pastOf(connection);
      if (!active || of === undefined) return;
      if (reader.start(of)) {
        show();
        void run();
      } else show(reader.place(of).status === 'reading' ? 'failed' : 'notStarted');
    }, [reader, run, show]),
    stop: useCallback(() => {
      reader.stop();
      show();
    }, [reader, show]),
    check,
  };
}
