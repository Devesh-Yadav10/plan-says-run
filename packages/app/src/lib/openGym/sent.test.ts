import type { StrengthWorkout } from '@plansays/engine';
import { afterEach, expect, it, vi } from 'vitest';
import { readWriteStorage } from '../storage';
import { SENT_KEY, loadSent, markOf, saveSent } from './sent';

const LEGS: StrengthWorkout = {
  id: 'legs',
  exercises: [
    { openGymId: '0043', sets: 4, reps: 5, restS: 180 },
    { openGymId: '2290', sets: 3, reps: 8, restS: 90, perSide: true },
    { openGymId: '0463', sets: 3, seconds: 40, restS: 45 },
  ],
};
const [SQUAT, SPLIT_SQUAT, PLANK] = LEGS.exercises as [
  (typeof LEGS.exercises)[number],
  (typeof LEGS.exercises)[number],
  (typeof LEGS.exercises)[number],
];
const UPPER: StrengthWorkout = { ...LEGS, id: 'upper' };

const send = (workout: StrengthWorkout) =>
  saveSent(readWriteStorage, workout, 'PSR Legs', '2026-12-31');

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it('marks a workout as sent once it was, and stores its name and the day', () => {
  expect(markOf(LEGS, loadSent(readWriteStorage))).toBeUndefined();
  expect(markOf(LEGS, send(LEGS))).toBe('sent');
  const sent = loadSent(readWriteStorage);
  expect(sent.legs).toMatchObject({ name: 'PSR Legs', date: '2026-12-31' });
  expect(markOf(LEGS, sent)).toBe('sent');
  expect(markOf(UPPER, sent)).toBeUndefined();
});

it('keeps the others when one more is sent', () => {
  send(LEGS);
  send(UPPER);
  expect(Object.keys(loadSent(readWriteStorage))).toEqual(['legs', 'upper']);
});

it('keeps the marks of the running app when the phone refuses to store them', () => {
  const full = { getItem: () => null, setItem: () => false };
  const first = saveSent(full, LEGS, 'PSR Legs', '2026-12-31');
  const both = saveSent(full, UPPER, 'PSR Upper', '2026-12-31', first);
  expect([markOf(LEGS, both), markOf(UPPER, both)]).toEqual(['sent', 'sent']);
});

it.each([
  ['another exercise', [{ ...SQUAT, openGymId: '0085' }, SPLIT_SQUAT, PLANK]],
  ['one less', [SQUAT, SPLIT_SQUAT]],
  ['another order', [SPLIT_SQUAT, SQUAT, PLANK]],
  ['other sets', [{ ...SQUAT, sets: 3 }, SPLIT_SQUAT, PLANK]],
  ['other reps', [{ ...SQUAT, reps: 8 }, SPLIT_SQUAT, PLANK]],
  ['another hold', [SQUAT, SPLIT_SQUAT, { ...PLANK, seconds: 30 }]],
  [
    'a hold in place of reps',
    [{ openGymId: '0043', sets: 4, seconds: 5, restS: 180 }, SPLIT_SQUAT, PLANK],
  ],
  ['another rest', [{ ...SQUAT, restS: 120 }, SPLIT_SQUAT, PLANK]],
  ['a superset', [SQUAT, { ...SPLIT_SQUAT, pair: 1 }, { ...PLANK, pair: 1 }]],
  ['a side each', [{ ...SQUAT, perSide: true }, SPLIT_SQUAT, PLANK]],
] as [string, StrengthWorkout['exercises']][])(
  'marks a workout with %s as changed',
  (_, exercises) => {
    expect(markOf({ ...LEGS, exercises }, send(LEGS))).toBe('changed');
  },
);

it('does not count a field that openGym does not get', () => {
  const exercises = LEGS.exercises.map((e) => ({ ...e, tempo: 'slow' }));
  expect(markOf({ ...LEGS, exercises }, send(LEGS))).toBe('sent');
});

it.each(['{', '[]', 'null', '{"legs":{"name":"PSR Legs"}}', '{"legs":null}'])(
  'counts nothing as sent and says so when it cannot read %s',
  (stored) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    localStorage.setItem(SENT_KEY, stored);
    expect(loadSent(readWriteStorage)).toEqual({});
    expect(warn).toHaveBeenCalledOnce();
  },
);
