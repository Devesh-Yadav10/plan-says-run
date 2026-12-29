import { makeFit, record } from './makeFit.test-helpers.js';
import {
  activity,
  HOUR_MS,
  makeExport,
  order,
  PLAN,
  strava,
  TODAY,
  USER,
} from './makeExport.test-helpers.js';
import type { ExportFiles } from './makeExport.test-helpers.js';
import { makeZip } from './makeZip.test-helpers.js';
import { NotRunnaExportError, readRunnaExport } from './readExport.js';
import { workoutText } from './workoutText.js';
import { ZipError } from './zip.js';

const read = (files: ExportFiles = {}, today = TODAY) => readRunnaExport(makeExport(files), today);
const planOf = async (files: ExportFiles = {}, today = TODAY) => {
  const { plan } = await read(files, today);
  if (plan === undefined) throw new Error('No plan was read');
  return plan;
};
const orderPlan = (over = {}, params = {}) => planOf({ orders: [order(over, params)] });
const at = (day: string, time = '07:00') => `${day}T${time}:00Z`;

const TRIAL = activity({
  id: 'trial',
  start: at('2025-03-29'),
  km: 8,
  movingS: 2640,
  week: 4,
  kind: 'TIME_TRIAL',
  over: {
    description:
      '2km warm up at a conversational pace\n5km time trial at 12kph\n1km cool down at a conversational pace',
    fastestTimes: [
      { distance: 1000, time: 285_000 },
      { distance: 5000, time: 1_480_000 },
    ],
  },
});

