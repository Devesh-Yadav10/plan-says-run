import { HR_SAMPLE_RANGE, isInstant } from '@plansays/engine';
import type { IsoDate } from '@plansays/engine';
import { isRecord } from '@plansays/training';
import type { IntervalsEvent, IntervalsWorkout } from '@plansays/training';
import { isValidIsoDate } from '../dates';

const HOST = 'https://intervals.icu';
// 0: the athlete the access belongs to
const ATHLETE = `${HOST}/api/v1/athlete/0`;
const ACTIVITY = `${HOST}/api/v1/activity`;
const TIMEOUT_MS = 20_000;
const ACTIVITY_FIELDS = [
  'id',
  'start_date_local',
  'start_date',
  'type',
  'source',
  'elapsed_time',
  'moving_time',
  'distance',
  'total_elevation_gain',
  'total_elevation_loss',
  'average_heartrate',
  'trainer',
  'analyzed',
].join(',');
const LAP_FIELDS = 'icu_intervals.elapsed_time,icu_intervals.moving_time,icu_intervals.distance';
// Never the position
const CURVE_TYPES = 'time,distance,heartrate';
// It ends up in a path, in the name of a file and in a backup, which takes no other characters
const ACTIVITY_ID = /^[A-Za-z0-9-]{1,80}$/;
// A shorter lap is the watch being stopped
const SHORTEST_LAP_S = 5;

// key: the runner's own API key, only in a developer's build
export type Access = { readonly kind: 'token' | 'key'; readonly value: string };

// ended: the access no longer works. forbidden: it works, but not for this. offline: intervals.icu
// can't be reached or is down. busy: it had too many requests, from this app or from all its runners
export type IntervalsFailure = 'ended' | 'forbidden' | 'offline' | 'busy' | 'failed';

export class IntervalsError extends Error {
  override readonly name = 'IntervalsError';
  // retryAfterMs: how long intervals.icu asks to wait when it is busy, when it says. detail: the HTTP
  // status, or an answer that makes no sense; undefined without an answer
  constructor(
    readonly reason: IntervalsFailure,
    readonly retryAfterMs?: number,
    readonly detail?: number | 'unreadable',
  ) {
    super(reason);
  }
}
const unreadable = () => new IntervalsError('failed', undefined, 'unreadable');

// refused: a watch service did not take it
export type FoundEvent = IntervalsEvent & { readonly refused: boolean };
// undefined: intervals.icu doesn't say
export type Services = {
  readonly garmin: boolean | undefined;
  readonly coros: boolean | undefined;
  readonly suunto: boolean | undefined;
};

// What the list says of a finished activity. Missing: intervals.icu doesn't say, or it makes no sense
export type FoundActivity = {
  readonly id?: string;
  readonly date?: IsoDate; // the local day it started
  readonly source?: string;
  readonly type?: string;
  readonly start?: string; // ISO instant, always with Z
  readonly elapsedS?: number;
  readonly movingS?: number;
  readonly distanceM?: number;
  readonly ascentM?: number;
  readonly descentM?: number;
  readonly avgHr?: number; // whole bpm
  readonly indoor: boolean;
  readonly analyzed: boolean;
};
export type Lap = { readonly durationS: number; readonly distanceM: number };
// The samples of each belong to the time at the same place; null: none was taken
export type Curves = {
  readonly time: readonly number[];
  readonly distance?: readonly (number | null)[];
  readonly heartRate?: readonly (number | null)[];
};

