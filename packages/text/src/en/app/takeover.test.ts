import { textFor } from '../../text.js';

const { takeover } = textFor('en');
const { review, brought } = takeover;

it('explains how to get the file, and where it is read', () => {
  expect(takeover.import.steps).toEqual([
    'In the Runna app, tap your profile picture, scroll down and choose “Download your data”.',
    'Runna sends you an email with a link. That can take a few hours. Save the zip on this device.',
    "Choose the zip here. You don't need to unpack it.",
  ]);
  expect([takeover.import.privacy('nowhere'), takeover.import.privacy('ownServer')]).toEqual([
    'The file is read on this device and not sent anywhere.',
    'The file is read on this device. What you bring in also goes to your own server.',
  ]);
});

it('says what comes in and what stays out, one or more', () => {
  const { left } = review;
  expect([1, 2].map(review.workouts)).toEqual([
    '1 workout of this plan, as done',
    '2 workouts of this plan, as done',
  ]);
  expect([1, 2].map((n) => review.runs(n, '2024-03-02'))).toEqual([
    '1 run since 2 March 2024',
    '2 runs since 2 March 2024',
  ]);
  expect([1, 2].map(review.activities)).toEqual(['1 other activity', '2 other activities']);
  expect([1, 2].map(review.alreadyHere)).toEqual([
    '1 run is here already',
    '2 runs are here already',
  ]);
  expect([1, 2].map(left.strava)).toEqual([
    '1 activity that came from Strava',
    '2 activities that came from Strava',
  ]);
  expect([1, 2].map(left.unreadable)).toEqual([
    "1 activity that couldn't be read",
    "2 activities that couldn't be read",
  ]);
  expect([1, 2].map(left.tracks)).toEqual([
    "The pace and heart rate curve of 1 run, which couldn't be read",
    "The pace and heart rate curves of 2 runs, which couldn't be read",
  ]);
  expect([1, 2].map(left.textNotUnderstood)).toEqual([
    "The steps of 1 workout, which couldn't be read",
    "The steps of 2 workouts, which couldn't be read",
  ]);
});

it('names the week and the distance the plan goes on from', () => {
  expect(review.goesOn(6, 9, '2027-01-24')).toBe(
    'You go on in week 6 of 9, up to your race on Sun 24 Jan.',
  );
  expect([review.startsFrom(33.4, 'km'), review.startsFrom(33.4, 'mi')]).toEqual([
    'Goes on from 33.4 km a week',
    'Goes on from 20.8 mi a week',
  ]);
});

it('says afterwards what came in', () => {
  expect([1, 2].map(brought.runs)).toEqual([
    '1 run came in from Runna.',
    '2 runs came in from Runna.',
  ]);
  expect([brought.runsAndMore(1, 1), brought.runsAndMore(340, 41)]).toEqual([
    '1 run and 1 other activity came in from Runna.',
    '340 runs and 41 other activities came in from Runna.',
  ]);
  expect([1, 2].map(brought.withoutTracks)).toEqual([
    "There wasn't enough space for the pace and heart rate curve of 1 older run.",
    "There wasn't enough space for the pace and heart rate curves of 2 older runs.",
  ]);
});