describe('the plan in an export', () => {
  it('gives the answers the setup needs', async () => {
    expect(await planOf()).toEqual({
      sourceId: PLAN,
      start: '2025-03-03',
      status: 'running',
      race: { date: '2025-05-04', distance: '10k', name: 'Harbour Loop', elevation: 'rolling' },
      level: 3,
      runsPerWeek: 4,
      availableDays: ['tue', 'wed', 'fri', 'sun'],
      longRunDay: 'sun',
      weeklyVolumeKm: 22,
      longestRunKm: 9,
      strength: {
        enabled: true,
        sessionsPerWeek: 2,
        availableDays: ['mon', 'thu'],
        focus: 'running',
        minutes: 45,
        equipment: 'dumbbells',
      },
      results: [{ distanceM: 5000, timeS: 1530, date: '2025-03-01' }],
      workouts: [],
    });
  });

  it.each([
    [5, '5k'],
    [21.1, 'half'],
    [42.2, 'marathon'],
    [9.9, '10k'],
    [10.5, { customM: 10_500 }],
  ])('takes a race over %s km as %j', async (km, distance) => {
    expect((await orderPlan({}, { goalRaceDistance: km })).race?.distance).toEqual(distance);
  });

  it.each([1e308, 1e-9, 0, -5, 'far'])('has no race over %s km', async (goalRaceDistance) => {
    expect((await orderPlan({}, { goalRaceDistance })).status).toBe('noRace');
  });

  it('leaves the reason to the engine for a race that is only too long for it', async () => {
    const { race } = await orderPlan({}, { goalRaceDistance: 80 });
    expect(race?.distance).toEqual({ customM: 80_000 });
  });

  it('cleans the name of a race, and takes no plan with an endless id', async () => {
    const { race } = await orderPlan({ raceName: ' Har\u202Ebour\n ' });
    expect(race?.name).toBe('Harbour');
    expect(await read({ orders: [order({ id: 'x'.repeat(101) })] })).not.toHaveProperty('plan');
  });

  it.each([
    ['BEGINNER', 2],
    ['ADVANCED', 4],
    ['ELITE', 5],
    ['SOMETHING_NEW', undefined],
    [undefined, undefined],
  ])('takes the ability %s as level %s', async (runningAbility, level) => {
    expect((await orderPlan({ runningAbility })).level).toBe(level);
  });

  it.each([
    [{ equipmentAvailable: ['BARBELL', 'DB'] }, { equipment: 'gym' }],
    [{ equipmentAvailable: ['KB'] }, { equipment: 'dumbbells' }],
    [{ equipmentAvailable: ['BAND'] }, { equipment: 'none' }],
    [{ equipmentAvailable: undefined }, { equipment: 'none' }],
    [{ strengthGoal: 'ALL_ROUND_STRENGTH' }, { focus: 'overall' }],
    [{ strengthTimeAvailable: '60' }, { minutes: 60 }],
    [{ sessionsPerWeek: 3 }, { sessionsPerWeek: 2 }],
  ])('maps the strength answers %j', async (over, expected) => {
    expect((await orderPlan(over)).strength).toMatchObject(expected);
  });

  it.each([
    { sessionsPerWeek: undefined },
    { sessionsPerWeek: 0 },
    { strengthDaysAvailable: undefined },
  ])('has no strength with %j', async (over) => {
    expect((await orderPlan(over)).strength).toEqual({ enabled: false });
  });

  it('leaves out strength answers it does not know', async () => {
    const plan = await orderPlan({ strengthGoal: undefined, strengthTimeAvailable: undefined });
    expect(plan.strength).toEqual({
      enabled: true,
      sessionsPerWeek: 2,
      availableDays: ['mon', 'thu'],
      equipment: 'dumbbells',
    });
  });

  it('asks for what does not fit together or is unknown', async () => {
    const plan = await orderPlan(
      {},
      {
        runsPerWeek: 5,
        longRunDay: 'MONDAY',
        terrain: 'MOON',
        currentWeeklyMileage: null,
        currentLongestRun: 'far',
      },
    );
    expect(plan.availableDays).toHaveLength(4);
    for (const fact of ['runsPerWeek', 'longRunDay', 'weeklyVolumeKm', 'longestRunKm']) {
      expect(plan).not.toHaveProperty(fact);
    }
    expect(plan.race).not.toHaveProperty('elevation');
    expect(await orderPlan({}, { daysAvailable: ['TUESDAY', 'SOMEDAY'] })).not.toHaveProperty(
      'availableDays',
    );
  });

  it.each(['{broken', '[]', 'null', 7, undefined])(
    'keeps a plan whose parameters are %j with what the plan itself says',
    async (parameters) => {
      const plan = await orderPlan({ parameters });
      expect(plan).toMatchObject({ start: '2025-03-03', status: 'noRace', level: 3, results: [] });
    },
  );

  it.each([
    ['running', '2025-03-05'],
    ['running', '2025-05-04'],
    ['over', '2025-05-05'],
  ])('is %s on %s', async (status, today) => {
    expect((await planOf({}, today)).status).toBe(status);
  });

  it('keeps the day a plan ahead starts on', async () => {
    expect(await planOf({}, '2025-03-04')).toMatchObject({ status: 'ahead', start: '2025-03-05' });
  });

  it('has no race in a recovery plan', async () => {
    const recovery = order(
      { planType: 'POST_RACE_RECOVERY_V2', raceDate: null },
      { goalRaceDistance: null, goalRaceDate: null },
    );
    const plan = await planOf({ orders: [recovery] });
    expect(plan.status).toBe('noRace');
    expect(plan).not.toHaveProperty('race');
  });

  const past = order(
    { id: 'order-winter', startDate: '2024-11-04', raceDate: '2025-02-02' },
    { goalRaceDate: '2025-02-02', planEndDate: '2025-02-02', planStartDate: '2024-11-04' },
  );
  const future = order(
    { id: 'order-summer', startDate: '2025-06-02', raceDate: '2025-08-03' },
    { goalRaceDate: '2025-08-03', planEndDate: '2025-08-03', planStartDate: '2025-06-02' },
  );

  it.each([
    ['the active one', PLAN, [past, order(), future], PLAN],
    ['the one of today when the active one is over', 'order-winter', [past, order()], PLAN],
    ['the one of today when none is active', undefined, [past, order(), future], PLAN],
    ['the active one ahead', 'order-summer', [past, order(), future], 'order-summer'],
    ['the next one when none is running', undefined, [past, future], 'order-summer'],
    ['the last one when all are over', undefined, [past], 'order-winter'],
  ])('takes %s', async (_, activeOrder, orders, expected) => {
    const plan = await planOf({ user: { ...USER, activeOrder }, orders });
    expect(plan.sourceId).toBe(expected);
  });

  it('has no plan when there are none', async () => {
    expect(await read({ orders: [] })).not.toHaveProperty('plan');
    expect(await read({ orders: [{ id: 'x' }, null, 5] })).not.toHaveProperty('plan');
  });
});