export interface IntervalsClient {
  events(oldest: IsoDate, newest: IsoDate): Promise<FoundEvent[]>;
  // Adds them, or changes the ones there with the same externalId. All in one request: intervals.icu
  // passes the week on at the first one it saves, and leaves out those that come while it does
  save(workouts: readonly IntervalsWorkout[]): Promise<void>;
  // Any that are already gone are fine
  remove(ids: readonly number[]): Promise<void>;
  // thresholdMps: of running, in metres per second; undefined when it doesn't say. uploads: whether
  // planned workouts are passed on
  athlete(): Promise<{
    readonly thresholdMps: number | 'none' | undefined;
    readonly uploads: Services;
  }>;
  connections(): Promise<Services>;
  setThreshold(mps: number): Promise<void>;
  // Of every kind and source, newest first. limit: at most this many; the newest day is then whole
  activities(oldest: IsoDate, newest: IsoDate, limit?: number): Promise<readonly FoundActivity[]>;
  laps(id: string): Promise<readonly Lap[]>;
  // Undefined when it has none. unknownRun: such as one of another account
  curves(id: string): Promise<Curves | 'unknownRun' | undefined>;
  // Ends the access
  disconnect(): Promise<void>;
}

function objectOf(v: unknown): Record<string, unknown> {
  if (!isRecord(v)) throw unreadable();
  return v;
}

function listOf(v: unknown): readonly unknown[] {
  if (!Array.isArray(v)) throw unreadable();
  return v;
}

const flag = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

function eventOf(raw: unknown): FoundEvent {
  const e = objectOf(raw);
  const { id, start_date_local: start } = e;
  if (!Number.isSafeInteger(id) || typeof start !== 'string' || !/^\d{4}-\d\d-\d\d/.test(start)) {
    throw unreadable();
  }
  const text = (key: string) => (typeof e[key] === 'string' ? e[key] : undefined);
  const [externalId, name, description, type] = [
    text('external_id'),
    text('name'),
    text('description'),
    text('type'),
  ];
  return {
    id: id as number,
    date: start.slice(0, 10),
    ...(externalId !== undefined && { externalId }),
    ...(name !== undefined && { name }),
    ...(description !== undefined && { description }),
    ...(type !== undefined && { type }),
    refused: Array.isArray(e['push_errors']) && e['push_errors'].length > 0,
  };
}

function thresholdOf(settings: unknown): number | 'none' | undefined {
  if (!Array.isArray(settings)) return undefined;
  const running = settings
    .filter(isRecord)
    .find((s) => Array.isArray(s['types']) && s['types'].includes('Run'));
  const mps = running?.['threshold_pace'];
  return typeof mps === 'number' && mps > 0 ? mps : 'none';
}

const amount = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
const word = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== '' ? v : undefined;

function heartRateOf(v: unknown): number | undefined {
  const bpm = Math.round(amount(v) ?? 0);
  return bpm >= HR_SAMPLE_RANGE.min && bpm <= HR_SAMPLE_RANGE.max ? bpm : undefined;
}

// A time without a zone is UTC
function instantOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const start = [v, `${v}Z`].find(isInstant);
  return start === undefined ? undefined : new Date(start).toISOString();
}

function activityOf(a: unknown): FoundActivity {
  if (!isRecord(a)) return { indoor: false, analyzed: false };
  const id = word(a['id']);
  const date = word(a['start_date_local'])?.slice(0, 10);
  const start = instantOf(a['start_date']);
  const source = word(a['source']);
  const type = word(a['type']);
  const elapsedS = amount(a['elapsed_time']);
  const movingS = amount(a['moving_time']);
  const distanceM = amount(a['distance']);
  const ascentM = amount(a['total_elevation_gain']);
  const descentM = amount(a['total_elevation_loss']);
  const avgHr = heartRateOf(a['average_heartrate']);
  return {
    ...(id !== undefined && ACTIVITY_ID.test(id) && { id }),
    ...(date !== undefined && isValidIsoDate(date) && { date }),
    ...(start !== undefined && { start }),
    ...(source !== undefined && { source }),
    ...(type !== undefined && { type }),
    ...(elapsedS !== undefined && { elapsedS }),
    ...(movingS !== undefined && { movingS }),
    ...(distanceM !== undefined && { distanceM }),
    ...(ascentM !== undefined && { ascentM }),
    ...(descentM !== undefined && { descentM }),
    ...(avgHr !== undefined && { avgHr }),
    indoor: a['trainer'] === true || type === 'VirtualRun',
    analyzed: word(a['analyzed']) !== undefined, // when it was
  };
}

