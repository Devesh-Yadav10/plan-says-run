import type { Text } from '../../text.js';

const NEXT: Text['live']['next'] = {
  run: 'Utána: futás',
  walk: 'Utána: séta',
  recover: 'Utána: pihenő',
  warmup: 'Utána: bemelegítés',
  cooldown: 'Utána: levezetés',
};

const SOON: Text['live']['soon'] = {
  run: 'Jön: futás',
  walk: 'Jön: séta',
  recover: 'Jön: pihenő',
  warmup: 'Jön: bemelegítés',
  cooldown: 'Jön: levezetés',
};

// The page of a treadmill run on the watch, iPhone only. The watch app says the same words: Localizable.xcstrings
export const LIVE: Text['live'] = {
  paused: 'Szünet',
  extra: 'A terv után',
  planDone: 'Kész a terv',
  rep: (n, of) => `${n}/${of}. ismétlés`,
  // unit: "km/h", under the speed. during: how long the next step lasts, "800 m" or "2:00"
  limit: (unit) => `${unit} legfeljebb`,
  now: (unit) => `${unit} most`,
  during: (unit, goal) => `${unit}, ${goal}`,
  backTo: (speed) => `Vissza: ${speed}`,
  // The value is drawn much larger than the words
  left: (value) => ['még ', { mark: 'strong', text: value }],
  more: (value) => [{ mark: 'strong', text: `+ ${value}` }],
  soFar: (value) => ['eddig ', { mark: 'strong', text: value }],
  next: NEXT,
  // Before the seconds until then
  soon: SOON,
  // For a screen reader, on the bar of the whole workout
  workoutDone: (percent) => `Az edzés ${percent}%-a kész`,
  // For a screen reader, on the buttons − and +
  slower: 'Lassabban',
  faster: 'Gyorsabban',
  pause: 'Szünet',
  resume: 'Folytatás',
  nextStep: 'Következő lépés',
  lost: ['Nincs kapcsolat az óráddal.', 'A futásodat továbbra is rögzíti.'],
  finish: 'Az órádon fejezd be, vagy ott fuss tovább.',
  // The row on Today that opens the page again
  row: { title: 'Futópados futás folyamatban', sub: 'Sebesség, távolság és gombok' },
  // When the app isn't open
  notification: {
    title: 'Elindult a futópados futásod',
    body: 'Koppints rá, és látod a sebességet meg azt, mennyi van még hátra.',
  },
};
