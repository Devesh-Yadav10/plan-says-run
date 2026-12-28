import { isInstant } from '@plansays/engine';
import type { IsoDate } from '@plansays/engine';
import { isRecord } from '@plansays/training';
import type { FoundRun } from '@plansays/training';
import { addDays, isValidIsoDate, localToday } from '../dates';
import type { PlanStorage } from '../planStore';
import { errorName } from '../wipe/launch';
import type { AccessStore } from './access';
import { IntervalsError } from './client';
import type { Access, Curves, IntervalsClient, Lap } from './client';
import { endOf, entryOf, foundRun, runIdOf } from './foundRun';
import type { Entry, ListedRun } from './foundRun';
import type { Pause } from './pause';

export const RUNS_KEY = 'plansays.intervals.runs';

// A watch can send a run days late
const WINDOW_DAYS = 14;
const AGAIN_MS = 15 * 60_000;
// How long a run may wait until intervals.icu has analysed it
const ANALYSIS_MS = 60 * 60_000;
const MOST_TRIES = 3;
// A shorter outage counts as one try, however often the runner looks
const BETWEEN_TRIES_MS = 60 * 60_000;

const windowBefore = (day: IsoDate): IsoDate => addDays(day, -WINDOW_DAYS);

// at: when the list was read. closed: Garmin no longer shares runs this way. unread: the runs whose
// details couldn't be read and that are tried again. ended: the access no longer works. notAllowed: it
// works, but not for finished runs
export type RunsResult =
  | {
      readonly kind: 'on';
      readonly at: string;
      readonly closed: boolean;
      readonly unread: number;
    }
  | { readonly kind: 'offline' | 'failed' | 'ended' | 'notAllowed' };
export type Problem = Exclude<RunsResult['kind'], 'on'>;

// at: when the last one was counted
type Tries = { readonly count: number; readonly at?: string };

// By activity id. handled: the runs that need nothing more, for good, so that a deleted one stays away.
// tries: of the runs that could not be read. from: the day the next list begins, unless the last
// WINDOW_DAYS or the day the runner allowed it say otherwise
type Noted = {
  readonly checkedAt?: string;
  readonly from?: IsoDate;
  readonly closed: boolean;
  readonly handled: ReadonlySet<string>;
  readonly tries: ReadonlyMap<string, Tries>;
};

// Resolves once they are on disk. Rejects when isCurrent says no once its turn comes
export type ImportFound = (runs: readonly FoundRun[], isCurrent: () => boolean) => Promise<void>;

type Storage = Pick<PlanStorage, 'getItem' | 'setItem'>;
type Deps = {
  client: (access: Access) => Pick<IntervalsClient, 'activities' | 'laps' | 'curves'>;
  access: Pick<AccessStore, 'read'>;
  storage: Storage;
  pause: Pause;
  today: () => IsoDate;
  now: () => number;
  // The ids of the runs the app holds
  knownIds: () => ReadonlySet<string>;
  importFound: ImportFound;
};

const entriesOf = <T>(v: unknown, read: (x: unknown) => T | undefined): Map<string, T> =>
  new Map(
    Object.entries(isRecord(v) ? v : {}).flatMap(([id, x]) => {
      const entry = read(x);
      return entry === undefined ? [] : [[id, entry] as const];
    }),
  );
export const dayOf = (v: unknown): IsoDate | undefined =>
  typeof v === 'string' && isValidIsoDate(v) ? v : undefined;
const instantOf = (v: unknown): string | undefined =>
  typeof v === 'string' && isInstant(v) ? v : undefined;

const earlier = (a: IsoDate, b: IsoDate): IsoDate => (a < b ? a : b);

export const idsOf = (v: unknown): ReadonlySet<string> =>
  new Set(Array.isArray(v) ? v.filter((id) => typeof id === 'string') : []);

// Without a usable time the next failure counts
function triesOf(v: unknown): Tries | undefined {
  const { count, at } = isRecord(v) ? v : { count: v, at: undefined };
  if (!Number.isSafeInteger(count) || (count as number) < 1) return undefined;
  const counted = instantOf(at);
  return { count: count as number, ...(counted !== undefined && { at: counted }) };
}

// What can't be read counts as empty: the runs the app holds are known anyway. what: for the log
export function readSaved(
  storage: Pick<Storage, 'getItem'>,
  key: string,
  what: string,
): Record<string, unknown> {
  try {
    const read: unknown = JSON.parse(storage.getItem(key) ?? '{}');
    return isRecord(read) ? read : {};
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    console.warn(`Ignoring the saved ${what} from intervals.icu`);
    return {};
  }
}

