import { easeOff } from './adjust.js';
import { addDays } from './dates.js';
import { InvalidRequestError } from './errors.js';
import { benchmarkRequest } from './fixtures/requests.js';
import { RUNNERS } from './fixtures/runners.js';
import { generatePlan } from './generate.js';
import {
  hasOneSetLess,
  strengthWorkout,
  strengthWorkoutId,
  strengthWorkoutOn,
  strengthWorkouts,
} from './openGymWorkouts.js';
import type { LiftingExperience } from './openGymLibrary.js';
import type { WorkoutId } from './openGymWorkouts.js';
import { STRENGTH_MINUTES } from './tables.js';
import type { Plan, PlanRequest, StrengthPrefs, StrengthSession, TuneUpSession } from './types.js';

const EXPERIENCES: readonly LiftingExperience[] = ['new', 'some', 'regular'];
const EQUIPMENT = ['gym', 'dumbbells', 'none'] as const;
const NORMAL: readonly WorkoutId[] = ['legs', 'legsB', 'full', 'upper', 'upperB', 'core'];
const LIGHT: readonly WorkoutId[] = ['legsLight', 'fullLight'];
const FIXED: readonly WorkoutId[] = ['shortCore', 'raceWeek'];
const ALL = [...NORMAL, ...LIGHT, ...FIXED];
const COUNT = { 20: 3, 30: 4, 45: 6, 60: 8, 75: 10 } as const;
const JUMPS = ['9070', '3650'];

// What a runner can do at home, read from openGym 1.4.7: without a bench, a rack or a bar. A chair, a
// sofa, a step, a table or a doorway is fine
const BODY_WEIGHT =
  '0129 0133 0276 0279 0283 0463 0493 0659 0662 0715 1182 1241 1246 1373 1476 1581 2461 2471 2473 2475 2921 2984 3225 3381 3436 3444 3506 3561 3714 3743 3928 3948 4051 4256 4863 4900 5003 5048 5049 5555 7557 9070 10859 11648'.split(
    ' ',
  );
const DUMBBELL =
  '0292 0293 0294 0313 0333 0334 0378 0381 0383 0409 0417 0426 0430 0431 1379 1459 1760 2290 2910 2960 3335 3668 4108 4291 4318 4742'.split(
    ' ',
  );
const PER_SIDE =
  '0078 0133 0292 0333 0381 0409 0431 0715 1241 1476 1581 2290 2461 2473 2475 2910 2960 2984 3444 3561 3714 3743 3928 4051 4193 4256 4291 4579 4863 5003'.split(
    ' ',
  );
const HOLDS = '0133 0463 0715 1246 2910 3714 7557'.split(' ');
// What may be done in turns, written out from the spec by exercise
const SUPERSETS = [
  // Rear shoulder and side raises
  '11060 0334',
  '0383 0334',
  '0378 0334',
  // Biceps and triceps
  '0294 0200',
  '0315 0194',
  '0294 0430',
  '0313 0430',
  '0313 0333',
  // Standing and seated calf raises
  '0605 0594',
  '1373 0594',
  '1373 1379',
  '0417 1379',
  '1373 4900',
  // Hip adduction machine and Pallof press
  '0598 4193',
];
const BICEPS = ['0294', '0313', '0315'];
const TRICEPS = ['0129', '0194', '0200', '0333', '0430'];
const AT_HOME = { none: BODY_WEIGHT, dumbbells: [...BODY_WEIGHT, ...DUMBBELL] };

function requestWith(over: Partial<StrengthPrefs> = {}, injuryHistory = false): PlanRequest {
  const base = benchmarkRequest();
  return {
    ...base,
    runner: { ...base.runner, injuryHistory },
    strength: { ...base.strength, ...over },
  };
}

const setup = (over: Partial<StrengthPrefs>): StrengthPrefs => ({
  ...benchmarkRequest().strength,
  ...over,
});

const idsOf = (workout: ReturnType<typeof strengthWorkout>) =>
  workout.exercises.map((e) => e.openGymId as string);

