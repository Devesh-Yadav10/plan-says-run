import type { Format } from '../../format.js';
import type { Text } from '../../text.js';

export const openGymText = (f: Format): Text['openGym'] => ({
  title: 'Erősítés',
  intro:
    'Küldd át egymás után ezeket az edzéseket. Az openGymben koppints a „Hozzáadás az edzésterveimhez” gombra, majd gyere vissza ide.',
  inBrowser:
    'Az edzéseket a telefonodról tudod átküldeni az openGymbe. Nyisd meg ott ezt az oldalt a Plan Says Run appban.',
  none: 'A tervedben mától nincs erősítés.',
  add: 'Erősítés hozzáadása',
  settings: 'Az erősítés beállításai',
  newFrom: (date) => `Ezek az edzések ettől a naptól érvényesek: ${f.date(date, 'weekdayShort')}.`,
  exercises: (n) => `${n} gyakorlat`,
  mark: { sent: 'Elküldve', changed: 'Megváltozott' },
  changedNote: (from) =>
    `A „Megváltozott” jelű edzés már más, mint amit elküldtél. ${
      from === undefined
        ? 'Előbb töröld a régit az openGymben, aztán küldd át az újat.'
        : 'A régit addig hagyd meg az openGymben, és csak utána töröld.'
    }`,
  again: {
    title: (name) => `Újra elküldöd ezt: ${name}?`,
    body: () => 'Így kétszer lesz meg az openGymben. Csak akkor küldd el újra, ha ott nem találod.',
    confirm: 'Küldés újra',
  },
  changed: {
    title: (name) => `Ez megváltozott: ${name}`,
    body: (from) =>
      from === undefined
        ? 'Előbb töröld a régit az openGymben, aztán küldd át az újat. Különben mindkettő ott lesz.'
        : `Az új edzés ettől a naptól érvényes: ${f.date(from, 'weekdayShort')}. A régit addig hagyd meg az openGymben, és csak utána töröld. Addig mindkettő ott lesz.`,
    confirm: 'Az új elküldése',
  },
  changedSince: 'Ez az edzés megváltozott, mióta átküldted az openGymbe.',
  notInstalled: 'Az openGym nincs telepítve erre a telefonra.',
  failed: 'Az openGymet nem sikerült megnyitni. Próbáld újra.',
  install: { iPhone: 'Letöltés az App Store-ból', android: 'Letöltés innen: opengym.ch' },
  later: 'Később',
  offer: {
    what: 'Az openGym ingyenes, nyílt forráskódú app, amely végigvezet az erősítő edzéseken. A gyakorlatokat a Plan Says Run választja ki, te pedig egy koppintással küldöd át az edzéseket.',
    keeps: 'Maga a terved nem változik.',
    use: 'Váltás openGymre',
  },
  open: 'Az openGym megnyitása',
  notAdded: 'Még nem küldted át?',
  oneSetLess: 'Könnyített hét: minden gyakorlatból egy sorozattal kevesebb.',
  row: {
    workouts: (n, toAdd) => (toAdd === 0 ? `${n} edzés` : `${n} edzés, ${toAdd} átküldésre vár`),
    checklist: 'Vezetett edzések a lista helyett',
  },
  note: {
    light: 'Ugyanakkora súllyal, mint a normál edzésben.',
    raceWeek: 'Könnyedén, súlyok nélkül.',
  },
});
