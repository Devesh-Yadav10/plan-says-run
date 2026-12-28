import type { HealthConnectPart } from '../../codes.js';
import type { Format } from '../../format.js';
import { pluralIn } from '../../plural.js';
import type { Text } from '../../text.js';

const plural = pluralIn('de');

// As Android names them where they are allowed
const PARTS: Record<HealthConnectPart, string> = {
  distance: 'Strecke',
  heartRate: 'Herzfrequenz',
  speed: 'Geschwindigkeit',
  elevation: 'bewältigte Steigung',
};

// Health Connect, where Android keeps what running and watch apps save
export const healthConnectText = (f: Format): Text['healthConnect'] => ({
  row: {
    on: 'Ein',
    off: 'Aus',
    missing: 'Nicht alles ist erlaubt',
    noAnswer: 'Hat nicht geantwortet',
  },
  unavailable: 'Auf diesem Telefon nicht verfügbar',
  install: {
    title: 'Health Connect installieren',
    sub: 'Das ist eine App von Google im Play Store. Komm hierher zurück, wenn du sie hast.',
  },
  update: {
    title: 'Health Connect aktualisieren',
    sub: 'Plan Says Run braucht eine neuere Version. Du findest sie im Play Store.',
  },
  offer: {
    title: 'Beendete Läufe holen',
    sub: 'Aus deiner Lauf-App oder der App deiner Uhr',
  },
  connecting: 'Wird verbunden…',
  refused:
    'Du hast deine Läufe nicht freigegeben. Versuche es noch einmal. Wenn Android nicht mehr fragt, öffne zuerst Health Connect und erlaube Plan Says Run dort „Sport“.',
  failed:
    'Mit Health Connect hat etwas nicht geklappt. Versuche es gleich noch einmal. Wenn es weiter nicht klappt, schließe Plan Says Run und öffne es wieder.',
  open: 'Health Connect öffnen',
  noAnswer: {
    title: 'Health Connect hat nicht geantwortet',
    sub: 'Plan Says Run versucht es erneut, wenn du die App das nächste Mal öffnest.',
  },
  since: (day) => `Läufe seit dem ${f.date(day, 'shortYear')}`,
  missing: (parts) =>
    `Nicht erlaubt: ${parts.map((part) => PARTS[part]).join(', ')}. Tippe hier, um das in Health Connect zu erlauben.`,
  waiting: (runs) =>
    plural(runs, {
      one: `Bei ${runs} Lauf fehlt noch die Distanz`,
      other: `Bei ${runs} Läufen fehlt noch die Distanz`,
    }),
  note: 'Neue Läufe kommen dazu, wenn du Plan Says Run öffnest, und ihre geplante Einheit wird als erledigt eingetragen. Dafür muss deine Lauf-App oder die App deiner Uhr sie mit Health Connect teilen. Das schaltest du in der jeweiligen App ein. Ein Lauf, der auch über intervals.icu kommt, zählt nur einmal. Das ist experimentell.',
  notice: {
    looks:
      'An Tagen mit einem harten Lauf sucht Plan Says Run auch in Health Connect, während die App geschlossen ist, ein paarmal am Tag. Das geschieht auf deinem Telefon, und dabei wird nichts verschickt.',
    allow: {
      title: 'Sucht nur, wenn du die App öffnest',
      sub: 'Tippe hier, damit Plan Says Run an Tagen mit einem harten Lauf ein paarmal am Tag auch in Health Connect sucht, während die App geschlossen ist. Dann kann sie dir sagen, wann dein Lauf da ist.',
    },
    refused: {
      title: 'Sucht nur, wenn du die App öffnest',
      sub: 'Für eine Benachrichtigung nach einem Lauf tippe hier, um Health Connect zu öffnen, und erlaube Plan Says Run dort „Im Hintergrund auf Daten zugreifen“.',
    },
    unavailable: {
      title: 'Sucht nur, wenn du die App öffnest',
      sub: 'Health Connect lässt Plan Says Run auf diesem Telefon nicht suchen, während die App geschlossen ist.',
    },
  },
  past: {
    offer: (since) => ({
      title: 'Frühere Läufe hinzufügen',
      sub: `Läufe aus der Zeit vor dem ${f.date(since, 'shortYear')}. Bei Läufen, die mehr als 30 Tage älter sind, fragt dich Android vielleicht als Nächstes.`,
    }),
    reading: 'Frühere Läufe werden hinzugefügt…',
    looking: 'Läufe werden gesucht…',
    progress: (read, total, oldest) =>
      `${read} von ${total} gelesen${oldest === undefined ? '' : `, zurück bis zum ${f.date(oldest, 'shortYear')}`}.`,
    failed: {
      title: 'Nicht alle früheren Läufe ließen sich hinzufügen',
      sub: 'Tippe hier, um es erneut zu versuchen. Plan Says Run macht auch von selbst weiter, wenn du die App später öffnest.',
    },
    done: (read) =>
      read === 0
        ? 'Keine neuen früheren Läufe gefunden'
        : plural(read, {
            one: `${read} früherer Lauf gelesen`,
            other: `${read} frühere Läufe gelesen`,
          }),
    lookAgain: 'Tippe hier, um noch einmal zu suchen.',
    onlyRecent:
      'Läufe, die mehr als 30 Tage vor dem Verbinden liegen, sind nicht erlaubt. Tippe hier, um es erneut zu versuchen. Wenn Android nicht fragt, öffne zuerst Health Connect und erlaube Plan Says Run dort „Auf frühere Daten zugreifen“.',
    onlyMonth:
      'Auf diesem Telefon gibt Health Connect nur Läufe weiter, die höchstens 30 Tage vor dem Verbinden liegen. Tippe hier, um noch einmal zu suchen.',
  },
  history: {
    ask: 'Plan Says Run liest die Läufe aus der Zeit, bevor du Health Connect verbunden hast, aus jeder App, die sie dort gespeichert hat, und zeigt dir deine Summen und Rekorde. Dein Plan ändert sich dadurch nicht. Was die App liest, bleibt auf diesem Telefon und in seinem verschlüsselten Backup. Nur wenn du deinen eigenen Server verbindest, kommt es auch dorthin. Bei Läufen, die mehr als 30 Tage älter sind, fragt dich Android vielleicht als Nächstes.',
    reading: 'Deine Läufe werden aus Health Connect gelesen',
    failed:
      'Einige frühere Läufe ließen sich nicht lesen. Plan Says Run versucht es von selbst erneut, wenn du die App später öffnest.',
    noneFound:
      'In Health Connect wurden keine früheren Läufe gefunden. Deine Lauf-App oder die App deiner Uhr muss sie zuerst dort teilen.',
  },
  ask: {
    title: 'Läufe aus Health Connect holen',
    reads:
      'Plan Says Run liest dort deine Läufe und anderen Trainings, mit Distanz, Pace, Herzfrequenz und Anstieg. Die Route eines Laufs liest die App nie, und sie schreibt nichts in Health Connect.',
    next: 'Als Nächstes fragt dich Android, was du erlaubst. Für deine Läufe ist „Sport“ nötig. Damit geplante Einheiten als erledigt eingetragen werden, ist auch „Strecke“ nötig. Den Rest kannst du weglassen.',
  },
  disconnect: {
    action: 'Verbindung trennen',
    title: 'Verbindung zu Health Connect trennen?',
    note: 'Von dort kommen dann keine neuen Läufe mehr. Läufe, die schon hier sind, bleiben. Wenn du es später wieder verbindest, kommen die Läufe ab diesem Tag dazu.',
  },
  welcome: {
    offer:
      'Beendete Läufe können aus Health Connect zurückkommen, und ihre Einheit wird als erledigt eingetragen. Das ist experimentell.',
    connect: 'Health Connect verbinden',
    connectSpoken: 'Health Connect verbinden',
    connected: 'Health Connect ist verbunden. Deine beendeten Läufe kommen von dort zurück.',
    refused:
      'Du hast deine Läufe nicht freigegeben. Das kannst du später in den Einstellungen nachholen.',
  },
  // Android's own permission screens link to this page. health_privacy.xml of the Android app has a copy
  privacy: {
    title: 'Deine Daten aus Health Connect',
    read: 'Plan Says Run liest deine Läufe und anderen Trainings aus Health Connect, mit Distanz, Geschwindigkeit, Herzfrequenz und Anstieg. Damit hakt die App deine geplanten Läufe ab und zeigt dir dein Training.',
    optional:
      'Nur wenn du es möchtest, liest sie auch deine früheren Läufe und sucht nach neuen, während sie geschlossen ist.',
    notRead: 'Die Route eines Laufs liest sie nie, und sie schreibt nichts in Health Connect.',
    kept: 'Was sie liest, bleibt auf diesem Telefon und in seinem verschlüsselten Backup. Nur wenn du deinen eigenen Server verbindest, kommt es auch dorthin.',
    never: 'Es wird nie für Werbung benutzt und nie verkauft.',
    link: 'Die ganze Datenschutzseite lesen',
  },
});
