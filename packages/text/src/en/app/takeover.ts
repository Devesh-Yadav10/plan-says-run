import type { DistanceUnit, IsoDate } from '@plansays/engine';
import type { AnswerSource, TakeoverProblem } from '../../codes.js';
import { typedDistance as typedDistanceIn } from '../../answers.js';
import type { Format } from '../../format.js';
import type { Plural } from '../../plural.js';

const PROBLEMS: Record<TakeoverProblem, string> = {
  notRunna:
    "This isn't a Runna export. Choose the zip from Runna's email as it is, not a file from inside it.",
  damaged: "This zip is damaged. Download it again from Runna's email.",
  tooLarge: 'This file is too large to read here.',
  unsupported:
    "This zip can't be opened here. Update your phone or your browser, then choose it again.",
  failed: "Couldn't read the file. Download it again from Runna's email, then choose it again.",
  noRoom:
    "There isn't enough space for your runs, so nothing was added. Free up some space, then try again.",
  notSaved:
    "Couldn't save everything. Free up some space, then try again. What is in already won't be added twice.",
};

const SOURCES: Record<AnswerSource, string> = {
  file: 'From Runna',
  suggestion: 'Our suggestion',
  planHere: 'From your plan here',
};

// Going on here from a plan made in Runna. Its name says only where the data comes from
export function takeoverText(f: Format, plural: Plural) {
  const runs = (n: number) => plural(n, { one: `${n} run`, other: `${n} runs` });
  const activities = (n: number) =>
    plural(n, { one: `${n} other activity`, other: `${n} other activities` });
  const typedDistance = typedDistanceIn(f, 1);
  return {
    // On the first page of setup
    row: { title: 'Coming from Runna?', sub: 'Bring your runs, and go on with your plan here.' },
    // In Your data
    dataRow: 'Bring your data from Runna',

    // Above the question of each page
    eyebrow: 'Coming from Runna',
    import: {
      title: 'Bring your training along',
      why: 'Go on in the week you are in, with everything you have run so far.',
      steps: [
        'In the Runna app, tap your profile picture, scroll down and choose “Download your data”.',
        'Runna sends you an email with a link. That can take a few hours. Save the zip on this device.',
        "Choose the zip here. You don't need to unpack it.",
      ],
      // own: a server of the runner's
      privacy: (goes: 'nowhere' | 'ownServer'): string =>
        goes === 'nowhere'
          ? 'The file is read on this device and not sent anywhere.'
          : 'The file is read on this device. What you bring in also goes to your own server.',
      choose: 'Choose the zip',
      again: 'Choose the zip once more. The answers you gave are still here.',
      reading: 'Reading…',
      progress: (done: number, of: number) => `Reading ${done} of ${of}…`,
      problem: PROBLEMS,
    },

    review: {
      // Without a plan to go on with, in place of its name
      noPlanTitle: 'What comes in',
      goesOn: (week: number, weeks: number, race: IsoDate) =>
        `You go on in week ${week} of ${weeks}, up to your race on ${f.date(race, 'weekdayShort')}.`,
      noPlanWhy: {
        over: 'Your plan in Runna is over, so there is nothing to go on with. Your runs can still come in.',
        ahead:
          "Your plan in Runna hasn't started yet. Bring in your runs, then set the plan up here with its answers.",
        none: 'Your plan in Runna has no race to go on to. Your runs can still come in.',
      },
      bringsIn: 'What comes in',
      workouts: (n: number) =>
        plural(n, {
          one: `${n} workout of this plan, as done`,
          other: `${n} workouts of this plan, as done`,
        }),
      runs: (n: number, since: IsoDate) => `${runs(n)} since ${f.date(since, 'dayMonthYear')}`,
      activities,
      // Of the runs in the file
      alreadyHere: (n: number) =>
        plural(n, { one: `${n} run is here already`, other: `${n} runs are here already` }),
      nothing: 'No runs',
      staysOut: 'What stays out',
      left: {
        strava: (n: number) =>
          plural(n, {
            one: `${n} activity that came from Strava`,
            other: `${n} activities that came from Strava`,
          }),
        unreadable: (n: number) =>
          plural(n, {
            one: `${n} activity that couldn't be read`,
            other: `${n} activities that couldn't be read`,
          }),
        tracks: (n: number) =>
          plural(n, {
            one: `The pace and heart rate curve of ${n} run, which couldn't be read`,
            other: `The pace and heart rate curves of ${n} runs, which couldn't be read`,
          }),
        textNotUnderstood: (n: number) =>
          plural(n, {
            one: `The steps of ${n} workout, which couldn't be read`,
            other: `The steps of ${n} workouts, which couldn't be read`,
          }),
      },
      toAnswer: 'Still to answer',
      comingWeeks: 'The coming weeks',
      // km: a week
      startsFrom: (km: number, unit: DistanceUnit) =>
        `Goes on from ${typedDistance(km, unit)} a week`,
      fromRuns: 'From your runs of the last weeks',
      fromYou: 'Your own answer',
      easeBack: { title: 'Ease back in', sub: 'Start with shorter and easier runs.' },
      source: SOURCES,

      replace: 'Replace my plan',
      update: 'Update my plan',
      onlyRuns: 'Only add my runs',
      setUp: 'Add my runs and set up a plan',
      saving: 'Adding your runs…',
      savingProgress: (done: number, of: number) => `Adding ${done} of ${of} runs…`,
    },

    distance: {
      title: 'How much do you run a week?',
      why: 'The plan goes on from this distance and builds up from there.',
      field: { km: 'Weekly distance, km', mi: 'Weekly distance, miles' } satisfies Record<
        DistanceUnit,
        string
      >,
      useRuns: 'Go by my runs',
    },

    results: {
      label: 'Your results',
      other: 'Another result',
    },

    replaceSheet: {
      replaceTitle: 'Replace your plan?',
      updateTitle: 'Update your plan?',
      removeTitle: 'Remove your next plan?',
      // Under the name of the plan here
      toPastPlans:
        "It moves to Past plans with everything you did. You can still look at it there, but you can't go on with it.",
      // Under the name of the plan that was to come after it
      linedUp: 'The plan you lined up next is removed. You can set it up again later.',
      plan: 'Your plan here',
      next: 'Your next plan',
    },

    // Shown once after it
    brought: {
      runs: (n: number) =>
        plural(n, { one: `${n} run came in from Runna.`, other: `${n} runs came in from Runna.` }),
      runsAndMore: (n: number, others: number) =>
        `${runs(n)} and ${activities(others)} came in from Runna.`,
      nothingNew: 'Everything in the Runna file was here already.',
      // After one of the sentences above. n: the runs
      withoutTracks: (n: number) =>
        plural(n, {
          one: `There wasn't enough space for the pace and heart rate curve of ${n} older run.`,
          other: `There wasn't enough space for the pace and heart rate curves of ${n} older runs.`,
        }),
    },
  };
}
