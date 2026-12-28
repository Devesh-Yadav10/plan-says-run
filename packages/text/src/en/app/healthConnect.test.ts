import { textFor } from '../../text.js';

it('says what the app does with the data of Health Connect', () => {
  expect(textFor('en').healthConnect.privacy).toEqual({
    title: 'Your data from Health Connect',
    read: 'Plan Says Run reads your runs and other workouts from Health Connect, with their distance, speed, heart rate and climb. It uses them to mark your planned runs as done and to show your training.',
    optional:
      'Only if you choose it, the app also reads your past runs, and looks for new ones while it is closed.',
    notRead: 'It never reads the route of a run, and writes nothing to Health Connect.',
    kept: 'What it reads stays on this phone and in its encrypted backup. Only if you connect your own server does it go there too.',
    never: 'It is never used for advertising and never sold.',
    link: 'Read the whole privacy page',
  });
});

const { healthConnect } = textFor('en');

it('says since when runs come in', () => {
  expect(healthConnect.since('2026-12-28')).toBe('Runs since 28 Dec 2026');
});

it('names what is missing as Android does', () => {
  expect(healthConnect.missing(['distance', 'heartRate'])).toBe(
    'Not allowed: distance, heart rate. Tap to allow it in Health Connect.',
  );
  expect(healthConnect.missing(['speed', 'elevation'])).toBe(
    'Not allowed: speed, elevation gained. Tap to allow it in Health Connect.',
  );
});

it('counts the runs without their distance', () => {
  expect(healthConnect.waiting(1)).toBe('1 run is waiting for its distance');
  expect(healthConnect.waiting(2)).toBe('2 runs are waiting for their distance');
});

it('promises no laps and no certain watch, and is called experimental', () => {
  const said = JSON.stringify({ ...healthConnect, privacy: undefined });
  expect(said).not.toMatch(/Garmin|COROS|Suunto|Fitbit|Samsung|\blaps?\b/i);
  expect(healthConnect.note).toMatch(/experimental/);
  expect(healthConnect.welcome.offer).toMatch(/experimental/);
});

it('names the button of the welcome in full for a screen reader, beginning with its words', () => {
  const { connect, connectSpoken } = healthConnect.welcome;
  expect(connectSpoken).toBe('Connect Health Connect');
  expect(connectSpoken.startsWith(connect)).toBe(true);
});

it('says whether it also looks there while it is closed', () => {
  const title = 'Only looks when you open it';
  expect(textFor('en').healthConnect.notice).toEqual({
    looks:
      "On days with a hard run, Plan Says Run also looks in Health Connect while it's closed, a few times a day. That happens on your phone and sends nothing anywhere.",
    allow: {
      title,
      sub: "Tap to let Plan Says Run also look in Health Connect while it's closed, a few times a day on days with a hard run. Then it can tell you when your run is in.",
    },
    refused: {
      title,
      sub: 'For a notification after a run, tap to open Health Connect and allow "Access data in the background" for Plan Says Run.',
    },
    unavailable: {
      title,
      sub: "Health Connect on this phone doesn't let Plan Says Run look while it's closed.",
    },
  });
});
