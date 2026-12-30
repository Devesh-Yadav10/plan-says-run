import { textFor } from '../../text.js';

const { live } = textFor('en');

it('says where the run stands', () => {
  expect([live.rep(3, 6), live.paused, live.extra, live.planDone]).toEqual([
    'Rep 3 of 6',
    'Paused',
    'After the plan',
    'Plan done',
  ]);
  expect([live.limit('km/h'), live.now('km/h'), live.during('km/h', '2:00')]).toEqual([
    'km/h at most',
    'km/h now',
    'km/h for 2:00',
  ]);
  expect(live.backTo('12.1')).toBe('Back to 12.1');
  expect([live.left('420 m'), live.more('0.4 km'), live.soFar('3:05')]).toEqual([
    [{ mark: 'strong', text: '420 m' }, ' left'],
    [{ mark: 'strong', text: '0.4 km' }, ' more'],
    [{ mark: 'strong', text: '3:05' }, ' so far'],
  ]);
});

it('says what comes next', () => {
  expect(live.next).toEqual({
    run: 'Next: run',
    walk: 'Next: walk',
    recover: 'Next: recovery',
    warmup: 'Next: warm-up',
    cooldown: 'Next: cool-down',
  });
  expect(live.soon).toEqual({
    run: 'Run in',
    walk: 'Walk in',
    recover: 'Recovery in',
    warmup: 'Warm-up in',
    cooldown: 'Cool-down in',
  });
});

it('names the buttons, the row and the notification', () => {
  expect([live.slower, live.faster, live.pause, live.resume, live.nextStep]).toEqual([
    'Slower',
    'Faster',
    'Pause',
    'Go on',
    'Next step',
  ]);
  expect([...live.lost, live.finish]).toEqual([
    'No connection to your watch.',
    'It keeps recording your run.',
    'Finish on your watch, or keep running there.',
  ]);
  expect(live.row).toEqual({
    title: 'Treadmill run in progress',
    sub: 'Speed, distance and buttons',
  });
  expect(live.notification).toEqual({
    title: 'Your treadmill run has started',
    body: 'Tap to see your speed and what is left.',
  });
});

it('says how much of the workout is done', () => {
  expect(live.workoutDone(36)).toBe('36% of the workout done');
});
