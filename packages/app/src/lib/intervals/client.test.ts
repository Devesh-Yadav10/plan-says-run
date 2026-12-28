import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntervalsError, exchangeCode, intervalsClient } from './client';
import type { IntervalsClient } from './client';

type Reply = {
  status?: number;
  body?: unknown;
  raw?: string;
  headers?: Record<string, string>;
};
const ATHLETE = 'https://intervals.icu/api/v1/athlete/0';

function fake(reply: Reply | Error) {
  const fetchFn = vi.fn(async (...sent: Parameters<typeof fetch>) => {
    void sent;
    if (reply instanceof Error) throw reply;
    return new Response(reply.raw ?? JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      ...(reply.headers && { headers: reply.headers }),
    });
  });
  const sent = () => {
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    return { url, init: init as RequestInit };
  };
  return { fetchFn, sent };
}
const token = { kind: 'token', value: 'secret' } as const;
const withReply = (reply: Reply | Error, access: Parameters<typeof intervalsClient>[0] = token) => {
  const f = fake(reply);
  return { ...f, client: intervalsClient(access, f.fetchFn) };
};
const reasonOf = (task: Promise<unknown>) =>
  task.then(
    () => 'none',
    (e: unknown) => (e instanceof IntervalsError ? e.reason : e),
  );

