import { countedRuns, withCopies } from '@plansays/engine';
import type { IsoDate, RunRecord, RunSummary } from '@plansays/engine';
import { isRecord, recordOf } from '@plansays/training';
import { addDays, localToday } from '../dates';
import type { PlanStorage } from '../planStore';
import { errorName } from '../wipe/launch';
import type { AccessStore } from './access';
import type { Access, IntervalsClient } from './client';
import { endOf, entryOf, foundRun, runIdOf } from './foundRun';
import type { ListedRun } from './foundRun';
import type { Pause } from './pause';
import {
  askingWith,
  dayOf,
  handledIds,
  idsOf,
  isReplacing,
  labelOf,
  readSaved,
  warnUnclear,
} from './runs';
import type { Problem } from './runs';

export const PAST_KEY = 'plansays.intervals.past';

const PAGE = 500;
const FIRST_DAY = '1970-01-01';
const STATUSES = ['idle', 'reading', 'stopped', 'done'] as const;
type Status = (typeof STATUSES)[number];

export type PastPlace = {
  readonly status: Status;
  readonly added: number; // all past runs added
  readonly oldest?: IsoDate; // the day of the oldest activity read
  readonly leftOut: boolean; // empty Garmin entries were met
};
// What the place belongs to
export type PastConnection = { readonly runsSince: IsoDate; readonly id?: string };
export type PageResult = 'more' | 'done' | Problem;

// newest: the last day of the next page; undefined: from the top. added: activity ids, also of runs
// deleted since, so that they stay away. noDetails: the ids of runs that have no laps or curves
type Stored = {
  readonly of?: PastConnection;
  readonly status: Status;
  readonly newest?: IsoDate;
  readonly oldest?: IsoDate;
  readonly leftOut: boolean;
  readonly added: ReadonlySet<string>;
  readonly noDetails: ReadonlySet<string>;
};

type Storage = Pick<PlanStorage, 'getItem' | 'setItem'>;
type Deps = {
  client: (access: Access) => Pick<IntervalsClient, 'activities'>;
  access: Pick<AccessStore, 'read'>;
  storage: Storage;
  pause: Pause;
  // Of the newest document
  runs: () => readonly RunSummary[];
  // Resolves once they, and any run unsaved before, are on disk. Also called without a new run
  save: (records: readonly RunRecord[]) => Promise<void>;
};

function connectionOf(v: unknown): PastConnection | undefined {
  if (!isRecord(v)) return undefined;
  const runsSince = dayOf(v['runsSince']);
  const { id } = v;
  if (runsSince === undefined) return undefined;
  return { runsSince, ...(typeof id === 'string' && { id }) };
}

function readStored(storage: Pick<Storage, 'getItem'>): Stored {
  const s = readSaved(storage, PAST_KEY, 'place in the past runs');
  const of = connectionOf(s['of']);
  const newest = dayOf(s['newest']);
  const oldest = dayOf(s['oldest']);
  return {
    ...(of !== undefined && { of }),
    status: STATUSES.find((status) => status === s['status']) ?? 'idle',
    ...(newest !== undefined && { newest }),
    ...(oldest !== undefined && { oldest }),
    leftOut: s['leftOut'] === true,
    added: idsOf(s['added']),
    noDetails: idsOf(s['noDetails']),
  };
}

function saveStored(storage: Storage, { added, noDetails, ...rest }: Stored): boolean {
  const value = JSON.stringify({ ...rest, added: [...added], noDetails: [...noDetails] });
  const saved = storage.setItem(PAST_KEY, value);
  if (!saved) console.warn('Could not save the place in the past runs from intervals.icu');
  return saved;
}

// Nothing is noted while other training takes the place of this one
const note = (storage: Storage, stored: Stored): boolean =>
  !isReplacing() && saveStored(storage, stored);

const fromTop = ({ added, noDetails }: Stored): Stored => ({
  status: 'idle',
  leftOut: false,
  added,
  noDetails,
});

// The place of this connection: another one starts from the top
function placeOf(stored: Stored, of: PastConnection): Stored {
  const isSame = stored.of?.runsSince === of.runsSince && stored.of.id === of.id;
  return isSame ? stored : fromTop(stored);
}

// The runs to add. known: those of the list that the app holds or once held
function newRecords(
  listed: readonly ListedRun[],
  known: ReadonlySet<ListedRun>,
  held: readonly RunSummary[],
): RunRecord[] {
  let dropped = 0;
  const records = listed
    .filter((run) => !known.has(run))
    .flatMap((run) => {
      const day = localToday(new Date(endOf(run)));
      return recordOf(foundRun(run, [], undefined), day, () => dropped++) ?? [];
    });
  if (dropped > 0) console.warn(`Left out values of past runs that make no sense: ${dropped}`);
  // With those deleted since, so that no copy of one takes its place
  const others = [
    ...held,
    ...[...known].map((run) => ({
      id: runIdOf(run.id),
      start: run.start,
      end: new Date(endOf(run)).toISOString(),
    })),
  ];
  const copies = withCopies([...others, ...records], new Set(others.map((r) => r.id)));
  return countedRuns(
    records
      .filter((record) => !copies.has(record.id))
      .map((record) => ({ ...record, hasTrack: false, record })),
  ).map(({ record }) => record);
}

