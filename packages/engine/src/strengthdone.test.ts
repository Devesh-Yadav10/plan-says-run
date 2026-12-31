import { describe, expect, it } from 'vitest';
import { doneStrengthIds, strengthDone } from './strengthdone.js';
import type { ActivityRecord, Plan } from './types.js';

const DAY = '2026-12-20';
const session = { date: DAY };

// from, to: minutes after 08:00
const workout = (
  id: string,
  from: number,
  to: number,
  more: Partial<ActivityRecord> = {},
): ActivityRecord => {
  const at = (minutes: number) =>
    new Date(Date.parse(`${DAY}T08:00:00Z`) + minutes * 60_000).toISOString();
  return {
    id,
    source: { bundleId: 'com.apple.health.test' },
    start: at(from),
    end: at(to),
    date: DAY,
    type: 'strength',
    durationS: (to - from) * 60,
    ...more,
  };
};
const ids = (records: readonly ActivityRecord[] | undefined) => records?.map((r) => r.id);

describe('strengthDone', () => {
  it('takes the strength workout of the day, with its time and heart rate', () => {
    expect(strengthDone(session, [workout('a', 0, 62, { avgHr: 112 })])).toEqual({
      durationS: 62 * 60,
      avgHr: 112,
      others: [],
    });
  });

  it('is undefined without one: another day, another type, nothing', () => {
    expect(strengthDone(session, [])).toBeUndefined();
    expect(strengthDone(session, [workout('a', 0, 62, { date: '2026-12-19' })])).toBeUndefined();
    expect(strengthDone(session, [workout('a', 0, 62, { type: 'yoga' })])).toBeUndefined();
  });

  it('leaves the heart rate out when none is known', () => {
    expect(strengthDone(session, [workout('a', 0, 62)])).toEqual({ durationS: 3720, others: [] });
  });

  it('takes the longest of several and keeps the others, in their order', () => {
    const done = strengthDone(session, [
      workout('evening', 600, 620),
      workout('long', 0, 62),
      workout('noon', 240, 250),
    ]);
    expect(done?.durationS).toBe(3720);
    expect(ids(done?.others)).toEqual(['evening', 'noon']);
  });

  it('counts one inside another, or nearly, as the same workout', () => {
    const phone = workout('phone', 0, 62);
    expect(strengthDone(session, [phone, workout('watch', 2, 60)])?.others).toEqual([]);
    expect(strengthDone(session, [phone, workout('watch', 0, 62)])?.others).toEqual([]);
    expect(strengthDone(session, [phone, workout('watch', -1, 60)])?.others).toEqual([]);
  });

  it('takes the heart rate of the copy when the longest has none', () => {
    const done = strengthDone(session, [
      workout('phone', 0, 62),
      workout('watch', 2, 60, { avgHr: 118 }),
      workout('evening', 600, 620, { avgHr: 90 }),
    ]);
    expect(done).toMatchObject({ durationS: 3720, avgHr: 118 });
  });

  it('lists another workout of two copies once, as its longest', () => {
    const done = strengthDone(session, [
      workout('long', 0, 62),
      workout('copy', 602, 618),
      workout('evening', 600, 620),
    ]);
    expect(ids(done?.others)).toEqual(['evening']);
  });

  it('keeps a workout that only touches the longest', () => {
    const done = strengthDone(session, [workout('long', 0, 62), workout('next', 61, 80)]);
    expect(ids(done?.others)).toEqual(['next']);
  });
});

describe('doneStrengthIds', () => {
  const strength = (date: string) => ({ kind: 'strength', id: `${date}-strength-1`, date });
  const plan = {
    weeks: [
      { sessions: [strength('2026-12-18'), { kind: 'run', id: 'r', date: DAY }, strength(DAY)] },
    ],
  } as unknown as Plan;

  it('names the strength sessions with a workout on their day, up to today', () => {
    const records = [workout('a', 0, 62)];
    expect(doneStrengthIds(plan, records, DAY)).toEqual([`${DAY}-strength-1`]);
    expect(doneStrengthIds(plan, records, '2026-12-19')).toEqual([]);
    expect(doneStrengthIds(plan, [], DAY)).toEqual([]);
  });
});
