import type { Text } from '../../text.js';

const NEXT: Text['live']['next'] = {
  run: 'Danach: Laufen',
  walk: 'Danach: Gehen',
  recover: 'Danach: Trabpause',
  warmup: 'Danach: Einlaufen',
  cooldown: 'Danach: Auslaufen',
};

const SOON: Text['live']['soon'] = {
  run: 'Laufen in',
  walk: 'Gehen in',
  recover: 'Trabpause in',
  warmup: 'Einlaufen in',
  cooldown: 'Auslaufen in',
};

// The page of a treadmill run on the watch, iPhone only. The watch app says the same words: Localizable.xcstrings
export const LIVE: Text['live'] = {
  paused: 'Pausiert',
  extra: 'Nach dem Plan',
  planDone: 'Plan geschafft',
  rep: (n, of) => `Wdh. ${n} von ${of}`,
  // unit: "km/h", under the speed. during: how long the next step lasts, "800 m" or "2:00"
  limit: (unit) => `${unit} höchstens`,
  now: (unit) => `${unit} jetzt`,
  during: (unit, goal) => `${unit} für ${goal}`,
  backTo: (speed) => `Zurück auf ${speed}`,
  // The value is drawn much larger than the words
  left: (value) => ['noch ', { mark: 'strong', text: value }],
  more: (value) => [{ mark: 'strong', text: `+ ${value}` }],
  soFar: (value) => ['bisher ', { mark: 'strong', text: value }],
  next: NEXT,
  // Before the seconds until then
  soon: SOON,
  // For a screen reader, on the bar of the whole workout
  workoutDone: (percent) => `${percent} % der Einheit geschafft`,
  // For a screen reader, on the buttons − and +
  slower: 'Langsamer',
  faster: 'Schneller',
  pause: 'Pause',
  resume: 'Weiter',
  nextStep: 'Nächster Schritt',
  lost: ['Keine Verbindung zu deiner Watch.', 'Sie zeichnet deinen Lauf weiter auf.'],
  finish: 'Beende den Lauf auf deiner Watch oder lauf dort weiter.',
  // The row on Today that opens the page again
  row: { title: 'Dein Laufbandlauf läuft', sub: 'Geschwindigkeit, Distanz und Steuerung' },
  // When the app isn't open
  notification: {
    title: 'Dein Laufbandlauf hat begonnen',
    body: 'Tippe hier, um deine Geschwindigkeit zu sehen und was noch vor dir liegt.',
  },
};
