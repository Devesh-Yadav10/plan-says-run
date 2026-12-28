import type { RunSummary } from '@plansays/engine';
import { vi } from 'vitest';
import { canHaveDetails, detailsOf } from './details';

const run: RunSummary = {
  id: 'icu-i1',
  source: { bundleId: 'icu.intervals.coros', app: 'COROS' },
  start: '2026-11-30T07:00:00.000Z',
  end: '2026-11-30T07:30:00.000Z',
  date: '2026-11-30',
  location: 'outdoor',
  distanceM: 6000,
  movingS: 1800,
  elapsedS: 1800,
  avgHr: 150,
  hasTrack: false,
  bests: [],
};
const LAPS = [{ durationS: 300, distanceM: 1000 }];
const CURVES = { time: [0, 5, 10], distance: [0, 15, 30], heartRate: [140, 150, 152] };

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe('canHaveDetails', () => {
  const none: ReadonlySet<string> = new Set();

  it('is true for a run from intervals.icu without a track, outdoors or not', () => {
    expect(canHaveDetails(run, none)).toBe(true);
    expect(canHaveDetails({ ...run, location: 'indoor' }, none)).toBe(true);
  });

  it.each<[string, Partial<RunSummary>]>([
    ['with a track', { hasTrack: true }],
    ['of another app', { id: 'A1B2' }],
    ['typed in by hand', { source: { bundleId: 'icu.intervals.manual', app: 'intervals.icu' } }],
  ])('is false for a run %s', (_, over) => {
    expect(canHaveDetails({ ...run, ...over }, none)).toBe(false);
  });

  it('is false for a run known to have none', () => {
    expect(canHaveDetails(run, new Set([run.id]))).toBe(false);
  });
});

describe('detailsOf', () => {
  it('has the laps, and a point every 5 seconds', () => {
    expect(detailsOf(run, LAPS, CURVES)).toEqual({
      steps: LAPS,
      track: [
        { t: 5, d: 15, hr: 150 },
        { t: 10, d: 30, hr: 152 },
      ],
    });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('has only what there is', () => {
    expect(detailsOf(run, LAPS, undefined)).toEqual({ steps: LAPS, track: [] });
    expect(detailsOf(run, [], CURVES)).toMatchObject({ steps: [], track: [{}, {}] });
    expect(detailsOf(run, [], { time: [0, 5], heartRate: [140, 150] })).toEqual({
      steps: [],
      track: [],
    });
  });

  it('keeps the heart rate of a treadmill run without a distance', () => {
    const { track } = detailsOf({ ...run, location: 'indoor' }, [], {
      time: [0, 5],
      heartRate: [140, 150],
    });
    expect(track).toEqual([{ t: 5, d: 0, hr: 150 }]);
  });

  it('leaves out laps the engine refuses, and says nothing of the run', () => {
    const { steps, track } = detailsOf(run, [{ durationS: -5, distanceM: 1000 }], CURVES);
    expect(steps).toEqual([]);
    expect(track).toHaveLength(2);
    expect(console.warn).toHaveBeenCalledOnce();
    expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).not.toContain('i1');
  });
});
