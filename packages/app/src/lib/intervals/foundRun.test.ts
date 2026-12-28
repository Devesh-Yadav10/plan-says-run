import { readFileSync } from 'node:fs';
import { checkTrack } from '@plansays/engine';
import { recordOf } from '@plansays/training';
import { describe, expect, it } from 'vitest';
import { intervalsClient } from './client';
import type { Curves, FoundActivity } from './client';
import { entryOf, foundRun, runIdOf, trackOf } from './foundRun';
import type { ListedRun } from './foundRun';

const activity: FoundActivity = {
  id: 'i1',
  date: '2026-12-26',
  source: 'COROS',
  type: 'Run',
  start: '2026-12-26T07:00:00.000Z',
  elapsedS: 1900,
  movingS: 1800,
  distanceM: 6000,
  ascentM: 40,
  descentM: 38,
  indoor: false,
  analyzed: true,
};
// The activity without some of its fields
const without = (...names: (keyof FoundActivity)[]): FoundActivity =>
  Object.fromEntries(
    Object.entries(activity).filter(([name]) => !names.includes(name as keyof FoundActivity)),
  ) as FoundActivity;
const listed = (a: FoundActivity): ListedRun => {
  const entry = entryOf(a);
  if (entry.kind !== 'run') throw new Error(`Not a run but ${entry.kind}`);
  return entry.run;
};
// Every `step` seconds up to `end`, at `mps`
const steady = (end: number, mps: number, step = 1): { time: number[]; distance: number[] } => {
  const time = Array.from({ length: Math.floor(end / step) + 1 }, (_, i) => i * step);
  return { time, distance: time.map((t) => t * mps) };
};

// The check on Android reads the same lines
const shared = readFileSync('../capacitor-watch/android/src/test/resources/activities.tsv', 'utf8');

describe('entryOf', () => {
  it.each(
    shared
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((line) => line.split('\t')),
  )('takes for a %s the entry %j of %j', async (kind, id, source, type, start, ...amounts) => {
    const [elapsed, moving, distance] = amounts.map((v) => (v === '' ? null : Number(v)));
    const sent = {
      id,
      source,
      type,
      start_date: start,
      elapsed_time: elapsed,
      moving_time: moving,
      distance,
    };
    const client = intervalsClient({ kind: 'token', value: 't' }, async () =>
      Response.json([sent]),
    );
    const entries = await client.activities('2026-12-27', '2026-12-29');
    expect(entries.map((entry) => entryOf(entry).kind)).toEqual([kind]);
  });

  it.each(['Run', 'TrailRun', 'VirtualRun'])('takes a %s', (type) => {
    expect(entryOf({ ...activity, type }).kind).toBe('run');
  });

  it.each([
    ['a ride', { ...activity, type: 'Ride' }],
    ['a ride without an id', { ...without('id'), type: 'Ride' }],
    ['a run from Strava', { ...activity, source: 'STRAVA' }],
    ['an empty entry from Strava', { ...without('id', 'type', 'start'), source: 'STRAVA' }],
  ])('leaves %s alone', (_, a) => {
    expect(entryOf(a)).toEqual({ kind: 'other' });
  });

  it.each([
    ['id', without('id')],
    ['id', { indoor: false, analyzed: false }],
    ['source', without('source')],
    ['source', { id: 'i1', indoor: false, analyzed: false }],
    ['type', without('type')],
    ['start', without('start')],
    ['time', without('elapsedS', 'movingS')],
    ['time', { ...activity, elapsedS: 1e13 }],
    ['time', { ...without('elapsedS'), movingS: 1e13 }],
    ['time', { ...activity, elapsedS: 0, movingS: 0 }],
  ])('makes no sense of an entry without a usable %s', (reason, a) => {
    expect(entryOf(a)).toEqual({ kind: 'unclear', reason });
  });

  it.each([
    ['type', without('type')],
    ['start', without('start')],
    ['time', without('elapsedS', 'movingS')],
  ])('knows a Garmin entry without a %s as a stub', (_, a) => {
    expect(entryOf({ ...a, source: 'GARMIN_CONNECT' })).toEqual({ kind: 'garminStub' });
  });

  it('takes a Garmin ride for what it is', () => {
    expect(entryOf({ ...activity, source: 'GARMIN_CONNECT', type: 'Ride' }).kind).toBe('other');
  });

  it('gives a run without a day the day it started here', () => {
    expect(listed({ ...without('date'), start: '2026-12-26T12:00:00.000Z' }).date).toBe(
      '2026-12-26',
    );
  });
});

