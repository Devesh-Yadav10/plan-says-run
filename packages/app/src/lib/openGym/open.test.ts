import type { WorkoutId } from '@plansays/engine';
import { textFor } from '@plansays/text';
import { beforeEach, expect, it, vi } from 'vitest';
import { openOpenGym, sendWorkout } from './open';

const { open } = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@plansays/capacitor-watch', () => ({ OpenLink: { open } }));

const exercises = [{ openGymId: '0043', sets: 4, reps: 5, restS: 180 }] as const;
const { openGym: words } = textFor('en');

beforeEach(() => {
  vi.stubGlobal('CompressionStream', undefined);
  open.mockReset().mockResolvedValue({ opened: true });
});

const sentRoutine = () => {
  const { url } = open.mock.lastCall?.[0] as { url: string };
  const data = url.replace('opengym://r#1.j.', '').replace(/-/g, '+').replace(/_/g, '/');
  return (JSON.parse(atob(data)) as { routines: [{ name: string; note?: string }] }).routines[0];
};

it.each<[WorkoutId, string, string | undefined]>([
  ['legs', 'PSR Legs', undefined],
  ['legsLight', 'PSR Legs Light', 'Same weight as in the normal workout.'],
  ['fullLight', 'PSR Full Body Light', 'Same weight as in the normal workout.'],
  ['raceWeek', 'PSR Race Week', 'Easy, without weights.'],
])('sends %s under its name, with a note when it is an easy one', async (id, name, note) => {
  expect(await sendWorkout({ id, exercises }, words)).toBe(true);
  expect(sentRoutine().name).toBe(name);
  expect(sentRoutine().note).toBe(note);
});

it('opens openGym itself', async () => {
  expect(await openOpenGym()).toBe(true);
  expect(open).toHaveBeenCalledWith({ url: 'opengym://home' });
});

it('says when openGym did not open', async () => {
  open.mockResolvedValue({ opened: false });
  expect(await openOpenGym()).toBe(false);
  expect(await sendWorkout({ id: 'legs', exercises }, words)).toBe(false);
});
