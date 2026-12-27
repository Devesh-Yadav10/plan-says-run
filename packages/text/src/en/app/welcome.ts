import type { Device, TrainingPlace } from '../../codes.js';
import type { Rich } from '../../rich.js';

const places = (device: Device): Record<TrainingPlace, { label: string; detail: string }> => ({
  phone: {
    label: 'This phone only',
    detail:
      device === 'android'
        ? 'Start fresh. Your training is kept on this phone.'
        : 'Start fresh. Your training is kept on this iPhone.',
  },
  server: {
    label: 'My Plan Says Run server',
    detail: 'Connect a server you run, so your training stays in sync.',
  },
  file: {
    label: 'A file from before',
    detail: 'Restore an export from Plan Says Run on another phone.',
  },
});

const WITHOUT_WATCH: Rich<'strong'> = [
  { mark: 'strong', text: 'Without the Watch,' },
  " your workouts don't reach your Apple Watch.",
];

const WITHOUT_HEALTH: Rich<'strong'> = [
  { mark: 'strong', text: 'Without Health,' },
  " finished runs don't come back, so your plan can't adjust itself. You log runs by hand.",
];

// The first launch on a phone. how, without: iPhone only, except the title and the privacy line of how.
// watch: whether this phone can have an Apple Watch
export const WELCOME = {
  how: {
    eyebrow: 'Welcome',
    title: 'How Plan Says Run works',
    why: (watch: boolean): string =>
      watch
        ? 'Three parts, and what each one needs from your iPhone.'
        : 'Two parts, and what each one needs from your iPhone.',
    part: {
      plan: {
        title: 'Your plan',
        text: 'Pick a goal and Plan Says Run builds the weeks. No plan yet? Your runs still show up.',
      },
      watch: {
        title: 'On your Apple Watch',
        text: 'Each run waits in the Workout app with its paces. You just press start.',
      },
      health: {
        title: 'Back from Apple Health',
        text: 'Finished runs come back from Health, and your plan adjusts to how they went.',
      },
    },
    // Without a Watch no run comes back as the session it was planned as, so the runner links it
    healthWithoutWatch:
      'Runs you record with other apps come in through Health, ready to link to your plan.',
    privacy:
      'Your runs stay on this phone, or on your own server. They only go anywhere else if you turn that on.',
    asksNext: (watch: boolean): string =>
      watch ? 'iOS asks next: first for the Watch, then for Health.' : 'iOS asks next for Health.',
  },

  // Page 1 on Android. The title and the privacy line are those of how
  android: {
    part: {
      plan: {
        title: 'Your plan',
        text: 'Pick a goal and Plan Says Run builds the weeks.',
      },
      watch: {
        title: 'On your watch',
        text: 'Your runs go to your Garmin, COROS or Suunto, step by step with their paces. Suunto is experimental.',
      },
      afterRun: {
        title: 'After a run',
        text: 'Mark it as done, and your plan follows how it went.',
      },
    },
    connect: 'Connect your watch',
  },

  // Before going on without the Watch and Health
  without: {
    title: 'Continue without access?',
    allow: 'Allow access',
    watch: WITHOUT_WATCH,
    health: WITHOUT_HEALTH,
    later: (watch: boolean): string =>
      watch
        ? 'You can still create a plan, and allow both later in Settings.'
        : 'You can still create a plan, and allow it later in Settings.',
  },

  where: {
    eyebrow: 'Your training',
    title: 'Where should your training live?',
    why: 'You can change this later in Settings.',
    label: 'Where your training lives',
    option: places,
    pickFile: 'Choose a file to restore',
  },
};
