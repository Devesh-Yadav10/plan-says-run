import { textFor } from '../../text.js';

const { takeover } = textFor('hu');
const { review, brought } = takeover;

it('explains how to get the file, and where it is read', () => {
  expect(takeover.import.steps).toEqual([
    'A Runna appban koppints a profilképedre, görgess le, és válaszd ezt: „Download your data”.',
    'A Runna küld egy e-mailt egy linkkel. Ez néhány órába is telhet. Mentsd a zipet erre az eszközre.',
    'Válaszd ki itt a zipet. Nem kell kicsomagolnod.',
  ]);
  expect([takeover.import.privacy('nowhere'), takeover.import.privacy('ownServer')]).toEqual([
    'A fájlt ezen az eszközön olvassuk be, és nem küldjük sehova.',
    'A fájlt ezen az eszközön olvassuk be. Amit áthozol, az a saját szerveredre is felkerül.',
  ]);
});

it('says what comes in and what stays out, one or more', () => {
  const { left } = review;
  expect([1, 2].map(review.workouts)).toEqual([
    '1 teljesített edzés ebből a tervből',
    '2 teljesített edzés ebből a tervből',
  ]);
  expect([1, 2].map((n) => review.runs(n, '2024-03-02'))).toEqual([
    '1 futás, az első: 2024. március 2.',
    '2 futás, az első: 2024. március 2.',
  ]);
  expect([1, 2].map(review.activities)).toEqual(['1 egyéb tevékenység', '2 egyéb tevékenység']);
  expect([1, 2].map(review.alreadyHere)).toEqual(['1 futás már itt van', '2 futás már itt van']);
  expect([1, 2].map(left.strava)).toEqual([
    '1 tevékenység, amely a Stravából jött',
    '2 tevékenység, amely a Stravából jött',
  ]);
  expect([1, 2].map(left.unreadable)).toEqual([
    '1 tevékenység, amelyet nem sikerült beolvasni',
    '2 tevékenység, amelyet nem sikerült beolvasni',
  ]);
  expect([1, 2].map(left.tracks)).toEqual([
    '1 futás tempó- és pulzusgörbéje, amelyet nem sikerült beolvasni',
    '2 futás tempó- és pulzusgörbéje, amelyet nem sikerült beolvasni',
  ]);
  expect([1, 2].map(left.textNotUnderstood)).toEqual([
    '1 edzés lépései, amelyeket nem sikerült beolvasni',
    '2 edzés lépései, amelyeket nem sikerült beolvasni',
  ]);
});

it('names the week and the distance the plan goes on from', () => {
  expect(review.goesOn(6, 9, '2027-01-24')).toBe(
    'A 9 hetes terv 6. hetében folytatod, a versenyed jan. 24-én lesz.',
  );
  expect([review.startsFrom(33.4, 'km'), review.startsFrom(33.4, 'mi')]).toEqual([
    'Innen folytatódik: heti 33,4 km',
    'Innen folytatódik: heti 20,8 mi',
  ]);
});

it('says afterwards what came in', () => {
  expect([1, 2].map(brought.runs)).toEqual([
    '1 futás került be a Runnából.',
    '2 futás került be a Runnából.',
  ]);
  expect([brought.runsAndMore(1, 1), brought.runsAndMore(340, 41)]).toEqual([
    '1 futás és 1 egyéb tevékenység került be a Runnából.',
    '340 futás és 41 egyéb tevékenység került be a Runnából.',
  ]);
  expect([1, 2].map(brought.withoutTracks)).toEqual([
    '1 régebbi futás tempó- és pulzusgörbéjének már nem jutott hely.',
    '2 régebbi futás tempó- és pulzusgörbéjének már nem jutott hely.',
  ]);
});
