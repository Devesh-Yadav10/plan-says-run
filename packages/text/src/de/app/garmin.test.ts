import { textFor } from '../../text.js';

const { garmin } = textFor('de');

it('says before connecting what is sent, where, and that Suunto is experimental', () => {
  expect(garmin.offer).toBe(
    'Deine geplanten Läufe gehen an intervals.icu, eine kostenlose Trainingsseite, die sie an Garmin, COROS oder Suunto weitergibt. Wenn dort noch keine Schwellenpace fürs Laufen steht, trägt Plan Says Run die aus deinem Plan ein. Wenn du es erlaubst, kommen deine beendeten Läufe von dort zurück, und ihre geplante Einheit wird als erledigt eingetragen. Dieser Teil und Suunto sind experimentell.',
  );
});

it('counts the runs sent and the ones that did not arrive', () => {
  expect([0, 1, 6].map(garmin.sent)).toEqual([
    'Keine Läufe in den nächsten 14 Tagen',
    '1 Lauf gesendet',
    '6 Läufe gesendet',
  ]);
  expect([1, 2].map((n) => garmin.refused(n).title)).toEqual([
    '1 Lauf kam nicht auf deiner Uhr an',
    '2 Läufe kamen nicht auf deiner Uhr an',
  ]);
});

it('says what is wrong, and what may be left after disconnecting', () => {
  expect(garmin).toMatchObject({
    ended: { title: 'Zugriff beendet' },
    noWatch: {
      title: 'Keine Uhr verbunden',
      sub: 'Setz in intervals.icu unter „Settings“, „Connections“ bei Garmin, COROS oder Suunto den Haken bei „Upload planned workouts“ und erlaube den Zugriff.',
    },
    stopped: 'Deine Läufe kommen nicht auf deiner Uhr an. Tippe hier für den Grund.',
    removal: {
      left: 'Läufe der nächsten 14 Tage sind vielleicht noch in intervals.icu. Du kannst sie dort löschen.',
      failed:
        'Deine Läufe ließen sich nicht aus intervals.icu entfernen. Plan Says Run versucht es erneut, wenn du die App das nächste Mal öffnest.',
    },
  });
});

it('says how the finished runs come in', () => {
  const { runs } = garmin;
  expect(runs.offer.title).toBe('Beendete Läufe holen');
  expect(runs.lastChecked('today', 14, 5)).toBe('Zuletzt geprüft: heute um 14:05 Uhr');
  expect(runs.lastChecked('2026-12-14', 9, 30)).toBe('Zuletzt geprüft: am 14. Dez. um 09:30 Uhr');
  expect([1, 2].map(runs.unread)).toEqual([
    '1 Lauf ließ sich noch nicht lesen. Plan Says Run versucht es erneut.',
    '2 Läufe ließen sich noch nicht lesen. Plan Says Run versucht es erneut.',
  ]);
  expect(runs.closed('android', 'on').sub).toBe(
    'Health Connect ist verbunden. Vielleicht kommen die Läufe von dort, wenn die App Garmin Connect sie damit teilt. Bis dahin trägst du sie selbst als erledigt ein.',
  );
  expect(runs.closed('android').sub).toBe('Trag deine Läufe vorerst selbst als erledigt ein.');
  expect(runs.closed('android', 'off').sub).toBe(
    'Verbinde in den Einstellungen Health Connect. Vielleicht kommen die Läufe dann von dort, wenn die App Garmin Connect sie damit teilt. Bis dahin trägst du sie selbst als erledigt ein.',
  );
});

it('says how adding the past runs goes', () => {
  const { past } = garmin.runs;
  expect(past.offer('2026-12-01').sub).toBe(
    'Läufe vor dem 1. Dez. 2026, ohne Runden und Herzfrequenzkurve. Die kommen dazu, wenn du einen Lauf öffnest.',
  );
  expect([past.progress(0), past.progress(1), past.progress(500, '2025-03-04')]).toEqual([
    'Bisher keine Läufe hinzugefügt.',
    'Bisher 1 Lauf hinzugefügt.',
    'Bisher 500 Läufe hinzugefügt, zurück bis zum 4. März 2025.',
  ]);
  expect([0, 1, 700].map(past.done)).toEqual([
    'Keine früheren Läufe gefunden',
    '1 früherer Lauf hinzugefügt',
    '700 frühere Läufe hinzugefügt',
  ]);
  expect(past.stopped).toBe('Frühere Läufe weiter hinzufügen');
});

