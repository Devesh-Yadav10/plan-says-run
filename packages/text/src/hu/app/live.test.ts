import { textFor } from '../../text.js';

const { live } = textFor('hu');

it('says where the run stands', () => {
  expect([live.rep(3, 6), live.paused, live.extra, live.planDone]).toEqual([
    '3/6. ismétlés',
    'Szünet',
    'A terv után',
    'Kész a terv',
  ]);
  expect([live.limit('km/h'), live.now('km/h'), live.during('km/h', '2:00')]).toEqual([
    'km/h legfeljebb',
    'km/h most',
    'km/h, 2:00',
  ]);
  expect(live.backTo('12,1')).toBe('Vissza: 12,1');
  expect([live.left('420 m'), live.more('0.4 km'), live.soFar('3:05')]).toEqual([
    ['még ', { mark: 'strong', text: '420 m' }],
    [{ mark: 'strong', text: '+ 0.4 km' }],
    ['eddig ', { mark: 'strong', text: '3:05' }],
  ]);
});

it('says what comes next', () => {
  expect(live.next).toEqual({
    run: 'Utána: futás',
    walk: 'Utána: séta',
    recover: 'Utána: pihenő',
    warmup: 'Utána: bemelegítés',
    cooldown: 'Utána: levezetés',
  });
  expect(live.soon).toEqual({
    run: 'Jön: futás',
    walk: 'Jön: séta',
    recover: 'Jön: pihenő',
    warmup: 'Jön: bemelegítés',
    cooldown: 'Jön: levezetés',
  });
});

it('names the buttons, the row and the notification', () => {
  expect([live.slower, live.faster, live.pause, live.resume, live.nextStep]).toEqual([
    'Lassabban',
    'Gyorsabban',
    'Szünet',
    'Folytatás',
    'Következő lépés',
  ]);
  expect([...live.lost, live.finish]).toEqual([
    'Nincs kapcsolat az óráddal.',
    'A futásodat továbbra is rögzíti.',
    'Az órádon fejezd be, vagy ott fuss tovább.',
  ]);
  expect(live.row).toEqual({
    title: 'Futópados futás folyamatban',
    sub: 'Sebesség, távolság és gombok',
  });
  expect(live.notification).toEqual({
    title: 'Elindult a futópados futásod',
    body: 'Koppints rá, és látod a sebességet meg azt, mennyi van még hátra.',
  });
});

it('says how much of the workout is done', () => {
  expect(live.workoutDone(36)).toBe('Az edzés 36%-a kész');
});
