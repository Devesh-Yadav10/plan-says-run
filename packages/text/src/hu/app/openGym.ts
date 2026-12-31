import type { Text } from '../../text.js';

export const OPEN_GYM: Text['openGym'] = {
  title: 'Erősítés az openGymben',
  intro:
    'Küldd át egymás után ezeket az edzéseket. Az openGymben koppints a „Hozzáadás az edzésterveimhez” gombra, majd gyere vissza ide.',
  inBrowser:
    'Az edzéseket a telefonodról tudod átküldeni az openGymbe. Nyisd meg ott ezt az oldalt a Plan Says Run appban.',
  none: 'A tervedben nincs több erősítőnap.',
  exercises: (n) => `${n} gyakorlat`,
  mark: { sent: 'Elküldve', changed: 'Megváltozott' },
  changedNote:
    'A „Megváltozott” jelű edzés már más, mint amit elküldtél. Előbb töröld a régit az openGymben, aztán küldd át az újat.',
  again: {
    title: (name) => `Újra elküldöd ezt: ${name}?`,
    body: 'Így kétszer lesz meg az openGymben. Csak akkor küldd el újra, ha ott nem találod.',
    confirm: 'Küldés újra',
  },
  changed: {
    title: (name) => `Ez megváltozott: ${name}`,
    body: 'Előbb töröld a régit az openGymben, aztán küldd át az újat. Különben mindkettő ott lesz.',
    confirm: 'Az új elküldése',
  },
  changedSince: 'Ez az edzés megváltozott, mióta átküldted az openGymbe.',
  notInstalled: 'Az openGym nincs telepítve erre a telefonra.',
  failed: 'Az openGymet nem sikerült megnyitni. Próbáld újra.',
  install: { iPhone: 'Letöltés az App Store-ból', android: 'Letöltés innen: opengym.ch' },
  later: 'Később',
  experience: {
    title: 'Tapasztalat az erősítésben',
    note: 'Ettől a gyakorlatok, a sorozatok és az ismétlések változnak, maga a terved nem.',
  },
  toChecklist: {
    row: 'Vissza a listára',
    title: 'Visszaváltasz a listára?',
    body: 'Maga a terved nem változik. Az edzések megmaradnak az openGymben.',
    confirm: 'Váltás a listára',
  },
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
};