const strengthDays = (plan: Plan): StrengthSession[] =>
  plan.weeks.flatMap((w) => w.sessions.filter((s) => s.kind === 'strength'));

interface Case {
  readonly name: string;
  readonly request: PlanRequest;
  readonly experience: LiftingExperience;
}
const CASES: readonly Case[] = EQUIPMENT.flatMap((equipment) =>
  STRENGTH_MINUTES.flatMap((minutes) =>
    [false, true].flatMap((injured) =>
      EXPERIENCES.map((experience) => ({
        name: `${equipment}, ${minutes} min, ${experience}${injured ? ', injured' : ''}`,
        request: requestWith({ equipment, minutes }, injured),
        experience,
      })),
    ),
  ),
);

describe.each(CASES)('strength workouts with $name', ({ request, experience }) => {
  const { equipment, minutes } = request.strength;
  const workouts = ALL.map((id) => strengthWorkout(request, experience, id));

  it('holds as many exercises as the length asks for', () => {
    for (const id of NORMAL) {
      expect(strengthWorkout(request, experience, id).exercises, id).toHaveLength(COUNT[minutes]);
    }
    for (const id of FIXED) {
      expect(strengthWorkout(request, experience, id).exercises, id).toHaveLength(4);
    }
    for (const id of LIGHT) {
      const { length } = strengthWorkout(request, experience, id).exercises;
      expect(length, id).toBeGreaterThanOrEqual(2);
      expect(length, id).toBeLessThanOrEqual(7);
    }
  });

  it('never holds an exercise twice', () => {
    for (const workout of workouts) {
      expect(new Set(idsOf(workout)).size, workout.id).toBe(workout.exercises.length);
    }
  });

  it('jumps only with experience and without a past injury', () => {
    const jumps = workouts.flatMap(idsOf).filter((id) => JUMPS.includes(id));
    if (experience === 'new' || request.runner.injuryHistory) expect(jumps).toEqual([]);
    else if (minutes >= 45) expect(jumps).not.toEqual([]);
  });

  it('has biceps only with triceps', () => {
    for (const { id, exercises } of workouts) {
      const has = (ids: readonly string[]) => exercises.some((e) => ids.includes(e.openGymId));
      if (equipment === 'none') expect(has(BICEPS), id).toBe(false);
      else expect(has(BICEPS), id).toBe(has(TRICEPS));
    }
  });

  it('does two exercises in turns only where neither is heavy, a jump, on one leg or a hold', () => {
    for (const { id, exercises } of workouts) {
      const pairs = exercises.flatMap(({ pair }) => pair ?? []);
      expect(pairs, id).toEqual([...new Set(pairs)].flatMap((pair) => [pair, pair]));
      expect([...new Set(pairs)], id).toEqual([1, 2, 3].slice(0, pairs.length / 2));
      for (const [i, first] of exercises.entries()) {
        const second = exercises[i + 1];
        if (first.pair === undefined || first.pair !== second?.pair) continue;
        expect(SUPERSETS, id).toContain(`${first.openGymId} ${second.openGymId}`);
        expect([first.restS, second.restS], id).toEqual([45, 60]);
        expect(first.sets, id).toBe(second.sets);
      }
    }
  });

  it('needs nothing that the runner does not have', () => {
    if (equipment === 'gym') return;
    const needsMore = workouts.flatMap(idsOf).filter((id) => !AT_HOME[equipment].includes(id));
    expect(needsMore).toEqual([]);
  });
});

it('knows which exercises are done for each side, and which are holds', () => {
  const used = CASES.flatMap(({ request, experience }) =>
    ALL.flatMap((id) => strengthWorkout(request, experience, id).exercises),
  );
  const ids = (exercises: typeof used) => [...new Set(exercises.map((e) => e.openGymId))].sort();
  expect(ids(used.filter((e) => e.perSide))).toEqual([...PER_SIDE].sort());
  expect(ids(used.filter((e) => 'seconds' in e))).toEqual([...HOLDS].sort());
});

