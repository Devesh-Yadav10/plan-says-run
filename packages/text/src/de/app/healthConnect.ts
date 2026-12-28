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
    notRead: 'Die Route eines Laufs liest sie nie, und sie schreibt nichts in Health Connect.',
    kept: 'Was sie liest, bleibt auf diesem Telefon und in seinem verschlüsselten Backup. Nur wenn du deinen eigenen Server verbindest, kommt es auch dorthin.',
    never: 'Es wird nie für Werbung benutzt und nie verkauft.',
    link: 'Die ganze Datenschutzseite lesen',
  },
});