describe('the results in an export', () => {
  it('puts the newest first, also when it is slower', async () => {
    const slower = { ...TRIAL, fastestTimes: [{ distance: 5000, time: 1_590_000 }] };
    expect((await planOf({ activities: [slower] })).results).toEqual([
      { distanceM: 5000, timeS: 1590, date: '2025-03-29', source: 'timeTrial' },
      { distanceM: 5000, timeS: 1530, date: '2025-03-01' },
    ]);
  });

  it('takes a race and the results of earlier plans too', async () => {
    const orders = [
      order({}, { benchmarkRaceTime: null }),
      order(
        { id: 'old', startDate: '2024-09-02', createdOn: Date.parse('2024-08-30T10:00:00Z') },
        { goalRaceDistance: 21.1, planEndDate: '2024-11-24', benchmarkRaceTime: 1600 },
      ),
    ];
    const race = activity({
      id: 'race',
      start: at('2024-11-24'),
      km: 21.3,
      movingS: 7300,
      plan: 'old',
      kind: 'RACE',
      over: { description: 'Enjoy it!', fastestTimes: [{ distance: 21_097, time: 7_210_000 }] },
    });
    expect((await planOf({ orders, activities: [race] })).results).toEqual([
      { distanceM: 21_097.5, timeS: 7210, date: '2024-11-24' },
      { distanceM: 5000, timeS: 1600, date: '2024-08-30' },
    ]);
  });

  it('takes the moving time of a run close to the distance, and none otherwise', async () => {
    const trial = (km: number) =>
      activity({
        id: 't',
        start: at('2025-03-29'),
        km,
        movingS: 1500,
        kind: 'TIME_TRIAL',
        over: { description: '5km time trial at 12kph' },
      });
    const results = async (km: number) => (await planOf({ activities: [trial(km)] })).results;
    expect((await results(5.2))[0]).toMatchObject({ distanceM: 5000, timeS: 1500 });
    expect(await results(5.4)).toHaveLength(1);
  });

  it('never takes the best efforts of an ordinary run', async () => {
    const easy = activity({
      id: 'easy',
      start: at('2025-04-01'),
      over: { fastestTimes: [{ distance: 5000, time: 1_400_000 }] },
    });
    expect((await planOf({ activities: [easy] })).results).toHaveLength(1);
  });

  it.each([
    ['two halves', '5km at 4:55/km\n5km at 4:40/km'],
    ['uneven parts', '3km at a conversational pace\n7km at 4:40/km'],
    ['no text', undefined],
  ])('takes the whole of a race written as %s', async (_, description) => {
    const race = activity({
      id: 'race',
      start: at('2025-03-30'),
      km: 10.1,
      kind: 'RACE',
      over: {
        description,
        fastestTimes: [
          { distance: 5000, time: 1_400_000 },
          { distance: 10_000, time: 2_870_000 },
        ],
      },
    });
    expect((await planOf({ activities: [race] })).results[0]).toEqual({
      distanceM: 10_000,
      timeS: 2870,
      date: '2025-03-30',
    });
  });

  it('leaves out a time trial with more than one hard part', async () => {
    const description = '2 reps of:\n• 1km at 15kph';
    const trial = { ...TRIAL, description };
    expect((await planOf({ activities: [trial] })).results).toHaveLength(1);
  });

  it('keeps what the runner said when it is already tomorrow in UTC', async () => {
    const plan = await orderPlan({ createdOn: Date.parse('2025-04-09T03:00:00Z') });
    expect(plan.results.map((r) => r.date)).toEqual([TODAY]);
  });

  it('puts a run before what the runner said on the same day', async () => {
    const made = { createdOn: Date.parse('2025-03-29T20:00:00Z') };
    const plan = await planOf({ orders: [order(made)], activities: [TRIAL] });
    expect(plan.results.map((r) => r.timeS)).toEqual([1480, 1530]);
  });

  const said = (id: string, day: string, timeS = 1530) =>
    order({ id, createdOn: Date.parse(at(day)) }, { benchmarkRaceTime: timeS });

  it('keeps only the first of the same result said twice', async () => {
    const orders = [said('b', '2025-02-10'), said('a', '2025-02-03'), said(PLAN, '2025-03-01')];
    expect((await planOf({ orders })).results).toEqual([
      { distanceM: 5000, timeS: 1530, date: '2025-02-03' },
    ]);
  });

  it('keeps the same result again when there was another between', async () => {
    const orders = [
      said('a', '2025-02-03'),
      said('b', '2025-02-10', 1500),
      said(PLAN, '2025-03-01'),
    ];
    expect((await planOf({ orders })).results.map((r) => [r.date, r.timeS])).toEqual([
      ['2025-03-01', 1530],
      ['2025-02-10', 1500],
      ['2025-02-03', 1530],
    ]);
  });

  it('gives results in whole seconds', async () => {
    const trial = { ...TRIAL, fastestTimes: [{ distance: 5000, time: 1_480_437 }] };
    const orders = [order({}, { benchmarkRaceTime: 1530.6 })];
    expect((await planOf({ orders, activities: [trial] })).results.map((r) => r.timeS)).toEqual([
      1480, 1531,
    ]);
  });

  it('leaves out a result nobody runs', async () => {
    expect((await orderPlan({}, { benchmarkRaceTime: 300 })).results).toEqual([]);
  });
});

