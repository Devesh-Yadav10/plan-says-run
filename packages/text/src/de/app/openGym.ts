import { pluralIn } from '../../plural.js';
import type { Format } from '../../format.js';
import type { Text } from '../../text.js';

const plural = pluralIn('de');

export const openGymText = (f: Format): Text['openGym'] => ({
  title: 'Krafttraining',
  intro:
    'Füge diese Einheiten nacheinander hinzu. Tippe in openGym auf „Zu meinen Routinen hinzufügen“ und komm dann hierher zurück.',
  inBrowser:
    'Um diese Einheiten zu openGym hinzuzufügen, öffne diese Seite in der App Plan Says Run auf deinem Telefon.',
  none: 'In deinem Plan ist ab heute kein Krafttraining.',
  add: 'Krafttraining hinzufügen',
  settings: 'Einstellungen fürs Krafttraining',
  newFrom: (date) => `Ab ${f.date(date, 'weekdayShort')} gelten diese Einheiten.`,
  exercises: (n) => plural(n, { one: `${n} Übung`, other: `${n} Übungen` }),
  mark: { sent: 'Gesendet', changed: 'Geändert' },
  changedNote: (from) =>
    `Eine Einheit mit „Geändert“ ist nicht mehr die, die du gesendet hast. ${
      from === undefined
        ? 'Lösche zuerst die alte in openGym und füge dann die neue hinzu.'
        : 'Behalte die alte bis dahin in openGym und lösche sie danach.'
    }`,
  again: {
    title: (name) => `${name} noch einmal senden?`,
    body: () =>
      'Damit hast du die Einheit doppelt in openGym. Sende sie nur noch einmal, wenn sie dort fehlt.',
    confirm: 'Noch einmal senden',
  },
  changed: {
    title: (name) => `${name} hat sich geändert`,
    body: (from) =>
      from === undefined
        ? 'Lösche zuerst die alte Einheit in openGym und füge dann die neue hinzu. Sonst hast du dort beide.'
        : `Ab ${f.date(from, 'weekdayShort')} brauchst du die alte Einheit nicht mehr. Lösche sie dann in openGym. Bis dahin hast du dort beide.`,
    confirm: 'Neue Einheit senden',
  },
  changedSince: 'Diese Einheit hat sich geändert, seit du sie an openGym gesendet hast.',
  notInstalled: 'openGym ist auf diesem Telefon nicht installiert.',
  failed: 'openGym konnte nicht geöffnet werden. Versuche es noch einmal.',
  install: { iPhone: 'Im App Store laden', android: 'Von opengym.ch laden' },
  later: 'Später',
  offer: {
    what: 'openGym ist eine kostenlose Open-Source-App, die dich durch dein Krafttraining führt. Plan Says Run wählt die Übungen aus, und du fügst jede Einheit mit einem Fingertipp zu openGym hinzu.',
    keeps: 'Dein Plan selbst bleibt gleich.',
    use: 'openGym nutzen',
  },
  open: 'openGym öffnen',
  notAdded: 'Noch nicht hinzugefügt?',
  oneSetLess: 'Entlastungswoche: von jeder Übung ein Satz weniger.',
  row: {
    workouts: (n, toAdd) => {
      const workouts = plural(n, { one: `${n} Einheit`, other: `${n} Einheiten` });
      return toAdd === 0 ? workouts : `${workouts}, ${toAdd} noch zu senden`;
    },
    checklist: 'Angeleitete Einheiten statt der Checkliste',
  },
  note: {
    light: 'Gleiches Gewicht wie in der normalen Einheit.',
    raceWeek: 'Locker, ohne Gewichte.',
  },
});