describe('foundRun', () => {
  it('is a run of another app, with its laps as steps', () => {
    const laps = [{ durationS: 300, distanceM: 1000 }];
    const run = foundRun(listed(activity), laps, undefined);
    expect(run).toEqual({
      workoutId: 'icu-i1',
      start: '2026-12-26T07:00:00.000Z',
      end: '2026-12-26T07:31:40.000Z',
      indoor: false,
      distanceM: 6000,
      movingS: 1800,
      elapsedS: 1900,
      ascentM: 40,
      descentM: 38,
      steps: laps,
      track: [],
      source: { bundleId: 'icu.intervals.coros', name: 'COROS' },
    });
    expect(run.workoutId).toBe(runIdOf('i1'));
  });

  it('has the average heart rate the list says', () => {
    expect(foundRun(listed({ ...activity, avgHr: 150 }), [], undefined).avgHr).toBe(150);
  });

  it.each([
    ['GARMIN_CONNECT', 'Garmin'],
    ['COROS', 'COROS'],
    ['SUUNTO', 'Suunto'],
    ['POLAR', 'Polar'],
    ['WAHOO', 'Wahoo'],
    ['ZWIFT', 'Zwift'],
    ['ZEPP', 'Zepp'],
    ['HUAWEI', 'Huawei'],
    ['UPLOAD', 'intervals.icu'],
    ['constructor', 'intervals.icu'],
  ])('names the source %s %s', (source, name) => {
    const run = foundRun(listed({ ...activity, source }), [], undefined);
    expect(run.source).toEqual({ bundleId: `icu.intervals.${source.toLowerCase()}`, name });
  });

  it('clips a long source, which the import would refuse', () => {
    const run = foundRun(listed({ ...activity, source: 'X'.repeat(500) }), [], undefined);
    expect(run.source.bundleId).toHaveLength(100);
    expect(run.source.name).toBe('intervals.icu');
  });

  it.each([
    ['only a moving time', without('elapsedS'), 1800, 1800],
    ['only an elapsed time', without('movingS'), 1900, 1900],
    ['more moving than elapsed time', { ...activity, movingS: 2000 }, 1900, 1900],
  ])('can have %s', (_, a, movingS, elapsedS) => {
    expect(foundRun(listed(a), [], undefined)).toMatchObject({ movingS, elapsedS });
  });

  it('keeps a treadmill run without a distance, with its heart rate', () => {
    const run = foundRun(listed({ ...without('distanceM'), indoor: true }), [], {
      time: [0, 5, 10],
      heartRate: [100, 120, 130],
    });
    expect(run).toMatchObject({ indoor: true, distanceM: 0 });
    expect(run.track).toEqual([
      { t: 5, d: 0, hr: 120 },
      { t: 10, d: 0, hr: 130 },
    ]);
  });

  it('is stored whole by the import', () => {
    const { time, distance } = steady(1803, 3.33);
    const heartRate = time.map((t) => 120 + (t % 40));
    const laps = [{ durationS: 1803, distanceM: 6004 }];
    const run = foundRun(listed(activity), laps, { time, distance, heartRate });
    const warnings: string[] = [];
    const record = recordOf(run, '2026-12-26', (w) => warnings.push(w));
    expect(warnings).toEqual([]);
    expect(record).toMatchObject({ id: 'icu-i1', steps: laps, ascentM: 40 });
    expect(record?.track).toHaveLength(361);
  });
});