describe('the runs in an export', () => {
  it('gives each run as our own record', async () => {
    const recording = makeFit([0, 5, 10].map((s) => record(s, { m: s * 3, hr: 130 })));
    const { runs, plan, left } = await read({
      activities: [activity({ id: 'a1', start: at('2025-03-07') })],
      recordings: { a1: recording },
    });
    expect(runs).toEqual([
      {
        id: 'runna-a1',
        source: { bundleId: 'com.runbuddy.prod', app: 'Runna' },
        start: '2025-03-07T07:00:00.000Z',
        end: '2025-03-07T07:36:30.000Z',
        date: '2025-03-07',
        location: 'outdoor',
        distanceM: 6000,
        movingS: 2160,
        elapsedS: 2190,
        ascentM: 35,
        avgHr: 141,
        track: [
          { t: 0, d: 0, hr: 130 },
          { t: 5, d: 15, hr: 130 },
          { t: 10, d: 30, hr: 130 },
        ],
      },
    ]);
    expect(plan?.workouts).toEqual([
      {
        runId: 'runna-a1',
        date: '2025-03-07',
        kind: 'easy',
        distanceM: 6000,
        movingS: 2160,
        indoor: false,
      },
    ]);
    expect(left).toEqual({ strava: 0, unreadable: 0, textNotUnderstood: 0, tracks: 0 });
  });

  it('skips Strava copies, also of a run that is only there as one', async () => {
    const run = activity({ id: 'a1', start: at('2025-03-07') });
    const only = activity({ id: 'a2', start: at('2025-03-09'), over: { recordType: 'STRAVA' } });
    const byId = activity({ id: 'strava-3', start: at('2025-03-10') });
    const { runs, left } = await read({ activities: [run, strava(run), only, byId] });
    expect(runs.map((r) => r.id)).toEqual(['runna-a1']);
    expect(left.strava).toBe(3);
  });

  it.each([
    ['EASY_RUN', 'easy'],
    ['LONG_RUN', 'long'],
    ['TEMPO', 'tempo'],
    ['INTERVALS', 'intervals'],
    ['TAPER_INTERVALS', 'sharpener'],
    ['TIME_TRIAL', 'timeTrial'],
    ['RACE', 'race'],
    ['HILLS_V2', 'other'],
  ])('takes the workout type %s as %s', async (kind, expected) => {
    const { workouts } = await planOf({
      activities: [activity({ id: 'a', start: at('2025-03-07'), kind })],
    });
    expect(workouts.map((w) => w.kind)).toEqual([expected]);
  });

  it('keeps a workout outside the plan and one of another plan as plain runs', async () => {
    const { runs, plan } = await read({
      activities: [
        activity({
          id: 'a',
          start: at('2025-03-07'),
          over: { workoutId: 'instant-6f9619ff-8b86-4d01-b42d-00cf4fc964ff' },
        }),
        activity({ id: 'b', start: at('2025-03-08'), plan: 'other-order' }),
        activity({ id: 'c', start: at('2025-03-09'), over: { workoutId: null } }),
      ],
    });
    expect(runs).toHaveLength(3);
    expect(plan?.workouts).toEqual([]);
  });

  it('puts a workout on the day it was run, whatever week its id names', async () => {
    const { workouts } = await planOf({
      activities: [
        activity({ id: 'b', start: at('2025-04-01'), week: 2 }),
        activity({ id: 'a', start: at('2025-03-18'), week: 5 }),
      ],
    });
    expect(workouts.map((w) => w.date)).toEqual(['2025-03-18', '2025-04-01']);
  });

  it.each([
    ['ahead of UTC', '2025-03-07T22:40:00Z', HOUR_MS, '2025-03-08'],
    ['behind UTC', '2025-03-08T04:10:00Z', -8 * HOUR_MS, '2025-03-07'],
    ['over midnight', '2025-03-07T23:50:00Z', 0, '2025-03-08'],
    ['without a zone', '2025-03-07T12:00:00Z', undefined, '2025-03-07'],
  ])('gives a run %s the local day it ended', async (_, start, tzOffset, date) => {
    const run = { ...activity({ id: 'a', start }), tzOffset };
    const { runs, plan } = await read({ activities: [run] });
    expect(runs[0]).toMatchObject({ date, start: start.replace('Z', '.000Z') });
    expect(plan?.workouts[0]?.date).toBe(date);
  });

  it('turns the text of a workout into its steps', async () => {
    const intervals = activity({
      id: 'a',
      start: at('2025-03-12'),
      kind: 'INTERVALS',
      over: {
        type: 'INDOOR_RUN',
        recordType: 'PHONE',
        description: [
          '2km warm up at a conversational pace (no faster than 6:00/km)',
          '3 reps of:',
          '• 600m at 15kph (14.4-16kph), 90s walking rest',
          '• 400m at 10kph',
          '1km cool down at a conversational pace',
        ].join('\n'),
      },
    });
    const { workouts } = await planOf({ activities: [intervals] });
    const easy = (metres: number, ceiling?: number) => ({
      kind: 'run',
      goal: { type: 'distance', metres },
      target: { effort: 2, ...(ceiling !== undefined && { paceCeiling: ceiling }) },
    });
    expect(workouts[0]).toMatchObject({ kind: 'intervals', indoor: true });
    expect(workouts[0]?.steps).toEqual({
      warmup: easy(2000, 360),
      blocks: [
        {
          repeat: 3,
          steps: [
            {
              kind: 'run',
              goal: { type: 'distance', metres: 600 },
              target: { pace: { fast: 225, slow: 250 }, effort: 5 },
            },
            { kind: 'walk', goal: { type: 'time', seconds: 90 }, target: { effort: 1 } },
            {
              kind: 'run',
              goal: { type: 'distance', metres: 400 },
              target: { pace: { fast: 350, slow: 370 }, effort: 3 },
            },
          ],
        },
      ],
      cooldown: easy(1000),
    });
  });

  it('gives every part with a rest after it the effort of the workout', async () => {
    const effortsOf = async (kind: string) => {
      const description =
        '1km at 12kph, 90s walking rest\n400m at 15kph, 60s walking rest\n1km at 12kph';
      const { workouts } = await planOf({
        activities: [activity({ id: 'a', start: at('2025-03-12'), kind, over: { description } })],
      });
      return workouts[0]?.steps?.blocks.flatMap((b) => b.steps.map((s) => s.target.effort));
    };
    expect(await effortsOf('INTERVALS')).toEqual([5, 1, 5, 1, 3]);
    expect(await effortsOf('TEMPO')).toEqual([4, 1, 4, 1, 3]);
    expect(await effortsOf('TAPER_INTERVALS')).toEqual([5, 1, 5, 1, 3]);
    expect(await effortsOf('TIME_TRIAL')).toEqual([3, 1, 5, 1, 3]);
  });

  it('leaves out the steps of a workout with more than a session can hold', async () => {
    const description =
      '2km warm up at a conversational pace\n\n100 reps of:\n• 30s at 4:30/km, 30s walking rest\n\n1km cool down at a conversational pace';
    const { plan, left } = await read({
      activities: [activity({ id: 'a', start: at('2025-03-12'), over: { description } })],
    });
    expect(workoutText(description)?.blocks[0]?.repeat).toBe(100);
    expect(plan?.workouts).toHaveLength(1);
    expect(plan?.workouts[0]).not.toHaveProperty('steps');
    expect(left.textNotUnderstood).toBe(1);
  });

  it('counts a text it does not understand and keeps the workout', async () => {
    const { plan, left } = await read({
      activities: [
        activity({ id: 'a', start: at('2025-03-12'), over: { description: '6 km Dauerlauf' } }),
        activity({ id: 'b', start: at('2025-03-13'), over: { description: '' } }),
      ],
    });
    expect(plan?.workouts).toHaveLength(2);
    expect(plan?.workouts[0]).not.toHaveProperty('steps');
    expect(left.textNotUnderstood).toBe(1);
  });

  it('gives strength, stretching and unknown workouts as activities', async () => {
    const other = (id: string, type: string) =>
      activity({
        id,
        start: at('2025-03-10'),
        km: 0,
        movingS: 1800,
        kind: 'UPPER_AND_CORE',
        over: { type },
      });
    const { runs, activities, plan } = await read({
      activities: ['STRENGTH', 'STRETCH', 'PILATES', 'JUGGLING'].map((t) => other(t, t)),
    });
    expect(runs).toEqual([]);
    expect(plan?.workouts).toEqual([]);
    expect(activities.map((a) => a.type)).toEqual(['strength', 'other', 'pilates', 'other']);
    expect(activities[0]).toEqual({
      id: 'runna-STRENGTH',
      source: { bundleId: 'com.runbuddy.prod', app: 'Runna' },
      start: '2025-03-10T07:00:00.000Z',
      end: '2025-03-10T07:30:30.000Z',
      date: '2025-03-10',
      type: 'strength',
      durationS: 1800,
      avgHr: 141,
      ascentM: 35,
    });
  });

  it('keeps a run with only what is right about it', async () => {
    const { runs, left } = await read({
      activities: [
        activity({
          id: 'a',
          start: at('2025-03-07'),
          summary: { averageHeartRate: 0, elevationGain: null, totalTime: null },
        }),
        activity({ id: 'b', start: at('2025-03-08'), summary: { distance: undefined } }),
        activity({ id: 'c', start: at('2025-03-09'), movingS: 1900, totalS: 1800 }),
      ],
    });
    expect(runs).toHaveLength(3);
    expect(runs[0]).toMatchObject({ movingS: 2160, elapsedS: 2160 });
    expect(runs[0]).not.toHaveProperty('avgHr');
    expect(runs[0]).not.toHaveProperty('ascentM');
    expect(runs[1]).toMatchObject({ distanceM: 0 });
    expect(runs[2]).toMatchObject({ movingS: 1800, elapsedS: 1800 });
    expect(left.unreadable).toBe(0);
  });

  it('keeps an activity whose extras are wrong', async () => {
    const { activities, left } = await read({
      activities: [
        activity({
          id: 'a',
          start: at('2025-03-07'),
          over: { type: 'STRENGTH' },
          summary: { averageHeartRate: 900, elevationGain: -5, distance: -1 },
        }),
      ],
    });
    expect(activities).toHaveLength(1);
    expect(activities[0]).not.toHaveProperty('avgHr');
    expect(left.unreadable).toBe(0);
  });

  it('takes no id that could lead to another file on a phone', async () => {
    const good = activity({ id: 'a', start: at('2025-03-07') });
    const { runs, left } = await read({
      activities: [
        good,
        { ...good, id: 'x/../../plansays/plansays.plan' },
        { ...good, id: 'x\\..\\y' },
      ],
    });
    expect(runs.map((r) => r.id)).toEqual(['runna-a']);
    expect(left.unreadable).toBe(2);
  });

  it('counts what it can not read', async () => {
    const good = activity({ id: 'a', start: at('2025-03-07') });
    const { runs, left } = await read({
      activities: [
        good,
        good,
        null,
        'text',
        { id: 'no-time', type: 'RUN' },
        { ...good, id: undefined },
        { ...good, id: 'far', createdOn: 9e99 },
        { ...good, id: 'tomorrow', createdOn: Date.parse(at('2025-04-10')) },
        { ...good, id: 'x'.repeat(200) },
        { ...good, id: 'no-length', summary: {} },
      ],
    });
    expect(runs.map((r) => r.id)).toEqual(['runna-a']);
    expect(left.unreadable).toBe(8);
  });

  it('keeps a run whose recording can not be read, and counts it', async () => {
    const { runs, left } = await read({
      activities: ['a', 'b'].map((id) => activity({ id, start: at('2025-03-07') })),
      recordings: { a: new Uint8Array([1, 2, 3]) },
      more: [{ name: 'fit-files/b.fit', data: 'broken', crc: 1 }],
    });
    expect(runs.map((r) => r.track)).toEqual([[], []]);
    expect(left).toMatchObject({ tracks: 2, unreadable: 0 });
  });

  it('tells how far it is', async () => {
    const steps: [number, number][] = [];
    await readRunnaExport(
      makeExport({
        activities: ['a', 'b'].map((id) => activity({ id, start: at('2025-03-07') })),
      }),
      TODAY,
      (done, of) => steps.push([done, of]),
    );
    expect(steps).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });
});