// Written out again from the spec: another exercise in the table would pass every other test
it.each<[WorkoutId, string, string, string]>([
  [
    'legs',
    '3650 0043 0085 2290 1060 0605 0594 0598 4193 10859',
    '1760 1459 0431 2471 1373 1379 4051 10859 1241 0276',
    '9070 3948 2475 1581 2473 5003 4900 4863 10859 1241',
  ],
  [
    'legsB',
    '9070 8375 0078 0599 0594 0597 0409 10859 0715 1246',
    '4742 2960 3335 2461 1373 1379 10859 0133 0276 3714',
    '9070 7557 4256 3928 4900 4051 5003 10859 0715 1246',
  ],
  [
    'upper',
    '0025 0652 0405 9698 0314 11060 0334 0315 0194 0472',
    '0493 4318 0426 0292 1182 0383 0334 0294 0430 0276',
    '0662 11648 2921 3381 0283 3225 0129 0463 0715 3436',
  ],
  [
    'upperB',
    '0027 1162 0652 0314 0383 0334 0313 0430 4193 0715',
    '0293 4108 4318 1182 0378 0334 0313 0333 1241 0133',
    '3381 2921 5049 0283 3225 0129 1241 0715 0463 3436',
  ],
  [
    'full',
    '0043 0025 0085 9698 0405 0652 2290 0594 4193 0715',
    '1760 0493 1459 0292 0426 4318 0431 1379 1241 0133',
    '3948 0662 2475 3381 2921 11648 1581 4900 1241 0715',
  ],
  [
    'core',
    '4863 2473 5003 10859 4193 0715 0463 0276 3714 3436',
    '4051 2471 1373 10859 1241 0133 0463 0276 3714 3436',
    '4051 2475 5003 10859 1241 0715 0463 0276 3714 3436',
  ],
  ['shortCore', '2475 5003 1241 0715', '2471 1373 1241 0133', '2475 1373 1241 0715'],
  ['raceWeek', '2471 3948 1373 0276', '2471 3948 1373 0276', '2471 3948 1373 0276'],
])('holds the exercises of the longest %s in training order', (id, gym, dumbbells, none) => {
  const idsWith = (equipment: StrengthPrefs['equipment'], experience: LiftingExperience) =>
    idsOf(strengthWorkout(requestWith({ equipment, minutes: 75 }), experience, id)).join(' ');
  expect(idsWith('gym', 'regular')).toBe(gym);
  expect(idsWith('dumbbells', 'new')).toBe(dumbbells);
  expect(idsWith('none', 'some')).toBe(none);
});