function readNoted(storage: Pick<Storage, 'getItem'>): Noted {
  const saved = readSaved(storage, RUNS_KEY, 'state of the runs');
  const { closed, handled, tries, ...rest } = saved;
  const checkedAt = instantOf(rest['checkedAt']);
  // Older notes have only the time of the check
  const from = dayOf(rest['from']) ?? (checkedAt && windowBefore(localToday(new Date(checkedAt))));
  return {
    ...(checkedAt !== undefined && { checkedAt }),
    ...(from !== undefined && { from }),
    closed: closed === true,
    // Older notes have the day of each run
    handled: idsOf(isRecord(handled) ? Object.keys(handled) : handled),
    tries: entriesOf(tries, triesOf),
  };
}

// Other training takes the place of this one, until the restart that ends it. What is noted then could
// be a run that is gone with it
let replacing = false;
export const isReplacing = (): boolean => replacing;

function saveNoted(storage: Storage, { handled, tries, ...rest }: Noted): void {
  const saved = storage.setItem(
    RUNS_KEY,
    JSON.stringify({
      ...rest,
      handled: [...handled],
      tries: Object.fromEntries(tries),
    }),
  );
  if (!saved) console.warn('Could not save the state of the runs from intervals.icu');
}

// No other run could be read now either
export const stopsAll = (e: unknown): boolean =>
  e instanceof IntervalsError &&
  (e.reason === 'offline' || e.reason === 'busy' || e.reason === 'ended');

// Whether that much time has passed. A time in the future counts too, as the clock was changed
function isPast(at: string | undefined, ms: number, now: number): boolean {
  if (at === undefined) return true;
  const age = now - Date.parse(at);
  return age < 0 || age >= ms;
}

// For logs: the name, and what intervals.icu answered
export const labelOf = (e: unknown): string =>
  e instanceof IntervalsError && e.detail !== undefined ? `${e.name} ${e.detail}` : errorName(e);

export function warnUnclear(entries: readonly Entry[]): void {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind === 'unclear') counts.set(entry.reason, (counts.get(entry.reason) ?? 0) + 1);
  }
  if (counts.size === 0) return;
  const said = [...counts].map(([reason, count]) => `${reason} ${count}`).join(', ');
  console.warn(`Left out entries of intervals.icu that make no sense: ${said}`);
}

// Requests that keep to the pause
export function askingWith(pause: Pause) {
  return {
    // Starts the pause when intervals.icu is busy
    problemOf(e: unknown): Problem {
      if (!(e instanceof IntervalsError)) return 'failed';
      if (e.reason === 'forbidden') return 'notAllowed';
      if (e.reason !== 'busy') return e.reason;
      pause.start(e.retryAfterMs);
      return 'offline';
    },
    // Sending workouts can start the pause meanwhile
    async ask<T>(request: () => Promise<T>): Promise<T> {
      if (await pause.isOn()) throw new IntervalsError('offline');
      return request();
    },
  };
}

