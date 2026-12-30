import { textFor } from '../../text.js';

const { live } = textFor('de');

it('says where the run stands', () => {
  expect([live.rep(3, 6), live.paused, live.extra, live.planDone]).toEqual([
    'Wdh. 3 von 6',
    'Pausiert',
    'Nach dem Plan',
    'Plan geschafft',
  ]);
  expect([live.limit('km/h'), live.now('km/h'), live.during('km/h', '2:00')]).toEqual([
    'km/h höchstens',
    'km/h jetzt',
    'km/h für 2:00',
  ]);
  expect(live.backTo('12,1')).toBe('Zurück auf 12,1');
  expect([live.left('420 m'), live.more('0.4 km'), live.soFar('3:05')]).toEqual([
    ['noch ', { mark: 'strong', text: '420 m' }],
    [{ mark: 'strong', text: '+ 0.4 km' }],
    ['bisher ', { mark: 'strong', text: '3:05' }],
  ]);
});

it('says what comes next', () => {
  expect(live.next).toEqual({
    run: 'Danach: Laufen',
    walk: 'Danach: Gehen',
    recover: 'Danach: Trabpause',
    warmup: 'Danach: Einlaufen',
    cooldown: 'Danach: Auslaufen',
  });
  expect(live.soon).toEqual({
    run: 'Laufen in',
    walk: 'Gehen in',
    recover: 'Trabpause in',
    warmup: 'Einlaufen in',
    cooldown: 'Auslaufen in',
  });
});

it('names the buttons, the row and the notification', () => {
  expect([live.slower, live.faster, live.pause, live.resume, live.nextStep]).toEqual([
    'Langsamer',
    'Schneller',
    'Pause',
    'Weiter',
    'Nächster Schritt',
  ]);
  expect([...live.lost, live.finish]).toEqual([
    'Keine Verbindung zu deiner Watch.',
    'Sie zeichnet deinen Lauf weiter auf.',
    'Beende den Lauf auf deiner Watch oder lauf dort weiter.',
  ]);
  expect(live.row).toEqual({
    title: 'Dein Laufbandlauf läuft',
    sub: 'Geschwindigkeit, Distanz und Steuerung',
  });
  expect(live.notification).toEqual({
    title: 'Dein Laufbandlauf hat begonnen',
    body: 'Tippe hier, um deine Geschwindigkeit zu sehen und was noch vor dir liegt.',
  });
});

it('says how much of the workout is done', () => {
  expect(live.workoutDone(36)).toBe('36 % der Einheit geschafft');
});