describe('a strength workout', () => {
  const regular = (id: WorkoutId, over: Partial<StrengthPrefs> = {}) =>
    strengthWorkout(requestWith(over), 'regular', id);
  const find = (workout: ReturnType<typeof strengthWorkout>, id: string) =>
    workout.exercises.find((e) => e.openGymId === id);

  it('gives a regular lifter a heavy leg day that starts with jumps', () => {
    expect(regular('legs')).toEqual({
      id: 'legs',
      exercises: [
        { openGymId: '3650', sets: 3, reps: 5, restS: 60 },
        { openGymId: '0043', sets: 4, reps: 5, restS: 180 },
        { openGymId: '0085', sets: 4, reps: 5, restS: 180 },
        { openGymId: '2290', sets: 3, reps: 8, restS: 90, perSide: true },
        { openGymId: '1060', sets: 3, reps: 8, restS: 90 },
        { openGymId: '0605', sets: 3, reps: 12, restS: 45, pair: 1 },
        { openGymId: '0594', sets: 3, reps: 12, restS: 60, pair: 1 },
        { openGymId: '0598', sets: 3, reps: 12, restS: 45, pair: 2 },
        { openGymId: '4193', sets: 3, reps: 10, restS: 60, perSide: true, pair: 2 },
        { openGymId: '10859', sets: 3, reps: 12, restS: 45 },
      ],
    });
  });

  it('keeps the main lifts in the light version, with half the sets and fewer reps', () => {
    expect(regular('legsLight')).toEqual({
      id: 'legsLight',
      exercises: [
        { openGymId: '3650', sets: 2, reps: 5, restS: 60 },
        { openGymId: '0043', sets: 2, reps: 3, restS: 180 },
        { openGymId: '0085', sets: 2, reps: 3, restS: 180 },
        { openGymId: '0605', sets: 2, reps: 12, restS: 45, pair: 1 },
        { openGymId: '0594', sets: 2, reps: 12, restS: 60, pair: 1 },
        { openGymId: '0598', sets: 2, reps: 12, restS: 45, pair: 2 },
        { openGymId: '4193', sets: 2, reps: 10, restS: 60, perSide: true, pair: 2 },
      ],
    });
  });

  it.each<[WorkoutId, StrengthPrefs, LiftingExperience, string[]]>([
    ['upper', setup({ minutes: 45 }), 'regular', []],
    ['upper', setup({ minutes: 60 }), 'regular', ['0315 0194']],
    ['upper', setup({ minutes: 75 }), 'regular', ['11060 0334', '0315 0194']],
    ['upperB', setup({ minutes: 60 }), 'regular', ['0313 0430']],
    ['upperB', setup({ minutes: 75, equipment: 'dumbbells' }), 'some', ['0378 0334', '0313 0333']],
    ['upper', setup({ minutes: 75, equipment: 'none' }), 'some', []],
    ['legs', setup({ minutes: 45 }), 'regular', []],
    ['legs', setup({ minutes: 60 }), 'regular', ['0605 0594']],
    // The hip abduction machine of someone new to it has no partner
    ['legs', setup({ minutes: 75 }), 'new', ['0605 0594']],
    ['legs', setup({ minutes: 75, equipment: 'dumbbells' }), 'some', ['0417 1379']],
    // Calf raises on one leg
    ['legs', setup({ minutes: 75, equipment: 'dumbbells' }), 'regular', []],
    ['legsB', setup({ minutes: 75 }), 'regular', []],
    ['legsB', setup({ minutes: 75 }), 'new', ['1373 0594']],
    ['full', setup({ minutes: 75 }), 'regular', []],
    ['core', setup({ minutes: 30 }), 'regular', []],
    ['raceWeek', setup({ minutes: 60 }), 'regular', []],
  ])('does these in turns: %s, %o, %s', (id, strength, experience, supersets) => {
    const { exercises } = strengthWorkout(requestWith(strength), experience, id);
    const pairs = [1, 2, 3].map((n) =>
      exercises
        .filter((e) => e.pair === n)
        .map((e) => e.openGymId)
        .join(' '),
    );
    expect(pairs.filter((p) => p !== '')).toEqual(supersets);
  });

  it('leaves the least important exercises out of a light full body day', () => {
    expect(idsOf(regular('fullLight'))).toEqual([
      '0043',
      '0025',
      '0085',
      '9698',
      '0405',
      '0594',
      '4193',
    ]);
  });

  it.each<[LiftingExperience, StrengthPrefs['equipment'], string, object, object]>([
    ['new', 'gym', '8375', { sets: 3, reps: 10, restS: 90 }, { sets: 2, reps: 8 }],
    ['some', 'gym', '0043', { sets: 3, reps: 8, restS: 120 }, { sets: 2, reps: 5 }],
    ['new', 'dumbbells', '1760', { sets: 3, reps: 10, restS: 90 }, { sets: 2, reps: 8 }],
    ['some', 'dumbbells', '1760', { sets: 3, reps: 8, restS: 120 }, { sets: 2, reps: 5 }],
    ['regular', 'dumbbells', '1760', { sets: 4, reps: 8, restS: 120 }, { sets: 2, reps: 5 }],
    ['new', 'none', '3948', { sets: 3, reps: 8, restS: 60 }, { sets: 2, reps: 5 }],
    ['some', 'none', '3948', { sets: 3, reps: 10, restS: 60 }, { sets: 2, reps: 8 }],
    [
      'regular',
      'none',
      '2984',
      { sets: 3, reps: 12, restS: 60, perSide: true },
      { sets: 2, reps: 10, perSide: true },
    ],
  ])('squats by experience and equipment: %s, %s', (experience, equipment, id, full, light) => {
    const request = requestWith({ equipment });
    expect(find(strengthWorkout(request, experience, 'legs'), id)).toMatchObject(full);
    expect(find(strengthWorkout(request, experience, 'legsLight'), id)).toMatchObject(light);
  });

  it.each<[LiftingExperience, WorkoutId, string, object]>([
    ['new', 'legs', '4579', { sets: 2, reps: 10, restS: 60, perSide: true }],
    ['some', 'legs', '2290', { sets: 3, reps: 10, restS: 90, perSide: true }],
    ['new', 'legs', '0605', { sets: 2, reps: 12, restS: 45 }],
    ['some', 'legs', '0605', { sets: 3, reps: 12, restS: 45 }],
    ['new', 'legs', '4193', { sets: 2, reps: 8, restS: 45, perSide: true }],
    ['some', 'full', '4193', { sets: 3, reps: 10, restS: 45, perSide: true }],
    ['some', 'legs', '9070', { sets: 3, reps: 5, restS: 60 }],
    ['new', 'core', '0463', { sets: 2, seconds: 20, restS: 45 }],
    ['some', 'core', '0463', { sets: 3, seconds: 30, restS: 45 }],
    ['regular', 'core', '0463', { sets: 3, seconds: 40, restS: 45 }],
  ])('sets the work by experience: %s, %s, %s', (experience, workout, id, work) => {
    expect(find(strengthWorkout(requestWith(), experience, workout), id)).toMatchObject(work);
  });

  it('holds a main lift that is a hold as long as core work', () => {
    const legsB = strengthWorkout(requestWith({ equipment: 'none' }), 'some', 'legsB');
    expect(find(legsB, '7557')).toEqual({ openGymId: '7557', sets: 3, seconds: 30, restS: 45 });
  });

  it('is the same easy race week at every length', () => {
    for (const minutes of STRENGTH_MINUTES) {
      expect(regular('raceWeek', { minutes }).exercises).toEqual([
        { openGymId: '2471', sets: 2, reps: 12, restS: 45 },
        { openGymId: '3948', sets: 2, reps: 12, restS: 45 },
        { openGymId: '1373', sets: 2, reps: 12, restS: 45 },
        { openGymId: '0276', sets: 2, reps: 10, restS: 45 },
      ]);
    }
  });
});