function lapOf(raw: unknown): Lap {
  const lap = objectOf(raw);
  // A standing rest has no moving time
  const seconds = amount(lap['elapsed_time']) ?? amount(lap['moving_time']);
  if (seconds === undefined) throw unreadable();
  return { durationS: Math.round(seconds), distanceM: amount(lap['distance']) ?? 0 };
}

function curvesOf(streams: readonly unknown[]): Curves | undefined {
  const samples = (type: string): (number | null)[] | undefined => {
    const data = streams.filter(isRecord).find((s) => s['type'] === type)?.['data'];
    if (!Array.isArray(data)) return undefined;
    const numbers = data.map((v: unknown) => amount(v) ?? null);
    return numbers.some((n) => n !== null) ? numbers : undefined;
  };
  const time = samples('time');
  if (!time?.every((s) => s !== null)) return undefined;
  const distance = samples('distance');
  const heartRate = samples('heartrate');
  return { time, ...(distance && { distance }), ...(heartRate && { heartRate }) };
}

const bodyOf = ({ externalId, date, name, description }: IntervalsWorkout) => ({
  category: 'WORKOUT',
  type: 'Run',
  target: 'PACE',
  external_id: externalId,
  start_date_local: `${date}T00:00:00`,
  name,
  description,
});

// Seconds or a date. Undefined when it can't be read, or when that time is over
function retryAfterMs(answer: Response): number | undefined {
  const said = answer.headers.get('Retry-After') ?? '';
  let ms = 0;
  if (/^\d+$/.test(said)) ms = Number(said) * 1000;
  else if (/ GMT$/.test(said)) ms = Date.parse(said) - Date.now();
  return ms > 0 ? ms : undefined;
}

