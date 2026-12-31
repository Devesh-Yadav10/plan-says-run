import { pluralIn } from '../../plural.js';
import type { Text } from '../../text.js';

const plural = pluralIn('de');

export const OPEN_GYM: Text['openGym'] = {
  title: 'Krafttraining in openGym',
  intro:
    'Füge diese Einheiten nacheinander hinzu. Tippe in openGym auf „Zu meinen Routinen hinzufügen“ und komm dann hierher zurück.',
  inBrowser:
    'Um diese Einheiten zu openGym hinzuzufügen, öffne diese Seite in der App Plan Says Run auf deinem Telefon.',
  none: 'Dein Plan hat keine Krafttage mehr.',
  exercises: (n) => plural(n, { one: `${n} Übung`, other: `${n} Übungen` }),
  mark: { sent: 'Gesendet', changed: 'Geändert' },
  changedNote:
    'Eine Einheit mit „Geändert“ ist nicht mehr die, die du gesendet hast. Lösche zuerst die alte in openGym und füge dann die neue hinzu.',
  again: {
    title: (name) => `${name} noch einmal senden?`,
    body: 'Damit hast du die Einheit doppelt in openGym. Sende sie nur noch einmal, wenn sie dort fehlt.',
    confirm: 'Noch einmal senden',
  },
  changed: {
    title: (name) => `${name} hat sich geändert`,
    body: 'Lösche zuerst die alte Einheit in openGym und füge dann die neue hinzu. Sonst hast du dort beide.',
    confirm: 'Neue Einheit senden',
  },
  changedSince: 'Diese Einheit hat sich geändert, seit du sie an openGym gesendet hast.',
  notInstalled: 'openGym ist auf diesem Telefon nicht installiert.',
  failed: 'openGym konnte nicht geöffnet werden. Versuche es noch einmal.',
  install: { iPhone: 'Im App Store laden', android: 'Von opengym.ch laden' },
  later: 'Später',
  experience: {
    title: 'Erfahrung mit Krafttraining',
    note: 'Damit ändern sich Übungen, Sätze und Wiederholungen. Dein Plan selbst bleibt gleich.',
  },
  toChecklist: {
    row: 'Zurück zur Checkliste',
    title: 'Zurück zur Checkliste?',
    body: 'Dein Plan selbst bleibt gleich. Die Einheiten bleiben in openGym.',
    confirm: 'Checkliste nutzen',
  },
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
};
