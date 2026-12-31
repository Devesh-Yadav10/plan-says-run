import { textFor } from './text.js';
import { workoutName } from './workoutNames.js';

it('names every workout for openGym', () => {
  const ids = [
    'legs',
    'legsB',
    'legsLight',
    'full',
    'fullLight',
    'upper',
    'upperB',
    'core',
    'shortCore',
    'raceWeek',
  ] as const;
  expect(ids.map(workoutName)).toEqual([
    'PSR Legs',
    'PSR Legs B',
    'PSR Legs Light',
    'PSR Full Body',
    'PSR Full Body Light',
    'PSR Upper',
    'PSR Upper B',
    'PSR Core',
    'PSR Short Core',
    'PSR Race Week',
  ]);
});

it('an exercise of a workout reads as one of the checklist', () => {
  const squat = { openGymId: '0043', sets: 4, reps: 5, restS: 180 } as const;
  const plank = { openGymId: '0715', sets: 3, seconds: 40, restS: 45, perSide: true } as const;
  const lines = (['en', 'hu', 'de'] as const).map((language) => {
    const { strengthItem } = textFor(language).plan.session;
    return [strengthItem(squat), strengthItem(plank)];
  });
  expect(lines).toMatchInlineSnapshot(`
    [
      [
        "Back squat 4 × 5",
        "Side plank 3 × 40 s each side",
      ],
      [
        "Guggolás rúddal 4 × 5",
        "Oldalsó plank 3 × 40 mp oldalanként",
      ],
      [
        "Kniebeuge mit Langhantel 4 × 5",
        "Seitstütz 3 × 40 s pro Seite",
      ],
    ]
  `);
});