// Reads the runs from before the day new ones are fetched, newest first, a page at a time. Only as the
// list has them, without laps and curves
export function createPastRuns({ client, access, storage, pause, runs, save }: Deps) {
  const { ask, problemOf } = askingWith(pause);

  async function readPage(
    of: PastConnection,
    isWanted: () => boolean,
  ): Promise<PageResult | undefined> {
    if (!isWanted()) return undefined;
    const { newest = addDays(of.runsSince, -1), added } = readStored(storage);
    const key = await access.read();
    if (key === undefined) return 'ended';
    if (!isWanted()) return undefined;
    const found = await ask(() => client(key).activities(FIRST_DAY, newest, PAGE));
    if (!isWanted()) return undefined;

    const [oldest] = found.flatMap(({ date }) => date ?? []).sort();
    if (found.length === PAGE && oldest === undefined) {
      console.error('Past runs from intervals.icu came without a day');
      return 'failed';
    }
    const entries = found.map(entryOf);
    warnUnclear(entries);
    const listed = entries.flatMap((e) =>
      e.kind === 'run' && e.run.date < of.runsSince ? [e.run] : [],
    );
    const held = runs();
    const heldIds = new Set(held.map((r) => r.id));
    const isHeld = (run: ListedRun) => heldIds.has(runIdOf(run.id));
    const handled = handledIds(storage);
    const known = new Set(
      listed.filter((run) => added.has(run.id) || handled.has(run.id) || isHeld(run)),
    );
    const records = newRecords(listed, known, held);
    try {
      await save(records);
    } catch (e) {
      console.error(`Could not save the past runs from intervals.icu: ${errorName(e)}`);
      return 'failed';
    }
    if (isReplacing()) return undefined;

    const recordIds = new Set(records.map((r) => r.id));
    // Held but not noted: the app was closed before the place of that page was saved
    const nowAdded = listed.filter((run) => isHeld(run) || recordIds.has(runIdOf(run.id)));
    // Read again, as much can happen while the runs are saved
    const stored = readStored(storage);
    const noted = { ...stored, added: new Set([...stored.added, ...nowAdded.map((r) => r.id)]) };
    const place = placeOf(noted, of);
    if (place.status === 'idle') {
      note(storage, noted);
      return undefined;
    }
    // The rest of the oldest day comes with the next page. A day that fills a page is left behind
    const hasOlder = oldest !== undefined && oldest < newest;
    const next = hasOlder ? oldest : addDays(newest, -1);
    // With more than asked for the limit was ignored, so that is everything. With fewer there can be
    // older ones, as intervals.icu may give less than the limit
    const isDone = found.length > PAGE || (found.length < PAGE && !hasOlder) || next < FIRST_DAY;
    const saved = note(storage, {
      ...place,
      ...(isDone ? { status: 'done' } : { newest: next }),
      ...(oldest !== undefined && { oldest }),
      leftOut: place.leftOut || entries.some((e) => e.kind === 'garminStub'),
    });
    if (!saved) return 'failed';
    return isDone ? 'done' : 'more';
  }

  return {
    place(of: PastConnection): PastPlace {
      const { status, added, oldest, leftOut } = placeOf(readStored(storage), of);
      return { status, added: added.size, ...(oldest !== undefined && { oldest }), leftOut };
    },
    // Goes on, or looks again from the top when it is done. False when that could not be saved
    start(of: PastConnection): boolean {
      const place = placeOf(readStored(storage), of);
      const from = place.status === 'done' ? fromTop(place) : place;
      return note(storage, { ...from, of, status: 'reading' });
    },
    stop(): void {
      const stored = readStored(storage);
      if (stored.status === 'reading') note(storage, { ...stored, status: 'stopped' });
    },
    // One request. Undefined: not current any more, or not reading
    async page(of: PastConnection, isCurrent: () => boolean): Promise<PageResult | undefined> {
      const isWanted = () =>
        isCurrent() && !isReplacing() && placeOf(readStored(storage), of).status === 'reading';
      let result: PageResult | undefined;
      try {
        result = await readPage(of, isWanted);
      } catch (e) {
        result = problemOf(e);
        if (result === 'failed') {
          console.error(`Could not read past runs from intervals.icu: ${labelOf(e)}`);
        }
      }
      const isRead = result === 'more' || result === 'done';
      // A problem after a stop is of no interest
      return (isRead ? isCurrent() : isWanted()) ? result : undefined;
    },
  };
}

// Runs the app will no longer hold as other training takes their place. They may come again. Called
// once nothing is noted any more, so it saves by itself
export function forgetReplacedPast(storage: Storage, replaced: ReadonlySet<string>): void {
  const stored = readStored(storage);
  const added = new Set([...stored.added].filter((id) => !replaced.has(runIdOf(id))));
  const noDetails = new Set([...stored.noDetails].filter((id) => !replaced.has(id)));
  if (added.size < stored.added.size) {
    saveStored(storage, fromTop({ ...stored, added, noDetails }));
  } else if (noDetails.size < stored.noDetails.size) {
    saveStored(storage, { ...stored, noDetails });
  }
}

// The ids of the runs known to have no laps or curves
export const noDetailsOf = (storage: Pick<Storage, 'getItem'>): ReadonlySet<string> =>
  readStored(storage).noDetails;

export function noteNoDetails(storage: Storage, runId: string): void {
  const stored = readStored(storage);
  if (stored.noDetails.has(runId)) return;
  note(storage, { ...stored, noDetails: new Set([...stored.noDetails, runId]) });
}
