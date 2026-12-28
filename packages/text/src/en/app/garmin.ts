import type { IsoDate } from '@plansays/engine';
import type { Device, GarminConnectProblem, PhoneQuestions, RunCheckPlaces } from '../../codes.js';
import type { Format } from '../../format.js';
import type { Plural } from '../../plural.js';

const AGAIN = 'Plan Says Run will try again the next time you open it.';

const PROBLEMS: Record<GarminConnectProblem, string> = {
  noCalendar:
    'Plan Says Run needs your calendar in intervals.icu to send your runs. Connect again and allow it.',
  noSignIn: "The sign-in didn't finish. Try again.",
  notSaved: "Couldn't save the connection on this phone. Try again.",
  offline: "Can't reach intervals.icu. Check your connection and try again.",
};

// Planned runs on a Garmin, COROS or Suunto watch and finished runs from it, through intervals.icu
export const garminText = (f: Format, plural: Plural) => ({
  // The row in Settings: how it stands, and in short what is wrong. The page behind it says the rest
  row: {
    on: 'On',
    off: 'Off',
    notUpdated: "Isn't being updated",
    notOnWatch: "Runs aren't reaching your watch",
    notSaved: "Your choice couldn't be saved",
    notRemoved: "Runs couldn't be removed",
  },
  service: 'intervals.icu',
  connecting: 'Connecting…',
  // Before connecting: the two things to do. The words in quotes are those of intervals.icu
  steps: {
    link: {
      title: '1. Link your watch at intervals.icu',
      sub: 'Make a free account there. Under "Settings", "Connections", tick "Upload planned workouts" for Garmin, COROS or Suunto and allow it.',
    },
    connect: {
      title: '2. Connect intervals.icu',
      sub: 'Sign in there and allow Plan Says Run to send your planned runs and read your finished ones.',
    },
  },
  // Before connecting: what it does and what is sent
  offer:
    'Your planned runs go to intervals.icu, a free training site, which passes them to Garmin, COROS or Suunto. If it has no threshold pace for running yet, Plan Says Run adds the one from your plan. If you allow it, your finished runs come back from there and mark their planned session as done. This part and Suunto are experimental.',
  // While connected
  note: 'Your planned runs go to intervals.icu, which passes them to Garmin, COROS or Suunto. They are updated while Plan Says Run is open. Garmin gets the runs of the next 7 days, today included. New ones can take a few minutes. Suunto is experimental.',
  connectedAs: (name: string): string => `Connected as ${name}`,
  connected: 'Connected',
  problem: PROBLEMS,
  // The status: a title and what goes with it
  updating: 'Updating…',
  upToDate: 'Up to date',
  sent: (runs: number): string =>
    runs === 0
      ? 'No runs in the next 14 days'
      : plural(runs, { one: `${runs} run sent`, other: `${runs} runs sent` }),
  // Sent just now: Garmin, COROS or Suunto can still refuse them
  checking: 'Checking whether they reach your watch…',
  // intervals.icu doesn't say whether a watch is connected there
  unknown: "Plan Says Run can't check whether they reach your watch.",
  offline: { title: "Can't reach intervals.icu", sub: AGAIN },
  failed: { title: "Couldn't update your runs", sub: AGAIN },
  ended: {
    title: 'Access ended',
    sub: "Your runs aren't being updated. Connect again to go on.",
  },
  unreadable: {
    title: "Isn't being updated",
    sub: "Some of your saved training couldn't be read. Close Plan Says Run and open it again, or start a new plan.",
  },
  noWatch: {
    title: 'No watch connected',
    sub: 'In intervals.icu, under "Settings", "Connections", tick "Upload planned workouts" for Garmin, COROS or Suunto and allow it.',
  },
  uploadOff: {
    title: 'Upload is turned off',
    sub: 'In intervals.icu, under "Settings", "Connections", tick "Upload planned workouts" for your watch.',
  },
  refused: (runs: number) => ({
    title: plural(runs, {
      one: `${runs} run didn't reach your watch`,
      other: `${runs} runs didn't reach your watch`,
    }),
    sub: plural(runs, {
      one: 'Garmin, COROS or Suunto refused it. The other runs are up to date.',
      other: 'Garmin, COROS or Suunto refused them. The other runs are up to date.',
    }),
  }),
  unsent: (runs: number) => ({
    title: plural(runs, {
      one: `${runs} run couldn't be sent`,
      other: `${runs} runs couldn't be sent`,
    }),
    sub: `The other runs are up to date. ${AGAIN}`,
  }),
  noThreshold: {
    title: 'No threshold pace',
    sub: 'Without one for running in intervals.icu, your watch may not show the paces. You can add it in the settings there.',
  },
  openSettings: 'Open intervals.icu settings',
  connectAgain: 'Connect again',
  disconnect: {
    action: 'Disconnect',
    title: 'Disconnect intervals.icu?',
    note: 'Plan Says Run removes your upcoming runs from intervals.icu, and so from Garmin, COROS or Suunto. Workouts it did not add stay. Finished runs already here stay.',
    // The access had ended already
    ended:
      "The access has ended, so Plan Says Run can't remove your upcoming runs from intervals.icu. To have them removed, connect again first. If you disconnect now, you can delete them there yourself.",
    anyway: 'Disconnect anyway',
  },
  // After disconnecting
  removal: {
    pending: 'Removing your runs from intervals.icu…',
    left: 'Runs of the next 14 days may still be in intervals.icu. You can delete them there.',
    // Storage took no change
    notKept:
      "Couldn't save your choice. intervals.icu may be connected again when you reopen Plan Says Run. If it is, disconnect it again.",
    failed: `Couldn't remove your runs from intervals.icu. ${AGAIN}`,
  },
  // The second part of the page, while connected
  runs: {
    label: 'Finished runs',
    // Not allowed yet
    offer: {
      title: 'Get your finished runs',
      sub: 'Sign in at intervals.icu once more and allow Plan Says Run to read your activities.',
    },
    offerNote:
      'Your finished runs from Garmin, COROS or Suunto can mark their planned session as done, with the paces of your reps. No map or route is read. This is experimental.',
    note: 'New runs from your watch come in when you open Plan Says Run, and mark their planned session as done. This is experimental.',
    checking: 'Checking for new runs…',
    on: 'On',
    lastChecked: (day: 'today' | IsoDate, hours: number, minutes: number): string =>
      `Last checked ${day === 'today' ? day : `on ${f.date(day, 'short')}`} at ${f.timeOfDay(hours, minutes)}`,
    // Before the last check, when the details of some runs are still missing
    unread: (runs: number): string =>
      plural(runs, {
        one: `${runs} run couldn't be read yet. Plan Says Run will try again.`,
        other: `${runs} runs couldn't be read yet. Plan Says Run will try again.`,
      }),
    failed: { title: "Couldn't get your runs", sub: AGAIN },
    ended: { title: 'Access ended', sub: 'Connect again to get your new runs.' },
    // healthConnect: on Android, once it is known and where the phone can have it
    closed: (device: Device, healthConnect?: 'on' | 'off') => ({
      title: 'Garmin no longer shares your runs this way',
      sub:
        device === 'iPhone'
          ? 'Turn on saving to Apple Health in the Garmin Connect app, and Plan Says Run gets them from there.'
          : healthConnect === 'on'
            ? 'Health Connect is connected, so the runs may come in from there, if the Garmin Connect app shares them with it. Until then, mark them as done by hand.'
            : healthConnect === 'off'
              ? 'Connect Health Connect in Settings, and the runs may come in from there, if the Garmin Connect app shares them with it. Until then, mark them as done by hand.'
              : 'Mark your runs as done by hand for now.',
    }),
    // On Android: looking for a run while the app is closed, there and in Health Connect, and the
    // notification that it is in. explain: before the phone asks
    notice: {
      explain: {
        title: 'Know when your run is in',
        body: ({ intervals, health }: RunCheckPlaces): string => {
          const looks = !health
            ? 'On days with a hard run, Plan Says Run can look for it at intervals.icu while the app is closed, at most twice a day.'
            : !intervals
              ? 'On days with a hard run, Plan Says Run can look for it in Health Connect while the app is closed, a few times a day. That happens on your phone and sends nothing anywhere.'
              : 'On days with a hard run, Plan Says Run can look for it while the app is closed: at intervals.icu at most twice a day, and in Health Connect a few times a day. Looking in Health Connect happens on your phone and sends nothing anywhere.';
          return `${looks} When it's there, you get a notification and can add how it felt.`;
        },
        next: ({ notifications, background }: PhoneQuestions): string => {
          if (notifications && background)
            return 'Android asks two things next: whether you want notifications, and whether Plan Says Run may read Health Connect in the background. Without notifications, it only looks when you open it. Without the second, it only looks in Health Connect when you open it.';
          if (notifications)
            return 'Your phone asks for your permission next. Without it, Plan Says Run only looks when you open it.';
          if (background)
            return "Android asks next whether Plan Says Run may read Health Connect in the background. Without that, it only looks there when you open it. To stop the checks later, turn off notifications in Android's settings.";
          return "The checks start when you tap Continue. To stop them, turn off notifications in Android's settings.";
        },
      },
      // The notification
      arrived: 'Your run is here',
      // The row on this page and on that of Health Connect. ask: before the phone asked
      on: 'Notification after a run',
      ask: 'Get a notification after a run',
      off: {
        title: 'Notifications are off',
        sub: "Plan Says Run looks for new runs only when you open it. Tap to allow notifications in Android's settings.",
      },
      // Under on and ask, here
      looks:
        "On days with a hard run, Plan Says Run also looks at intervals.icu while it's closed, at most twice a day.",
    },
    // The runs from before that day, without their details until one is opened
    past: {
      offer: (before: IsoDate) => ({
        title: 'Add your past runs',
        sub: `Runs from before ${f.date(before, 'shortYear')}, without their laps and heart rate curve. Those come when you open a run.`,
      }),
      reading: 'Adding your past runs…',
      looking: 'Looking for runs…',
      stop: 'Stop',
      stopped: 'Go on adding your past runs',
      // oldest: the day it has come to
      progress: (added: number, oldest?: IsoDate): string => {
        const runs =
          added === 0
            ? 'No runs added so far'
            : plural(added, {
                one: `${added} run added so far`,
                other: `${added} runs added so far`,
              });
        return oldest === undefined
          ? `${runs}.`
          : `${runs}, back to ${f.date(oldest, 'shortYear')}.`;
      },
      failed: "Couldn't add all your past runs",
      tryAgain: 'Tap to try again.',
      again: 'Tap to try again. Plan Says Run also goes on the next time you open it.',
      ended: { title: 'Access ended', sub: 'Connect again to go on adding your past runs.' },
      done: (added: number): string =>
        added === 0
          ? 'No past runs found'
          : plural(added, {
              one: `${added} past run added`,
              other: `${added} past runs added`,
            }),
      lookAgain: 'Tap to look again.',
      leftOut: 'Some Garmin activities were left out, as Garmin no longer shares them.',
    },
  },
  // On Today, when the runner has to do something
  stopped: "Your runs aren't reaching your watch. Tap to see why.",
});