const workout = {
  externalId: 'plansays:c/1',
  date: '2026-12-27',
  name: 'Easy run',
  description: 'Easy.\n\n- Run 8km',
  done: false,
};
const body = {
  category: 'WORKOUT',
  type: 'Run',
  target: 'PACE',
  external_id: 'plansays:c/1',
  start_date_local: '2026-12-27T00:00:00',
  name: 'Easy run',
  description: 'Easy.\n\n- Run 8km',
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the intervals.icu client', () => {
  it('sends the access of a sign-in as a bearer, and a personal key as a password', async () => {
    const signedIn = withReply({ body: [] });
    await signedIn.client.events('2026-12-25', '2026-12-31');
    expect(signedIn.sent().init.headers).toEqual({ Authorization: 'Bearer secret' });
    const keyed = withReply({ body: [] }, { kind: 'key', value: 'secret' });
    await keyed.client.events('2026-12-25', '2026-12-31');
    expect(keyed.sent().init.headers).toEqual({ Authorization: `Basic ${btoa('API_KEY:secret')}` });
  });

  it('reads the events of the calendar, the runner’s own ones too', async () => {
    const { client, sent } = withReply({
      body: [
        {
          id: 5,
          external_id: 'plansays:c/1',
          start_date_local: '2026-12-27T00:00:00',
          name: 'Easy run',
          description: 'Easy.',
          type: 'Run',
          push_errors: [{ service: 'GARMIN', message: 'No' }],
        },
        { id: 6, external_id: null, start_date_local: '2026-12-28T08:30:00', push_errors: null },
      ],
    });
    expect(await client.events('2026-12-25', '2027-12-25')).toEqual([
      {
        id: 5,
        externalId: 'plansays:c/1',
        date: '2026-12-27',
        name: 'Easy run',
        description: 'Easy.',
        type: 'Run',
        refused: true,
      },
      { id: 6, date: '2026-12-28', refused: false },
    ]);
    expect(sent().url).toBe(`${ATHLETE}/events?oldest=2026-12-25&newest=2027-12-25`);
  });

  it.each<[string, (c: IntervalsClient) => Promise<void>, string, string, unknown]>([
    [
      'saves workouts in one request',
      (c) => c.save([workout, { ...workout, externalId: 'plansays:c/2' }]),
      'POST',
      '/events/bulk?upsert=true&upsertOnUid=false&updatePlanApplied=false',
      [body, { ...body, external_id: 'plansays:c/2' }],
    ],
    [
      'removes workouts in one request',
      (c) => c.remove([7, 8]),
      'PUT',
      '/events/bulk-delete',
      [{ id: 7 }, { id: 8 }],
    ],
    [
      'sets the threshold pace',
      (c) => c.setThreshold(3.7),
      'PUT',
      '/sport-settings/Run?recalcHrZones=false',
      { threshold_pace: 3.7 },
    ],
  ])('%s', async (_, act, method, path, sentBody) => {
    const { client, sent } = withReply({});
    await act(client);
    const { url, init } = sent();
    expect(url).toBe(`${ATHLETE}${path}`);
    expect(init.method).toBe(method);
    expect(JSON.parse(init.body as string)).toEqual(sentBody);
  });

  it('reads the threshold pace of running and what is passed on', async () => {
    const athlete = (sportSettings: unknown) => ({
      body: {
        icu_garmin_upload_workouts: true,
        coros_upload_workouts: false,
        suunto_upload_workouts: true,
        sportSettings,
      },
    });
    const uploads = { garmin: true, coros: false, suunto: true };
    const ride = { types: ['Ride'], threshold_pace: 9 };
    expect(
      await withReply(
        athlete([ride, { types: ['Run', 'TrailRun'], threshold_pace: 3.7 }]),
      ).client.athlete(),
    ).toEqual({ thresholdMps: 3.7, uploads });
    for (const none of [null, 0]) {
      const got = withReply(athlete([ride, { types: ['Run'], threshold_pace: none }]));
      expect(await got.client.athlete()).toEqual({ thresholdMps: 'none', uploads });
    }
  });

  it('takes what it doesn’t say as not known, and still reads the rest', async () => {
    const body = { icu_garmin_upload_workouts: null, sportSettings: [{ types: ['Run'] }] };
    expect(await withReply({ body }).client.athlete()).toEqual({
      thresholdMps: 'none',
      uploads: { garmin: undefined, coros: undefined, suunto: undefined },
    });
    expect((await withReply({ body: {} }).client.athlete()).thresholdMps).toBeUndefined();
  });

  it('reads which watches are connected', async () => {
    const { client, sent } = withReply({
      body: {
        garmin_training_connected: false,
        garmin_health_connected: true,
        coros_connected: true,
        suunto_connected: false,
      },
    });
    expect(await client.connections()).toEqual({ garmin: false, coros: true, suunto: false });
    expect(sent().url).toBe(`${ATHLETE}/connections`);
  });

  it('ends the access of a sign-in, and leaves a personal key alone', async () => {
    const signedIn = withReply({});
    await signedIn.client.disconnect();
    expect(signedIn.sent()).toMatchObject({
      url: 'https://intervals.icu/api/v1/disconnect-app',
      init: { method: 'DELETE' },
    });
    const keyed = withReply({}, { kind: 'key', value: 'secret' });
    await keyed.client.disconnect();
    expect(keyed.fetchFn).not.toHaveBeenCalled();
  });

  it('tells an ended access from one that does not reach that far', async () => {
    const on = (status: number) => withReply({ status }).client;
    expect(await reasonOf(on(401).athlete())).toBe('ended');
    expect(await reasonOf(on(403).athlete())).toBe('forbidden');
    // Of no use without the calendar
    expect(await reasonOf(on(403).events('2026-12-25', '2026-12-31'))).toBe('ended');
    expect(await reasonOf(on(403).save([workout]))).toBe('ended');
  });

  it('tells too many requests from a site that is down', async () => {
    expect(await reasonOf(withReply({ status: 429 }).client.connections())).toBe('busy');
  });

  it.each([
    ['in seconds', '120', 120_000],
    ['as a date', 'Sun, 27 Dec 2026 10:05:00 GMT', 5 * 60_000],
    ['as a date that is over', 'Sun, 27 Dec 2026 09:00:00 GMT', undefined],
    ['as no time at all', '0', undefined],
    ['in a way that can’t be read', 'later', undefined],
  ])('says how long to wait when intervals.icu gives it %s', async (_, header, ms) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T10:00:00Z') });
    const { client } = withReply({ status: 429, headers: { 'Retry-After': header } });
    const error = await client.connections().catch((e: unknown) => e);
    expect(error).toMatchObject({ reason: 'busy' });
    expect((error as IntervalsError).retryAfterMs).toBe(ms);
  });

  it('is offline without an answer, or with one that says that it is down', async () => {
    expect(await reasonOf(withReply(new TypeError('no network')).client.connections())).toBe(
      'offline',
    );
    for (const status of [500, 503]) {
      expect(await reasonOf(withReply({ status }).client.connections())).toBe('offline');
    }
  });

  it.each<[string, Reply]>([
    ['another status', { status: 422 }],
    ['no JSON', { raw: '<html>' }],
    ['no list', { body: {} }],
    ['an event without an id', { body: [{ start_date_local: '2026-12-27T00:00:00' }] }],
    ['an event without a day', { body: [{ id: 1 }] }],
  ])('fails on %s', async (_, reply) => {
    expect(await reasonOf(withReply(reply).client.events('2026-12-25', '2026-12-31'))).toBe(
      'failed',
    );
  });
});

