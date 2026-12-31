import type { LiftingExperience, PlanRequest, StrengthWorkout, WorkoutId } from '@plansays/engine';
import { strengthWorkout } from '@plansays/engine';
import { benchmarkRequest } from '../../../../engine/src/fixtures/requests';
import { openGymLink } from './link';

const WORDS = { name: 'PSR Legs', note: 'Run support' };

const bytesOf = (base64url: string) =>
  Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// Reads the link as openGym does
async function read(link: string): Promise<unknown> {
  const [, encoding, data] =
    /^opengym:\/\/r#1\.([dj])\.([A-Za-z0-9_-]+)$/.exec(link) ?? ([] as undefined[]);
  if (data === undefined) throw new Error(`not a routine link: ${link}`);
  const bytes = new Blob([bytesOf(data)]);
  if (encoding === 'j') return JSON.parse(await bytes.text());
  const plain = bytes.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return JSON.parse(await new Response(plain).text());
}

const benchmark = benchmarkRequest();
const workout = (id: WorkoutId, experience: LiftingExperience = 'regular', request = benchmark) =>
  strengthWorkout(request, experience, id);

const MIXED: StrengthWorkout = {
  id: 'legs',
  exercises: [
    { openGymId: '0043', sets: 4, reps: 5, restS: 180 },
    { openGymId: '2290', sets: 3, reps: 8, restS: 90, perSide: true },
    { openGymId: '0463', sets: 3, seconds: 40, restS: 45 },
    { openGymId: '0715', sets: 3, seconds: 40, restS: 45, perSide: true },
  ],
};
const MIXED_PLAN = {
  opengym_plan: 1,
  name: 'PSR Legs',
  unit: 'kg',
  routines: [
    {
      id: 'legs',
      name: 'PSR Legs',
      note: 'Run support',
      ex: [
        { id: '0043', sets: 4, reps: 5, restSec: 180 },
        // openGym counts the reps of both sides, but the seconds of one
        { id: '2290', sets: 3, reps: 16, restSec: 90, side: true },
        { id: '0463', sets: 3, mode: 'time', sec: 40, restSec: 45 },
        { id: '0715', sets: 3, mode: 'time', sec: 40, restSec: 45, side: true },
      ],
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

it('holds the workout as a plan file with one routine', async () => {
  const link = await openGymLink(MIXED, WORDS);
  expect(link).toMatch(/^opengym:\/\/r#1\.d\./);
  expect(await read(link)).toEqual(MIXED_PLAN);
});

it.each([
  ['does not exist', undefined],
  [
    'does not know the format',
    function () {
      throw new TypeError('Unsupported compression format');
    },
  ],
])('is not compressed where compression %s', async (_, stream) => {
  vi.stubGlobal('CompressionStream', stream);
  const link = await openGymLink(MIXED, WORDS);
  expect(link).toMatch(/^opengym:\/\/r#1\.j\./);
  expect(await read(link)).toEqual(MIXED_PLAN);
});

it('keeps letters outside ASCII and leaves out an empty note', async () => {
  const accents = await read(await openGymLink(MIXED, { name: 'PSR Legs', note: 'Könnyű hét' }));
  expect(accents).toMatchObject({ routines: [{ note: 'Könnyű hét' }] });
  const empty = await read(await openGymLink(MIXED, { name: 'PSR Legs', note: '' }));
  expect(empty).not.toHaveProperty('routines.0.note');
});

it.each<[WorkoutId, boolean]>([
  ['legsLight', true],
  ['fullLight', true],
  ['raceWeek', true],
  ['legs', false],
  ['shortCore', false],
])('keeps only easy workouts out of the progression of openGym: %s', async (id, excluded) => {
  const plan = (await read(await openGymLink(workout(id), WORDS))) as {
    routines: { excludeFromProgression?: true }[];
  };
  expect(plan.routines[0]?.excludeFromProgression).toBe(excluded ? true : undefined);
});

it('marks the exercises done in turns with the same letter, another one for each pair', async () => {
  const upper: StrengthWorkout = {
    id: 'upper',
    exercises: [
      { openGymId: '0025', sets: 4, reps: 5, restS: 180 },
      { openGymId: '11060', sets: 3, reps: 12, restS: 45, pair: 1 },
      { openGymId: '0334', sets: 3, reps: 12, restS: 60, pair: 1 },
      { openGymId: '0313', sets: 3, reps: 12, restS: 45, pair: 2 },
      { openGymId: '0333', sets: 3, reps: 12, restS: 60, perSide: true, pair: 2 },
    ],
  };
  const plan = (await read(await openGymLink(upper, WORDS))) as { routines: { ex: unknown }[] };
  expect(plan.routines[0]?.ex).toEqual([
    { id: '0025', sets: 4, reps: 5, restSec: 180 },
    { id: '11060', sets: 3, reps: 12, restSec: 45, sg: 'a' },
    { id: '0334', sets: 3, reps: 12, restSec: 60, sg: 'a' },
    { id: '0313', sets: 3, reps: 12, restSec: 45, sg: 'b' },
    { id: '0333', sets: 3, reps: 24, restSec: 60, side: true, sg: 'b' },
  ]);
});

it('stays under the length that openGym reads, also uncompressed', async () => {
  vi.stubGlobal('CompressionStream', undefined);
  const ids: WorkoutId[] = ['legs', 'legsB', 'full', 'upper', 'upperB', 'core'];
  for (const equipment of ['gym', 'dumbbells', 'none'] as const) {
    const request: PlanRequest = {
      ...benchmark,
      strength: { ...benchmark.strength, equipment, minutes: 75 },
    };
    for (const id of ids) {
      const link = await openGymLink(workout(id, 'regular', request), {
        name: 'PSR Full Body Light',
        note: 'x'.repeat(1000),
      });
      expect(link.length).toBeLessThan(16_000);
    }
  }
});

it('writes a link that openGym also reads in a web view older than Chrome 130', async () => {
  vi.stubGlobal(
    'URL',
    class {
      hostname = '';
    },
  );
  const link = await openGymLink(MIXED, WORDS);
  expect(link).toMatch(/^opengym:\/\/r#\/r\/1\.d\./);
  expect(await read(link.replace('#/r/', '#'))).toEqual(MIXED_PLAN);
});
