import { textFor } from '../../text.js';

const { garmin } = textFor('en');

it('says before connecting what is sent, where, and that Suunto is experimental', () => {
  expect(garmin.offer).toBe(
    'Your planned runs go to intervals.icu, a free training site, which passes them to Garmin, COROS or Suunto. If it has no threshold pace for running yet, Plan Says Run adds the one from your plan. If you allow it, your finished runs come back from there and mark their planned session as done. This part and Suunto are experimental.',
  );
  expect(garmin.note).toBe(
    'Your planned runs go to intervals.icu, which passes them to Garmin, COROS or Suunto. They are updated while Plan Says Run is open. Garmin gets the runs of the next 7 days, today included. New ones can take a few minutes. Suunto is experimental.',
  );
});

it('says the two things to do before connecting', () => {
  expect(garmin.steps).toEqual({
    link: {
      title: '1. Link your watch at intervals.icu',
      sub: 'Make a free account there. Under "Settings", "Connections", tick "Upload planned workouts" for Garmin, COROS or Suunto and allow it.',
    },
    connect: {
      title: '2. Connect intervals.icu',
      sub: 'Sign in there and allow Plan Says Run to send your planned runs and read your finished ones.',
    },
  });
});

it('counts the runs sent and the ones that did not arrive', () => {
  expect([0, 1, 6].map(garmin.sent)).toEqual([
    'No runs in the next 14 days',
    '1 run sent',
    '6 runs sent',
  ]);
  expect([1, 2].map((n) => garmin.refused(n).title)).toEqual([
    "1 run didn't reach your watch",
    "2 runs didn't reach your watch",
  ]);
  expect([1, 2].map((n) => garmin.unsent(n).title)).toEqual([
    "1 run couldn't be sent",
    "2 runs couldn't be sent",
  ]);
});

it('says why a connect failed', () => {
  expect(garmin.problem).toEqual({
    noCalendar:
      'Plan Says Run needs your calendar in intervals.icu to send your runs. Connect again and allow it.',
    noSignIn: "The sign-in didn't finish. Try again.",
    notSaved: "Couldn't save the connection on this phone. Try again.",
    offline: "Can't reach intervals.icu. Check your connection and try again.",
  });
});

it('says what is wrong and what to do', () => {
  expect(garmin).toMatchObject({
    row: {
      on: 'On',
      off: 'Off',
      notUpdated: "Isn't being updated",
      notOnWatch: "Runs aren't reaching your watch",
      notSaved: "Your choice couldn't be saved",
      notRemoved: "Runs couldn't be removed",
    },
    ended: {
      title: 'Access ended',
      sub: "Your runs aren't being updated. Connect again to go on.",
    },
    noWatch: {
      title: 'No watch connected',
      sub: 'In intervals.icu, under "Settings", "Connections", tick "Upload planned workouts" for Garmin, COROS or Suunto and allow it.',
    },
    uploadOff: {
      title: 'Upload is turned off',
      sub: 'In intervals.icu, under "Settings", "Connections", tick "Upload planned workouts" for your watch.',
    },
    stopped: "Your runs aren't reaching your watch. Tap to see why.",
  });
});

it('says what disconnecting removes and what may be left', () => {
  expect(garmin.disconnect.note).toBe(
    'Plan Says Run removes your upcoming runs from intervals.icu, and so from Garmin, COROS or Suunto. Workouts it did not add stay. Finished runs already here stay.',
  );
  expect(garmin.removal).toEqual({
    pending: 'Removing your runs from intervals.icu…',
    notKept:
      "Couldn't save your choice. intervals.icu may be connected again when you reopen Plan Says Run. If it is, disconnect it again.",
    left: 'Runs of the next 14 days may still be in intervals.icu. You can delete them there.',
    failed:
      "Couldn't remove your runs from intervals.icu. Plan Says Run will try again the next time you open it.",
  });
});

it('says how the finished runs come in', () => {
  const { runs } = garmin;
  expect(runs).toMatchObject({
    label: 'Finished runs',
    offer: {
      title: 'Get your finished runs',
      sub: 'Sign in at intervals.icu once more and allow Plan Says Run to read your activities.',
    },
    checking: 'Checking for new runs…',
    on: 'On',
    failed: {
      title: "Couldn't get your runs",
      sub: 'Plan Says Run will try again the next time you open it.',
    },
    ended: { title: 'Access ended', sub: 'Connect again to get your new runs.' },
    note: 'New runs from your watch come in when you open Plan Says Run, and mark their planned session as done. This is experimental.',
    offerNote:
      'Your finished runs from Garmin, COROS or Suunto can mark their planned session as done, with the paces of your reps. No map or route is read. This is experimental.',
  });
  expect(runs.lastChecked('today', 14, 5)).toBe('Last checked today at 14:05');
  expect(runs.lastChecked('2026-12-14', 9, 30)).toBe('Last checked on 14 Dec at 09:30');
  expect([1, 2].map(runs.unread)).toEqual([
    "1 run couldn't be read yet. Plan Says Run will try again.",
    "2 runs couldn't be read yet. Plan Says Run will try again.",
  ]);
});

