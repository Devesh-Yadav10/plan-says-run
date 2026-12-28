import type { IsoDate } from '@plansays/engine';
import type { HealthConnectPart } from '../../codes.js';
import type { Format } from '../../format.js';
import type { Plural } from '../../plural.js';

// As Android names them where they are allowed
const PARTS: Record<HealthConnectPart, string> = {
  distance: 'distance',
  heartRate: 'heart rate',
  speed: 'speed',
  elevation: 'elevation gained',
};

// Health Connect, where Android keeps what running and watch apps save
export const healthConnectText = (f: Format, plural: Plural) => ({
  // The row in Settings: how it stands, and in short what is wrong. The page behind it says the rest
  row: {
    on: 'On',
    off: 'Off',
    missing: 'Not everything is allowed',
    noAnswer: "Didn't answer",
  },
  unavailable: 'Not available on this phone',
  // Up to Android 13 it is an app of its own
  install: {
    title: 'Install Health Connect',
    sub: 'It is an app from Google, in the Play Store. Come back here once you have it.',
  },
  update: {
    title: 'Update Health Connect',
    sub: 'Plan Says Run needs a newer version. You find it in the Play Store.',
  },
  // Not connected yet
  offer: {
    title: 'Get your finished runs',
    sub: 'From your running app or the app of your watch',
  },
  connecting: 'Connecting…',
  // The word in quotes is Android's name for runs and other workouts
  refused:
    'Your runs weren\'t allowed. Try again. If Android no longer asks, open Health Connect and allow "Exercise" for Plan Says Run first.',
  // Connecting or disconnecting. Right after a disconnect Android can still be taking the permissions away
  failed:
    'Something went wrong with Health Connect. Try again in a moment. If it keeps failing, close Plan Says Run and open it again.',
  open: 'Open Health Connect',
  // While connected
  noAnswer: {
    title: "Health Connect didn't answer",
    sub: 'Plan Says Run will try again the next time you open it.',
  },
  since: (day: IsoDate): string => `Runs since ${f.date(day, 'shortYear')}`,
  missing: (parts: readonly HealthConnectPart[]): string =>
    `Not allowed: ${parts.map((part) => PARTS[part]).join(', ')}. Tap to allow it in Health Connect.`,
  waiting: (runs: number): string =>
    plural(runs, {
      one: `${runs} run is waiting for its distance`,
      other: `${runs} runs are waiting for their distance`,
    }),
  note: 'New runs come in when you open Plan Says Run, and mark their planned session as done. For that, your running app or the app of your watch has to share them with Health Connect. You turn that on in that app. A run that also comes in through intervals.icu counts once. This is experimental.',
  // Before Android asks. Between the two stands privacy.kept
  ask: {
    title: 'Get your runs from Health Connect',
    reads:
      'Plan Says Run reads your runs and other workouts there, with their distance, pace, heart rate and climb. It never reads the route of a run, and writes nothing to Health Connect.',
    next: 'Android asks next what you allow. "Exercise" is needed for your runs, and "Distance" to mark planned sessions as done. You can leave out the rest.',
  },
  disconnect: {
    action: 'Disconnect',
    title: 'Disconnect Health Connect?',
    note: 'No new runs come in from there. Runs already here stay. If you connect again later, runs from that day on come in.',
  },
  // In the welcome, in the row on what follows a run
  welcome: {
    offer:
      'Finished runs can come back from Health Connect and mark their session as done. This is experimental.',
    connect: 'Connect Health Connect',
    // For a screen reader; begins with the words of the button
    connectSpoken: 'Connect Health Connect',
    connected: 'Health Connect is connected. Your finished runs come back from there.',
    refused: "Your runs weren't allowed. You can still allow them later in Settings.",
  },
  // Android's own permission screens link to this page. health_privacy.xml of the Android app has a copy
  privacy: {
    title: 'Your data from Health Connect',
    read: 'Plan Says Run reads your runs and other workouts from Health Connect, with their distance, speed, heart rate and climb. It uses them to mark your planned runs as done and to show your training.',
    notRead: 'It never reads the route of a run, and writes nothing to Health Connect.',
    kept: 'What it reads stays on this phone and in its encrypted backup. Only if you connect your own server does it go there too.',
    never: 'It is never used for advertising and never sold.',
    link: 'Read the whole privacy page',
  },
});