describe('the workout of a session', () => {
  const plan = generatePlan(requestWith());
  const raceWeek = plan.weeks.findIndex((w) => w.sessions.some((s) => s.kind === 'race'));

  // The first strength session of the benchmark plan as another one, in a normal week or race week
  function idOf(
    session: Partial<StrengthSession>,
    prefs: Partial<StrengthPrefs> = {},
    week = 0,
  ): WorkoutId {
    let id = '';
    const weeks = plan.weeks.map((w, i) => {
      if (i !== week) return w;
      const first = w.sessions.find((s) => s.kind === 'strength');
      if (!first) throw new Error('no strength session in the week');
      ({ id } = first);
      return {
        ...w,
        sessions: w.sessions.map((s) => (s === first ? { ...first, ...session } : s)),
      };
    });
    return strengthWorkoutId({ ...plan, request: requestWith(prefs), weeks }, id);
  }

  it.each<[Partial<StrengthSession>, WorkoutId]>([
    [{ type: 'lower', intensity: 'heavy', slot: 'A' }, 'legs'],
    [{ type: 'lower', intensity: 'moderate', slot: 'B' }, 'legsB'],
    [{ type: 'lower', intensity: 'light', slot: 'A' }, 'legsLight'],
    [{ type: 'lower', intensity: 'light', slot: 'B' }, 'legsLight'],
    [{ type: 'full', intensity: 'moderate', slot: 'A' }, 'full'],
    [{ type: 'full', intensity: 'light', slot: 'A' }, 'fullLight'],
    [{ type: 'upper', intensity: 'moderate', slot: 'A' }, 'upper'],
    [{ type: 'upper', intensity: 'light', slot: 'A' }, 'upper'],
    [{ type: 'upper', intensity: 'light', slot: 'B' }, 'upperB'],
    [{ type: 'core', intensity: 'moderate', slot: 'A', minutes: 45 }, 'core'],
    [{ type: 'core', intensity: 'light', slot: 'B', minutes: 45 }, 'core'],
  ])('is by type, intensity and slot: %j', (session, id) => {
    expect(idOf(session)).toBe(id);
  });

  const SHORT = { type: 'core', intensity: 'light', slot: 'A', minutes: 20 } as const;

  it('is short core when 20 minutes are not what the runner asked for', () => {
    expect(idOf(SHORT, { focus: 'running', minutes: 45 })).toBe('shortCore');
  });

  it('is short core when the week has no core of its own', () => {
    expect(idOf(SHORT, { focus: 'overall', sessionsPerWeek: 2, minutes: 20 })).toBe('shortCore');
  });

  it('is core when the runner trains 20 minutes and the week has core', () => {
    expect(idOf(SHORT, { focus: 'running', sessionsPerWeek: 2, minutes: 20 })).toBe('core');
  });

  it('stays core at 20 minutes and four a week, where plans had core until the second leg day', () => {
    expect(idOf(SHORT, { focus: 'overall', sessionsPerWeek: 4, minutes: 20 })).toBe('core');
  });

  it('is race week for short core in the week of the race, also when core was planned', () => {
    expect(idOf(SHORT, {}, raceWeek)).toBe('raceWeek');
    expect(idOf(SHORT, { focus: 'running', minutes: 20 }, raceWeek)).toBe('raceWeek');
  });

  it('is not race week in the week of a tune-up race', () => {
    const race = plan.weeks.flatMap((w) => w.sessions).find((s) => s.kind === 'race');
    if (!race) throw new Error('no race');
    const weeks = plan.weeks.map((w, i) =>
      i === raceWeek
        ? {
            ...w,
            sessions: w.sessions.map((s) =>
              s === race ? ({ ...race, kind: 'tuneUp' } as unknown as TuneUpSession) : s,
            ),
          }
        : w,
    );
    const short = weeks[raceWeek]?.sessions.find((s) => s.kind === 'strength' && s.minutes === 20);
    expect(strengthWorkoutId({ ...plan, weeks }, short?.id ?? '')).toBe('shortCore');
  });

  it('stays core or upper body in race week when it is not a short core session', () => {
    expect(idOf({ ...SHORT, minutes: 45 }, { focus: 'running', minutes: 45 }, raceWeek)).toBe(
      'core',
    );
    expect(idOf({ type: 'upper', slot: 'A' }, {}, raceWeek)).toBe('upper');
  });

  it('is as long as the session, also a stored core session of an hour', () => {
    const strength = { focus: 'running', minutes: 60 } as const;
    const long = generatePlan(requestWith(strength));
    const stored: Plan = {
      ...long,
      weeks: long.weeks.map((w) => ({
        ...w,
        sessions: w.sessions.map((s) =>
          s.kind === 'strength' && s.minutes === 30 ? { ...s, minutes: 60 } : s,
        ),
      })),
    };
    const sizes = (plan: Plan) => {
      const core = strengthDays(plan).find((s) => strengthWorkoutId(plan, s.id) === 'core');
      const listed = strengthWorkouts(plan, 'some').find((w) => w.id === 'core');
      return [
        strengthWorkoutOn(plan, core?.id ?? '', 'some').exercises.length,
        listed?.exercises.length,
      ];
    };
    expect(sizes(long)).toEqual([4, 4]);
    expect(sizes(stored)).toEqual([8, 8]);
  });

  it('refuses what is not a strength session of the plan', () => {
    expect(() => strengthWorkoutId(plan, 'nope')).toThrow(InvalidRequestError);
    const run = plan.weeks[0]?.sessions.find((s) => s.kind === 'run');
    expect(() => strengthWorkoutId(plan, run?.id ?? '')).toThrow(InvalidRequestError);
  });
});