describe('the finished runs', () => {
  const activities = (body: unknown) =>
    withReply({ body }).client.activities('2026-12-13', '2026-12-28');

  it('are listed with only the fields the app needs', async () => {
    const { client, sent } = withReply({
      body: [
        {
          id: 'i123',
          start_date_local: '2026-12-27T00:30:00',
          start_date: '2026-12-26T23:30:00Z',
          type: 'Run',
          source: 'GARMIN_CONNECT',
          elapsed_time: 3000,
          moving_time: 2900,
          distance: 10012.5,
          total_elevation_gain: 80,
          total_elevation_loss: 78.5,
          average_heartrate: 151,
          trainer: false,
          analyzed: '2026-12-27T00:31:00.000+00:00',
        },
      ],
    });
    expect(await client.activities('2026-12-13', '2026-12-28')).toEqual([
      {
        id: 'i123',
        date: '2026-12-27',
        start: '2026-12-26T23:30:00.000Z',
        type: 'Run',
        source: 'GARMIN_CONNECT',
        elapsedS: 3000,
        movingS: 2900,
        distanceM: 10012.5,
        ascentM: 80,
        descentM: 78.5,
        avgHr: 151,
        indoor: false,
        analyzed: true,
      },
    ]);
    const url = new URL(sent().url as string);
    expect(url.origin + url.pathname).toBe(`${ATHLETE}/activities`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      oldest: '2026-12-13',
      newest: '2026-12-28',
      fields:
        'id,start_date_local,start_date,type,source,elapsed_time,moving_time,distance,' +
        'total_elevation_gain,total_elevation_loss,average_heartrate,trainer,analyzed',
    });
  });

  it('are listed up to a limit, with the whole of the newest day', async () => {
    const { client, sent } = withReply({ body: [] });
    await client.activities('1970-01-01', '2026-11-30', 500);
    const { searchParams } = new URL(sent().url as string);
    expect(searchParams.get('oldest')).toBe('1970-01-01');
    expect(searchParams.get('newest')).toBe('2026-11-30T23:59:59');
    expect(searchParams.get('limit')).toBe('500');
  });

  it('have a whole average heart rate that a person can have', async () => {
    const rates = [24, 25, 150.4, 250, 251, 0, null, '150'];
    const found = await activities(rates.map((average_heartrate) => ({ average_heartrate })));
    expect(found.map(({ avgHr }) => avgHr)).toEqual([
      undefined,
      25,
      150,
      250,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('are listed without what is missing or makes no sense', async () => {
    const bare = { indoor: false, analyzed: false };
    expect(
      await activities([
        { id: 'i1' },
        {
          id: 'i2',
          start_date_local: '2026-13-45T00:00:00',
          start_date: 'yesterday',
          type: 7,
          source: null,
          elapsed_time: '3000',
          moving_time: -1,
          distance: null,
          total_elevation_gain: {},
          total_elevation_loss: [],
          trainer: 'yes',
          analyzed: null,
        },
      ]),
    ).toEqual([
      { id: 'i1', ...bare },
      { id: 'i2', ...bare },
    ]);
  });

  it.each([
    ['2026-12-27T07:00:00', '2026-12-27T07:00:00.000Z'],
    ['2026-12-27T07:00:00Z', '2026-12-27T07:00:00.000Z'],
    ['2026-12-27T07:00:00.000+00:00', '2026-12-27T07:00:00.000Z'],
    ['2026-12-27T07:00:00+02:00', '2026-12-27T05:00:00.000Z'],
    ['2026-12-27', undefined],
    ['2026-12-27T27:00:00', undefined],
  ])('that start at %s started at %s', async (start_date, start) => {
    expect((await activities([{ id: 'i1', start_date }]))[0]?.start).toBe(start);
  });

  it('have no id when it does not fit in a path, a file name and a backup', async () => {
    const ids = [undefined, 5, '', '../1', 'a b', 'A_b-9', 'a'.repeat(81)];
    const found = await activities([null, ...ids.map((id) => ({ id })), { id: 'Ab-9' }]);
    expect(found).toHaveLength(9);
    expect(found.flatMap(({ id }) => id ?? [])).toEqual(['Ab-9']);
  });

  it('are indoor on a treadmill and in a virtual run', async () => {
    const found = await activities([
      { id: 'i1', type: 'Run', trainer: true },
      { id: 'i2', type: 'VirtualRun' },
      { id: 'i3', type: 'Run' },
    ]);
    expect(found.map(({ indoor }) => indoor)).toEqual([true, true, false]);
  });

  it('may be forbidden while the access still works', async () => {
    const { client } = withReply({ status: 403 });
    expect(await reasonOf(client.activities('2026-12-13', '2026-12-28'))).toBe('forbidden');
  });

  it('have laps, a standing rest too, without the moments the watch was stopped', async () => {
    const { client, sent } = withReply({
      body: {
        icu_intervals: [
          { elapsed_time: 240, moving_time: 238, distance: 1000.4 },
          { elapsed_time: 90, moving_time: 0 },
          { moving_time: 61.6, distance: 200 },
          { elapsed_time: 4, moving_time: 4, distance: 9 },
        ],
      },
    });
    expect(await client.laps('i123')).toEqual([
      { durationS: 240, distanceM: 1000.4 },
      { durationS: 90, distanceM: 0 },
      { durationS: 62, distanceM: 200 },
    ]);
    const url = new URL(sent().url as string);
    expect(url.origin + url.pathname).toBe('https://intervals.icu/api/v1/activity/i123/intervals');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      fields: 'icu_intervals.elapsed_time,icu_intervals.moving_time,icu_intervals.distance',
    });
  });

  it.each<[string, Reply]>([
    ['the answer has none', { body: {} }],
    ['the answer says so', { body: { icu_intervals: null } }],
    ['intervals.icu doesn’t know the run', { status: 404 }],
  ])('have no laps when %s', async (_, reply) => {
    expect(await withReply(reply).client.laps('i1')).toEqual([]);
  });

  it.each<[string, Reply]>([
    ['a lap has no time', { body: { icu_intervals: [{ elapsed_time: 60 }, { distance: 9 }] } }],
    ['the laps are no list', { body: { icu_intervals: {} } }],
    ['the request is refused', { status: 422 }],
  ])('fail when %s', async (_, reply) => {
    expect(await reasonOf(withReply(reply).client.laps('i1'))).toBe('failed');
  });

  it('have curves of time, distance and heart rate, and no position is asked for', async () => {
    const { client, sent } = withReply({
      body: [
        { type: 'time', data: [0, 1, 3] },
        { type: 'distance', data: [0, null, 9.5] },
        { type: 'heartrate', data: [null, 120, '130'] },
      ],
    });
    expect(await client.curves('i123')).toEqual({
      time: [0, 1, 3],
      distance: [0, null, 9.5],
      heartRate: [null, 120, null],
    });
    const url = new URL(sent().url as string);
    expect(url.origin + url.pathname).toBe(
      'https://intervals.icu/api/v1/activity/i123/streams.json',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({ types: 'time,distance,heartrate' });
  });

  it('have curves without the ones that are missing or empty', async () => {
    const { client } = withReply({
      body: [
        { type: 'time', data: [0, 1] },
        { type: 'distance' },
        { type: 'heartrate', data: [null, null] },
      ],
    });
    expect(await client.curves('i1')).toEqual({ time: [0, 1] });
  });

  it.each<[string, Reply]>([
    ['there is no time', { body: [{ type: 'distance', data: [0, 5] }] }],
    ['the time is empty', { body: [{ type: 'time', data: [] }] }],
    ['the time can’t be read', { body: [{ type: 'time', data: [0, null, 2] }] }],
    ['there is none', { body: [] }],
  ])('have no curves when %s', async (_, reply) => {
    expect(await withReply(reply).client.curves('i1')).toBeUndefined();
  });

  it('say when intervals.icu doesn’t know the run', async () => {
    expect(await withReply({ status: 404 }).client.curves('i1')).toBe('unknownRun');
  });

  // An id can come from another device by sync
  it.each(['../athlete/0/activities.csv?x=', 'i1/..', 'i1?x=1', 'i1#', '%2e%2e', ''])(
    'are not asked for with an id that does not fit in the path: %s',
    async (id) => {
      const { client, fetchFn } = withReply({ body: [] });
      expect(await reasonOf(client.laps(id))).toBe('failed');
      expect(await reasonOf(client.curves(id))).toBe('failed');
      expect(fetchFn).not.toHaveBeenCalled();
    },
  );

  // One run that never works must not look like a site that is down
  it.each([500, 503])('fail when only their details answer %i', async (status) => {
    const { client } = withReply({ status });
    expect(await reasonOf(client.laps('i1'))).toBe('failed');
    expect(await reasonOf(client.curves('i1'))).toBe('failed');
    expect(await reasonOf(client.activities('2026-12-13', '2026-12-28'))).toBe('offline');
  });

  it('say with what intervals.icu answered when they fail', async () => {
    const failureOf = (reply: Reply | Error) =>
      withReply(reply)
        .client.laps('i1')
        .catch((e: unknown) => e);
    expect(await failureOf({ status: 503 })).toMatchObject({ reason: 'failed', detail: 503 });
    expect(await failureOf({ status: 422 })).toMatchObject({ reason: 'failed', detail: 422 });
    expect(await failureOf({ status: 403 })).toMatchObject({ reason: 'forbidden', detail: 403 });
    for (const reply of [{ raw: '<html>' }, { body: [] }, { body: { icu_intervals: [{}] } }]) {
      expect(await failureOf(reply)).toMatchObject({ reason: 'failed', detail: 'unreadable' });
    }
    expect(await failureOf(new TypeError('no network'))).toMatchObject({ detail: undefined });
  });

  it('are offline without an answer', async () => {
    const { client } = withReply(new TypeError('no network'));
    expect(await reasonOf(client.laps('i1'))).toBe('offline');
    expect(await reasonOf(client.curves('i1'))).toBe('offline');
  });

  it('fail when the curves are no list', async () => {
    expect(await reasonOf(withReply({ body: {} }).client.curves('i1'))).toBe('failed');
  });
});

describe('the code of a sign-in', () => {
  const p = { clientId: '12', code: 'c0de', verifier: 'v' };
  const got = {
    token_type: 'Bearer',
    access_token: 'secret',
    scope: 'CALENDAR:WRITE,SETTINGS:WRITE',
    athlete: { id: '1', name: 'Akos' },
  };

  it('is exchanged for an access, without a client secret', async () => {
    const { fetchFn, sent } = fake({ body: got });
    expect(await exchangeCode(p, fetchFn)).toEqual({
      token: 'secret',
      scopes: ['CALENDAR:WRITE', 'SETTINGS:WRITE'],
      name: 'Akos',
      id: '1',
    });
    expect(sent().url).toBe('https://intervals.icu/api/oauth/token');
    expect(Object.fromEntries(sent().init.body as URLSearchParams)).toEqual({
      client_id: '12',
      code: 'c0de',
      code_verifier: 'v',
    });
  });

  it('is taken without the athlete, so that the access can still be ended', async () => {
    const { fetchFn } = fake({ body: { ...got, athlete: undefined } });
    expect(await exchangeCode(p, fetchFn)).toMatchObject({ token: 'secret', name: '' });
  });

  it.each<[string, Reply]>([
    ['a refusal', { status: 400 }],
    ['no token', { body: { ...got, access_token: undefined } }],
    ['no scopes', { body: { ...got, scope: undefined } }],
  ])('fails on %s', async (_, reply) => {
    expect(await reasonOf(exchangeCode(p, fake(reply).fetchFn))).toBe('failed');
  });
});
