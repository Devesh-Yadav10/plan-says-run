import { textFor } from '../../text.js';

const { takeover } = textFor('de');
const { review, brought } = takeover;

it('explains how to get the file, and where it is read', () => {
  expect(takeover.import.steps).toEqual([
    'Tippe in der Runna-App auf dein Profilbild, scrolle nach unten und wähle „Download your data“.',
    'Runna schickt dir eine E-Mail mit einem Link. Das kann ein paar Stunden dauern. Speichere die ZIP-Datei auf diesem Gerät.',
    'Wähle die ZIP-Datei hier aus. Du musst sie nicht entpacken.',
  ]);
  expect([takeover.import.privacy('nowhere'), takeover.import.privacy('ownServer')]).toEqual([
    'Die Datei wird auf diesem Gerät gelesen und nirgendwohin gesendet.',
    'Die Datei wird auf diesem Gerät gelesen. Was du übernimmst, kommt auch auf deinen eigenen Server.',
  ]);
});

it('says what comes in and what stays out, one or more', () => {
  const { left } = review;
  expect([1, 2].map(review.workouts)).toEqual([
    '1 erledigte Einheit aus diesem Plan',
    '2 erledigte Einheiten aus diesem Plan',
  ]);
  expect([1, 2].map((n) => review.runs(n, '2024-03-02'))).toEqual([
    '1 Lauf seit dem 2. März 2024',
    '2 Läufe seit dem 2. März 2024',
  ]);
  expect([1, 2].map(review.activities)).toEqual(['1 andere Aktivität', '2 andere Aktivitäten']);
  expect([1, 2].map(review.alreadyHere)).toEqual([
    '1 Lauf ist schon hier',
    '2 Läufe sind schon hier',
  ]);
  expect([1, 2].map(left.strava)).toEqual([
    '1 Aktivität, die von Strava kam',
    '2 Aktivitäten, die von Strava kamen',
  ]);
  expect([1, 2].map(left.unreadable)).toEqual([
    '1 Aktivität, die sich nicht lesen ließ',
    '2 Aktivitäten, die sich nicht lesen ließen',
  ]);
  expect([1, 2].map(left.tracks)).toEqual([
    'Der Verlauf von Tempo und Puls bei 1 Lauf, der sich nicht lesen ließ',
    'Der Verlauf von Tempo und Puls bei 2 Läufen, der sich nicht lesen ließ',
  ]);
  expect([1, 2].map(left.textNotUnderstood)).toEqual([
    'Die Schritte von 1 Einheit, die sich nicht lesen ließen',
    'Die Schritte von 2 Einheiten, die sich nicht lesen ließen',
  ]);
});

it('names the week and the distance the plan goes on from', () => {
  expect(review.goesOn(6, 9, '2027-01-24')).toBe(
    'Du machst in Woche 6 von 9 weiter, bis zu deinem Wettkampf am 24. Januar.',
  );
  expect([review.startsFrom(33.4, 'km'), review.startsFrom(33.4, 'mi')]).toEqual([
    'Weiter ab 33,4 km pro Woche',
    'Weiter ab 20,8 mi pro Woche',
  ]);
});

it('says afterwards what came in', () => {
  expect([1, 2].map(brought.runs)).toEqual([
    '1 Lauf aus Runna ist hinzugekommen.',
    '2 Läufe aus Runna sind hinzugekommen.',
  ]);
  expect([brought.runsAndMore(1, 1), brought.runsAndMore(340, 41)]).toEqual([
    'Aus Runna hinzugekommen: 1 Lauf und 1 andere Aktivität.',
    'Aus Runna hinzugekommen: 340 Läufe und 41 andere Aktivitäten.',
  ]);
  expect([1, 2].map(brought.withoutTracks)).toEqual([
    'Für den Verlauf von Tempo und Puls von 1 älteren Lauf war kein Platz mehr.',
    'Für den Verlauf von Tempo und Puls von 2 älteren Läufen war kein Platz mehr.',
  ]);
});