describe('trackOf', () => {
  it('has a point per 5 s and one at the end, with the mean heart rate since the one before', () => {
    const curves: Curves = {
      ...steady(12, 3),
      heartRate: [90, 100, 101, 102, 103, 105, 110, 110, 110, 110, 111, 120, 123],
    };
    expect(trackOf(curves, false)).toEqual([
      { t: 5, d: 15, hr: 102 },
      { t: 10, d: 30, hr: 110 },
      { t: 12, d: 36, hr: 122 },
    ]);
  });

  it('takes the pauses out of the time', () => {
    // 300 s at the lights after 10 s, 2 m further
    const time = [0, 5, 10, 310, 315, 320];
    const distance = [0, 15, 30, 32, 47, 62];
    expect(trackOf({ time, distance }, false)).toEqual([
      { t: 5, d: 15 },
      { t: 10, d: 30 },
      { t: 15, d: 47 },
      { t: 20, d: 62 },
    ]);
  });

  it('leaves the heart rate at the end of a pause out', () => {
    const time = [0, 5, 65, 70];
    const track = trackOf(
      { time, distance: [0, 15, 15, 30], heartRate: [140, 140, 80, 130] },
      false,
    );
    expect(track.map((p) => p.hr)).toEqual([140, 130]);
  });

  it('keeps a long step while running, and a short stop', () => {
    expect(trackOf({ time: [0, 20], distance: [0, 60] }, false).at(-1)).toEqual({ t: 20, d: 60 });
    expect(trackOf({ time: [0, 10], distance: [0, 0] }, false).at(-1)).toEqual({ t: 10, d: 0 });
  });

  it('spreads the uneven samples of a Garmin watch', () => {
    const curves = { time: [0, 1, 7, 8, 16], distance: [0, 3, 21, 24, 48] };
    expect(trackOf({ ...curves, heartRate: [100, 100, 120, 121, 130] }, false)).toEqual([
      { t: 5, d: 15, hr: 116 },
      { t: 10, d: 30, hr: 124 },
      { t: 15, d: 45, hr: 130 },
      { t: 16, d: 48, hr: 130 },
    ]);
  });

  it('fills a gap in the distance, and never goes down', () => {
    const gap = { time: [0, 5, 10, 15], distance: [0, null, 30, 45] };
    expect(trackOf(gap, false).map((p) => p.d)).toEqual([15, 30, 45]);
    const back = { time: [0, 5, 10, 15], distance: [0, 15, 12, 20] };
    expect(trackOf(back, false).map((p) => p.d)).toEqual([15, 15, 20]);
  });

  it('copes with curves shorter than the time, and a time that goes back', () => {
    const track = trackOf(
      { time: [0, 5, 10, 8, 15], distance: [0, 15, 30], heartRate: [100, 110] },
      false,
    );
    expect(track).toEqual([
      { t: 5, d: 15, hr: 110 },
      { t: 10, d: 30 },
      { t: 15, d: 30 },
    ]);
  });

  it('leaves out a heart rate no runner has', () => {
    const time = [0, 1, 2, 3, 4, 5];
    const track = trackOf({ time, distance: time, heartRate: [0, 0, 150, 150, 300, 150] }, false);
    expect(track).toEqual([{ t: 5, d: 5, hr: 150 }]);
  });

  it('has nothing without a distance outdoors, or without anything indoors', () => {
    expect(trackOf({ time: [0, 5], heartRate: [100, 110] }, false)).toEqual([]);
    expect(trackOf({ time: [0, 5] }, true)).toEqual([]);
    expect(trackOf({ time: [], distance: [] }, false)).toEqual([]);
  });

  it('is a track the engine takes', () => {
    let t = 0;
    const time: number[] = [];
    const distance: (number | null)[] = [];
    const heartRate: (number | null)[] = [];
    for (let i = 0; i < 2000; i++) {
      time.push(t);
      distance.push(i % 17 === 0 ? null : t * 2.7 + Math.sin(i) * 4 + 4);
      heartRate.push(i % 13 === 0 ? null : 130 + (i % 30));
      t += i % 500 === 499 ? 90 : 1 + (i % 7);
    }
    const track = trackOf({ time, distance, heartRate }, false);
    expect(track.length).toBeGreaterThan(1000);
    expect(checkTrack(track, 'track')).toEqual(track);
  });
});