describe('the runner in an export', () => {
  it('has a birth date and a unit', async () => {
    expect(await read()).toMatchObject({ birthDate: '1990-02-03', unit: 'km' });
    expect(await read({ user: { ...USER, unitOfMeasurement: 'MILES' } })).toMatchObject({
      unit: 'mi',
    });
  });

  it('leaves out what is not right', async () => {
    const takeover = await read({
      user: { dateOfBirth: '2990-02-03', unitOfMeasurement: 'FURLONGS' },
    });
    expect(takeover).not.toHaveProperty('birthDate');
    expect(takeover).not.toHaveProperty('unit');
    expect(await read({ user: [] })).toHaveProperty('plan');
  });

  it('gives nothing else of them', async () => {
    const takeover = await read({
      activities: [activity({ id: 'a', start: at('2025-03-07') })],
    });
    expect(JSON.stringify(takeover)).not.toContain('example.com');
  });
});

describe('a file that is no Runna export', () => {
  const zip = (files: Parameters<typeof makeZip>[0]) =>
    readRunnaExport(new Blob([makeZip(files)]), TODAY);

  it('says so', async () => {
    await expect(zip([{ name: 'photo.jpg', data: 'x' }])).rejects.toThrow(NotRunnaExportError);
    await expect(zip([{ name: 'activities.json', data: '[]' }])).rejects.toThrow(
      NotRunnaExportError,
    );
    await expect(
      zip([
        { name: 'x/orders.json', data: '[]' },
        { name: 'x/activities.json', data: '[]' },
      ]),
    ).rejects.toThrow(NotRunnaExportError);
    await expect(read({ activities: {} })).rejects.toThrow(NotRunnaExportError);
    await expect(read({ orders: 'none' })).rejects.toThrow(NotRunnaExportError);
    await expect(
      zip([
        { name: 'orders.json', data: '[' },
        { name: 'activities.json', data: '[]' },
      ]),
    ).rejects.toThrow(NotRunnaExportError);
  });

  it('says when it is no zip or holds too much', async () => {
    await expect(readRunnaExport(new Blob(['hello']), TODAY)).rejects.toThrow(ZipError);
    const many = Array.from({ length: 20_001 }, () => null);
    await expect(read({ activities: many })).rejects.toMatchObject({ reason: 'tooLarge' });
  });

  it('reads one without the file about the runner', async () => {
    const takeover = await zip([
      { name: 'orders.json', data: JSON.stringify([order()]) },
      { name: 'activities.json', data: '[]' },
    ]);
    expect(takeover.plan?.sourceId).toBe(PLAN);
  });
});
