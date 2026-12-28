import type { Format } from '../../format.js';
import { pluralIn } from '../../plural.js';
import type { Text } from '../../text.js';

const plural = pluralIn('de');
const AGAIN = 'Plan Says Run versucht es erneut, wenn du die App das nächste Mal öffnest.';

export const garminText = (f: Format): Text['garmin'] => ({
  row: {
    on: 'Ein',
    off: 'Aus',
    notUpdated: 'Wird nicht aktualisiert',
    notOnWatch: 'Läufe kommen nicht auf deiner Uhr an',
    notSaved: 'Auswahl ließ sich nicht speichern',
    notRemoved: 'Läufe ließen sich nicht entfernen',
  },
  service: 'intervals.icu',
  connecting: 'Wird verbunden…',
  steps: {
    link: {
      title: '1. Uhr bei intervals.icu verknüpfen',
      sub: 'Leg dort ein kostenloses Konto an. Setz unter „Settings“, „Connections“ bei Garmin, COROS oder Suunto den Haken bei „Upload planned workouts“ und erlaube den Zugriff.',
    },
    connect: {
      title: '2. intervals.icu verbinden',
      sub: 'Melde dich dort an und erlaube Plan Says Run, deine geplanten Läufe zu senden und deine beendeten zu lesen.',
    },
  },
  offer:
    'Deine geplanten Läufe gehen an intervals.icu, eine kostenlose Trainingsseite, die sie an Garmin, COROS oder Suunto weitergibt. Wenn dort noch keine Schwellenpace fürs Laufen steht, trägt Plan Says Run die aus deinem Plan ein. Wenn du es erlaubst, kommen deine beendeten Läufe von dort zurück, und ihre geplante Einheit wird als erledigt eingetragen. Dieser Teil und Suunto sind experimentell.',
  note: 'Deine geplanten Läufe gehen an intervals.icu, das sie an Garmin, COROS oder Suunto weitergibt. Sie werden aktualisiert, während Plan Says Run geöffnet ist. Garmin bekommt die Läufe der nächsten 7 Tage, heute eingeschlossen. Neue können ein paar Minuten brauchen. Suunto ist experimentell.',
  connectedAs: (name) => `Verbunden als ${name}`,
  connected: 'Verbunden',
  problem: {
    noCalendar:
      'Plan Says Run braucht deinen Kalender in intervals.icu, um deine Läufe zu senden. Verbinde es noch einmal und erlaube den Zugriff.',
    noSignIn: 'Die Anmeldung wurde nicht abgeschlossen. Versuche es noch einmal.',
    notSaved:
      'Die Verbindung ließ sich auf diesem Telefon nicht speichern. Versuche es noch einmal.',
    offline:
      'intervals.icu ist nicht erreichbar. Prüfe deine Internetverbindung und versuche es noch einmal.',
  },
  updating: 'Wird aktualisiert…',
  upToDate: 'Aktuell',
  sent: (runs) =>
    runs === 0
      ? 'Keine Läufe in den nächsten 14 Tagen'
      : plural(runs, { one: `${runs} Lauf gesendet`, other: `${runs} Läufe gesendet` }),
  checking: 'Es wird geprüft, ob sie auf deiner Uhr ankommen…',
  unknown: 'Plan Says Run kann nicht prüfen, ob sie auf deiner Uhr ankommen.',
  offline: { title: 'intervals.icu ist nicht erreichbar', sub: AGAIN },
  failed: { title: 'Läufe ließen sich nicht aktualisieren', sub: AGAIN },
  ended: {
    title: 'Zugriff beendet',
    sub: 'Deine Läufe werden nicht aktualisiert. Verbinde intervals.icu noch einmal, damit es weitergeht.',
  },
  unreadable: {
    title: 'Wird nicht aktualisiert',
    sub: 'Einige deiner gespeicherten Trainingsdaten ließen sich nicht lesen. Schließe Plan Says Run und öffne es wieder, oder starte einen neuen Plan.',
  },
  noWatch: {
    title: 'Keine Uhr verbunden',
    sub: 'Setz in intervals.icu unter „Settings“, „Connections“ bei Garmin, COROS oder Suunto den Haken bei „Upload planned workouts“ und erlaube den Zugriff.',
  },
  uploadOff: {
    title: 'Upload ist ausgeschaltet',
    sub: 'Setz in intervals.icu unter „Settings“, „Connections“ bei deiner Uhr den Haken bei „Upload planned workouts“.',
  },
  refused: (runs) => ({
    title: plural(runs, {
      one: `${runs} Lauf kam nicht auf deiner Uhr an`,
      other: `${runs} Läufe kamen nicht auf deiner Uhr an`,
    }),
    sub: 'Garmin, COROS oder Suunto hat das abgelehnt. Die anderen Läufe sind aktuell.',
  }),
  unsent: (runs) => ({
    title: plural(runs, {
      one: `${runs} Lauf ließ sich nicht senden`,
      other: `${runs} Läufe ließen sich nicht senden`,
    }),
    sub: `Die anderen Läufe sind aktuell. ${AGAIN}`,
  }),
  noThreshold: {
    title: 'Keine Schwellenpace',
    sub: 'Ohne eine Schwellenpace fürs Laufen in intervals.icu zeigt deine Uhr die Paces vielleicht nicht an. Du kannst sie dort in den Einstellungen eintragen.',
  },
  openSettings: 'Einstellungen von intervals.icu',
  connectAgain: 'Erneut verbinden',
  disconnect: {
    action: 'Verbindung trennen',
    title: 'Verbindung zu intervals.icu trennen?',
    note: 'Plan Says Run entfernt deine nächsten Läufe aus intervals.icu und damit auch aus Garmin, COROS oder Suunto. Andere Trainings bleiben. Beendete Läufe, die schon hier sind, bleiben auch.',
    ended:
      'Der Zugriff ist beendet, deshalb kann Plan Says Run deine nächsten Läufe nicht aus intervals.icu entfernen. Wenn sie entfernt werden sollen, verbinde es zuerst noch einmal. Wenn du die Verbindung jetzt trennst, kannst du sie dort selbst löschen.',
    anyway: 'Trotzdem trennen',
  },
  removal: {
    pending: 'Deine Läufe werden aus intervals.icu entfernt…',
    left: 'Läufe der nächsten 14 Tage sind vielleicht noch in intervals.icu. Du kannst sie dort löschen.',
    notKept:
      'Deine Auswahl ließ sich nicht speichern. Vielleicht ist intervals.icu wieder verbunden, wenn du Plan Says Run das nächste Mal öffnest. Trenne die Verbindung dann noch einmal.',
    failed: `Deine Läufe ließen sich nicht aus intervals.icu entfernen. ${AGAIN}`,
  },
  runs: {
    label: 'Beendete Läufe',
    offer: {
      title: 'Beendete Läufe holen',
      sub: 'Melde dich noch einmal bei intervals.icu an und erlaube Plan Says Run, deine Aktivitäten zu lesen.',
    },
    offerNote:
      'Mit deinen beendeten Läufen von Garmin, COROS oder Suunto kann Plan Says Run die geplante Einheit als erledigt eintragen, mit den Paces deiner Wiederholungen. Karte und Route werden nicht gelesen. Das ist experimentell.',
    note: 'Neue Läufe von deiner Uhr kommen dazu, wenn du Plan Says Run öffnest, und ihre geplante Einheit wird als erledigt eingetragen. Das ist experimentell.',
    checking: 'Neue Läufe werden gesucht…',
    on: 'Ein',
    lastChecked: (day, hours, minutes) =>
      `Zuletzt geprüft: ${day === 'today' ? 'heute' : `am ${f.date(day, 'short')}`} um ${f.timeOfDay(hours, minutes)} Uhr`,
    unread: (runs) =>
      plural(runs, {
        one: `${runs} Lauf ließ sich noch nicht lesen. Plan Says Run versucht es erneut.`,
        other: `${runs} Läufe ließen sich noch nicht lesen. Plan Says Run versucht es erneut.`,
      }),
    failed: { title: 'Läufe ließen sich nicht abrufen', sub: AGAIN },
    ended: {
      title: 'Zugriff beendet',
      sub: 'Verbinde intervals.icu noch einmal, damit deine neuen Läufe ankommen.',
    },
    closed: (device, healthConnect) => ({
      title: 'Garmin gibt deine Läufe so nicht mehr weiter',
      sub:
        device === 'iPhone'
          ? 'Schalte in der App Garmin Connect das Speichern in Apple Health ein. Dann holt Plan Says Run deine Läufe von dort.'
          : healthConnect === 'on'
            ? 'Health Connect ist verbunden. Vielleicht kommen die Läufe von dort, wenn die App Garmin Connect sie damit teilt. Bis dahin trägst du sie selbst als erledigt ein.'
            : healthConnect === 'off'
              ? 'Verbinde in den Einstellungen Health Connect. Vielleicht kommen die Läufe dann von dort, wenn die App Garmin Connect sie damit teilt. Bis dahin trägst du sie selbst als erledigt ein.'
              : 'Trag deine Läufe vorerst selbst als erledigt ein.',
    }),
    notice: {
      explain: {
        title: 'Erfahre, wann dein Lauf da ist',
        body: ({ intervals, health }) => {
          const looks = !health
            ? 'An Tagen mit einem harten Lauf kann Plan Says Run bei intervals.icu danach suchen, während die App geschlossen ist, höchstens zweimal am Tag.'
            : !intervals
              ? 'An Tagen mit einem harten Lauf kann Plan Says Run in Health Connect danach suchen, während die App geschlossen ist, ein paarmal am Tag. Das geschieht auf deinem Telefon, und dabei wird nichts verschickt.'
              : 'An Tagen mit einem harten Lauf kann Plan Says Run danach suchen, während die App geschlossen ist: bei intervals.icu höchstens zweimal am Tag und in Health Connect ein paarmal am Tag. Die Suche in Health Connect geschieht auf deinem Telefon, und dabei wird nichts verschickt.';
          return `${looks} Ist er da, bekommst du eine Benachrichtigung und kannst eintragen, wie er sich angefühlt hat.`;
        },
        next: ({ notifications, background }) => {
          if (notifications && background)
            return 'Als Nächstes fragt dich Android zwei Dinge: ob du Benachrichtigungen möchtest und ob Plan Says Run Health Connect im Hintergrund lesen darf. Ohne Benachrichtigungen sucht Plan Says Run nur, wenn du die App öffnest. Ohne die zweite Erlaubnis sucht sie in Health Connect nur, wenn du sie öffnest.';
          if (notifications)
            return 'Als Nächstes fragt dich dein Telefon um Erlaubnis. Ohne sie sucht Plan Says Run nur, wenn du die App öffnest.';
          if (background)
            return 'Als Nächstes fragt dich Android, ob Plan Says Run Health Connect im Hintergrund lesen darf. Ohne diese Erlaubnis sucht die App dort nur, wenn du sie öffnest. Um die Suche später zu beenden, schalte die Benachrichtigungen in den Android-Einstellungen aus.';
          return 'Die Suche beginnt, sobald du auf „Weiter“ tippst. Um sie zu beenden, schalte die Benachrichtigungen in den Android-Einstellungen aus.';
        },
      },
      arrived: 'Dein Lauf ist da',
      on: 'Benachrichtigung nach einem Lauf',
      ask: 'Nach einem Lauf benachrichtigt werden',
      off: {
        title: 'Benachrichtigungen sind aus',
        sub: 'Plan Says Run sucht nur nach neuen Läufen, wenn du die App öffnest. Tippe hier, um Benachrichtigungen in den Android-Einstellungen zu erlauben.',
      },
      looks:
        'An Tagen mit einem harten Lauf sucht Plan Says Run auch bei intervals.icu, während die App geschlossen ist, höchstens zweimal am Tag.',
    },
    past: {
      offer: (before) => ({
        title: 'Frühere Läufe hinzufügen',
        sub: `Läufe vor dem ${f.date(before, 'shortYear')}, ohne Runden und Herzfrequenzkurve. Die kommen dazu, wenn du einen Lauf öffnest.`,
      }),
      reading: 'Frühere Läufe werden hinzugefügt…',
      looking: 'Läufe werden gesucht…',
      stop: 'Anhalten',
      stopped: 'Frühere Läufe weiter hinzufügen',
      progress: (added, oldest) => {
        const runs =
          added === 0
            ? 'Bisher keine Läufe hinzugefügt'
            : plural(added, {
                one: `Bisher ${added} Lauf hinzugefügt`,
                other: `Bisher ${added} Läufe hinzugefügt`,
              });
        return oldest === undefined
          ? `${runs}.`
          : `${runs}, zurück bis zum ${f.date(oldest, 'shortYear')}.`;
      },
      failed: 'Nicht alle früheren Läufe ließen sich hinzufügen',
      tryAgain: 'Tippe hier, um es erneut zu versuchen.',
      again:
        'Tippe hier, um es erneut zu versuchen. Plan Says Run macht auch weiter, wenn du die App das nächste Mal öffnest.',
      ended: {
        title: 'Zugriff beendet',
        sub: 'Verbinde intervals.icu noch einmal, damit deine früheren Läufe weiter dazukommen.',
      },
      done: (added) =>
        added === 0
          ? 'Keine früheren Läufe gefunden'
          : plural(added, {
              one: `${added} früherer Lauf hinzugefügt`,
              other: `${added} frühere Läufe hinzugefügt`,
            }),
      lookAgain: 'Tippe hier, um noch einmal zu suchen.',
      leftOut: 'Einige Garmin-Aktivitäten fehlen, weil Garmin sie nicht mehr weitergibt.',
    },
  },
  stopped: 'Deine Läufe kommen nicht auf deiner Uhr an. Tippe hier für den Grund.',
});