it('says where the runs of Garmin come from once it no longer shares them', () => {
  const title = 'Garmin no longer shares your runs this way';
  expect(garmin.runs.closed('iPhone')).toEqual({
    title,
    sub: 'Turn on saving to Apple Health in the Garmin Connect app, and Plan Says Run gets them from there.',
  });
  expect(garmin.runs.closed('android', 'on').sub).toBe(
    'Health Connect is connected, so the runs may come in from there, if the Garmin Connect app shares them with it. Until then, mark them as done by hand.',
  );
  expect(garmin.runs.closed('android').sub).toBe('Mark your runs as done by hand for now.');
  expect(garmin.runs.closed('android', 'off')).toEqual({
    title,
    sub: 'Connect Health Connect in Settings, and the runs may come in from there, if the Garmin Connect app shares them with it. Until then, mark them as done by hand.',
  });
});

it('says how adding the past runs goes', () => {
  const { past } = garmin.runs;
  expect(past.offer('2026-12-01')).toEqual({
    title: 'Add your past runs',
    sub: 'Runs from before 1 Dec 2026, without their laps and heart rate curve. Those come when you open a run.',
  });
  expect([past.progress(0), past.progress(1), past.progress(500, '2025-03-04')]).toEqual([
    'No runs added so far.',
    '1 run added so far.',
    '500 runs added so far, back to 4 Mar 2025.',
  ]);
  expect([0, 1, 700].map(past.done)).toEqual([
    'No past runs found',
    '1 past run added',
    '700 past runs added',
  ]);
  expect(past).toMatchObject({
    reading: 'Adding your past runs…',
    looking: 'Looking for runs…',
    stop: 'Stop',
    stopped: 'Go on adding your past runs',
    failed: "Couldn't add all your past runs",
    tryAgain: 'Tap to try again.',
    again: 'Tap to try again. Plan Says Run also goes on the next time you open it.',
    ended: { title: 'Access ended', sub: 'Connect again to go on adding your past runs.' },
    lookAgain: 'Tap to look again.',
    leftOut: 'Some Garmin activities were left out, as Garmin no longer shares them.',
  });
});

it('explains before it looks for runs where it looks, how often and what is asked', () => {
  const { explain } = garmin.runs.notice;
  expect(explain.title).toBe('Know when your run is in');
  expect(explain.body({ intervals: true, health: false })).toBe(
    "On days with a hard run, Plan Says Run can look for it at intervals.icu while the app is closed, at most twice a day. When it's there, you get a notification and can add how it felt.",
  );
  expect(explain.body({ intervals: false, health: true })).toBe(
    "On days with a hard run, Plan Says Run can look for it in Health Connect while the app is closed, a few times a day. That happens on your phone and sends nothing anywhere. When it's there, you get a notification and can add how it felt.",
  );
  expect(explain.body({ intervals: true, health: true })).toBe(
    "On days with a hard run, Plan Says Run can look for it while the app is closed: at intervals.icu at most twice a day, and in Health Connect a few times a day. Looking in Health Connect happens on your phone and sends nothing anywhere. When it's there, you get a notification and can add how it felt.",
  );
  expect(explain.next({ notifications: true, background: false })).toBe(
    'Your phone asks for your permission next. Without it, Plan Says Run only looks when you open it.',
  );
  expect(explain.next({ notifications: false, background: true })).toBe(
    "Android asks next whether Plan Says Run may read Health Connect in the background. Without that, it only looks there when you open it. To stop the checks later, turn off notifications in Android's settings.",
  );
  expect(explain.next({ notifications: true, background: true })).toBe(
    'Android asks two things next: whether you want notifications, and whether Plan Says Run may read Health Connect in the background. Without notifications, it only looks when you open it. Without the second, it only looks in Health Connect when you open it.',
  );
  expect(explain.next({ notifications: false, background: false })).toBe(
    "The checks start when you tap Continue. To stop them, turn off notifications in Android's settings.",
  );
});

it('says that it can tell when a run is in, and how that stands', () => {
  const { notice } = garmin.runs;
  expect(notice.arrived).toBe('Your run is here');
  expect(notice.on).toBe('Notification after a run');
  expect(notice.ask).toBe('Get a notification after a run');
  expect(notice.looks).toBe(
    "On days with a hard run, Plan Says Run also looks at intervals.icu while it's closed, at most twice a day.",
  );
  expect(notice.off).toEqual({
    title: 'Notifications are off',
    sub: "Plan Says Run looks for new runs only when you open it. Tap to allow notifications in Android's settings.",
  });
});
