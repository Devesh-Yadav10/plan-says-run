import type { Plural } from '../../plural.js';

// The page that adds the strength workouts to openGym, and where the runner chooses it or goes back to
// the checklist. name: of a workout, the same in every language
export const openGymText = (plural: Plural) => ({
  title: 'Strength in openGym',
  // The words in quotes are those of openGym, which is in many languages too
  intro:
    'Add these workouts one after the other. In openGym, tap "Add to my routines", then come back here.',
  // In place of the buttons
  inBrowser:
    'To add these workouts to openGym, open this page in the Plan Says Run app on your phone.',
  none: 'Your plan has no more strength days.',
  exercises: (n: number) => plural(n, { one: `${n} exercise`, other: `${n} exercises` }),
  // On the button of a workout. The app can't see whether it was added in openGym
  mark: { sent: 'Sent', changed: 'Changed' },
  changedNote:
    'A workout marked "Changed" is no longer the one you sent. Delete the old one in openGym first, then add the new one.',
  // Before one is sent a second time
  again: {
    title: (name: string) => `Add ${name} again?`,
    body: "This adds a second copy to openGym. Send it again only if it isn't there.",
    confirm: 'Add again',
  },
  changed: {
    title: (name: string) => `${name} has changed`,
    body: 'Delete the old one in openGym first, then add the new one. Otherwise you have both.',
    confirm: 'Add the new one',
  },
  // On Today and the workout page, above the link with the words of changed.confirm
  changedSince: 'This workout has changed since you sent it to openGym.',
  notInstalled: "openGym isn't installed on this phone.",
  failed: "openGym couldn't be opened. Try again.",
  install: { iPhone: 'Get it in the App Store', android: 'Get it at opengym.ch' },
  // Right after setup, until every workout was sent
  later: 'Later',
  experience: {
    title: 'Lifting experience',
    note: 'This changes the exercises, sets and reps. No session of your plan changes.',
  },
  toChecklist: {
    row: 'Go back to the checklist',
    title: 'Go back to the checklist?',
    body: 'No session of your plan changes. The workouts stay in openGym.',
    confirm: 'Use the checklist',
  },
  // On a plan with the checklist
  offer: {
    what: 'openGym is a free and open-source app that guides you through strength workouts. Plan Says Run picks the exercises, and you add each workout to openGym with a tap.',
    keeps: 'No session of your plan changes.',
    use: 'Use openGym',
  },
  // Brings openGym to the front, on the screen it was on
  open: 'Open openGym',
  // Leads to the page, under that button
  notAdded: "Haven't imported it yet?",
  // In a light week, of a workout without a light version
  oneSetLess: 'Light week: one set less of each exercise.',
  // On Plan, under the title of the page. toAdd: those not sent yet or changed since
  row: {
    workouts: (n: number, toAdd: number) => {
      const workouts = plural(n, { one: `${n} workout`, other: `${n} workouts` });
      return toAdd === 0 ? workouts : `${workouts}, ${toAdd} to add`;
    },
    checklist: 'Get guided workouts instead of the checklist',
  },
  // Goes along with a workout
  note: { light: 'Same weight as in the normal workout.', raceWeek: 'Easy, without weights.' },
});