it('explains before it looks for runs where it looks, how often and what is asked', () => {
  const { explain } = garmin.runs.notice;
  expect(explain.title).toBe('Erfahre, wann dein Lauf da ist');
  expect(explain.body({ intervals: true, health: false })).toBe(
    'An Tagen mit einem harten Lauf kann Plan Says Run bei intervals.icu danach suchen, während die App geschlossen ist, höchstens zweimal am Tag. Ist er da, bekommst du eine Benachrichtigung und kannst eintragen, wie er sich angefühlt hat.',
  );
  expect(explain.body({ intervals: false, health: true })).toBe(
    'An Tagen mit einem harten Lauf kann Plan Says Run in Health Connect danach suchen, während die App geschlossen ist, ein paarmal am Tag. Das geschieht auf deinem Telefon, und dabei wird nichts verschickt. Ist er da, bekommst du eine Benachrichtigung und kannst eintragen, wie er sich angefühlt hat.',
  );
  expect(explain.body({ intervals: true, health: true })).toBe(
    'An Tagen mit einem harten Lauf kann Plan Says Run danach suchen, während die App geschlossen ist: bei intervals.icu höchstens zweimal am Tag und in Health Connect ein paarmal am Tag. Die Suche in Health Connect geschieht auf deinem Telefon, und dabei wird nichts verschickt. Ist er da, bekommst du eine Benachrichtigung und kannst eintragen, wie er sich angefühlt hat.',
  );
  expect(explain.next({ notifications: true, background: false })).toBe(
    'Als Nächstes fragt dich dein Telefon um Erlaubnis. Ohne sie sucht Plan Says Run nur, wenn du die App öffnest.',
  );
  expect(explain.next({ notifications: false, background: true })).toBe(
    'Als Nächstes fragt dich Android, ob Plan Says Run Health Connect im Hintergrund lesen darf. Ohne diese Erlaubnis sucht die App dort nur, wenn du sie öffnest. Um die Suche später zu beenden, schalte die Benachrichtigungen in den Android-Einstellungen aus.',
  );
  expect(explain.next({ notifications: true, background: true })).toBe(
    'Als Nächstes fragt dich Android zwei Dinge: ob du Benachrichtigungen möchtest und ob Plan Says Run Health Connect im Hintergrund lesen darf. Ohne Benachrichtigungen sucht Plan Says Run nur, wenn du die App öffnest. Ohne die zweite Erlaubnis sucht sie in Health Connect nur, wenn du sie öffnest.',
  );
  expect(explain.next({ notifications: false, background: false })).toBe(
    'Die Suche beginnt, sobald du auf „Weiter“ tippst. Um sie zu beenden, schalte die Benachrichtigungen in den Android-Einstellungen aus.',
  );
});

it('says that it can tell when a run is in, and how that stands', () => {
  const { notice } = garmin.runs;
  expect(notice.arrived).toBe('Dein Lauf ist da');
  expect(notice.on).toBe('Benachrichtigung nach einem Lauf');
  expect(notice.ask).toBe('Nach einem Lauf benachrichtigt werden');
  expect(notice.looks).toBe(
    'An Tagen mit einem harten Lauf sucht Plan Says Run auch bei intervals.icu, während die App geschlossen ist, höchstens zweimal am Tag.',
  );
  expect(notice.off).toEqual({
    title: 'Benachrichtigungen sind aus',
    sub: 'Plan Says Run sucht nur nach neuen Läufen, wenn du die App öffnest. Tippe hier, um Benachrichtigungen in den Android-Einstellungen zu erlauben.',
  });
});
