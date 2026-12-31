import type { IsoDate } from '@plansays/engine';
import type { Format } from '../../format.js';
import type { Plural } from '../../plural.js';

// The page about the strength sessions: the workouts to add to openGym, or the offer to use it.
// name: of a workout, the same in every language
export const openGymText = (f: Format, plural: Plural) => ({
  title: 'Strength',
  // The words in quotes are those of openGym, which is in many languages too
  intro:
    'Add these workouts one after the other. In openGym, tap "Add to my routines", then come back here.',
  // In place of the buttons
  inBrowser:
    'To add these workouts to openGym, open this page in the Plan Says Run app on your phone.',
  // In place of the workouts, with a button that leads to the settings
  none: 'Your plan has no strength sessions from today on.',
  add: 'Add strength',
  // The page with what setup asks about strength, for the plan that runs
  settings: 'Strength settings',
  // While a change of strength is ahead, and with it the workouts
  newFrom: (date: IsoDate) =>
    `These workouts are for your sessions from ${f.date(date, 'weekdayShort')}.`,
  exercises: (n: number) => plural(n, { one: `${n} exercise`, other: `${n} exercises` }),
  // On the button of a workout. The app can't see whether it was added in openGym
  mark: { sent: 'Sent', changed: 'Changed' },
  // from: the day the new one is for, while sessions before it still use the old one
  changedNote: (from?: IsoDate) =>
    `A workout marked "Changed" is no longer the one you sent. ${
      from === undefined
        ? 'Delete the old one in openGym first, then add the new one.'
        : 'Keep the old one in openGym until then, and delete it afterwards.'
    }`,
  // Before one is sent a second time
  again: {
    title: (name: string) => `Add ${name} again?`,
    body: () => "This adds a second copy to openGym. Send it again only if it isn't there.",
    confirm: 'Add again',
  },
  changed: {
    title: (name: string) => `${name} has changed`,
    body: (from?: IsoDate) =>
      from === undefined
        ? 'Delete the old one in openGym first, then add the new one. Otherwise you have both.'
        : `Keep the old one in openGym until ${f.date(from, 'weekdayShort')}, then delete it. Until then you have both.`,
    confirm: 'Add the new one',
  },
  // On Today and the workout page, above the link with the words of changed.confirm
  changedSince: 'This workout has changed since you sent it to openGym.',
  notInstalled: "openGym isn't installed on this phone.",
  failed: "openGym couldn't be opened. Try again.",
  install: { iPhone: 'Get it in the App Store', android: 'Get it at opengym.ch' },
  // Right after setup, until every workout was sent
  later: 'Later',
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
