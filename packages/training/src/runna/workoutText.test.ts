import { workoutText } from './workoutText.js';
import type { TextStep } from './workoutText.js';

const kph = (v: number) => 3600 / v;
const mile = 1609.344;
// A single pace gets the width our own workouts have: 10 s/km to each side
const around = (s: number) => ({ fast: s - 10, slow: s + 10 });
const steps = (...of: TextStep[]) => ({ blocks: [{ repeat: 1, steps: of }] });
const run = (metres: number, rest: Partial<TextStep> = {}): TextStep => ({
  kind: 'run',
  metres,
  ...rest,
});
const walk = (seconds: number): TextStep => ({ kind: 'walk', seconds });

describe('workoutText', () => {
  it.each<[string, string, ReturnType<typeof workoutText>]>([
    [
      'an easy run with a limit',
      '7km easy run at a conversational pace (no faster than 6:20/km). This is a limit, not a target!',
      steps(run(7000, { easy: true, ceiling: 380 })),
    ],
    ['an easy run without one', '15km at a conversational pace', steps(run(15000, { easy: true }))],
    [
      'a long run with a faster part',
      '6km at a conversational pace\n5km at 11.4kph',
      steps(run(6000, { easy: true }), run(5000, { pace: around(kph(11.4)) })),
    ],
    [
      'a pace with a remark',
      '4km at 5:30/km, a little faster than your target 10km pace of 5:35/km',
      steps(run(4000, { pace: around(330) })),
    ],
    ['a range that is one pace', '4km at 5:30-5:30/km', steps(run(4000, { pace: around(330) }))],
    ['a time trial', '3km time trial at 12.5kph', steps(run(3000, { pace: around(kph(12.5)) }))],
    [
      'a race',
      '12.5km race at 5:30-5:45/km',
      steps(run(12500, { pace: { fast: 330, slow: 345 } })),
    ],
    [
      'reps with warm-up, rests and cool-down',
      [
        '1.5km warm up at a conversational pace (no faster than 9.5kph), 120s walking rest',
        '',
        '5 reps of:',
        '• 600m at 13.5km/h (13.2-13.8km/h), 90s walking rest',
        '',
        '1km cool down at a conversational pace (or slower!)',
      ].join('\n'),
      {
        warmup: run(1500, { easy: true, ceiling: kph(9.5) }),
        blocks: [
          { repeat: 1, steps: [walk(120)] },
          {
            repeat: 5,
            steps: [run(600, { pace: { fast: kph(13.8), slow: kph(13.2) } }), walk(90)],
          },
        ],
        cooldown: run(1000, { easy: true }),
      },
    ],
    [
      'reps of several parts',
      '3 reps of:\n• 1km at 12kph, 60s walking rest\n• 200m at 15kph, 45s walking rest\n120s walking rest\n2km at 11kph',
      {
        blocks: [
          {
            repeat: 3,
            steps: [
              run(1000, { pace: around(300) }),
              walk(60),
              run(200, { pace: around(240) }),
              walk(45),
            ],
          },
          { repeat: 1, steps: [walk(120), run(2000, { pace: around(kph(11)) })] },
        ],
      },
    ],
    [
      'a repeated part between lines',
      'Repeat the following 4x:\n----------\n500m at 12.5kph\n500m at 10kph\n----------\n90s walking rest',
      {
        blocks: [
          {
            repeat: 4,
            steps: [run(500, { pace: around(288) }), run(500, { pace: around(360) })],
          },
          { repeat: 1, steps: [walk(90)] },
        ],
      },
    ],
    [
      'strides mentioned in the warm-up',
      '2km warm up at a conversational pace, with 4 x 20s strides\n3km at 12kph',
      {
        warmup: run(2000, { easy: true }),
        blocks: [{ repeat: 1, steps: [run(3000, { pace: around(300) })] }],
      },
    ],
    [
      'strides as reps in the warm-up',
      '2km warm up at a conversational pace\n4 reps of:\n• 20s strides, 40s walking rest',
      {
        warmup: run(2000, { easy: true }),
        blocks: [{ repeat: 4, steps: [{ kind: 'run', seconds: 20 }, walk(40)] }],
      },
    ],
    [
      'minutes',
      '10 mins easy run\n5 min at 12kph, 1 minute jog',
      steps(
        { kind: 'run', seconds: 600, easy: true },
        { kind: 'run', seconds: 300, pace: around(300) },
        { kind: 'run', seconds: 60, easy: true },
      ),
    ],
    [
      'a cool-down with advice about the time after it',
      "2km at 12kph\n400m cool down at a conversational pace, or slower! Since you've worked at a particularly high intensity today with a semi short cool down, walk for 5-10 minutes to end the workout.",
      { ...steps(run(2000, { pace: around(300) })), cooldown: run(400, { easy: true }) },
    ],
    [
      'strides with a pace in the warm-up',
      "2km warm up at a conversational pace (no faster than 6:20/km), add 4 x 20s fast 'strides' aiming for around 5:10/km as part of your warm up.\n3km at 12kph",
      {
        warmup: run(2000, { easy: true, ceiling: 380 }),
        ...steps(run(3000, { pace: around(300) })),
      },
    ],
    [
      'a repeat within a repeat',
      [
        'Repeat the following 2x:',
        '----------',
        '4 reps of:',
        '• 300m at 4:50/km (4:40-5:00/km), 60s walking rest',
        '',
        '90s walking rest',
        '----------',
        '1km at 12kph',
      ].join('\n'),
      {
        blocks: [
          { repeat: 4, steps: [run(300, { pace: { fast: 280, slow: 300 } }), walk(60)] },
          { repeat: 1, steps: [walk(90)] },
          { repeat: 4, steps: [run(300, { pace: { fast: 280, slow: 300 } }), walk(60)] },
          { repeat: 1, steps: [walk(90)] },
          { repeat: 1, steps: [run(1000, { pace: around(300) })] },
        ],
      },
    ],
    [
      'a race by its name',
      'Half Marathon race at 5:40-6:00/km',
      steps(run(21_097.5, { pace: { fast: 340, slow: 360 } })),
    ],
    ['a marathon', 'Marathon race at 6:00/km', steps(run(42_195, { pace: around(360) }))],
    [
      'recovery runs and jogs',
      '5km recovery run at a conversational pace\n1km at 12kph, 90s recovery jog, 90s recovery',
      steps(
        run(5000, { easy: true }),
        run(1000, { pace: around(300) }),
        { kind: 'run', seconds: 90, easy: true },
        walk(90),
      ),
    ],
    [
      'rests written another way',
      '1km at 12kph, 1:30 walking rest\n1km at 12kph, 90-second walking rest',
      steps(run(1000, { pace: around(300) }), walk(90), run(1000, { pace: around(300) }), walk(90)),
    ],
    [
      'miles',
      '5mi easy run at a conversational pace (no faster than 10:00/mi)\n0.5mi at 7.5mph (7.3-7.7mph)\n1 mile at 8:00/mi',
      steps(
        run(5 * mile, { easy: true, ceiling: 600 / 1.609344 }),
        run(0.5 * mile, {
          pace: { fast: kph(7.7 * 1.609344), slow: kph(7.3 * 1.609344) },
        }),
        run(mile, { pace: around(480 / 1.609344) }),
      ),
    ],
    [
      'tips and Windows line ends',
      'Take it easy today.\r\n8km at a conversational pace\r\n----------\r\nEnjoy it!',
      steps(run(8000, { easy: true })),
    ],
  ])('understands %s', (_, text, expected) => {
    const found = workoutText(text);
    // Paces are seconds from a division, so they are compared to a hundredth
    const rounded = (v: unknown): unknown =>
      JSON.parse(JSON.stringify(v), (_key, x: unknown) =>
        typeof x === 'number' ? Math.round(x * 100) / 100 : x,
      );
    expect(found).toBeDefined();
    expect(rounded(found)).toEqual(rounded(expected));
  });

  it.each([
    ['nothing', ''],
    ['only spaces', ' \n '],
    ['only a tip', 'Enjoy your day off'],
    ['a warm-up alone', '2km warm up at a conversational pace'],
    ['a line with a distance it does not know', '8km at a conversational pace\nThen sprint 100m'],
    ['a line with a pace it does not know', '8km at a conversational pace\nFinish near 5:00/km'],
    ['a distance with unknown words', '5km float over the hills'],
    ['a time with unknown words', '2km at 12kph\n10 min of whatever you like'],
    ['another kind of repeat', '3 sets of:\n• 400m at 12kph, 60s walking rest'],
    ['a repeat without its count of reps', '6x:\n400m at 12kph'],
    ['a repeat in other words', 'Repeat 3 times:\n400m at 12kph'],
    ['a list without a repeat', 'Main part:\n• 400m at 12kph'],
    ['a rest the other way round', '400m at 12kph, rest 90s'],
    ['a rest in brackets', '400m at 12kph (60s walking rest)'],
    ['a rest in the same breath', '400m at 12kph with 90s walking rest'],
    ['strides on a line of their own', '5km easy run\n6 x 20s strides, 40s walking rest'],
    ['a timed part in words', '5km easy run\nRun hard for 10 mins'],
    ['strides after an easy run', '5km easy run, finishing with 6 x 100m strides'],
    ['a pace in a remark', '10km at a conversational pace, picking up to 5:00/km at the end'],
    ['a pace in words', '3km run at marathon pace'],
    ['a second distance in a line', '5km at 12kph, 3km of hills'],
    ['a step hidden in a remark', '5km at 12kph, or if you like 4km at 13kph'],
    ['strides over a distance in the warm-up', '2km warm up at 10kph, with 4 x 100m strides'],
    ['two paces after each other', '5km at 5:10/km to 5:00/km'],
    ['a repeated part without its end', 'Repeat the following 4x:\n----------\n500m at 12kph'],
    ['a repeated part without lines', 'Repeat the following 4x:\n500m at 12kph'],
    ['reps without any', '4 reps of:\n5km at 12kph'],
    ['no or too many reps', '0 reps of:\n• 400m at 12kph'],
    ['far too many reps', '5000 reps of:\n• 400m at 12kph'],
    [
      'too many steps in repeats within a repeat',
      `Repeat the following 101x:\n-----\n2 reps of:\n• 1km at 12kph\n60s rest\n-----`,
    ],
    ['a distance in the advice after a cool-down', '1km cool down at 9kph, then walk 500m home'],
    ['a time in the advice after a run', '5km easy run, walk for 5-10 minutes to end the workout'],
    ['more steps than a workout has', '1km at 12kph\n'.repeat(201)],
    ['a pace nobody runs', '5km at 0kph'],
    ['a distance nobody runs', '900km at 10kph'],
    ['steps after the cool-down', '1km cool down at a conversational pace\n5km at 12kph'],
    ['a warm-up in the middle', '5km at 12kph\n1km warm up at a conversational pace'],
    ['German', '8 km lockerer Lauf in einem Tempo, bei dem du reden kannst\n6x 400m bei 12,9 km/h'],
  ])('does not understand %s', (_, text) => {
    expect(workoutText(text)).toBeUndefined();
  });

  it('answers at once for a huge line', () => {
    const start = performance.now();
    for (const text of ['1'.repeat(100_000), '5km at 12kph, '.repeat(7_000), '('.repeat(100_000)]) {
      expect(workoutText(text)).toBeUndefined();
    }
    expect(performance.now() - start).toBeLessThan(500);
  });
});