it('has one set less of each exercise in a light week only where the workout has no light version', () => {
  const session = { ...(strengthDays(generatePlan(requestWith()))[0] as StrengthSession) };
  const less = (intensity: StrengthSession['intensity']) =>
    ALL.filter((id) => hasOneSetLess({ ...session, intensity }, id));
  expect(less('light')).toEqual(['upper', 'upperB', 'core']);
  expect(less('moderate')).toEqual([]);
  expect(less('heavy')).toEqual([]);
});

describe('the workouts of a plan', () => {
  const benchmark = generatePlan(requestWith());

  it('gives the benchmark plan four workouts', () => {
    const ids = strengthWorkouts(benchmark, 'regular').map((w) => w.id);
    expect([...ids].sort()).toEqual(['legs', 'legsLight', 'raceWeek', 'upper']);
  });

  it('lists each workout once, by first use, as it is on its own', () => {
    const used = [
      ...new Set(strengthDays(benchmark).map((s) => strengthWorkoutId(benchmark, s.id))),
    ];
    const workouts = strengthWorkouts(benchmark, 'some');
    expect(workouts.map((w) => w.id)).toEqual(used);
    for (const workout of workouts) {
      expect(workout).toEqual(strengthWorkout(benchmark.request, 'some', workout.id));
    }
  });

  it('leaves out workouts that are only before the given day', () => {
    const days = strengthDays(benchmark);
    const last = days.at(-1)?.date ?? '';
    const left = days.filter((s) => s.date >= last).map((s) => strengthWorkoutId(benchmark, s.id));
    expect(strengthWorkouts(benchmark, 'regular', last).map((w) => w.id)).toEqual(left);
    expect(strengthWorkouts(benchmark, 'regular', addDays(last, 1))).toEqual([]);
  });

  it('has none without strength', () => {
    const plan = generatePlan(requestWith({ enabled: false, sessionsPerWeek: 0 }));
    expect(strengthWorkouts(plan, 'some')).toEqual([]);
  });

  it('maps every session of a plan that was eased for a week', () => {
    const today = benchmark.weeks[2]?.startDate ?? '';
    const { proposed } = easeOff(benchmark, { start: today, days: 7 }, today);
    expect(strengthDays(proposed)).not.toEqual(strengthDays(benchmark));
    const ids = strengthDays(proposed).map((s) => strengthWorkoutId(proposed, s.id));
    expect(ids.length).toBeGreaterThan(0);
    expect(strengthWorkouts(proposed, 'some').map((w) => w.id)).toEqual([...new Set(ids)]);
  });

  const DAY_SETS: readonly StrengthPrefs['availableDays'][] = [
    ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
    ['mon', 'wed', 'thu', 'sat'],
  ];

  it.each(Object.entries(RUNNERS))(
    'needs at most eight for any strength setup: %s',
    (_, runner) => {
      for (const focus of ['overall', 'running'] as const) {
        for (const sessionsPerWeek of [1, 2, 3, 4] as const) {
          for (const legDay of ['withHardRuns', 'separate'] as const) {
            for (const availableDays of DAY_SETS) {
              const strength = {
                ...runner.strength,
                enabled: true,
                focus,
                sessionsPerWeek,
                legDay,
              };
              const plan = generatePlan({ ...runner, strength: { ...strength, availableDays } });
              const setup = `${focus}, ${sessionsPerWeek} a week, ${legDay}`;
              expect(strengthDays(plan), setup).not.toEqual([]);
              const used = new Set(strengthDays(plan).map((s) => strengthWorkoutId(plan, s.id)));
              expect(used.size, setup).toBeLessThanOrEqual(8);
              expect(strengthWorkouts(plan, 'some'), setup).toHaveLength(used.size);
            }
          }
        }
      }
    },
  );
});