export function createRunsCheck(deps: Deps) {
  const { client, access, storage, pause, today, now, knownIds, importFound } = deps;
  const { ask, problemOf } = askingWith(pause);
  replacing = false; // a new launch
  const note = (noted: Noted) => {
    if (!replacing) saveNoted(storage, noted);
  };

  // Laps and curves apart, so that one is kept when the other fails. Throws what stops the check;
  // undefined: not current any more. A run from before windowStart costs no requests, as a long break
  // can leave many: its details come when it is opened
  async function detailsOf(
    api: ReturnType<Deps['client']>,
    run: ListedRun,
    windowStart: IsoDate,
    isCurrent: () => boolean,
  ): Promise<{ laps: readonly Lap[]; curves: Curves | undefined; failed: boolean } | undefined> {
    // Typed in by hand, it has neither
    if (run.source === 'MANUAL' || run.date < windowStart) {
      return { laps: [], curves: undefined, failed: false };
    }
    let failed = false;
    const part = async <T>(request: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await ask(request);
      } catch (e) {
        if (stopsAll(e)) throw e;
        console.warn(`Could not read a run from intervals.icu: ${problemOf(e)}, ${labelOf(e)}`);
        failed = true;
        return undefined;
      }
    };
    const laps = await part(() => api.laps(run.id));
    if (!isCurrent()) return undefined;
    const curves = await part(() => api.curves(run.id));
    return { laps: laps ?? [], curves: curves === 'unknownRun' ? undefined : curves, failed };
  }

  async function runCheck(
    since: IsoDate,
    isCurrent: () => boolean,
  ): Promise<RunsResult | undefined> {
    const day = today();
    const windowStart = windowBefore(day);
    // Without a check that worked, all days since it was allowed are still to be listed
    const reach = earlier(readNoted(storage).from ?? since, windowStart);
    const from = since > reach ? since : reach;
    const key = await access.read();
    if (key === undefined) return { kind: 'ended' };
    if (!isCurrent()) return undefined;
    const api = client(key);
    const found = await ask(() => api.activities(from, addDays(day, 1)));
    if (!isCurrent()) return undefined;
    const at = now();
    const checkedAt = new Date(at).toISOString();

    const noted = readNoted(storage);
    const entries = found.map(entryOf);
    warnUnclear(entries);
    const listed = entries.flatMap((e) => (e.kind === 'run' && e.run.date >= from ? [e.run] : []));
    const known = knownIds();
    const fresh = listed
      .filter((run) => !noted.handled.has(run.id) && !known.has(runIdOf(run.id)))
      .filter((run) => run.analyzed || at - endOf(run) >= ANALYSIS_MS)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

    const held = listed.filter((run) => known.has(runIdOf(run.id)));
    if (held.some((run) => !noted.handled.has(run.id))) {
      // At once: later the app may no longer hold them
      note({ ...noted, handled: new Set([...noted.handled, ...held.map((r) => r.id)]) });
    }

    const read: { readonly run: ListedRun; readonly found: FoundRun }[] = [];
    // Only of the runs still to be read, so none stays for good
    const tries = new Map([...noted.tries].filter(([id]) => fresh.some((run) => run.id === id)));
    let problem: Problem | undefined;
    for (const run of fresh) {
      if (!isCurrent()) return undefined;
      let details: Awaited<ReturnType<typeof detailsOf>>;
      try {
        details = await detailsOf(api, run, windowStart, isCurrent);
      } catch (e) {
        problem = problemOf(e);
        break;
      }
      if (details === undefined) return undefined;
      const { laps, curves, failed } = details;
      let tried = tries.get(run.id) ?? { count: 0 };
      if (failed && isPast(tried.at, BETWEEN_TRIES_MS, at)) {
        tried = { count: tried.count + 1, at: checkedAt };
        tries.set(run.id, tried);
      }
      if (!failed || tried.count >= MOST_TRIES) {
        read.push({ run, found: foundRun(run, laps, curves) });
      }
    }
    if (!isCurrent()) return undefined;

    let saved = true;
    if (read.length > 0) {
      try {
        await importFound(
          read.map((r) => r.found),
          isCurrent,
        );
      } catch (e) {
        if (!isCurrent()) return undefined;
        console.error(`Could not import the runs from intervals.icu: ${errorName(e)}`);
        saved = false;
      }
    }

    // Read again, as runs can be forgotten while a check waits
    const stored = readNoted(storage);
    const handled = new Set(stored.handled);
    if (saved) {
      for (const { run } of read) {
        handled.add(run.id);
        tries.delete(run.id);
      }
    }
    // The time of this check says nothing of another connection
    if (!isCurrent()) {
      note({ ...stored, handled, tries });
      return undefined;
    }
    // The list has the newest first
    const newest = found.findIndex((a) => a.source === 'GARMIN_CONNECT');
    const closed = entries[newest]?.kind === 'garminStub';
    const missing = listed.filter((run) => !handled.has(run.id)).map((run) => run.date);
    // Also when a run failed, so that it can't make the app ask over and over
    note({ checkedAt, from: missing.reduce(earlier, windowStart), closed, handled, tries });
    if (!saved) return { kind: 'failed' };
    if (problem !== undefined) return { kind: problem };
    return { kind: 'on', at: checkedAt, closed, unread: tries.size };
  }

  return {
    // Of an earlier launch
    last(): Extract<RunsResult, { kind: 'on' }> | undefined {
      const { checkedAt: at, closed, tries } = readNoted(storage);
      return at === undefined ? undefined : { kind: 'on', at, closed, unread: tries.size };
    },
    // Whether the last one is 15 minutes old, or in the future as the clock was changed
    isDue: (): boolean => isPast(readNoted(storage).checkedAt, AGAIN_MS, now()),
    // since: the day the runner allowed it. Undefined: not current any more
    async check(since: IsoDate, isCurrent: () => boolean): Promise<RunsResult | undefined> {
      let result: RunsResult | undefined;
      try {
        result = await runCheck(since, isCurrent);
      } catch (e) {
        const kind = problemOf(e);
        if (kind === 'failed') {
          console.error(`Could not check intervals.icu for runs: ${labelOf(e)}`);
        }
        result = { kind };
      }
      return isCurrent() ? result : undefined;
    },
  };
}

// The activity ids of the runs that need nothing more, also of those deleted since
export const handledIds = (storage: Pick<Storage, 'getItem'>): ReadonlySet<string> =>
  readNoted(storage).handled;

// For a new connection, which has had no check yet
export function forgetLast(storage: Storage): void {
  const { checkedAt, ...rest } = readNoted(storage);
  if (checkedAt !== undefined) saveNoted(storage, rest);
}

// Runs the app will no longer hold as other training takes their place. They may come again. Nothing is
// noted from then on; the returned function lets it go on when the replacing failed
export function forgetReplaced(storage: Storage, replaced: ReadonlySet<string>): () => void {
  const noted = readNoted(storage);
  const handled = new Set([...noted.handled].filter((id) => !replaced.has(runIdOf(id))));
  if (handled.size < noted.handled.size) saveNoted(storage, { ...noted, handled });
  replacing = true;
  return () => void (replacing = false);
}