// The answer, whatever its status
async function request(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  let answer: Response;
  try {
    answer = await fetchFn(url, {
      ...init,
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new IntervalsError('offline');
  }
  if (answer.status === 429) throw new IntervalsError('busy', retryAfterMs(answer), 429);
  return answer;
}

function checkOk(answer: Response): void {
  if (answer.status >= 500) throw new IntervalsError('offline', undefined, answer.status);
  if (!answer.ok) throw new IntervalsError('failed', undefined, answer.status);
}

async function jsonOf(answer: Response): Promise<unknown> {
  try {
    return await answer.json();
  } catch (e) {
    // Any other error: the connection was lost halfway
    throw e instanceof SyntaxError ? unreadable() : new IntervalsError('offline');
  }
}

const authorization = ({ kind, value }: Access): string =>
  kind === 'token' ? `Bearer ${value}` : `Basic ${btoa(`API_KEY:${value}`)}`;

export function intervalsClient(
  access: Access,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): IntervalsClient {
  async function call(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    body?: unknown,
  ): Promise<Response> {
    const answer = await request(fetchFn, url, {
      method,
      headers: {
        Authorization: authorization(access),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (answer.status === 401) throw new IntervalsError('ended', undefined, 401);
    if (answer.status === 403) throw new IntervalsError('forbidden', undefined, 403);
    return answer;
  }
  async function ok(...args: Parameters<typeof call>): Promise<Response> {
    const answer = await call(...args);
    checkOk(answer);
    return answer;
  }
  const read = async (url: string): Promise<unknown> => jsonOf(await ok('GET', url));
  // Undefined when intervals.icu doesn't know the run, or not any more. Failed when it is down as well:
  // one run that never works must not hold up the others
  async function readOfRun(id: string, part: string): Promise<unknown> {
    // A run can come from another device, with any id
    if (!ACTIVITY_ID.test(id)) throw new IntervalsError('failed');
    const answer = await call('GET', `${ACTIVITY}/${id}/${part}`);
    if (answer.status === 404) return undefined;
    if (!answer.ok) throw new IntervalsError('failed', undefined, answer.status);
    return jsonOf(answer);
  }
  // Without the calendar the access is of no use, so one that lost it has ended
  async function onCalendar<T>(task: () => Promise<T>): Promise<T> {
    try {
      return await task();
    } catch (e) {
      if (e instanceof IntervalsError && e.reason === 'forbidden')
        throw new IntervalsError('ended', undefined, e.detail);
      throw e;
    }
  }

  return {
    events: (oldest, newest) =>
      onCalendar(async () => {
        const query = new URLSearchParams({ oldest, newest });
        return listOf(await read(`${ATHLETE}/events?${query}`)).map(eventOf);
      }),
    save: (workouts) =>
      onCalendar(async () => {
        const query = 'upsert=true&upsertOnUid=false&updatePlanApplied=false';
        await ok('POST', `${ATHLETE}/events/bulk?${query}`, workouts.map(bodyOf));
      }),
    remove: (ids) =>
      onCalendar(async () => {
        await ok(
          'PUT',
          `${ATHLETE}/events/bulk-delete`,
          ids.map((id) => ({ id })),
        );
      }),
    async athlete() {
      const a = objectOf(await read(ATHLETE));
      return {
        thresholdMps: thresholdOf(a['sportSettings']),
        uploads: {
          garmin: flag(a['icu_garmin_upload_workouts']),
          coros: flag(a['coros_upload_workouts']),
          suunto: flag(a['suunto_upload_workouts']),
        },
      };
    },
    async connections() {
      const c = objectOf(await read(`${ATHLETE}/connections`));
      return {
        garmin: flag(c['garmin_training_connected']),
        coros: flag(c['coros_connected']),
        suunto: flag(c['suunto_connected']),
      };
    },
    async setThreshold(mps) {
      await ok('PUT', `${ATHLETE}/sport-settings/Run?recalcHrZones=false`, { threshold_pace: mps });
    },
    async activities(oldest, newest, limit) {
      const range =
        limit === undefined ? `newest=${newest}` : `newest=${newest}T23:59:59&limit=${limit}`;
      const query = `oldest=${oldest}&${range}&fields=${ACTIVITY_FIELDS}`;
      return listOf(await read(`${ATHLETE}/activities?${query}`)).map(activityOf);
    },
    async laps(id) {
      const answer = await readOfRun(id, `intervals?fields=${LAP_FIELDS}`);
      const laps = answer === undefined ? undefined : objectOf(answer)['icu_intervals'];
      return listOf(laps ?? [])
        .map(lapOf)
        .filter(({ durationS }) => durationS >= SHORTEST_LAP_S);
    },
    async curves(id) {
      const answer = await readOfRun(id, `streams.json?types=${CURVE_TYPES}`);
      return answer === undefined ? 'unknownRun' : curvesOf(listOf(answer));
    },
    async disconnect() {
      // A key belongs to the runner, not to the app
      if (access.kind === 'token') await ok('DELETE', `${HOST}/api/v1/disconnect-app`);
    },
  };
}

export const authorizePage = `${HOST}/oauth/authorize`;

// The code of a finished sign-in for an access. id and name: the athlete's, when it says them
export async function exchangeCode(
  p: { clientId: string; code: string; verifier: string },
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): Promise<{ token: string; scopes: readonly string[]; name: string; id?: string }> {
  const answer = await request(fetchFn, `${HOST}/api/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: p.clientId,
      code: p.code,
      code_verifier: p.verifier,
    }),
  });
  checkOk(answer);
  const got = objectOf(await jsonOf(answer));
  const { access_token: token, scope } = got;
  const athlete = isRecord(got['athlete']) ? got['athlete'] : {};
  const { id, name } = athlete;
  if (typeof token !== 'string' || token === '' || typeof scope !== 'string') {
    throw unreadable();
  }
  return {
    token,
    scopes: scope.split(/[\s,]+/).filter((s) => s !== ''),
    name: typeof name === 'string' ? name : '',
    ...((typeof id === 'string' || typeof id === 'number') && { id: String(id) }),
  };
}
