import type {
  AppSettingsPlugin,
  CalendarSyncPlugin,
  HealthConnectPlugin,
  HealthConnectStatus,
  NativeCalendarEvent,
  NativeWorkout,
  NativeFoundRun,
  NativeHistoryRun,
  RunImportPlugin,
  RunImportStatus,
  RunCheckStatus,
  RunChecksPlugin,
  WatchSchedulerPlugin,
} from './index';

const registered = vi.hoisted(() => [] as string[]);
vi.mock('@capacitor/core', () => ({
  // As in a browser: the web version when there is one
  registerPlugin: (name: string, versions?: { web?: object }) => {
    registered.push(name);
    return versions?.web ?? {};
  },
}));

it('registers RunImport next to WatchScheduler', async () => {
  const {
    WatchScheduler,
    RunImport,
    HealthConnect,
    AppSettings,
    CalendarSync,
    RunChecks,
    LiveRun,
    OpenLink,
  } = await import('./index');
  expect(WatchScheduler).toBeDefined();
  expect(RunImport).toBeDefined();
  expect(HealthConnect).toBeDefined();
  expect(AppSettings).toBeDefined();
  expect(CalendarSync).toBeDefined();
  expect(RunChecks).toBeDefined();
  expect(LiveRun).toBeDefined();
  expect(OpenLink).toBeDefined();
  expect(registered).toEqual([
    'WatchScheduler',
    'RunImport',
    'HealthConnect',
    'AppSettings',
    'CalendarSync',
    'RunChecks',
    'LiveRun',
    'OpenLink',
  ]);
});

it('opens no link in a browser', async () => {
  const { OpenLink } = await import('./index');
  await expect(OpenLink.open({ url: 'opengym://home' })).resolves.toEqual({ opened: false });
});

it('describes a Workout-app run without a plan id, with its track', () => {
  expectTypeOf<NativeFoundRun>().toHaveProperty('planId').toEqualTypeOf<string | undefined>();
  const run: NativeFoundRun = {
    workoutId: 'w1',
    source: { bundleId: 'com.apple.health', name: 'iPhone' },
    start: '2026-12-13T07:00:00Z',
    end: '2026-12-13T07:30:00Z',
    indoor: false,
    distanceM: 5000,
    movingS: 1800,
    elapsedS: 1800,
    steps: [],
    track: [
      { t: 5, d: 15, hr: 140 },
      { t: 10, d: 30 },
    ],
  };
  expect(run.planId).toBeUndefined();
  expectTypeOf<RunImportPlugin['birthDate']>().returns.resolves.toEqualTypeOf<{
    birthDate?: string;
  }>();
});

it('reports deleted workouts with an anchor the app confirms', () => {
  expectTypeOf<RunImportPlugin['deletedRuns']>().returns.resolves.toEqualTypeOf<{
    workoutIds: string[];
    anchor: string;
  }>();
  expectTypeOf<RunImportPlugin['confirmDeleted']>().parameters.toEqualTypeOf<
    [{ anchor: string }]
  >();
});

it('reads Health history runs before the import window, with their source app', () => {
  expectTypeOf<NativeFoundRun['source']>().toEqualTypeOf<{ bundleId: string; name: string }>();
  expectTypeOf<RunImportPlugin['historyCount']>().returns.resolves.toEqualTypeOf<{
    total: number;
    before: string;
  }>();
  expectTypeOf<RunImportPlugin['historyRuns']>().parameters.toEqualTypeOf<
    [{ before: string; excluding: string[]; limit: number }]
  >();
  expectTypeOf<RunImportPlugin['historyRuns']>().returns.resolves.toEqualTypeOf<{
    runs: NativeHistoryRun[];
  }>();
  // Only Android gives them
  expectTypeOf<NativeHistoryRun['steps']>().toEqualTypeOf<NativeFoundRun['steps'] | undefined>();
  expectTypeOf<NativeHistoryRun>().not.toHaveProperty('planId');
  expectTypeOf<RunImportStatus>().toHaveProperty('historyAsked').toEqualTypeOf<boolean>();
});

it('reads the region of the phone, which may be unset', () => {
  expectTypeOf<AppSettingsPlugin['region']>().returns.resolves.toEqualTypeOf<{ region?: string }>();
});

