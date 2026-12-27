import { textFor } from '../../text.js';

const { welcome } = textFor('en');

it('explains the parts with and without a Watch', () => {
  const { how } = welcome;
  expect([how.why(true), how.why(false)]).toEqual([
    'Three parts, and what each one needs from your iPhone.',
    'Two parts, and what each one needs from your iPhone.',
  ]);
  expect([how.asksNext(true), how.asksNext(false)]).toEqual([
    'iOS asks next: first for the Watch, then for Health.',
    'iOS asks next for Health.',
  ]);
});

it('says what is missing without access, the first words in bold', () => {
  const { without } = welcome;
  expect(without.watch).toEqual([
    { mark: 'strong', text: 'Without the Watch,' },
    " your workouts don't reach your Apple Watch.",
  ]);
  expect(without.health).toEqual([
    { mark: 'strong', text: 'Without Health,' },
    " finished runs don't come back, so your plan can't adjust itself. You log runs by hand.",
  ]);
  expect([without.later(true), without.later(false)]).toEqual([
    'You can still create a plan, and allow both later in Settings.',
    'You can still create a plan, and allow it later in Settings.',
  ]);
});

it('explains the parts on Android', () => {
  expect(welcome.android).toEqual({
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
  });
});

it('names the phone that the training is kept on', () => {
  const { option } = welcome.where;
  expect(option('iPhone').phone.detail).toBe('Start fresh. Your training is kept on this iPhone.');
  expect(option('android').phone.detail).toBe('Start fresh. Your training is kept on this phone.');
});