it('takes workouts with their names as text, not as codes', () => {
  expectTypeOf<Parameters<WatchSchedulerPlugin['replaceAll']>[0]['workouts']>().toEqualTypeOf<
    readonly NativeWorkout[]
  >();
  expectTypeOf<NativeWorkout>().toHaveProperty('name').toEqualTypeOf<string>();
  expectTypeOf<NativeWorkout>().not.toHaveProperty('nameId');
  type NativeStep = NativeWorkout['blocks'][number]['steps'][number];
  expectTypeOf<NativeStep>().toHaveProperty('name').toEqualTypeOf<string>();
  expectTypeOf<NativeStep>().not.toHaveProperty('label');
});

it('takes a run for our watch app with its name as text and its outdoor workout', () => {
  type Runs = NonNullable<Parameters<WatchSchedulerPlugin['replaceAll']>[0]['watchRuns']>;
  type Run = Runs[number];
  expectTypeOf<Run['run']>().toHaveProperty('name').toEqualTypeOf<string>();
  expectTypeOf<Run['run']['steps'][number]>().toHaveProperty('kph');
  expectTypeOf<Run['outdoor']>().toEqualTypeOf<NativeWorkout>();
});

it('takes calendar events with a day, a planned time or the time of a finished run', () => {
  const events: readonly NativeCalendarEvent[] = [
    { id: 'p/a', title: 'Strength', when: { kind: 'day', date: '2026-12-29' } },
    {
      id: 'p/b',
      title: 'Easy run',
      notes: '8 km',
      when: { kind: 'local', date: '2026-12-28', time: '18:00', durationS: 3000 },
    },
    {
      id: 'p/c',
      title: 'Long run',
      when: { kind: 'exact', start: '2026-12-20T07:00:00Z', end: '2026-12-20T09:00:00Z' },
    },
  ];
  expectTypeOf<CalendarSyncPlugin['replaceAll']>().parameters.toEqualTypeOf<
    [{ events: readonly NativeCalendarEvent[] }]
  >();
  expect(events).toHaveLength(3);
});

it('takes the days a run is expected on, and hands over a tapped notice', () => {
  expectTypeOf<Parameters<RunChecksPlugin['setDays']>[0]['days']>().toEqualTypeOf<
    readonly { date: string; distanceM?: number; movingS?: number }[]
  >();
  expectTypeOf<Parameters<RunChecksPlugin['setDays']>[0]>()
    .toHaveProperty('since')
    .toEqualTypeOf<string | undefined>();
  expectTypeOf<Parameters<RunChecksPlugin['setDays']>[0]['held']>().toEqualTypeOf<
    readonly { start: string; end: string }[]
  >();
  expectTypeOf<RunCheckStatus['notifications']>().toEqualTypeOf<'on' | 'ask' | 'off'>();
  expectTypeOf<RunCheckStatus['found']>().toEqualTypeOf<boolean>();
  expectTypeOf<RunCheckStatus['phoneAsks']>().toEqualTypeOf<boolean>();
  expectTypeOf<RunChecksPlugin['pausedUntil']>().returns.resolves.toEqualTypeOf<{
    until: number;
  }>();
  expectTypeOf<RunChecksPlugin['addListener']>().parameters.toEqualTypeOf<
    ['noticeTap', (data: { date: string }) => void]
  >();
});

it('gives runs of Health Connect with their day, and again when their data came late', () => {
  expectTypeOf<NativeFoundRun>().toHaveProperty('date').toEqualTypeOf<string | undefined>();
  expectTypeOf<NativeFoundRun>().toHaveProperty('avgHr').toEqualTypeOf<number | undefined>();
  expectTypeOf<Awaited<ReturnType<RunImportPlugin['foundRuns']>>>()
    .toHaveProperty('late')
    .toEqualTypeOf<NativeFoundRun[] | undefined>();
});

it('says how the phone, the permissions and the held runs of Health Connect stand', () => {
  const status: HealthConnectStatus = {
    phone: 'ready',
    connected: true,
    granted: ['runs', 'distance', 'heartRate'],
    since: '2026-12-28',
    waiting: 1,
    past: false,
    offersHistory: true,
    background: 'ask',
  };
  expect(status.connected).toBe(true);
  expectTypeOf<
    HealthConnectPlugin['connect']
  >().returns.resolves.toEqualTypeOf<HealthConnectStatus>();
  expectTypeOf<
    HealthConnectPlugin['addPastRuns']
  >().returns.resolves.toEqualTypeOf<HealthConnectStatus>();
  expectTypeOf<
    HealthConnectPlugin['allowBackground']
  >().returns.resolves.toEqualTypeOf<HealthConnectStatus>();
  expectTypeOf<HealthConnectPlugin['forget']>().parameters.toEqualTypeOf<
    [{ workoutIds: string[] }]
  >();
});
