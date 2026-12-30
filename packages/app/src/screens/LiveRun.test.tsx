import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { LiveMessage, LivePress } from '@plansays/capacitor-watch';
import { LOST_AFTER_MS, liveView } from '../lib/live/liveView';
import type { Press } from '../lib/live/liveView';
import {
  RECORDED,
  afterPlan,
  easyMessage,
  liveMessage,
  openMessage,
  walkMessage,
} from '../test/liveRun';
import { LivePage } from './LiveRun';

const show = (message: LiveMessage, { ageMs = 0, presses = [] as Press[] } = {}) => {
  const onPress = vi.fn<(kind: LivePress) => void>();
  const { container } = render(
    <LivePage view={liveView(message, ageMs, presses)} date="2026-12-29" onPress={onPress} />,
  );
  const text = (selector: string) =>
    container.querySelector<HTMLElement>(selector)?.innerText.replaceAll('\u00a0', ' ');
  return { onPress, container, text };
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const title = () =>
  screen.getByRole('heading', { level: 1 }).textContent?.replaceAll('\u00a0', ' ');

it('shows the speed to set, what is left, what comes next and the figures', () => {
  const { text, onPress } = show(RECORDED);
  expect(title()).toBe('Rep 3 of 6 · 800 m');
  expect(text('.live-speed')).toBe('11.8');
  expect(text('.live-unit p')).toBe('km/h');
  expect(text('.live-left')).toBe('610 m left');
  expect(screen.getByText(/^Next: walk/)).toBeTruthy();
  expect(screen.getByText('Distance')).toBeTruthy();
  expect(screen.getByText('Heart rate')).toBeTruthy();
  for (const name of ['Slower', 'Pause', 'Faster', 'Next step', 'Back to 12.1'])
    fireEvent.click(button(name));
  expect(onPress.mock.calls.flat()).toEqual([
    'slower',
    'pause',
    'faster',
    'nextStep',
    'backToPlanned',
  ]);
  expect(screen.getByRole('link', { name: 'Back to Today' }).getAttribute('href')).toMatch(
    /^#\/today/,
  );
});

it('has the colour of the step under it, and of the next one in its place', () => {
  const { container } = show(RECORDED);
  expect(container.querySelector<HTMLElement>('.live')?.style.background).toContain('--fill-5');
  expect(container.querySelector<HTMLElement>('.live-next')?.style.background).toContain(
    '--fill-1',
  );
});

it('names an easy run by its effort, at its limit, without a next step', () => {
  const { text } = show(easyMessage());
  expect(title()).toBe('Easy · 7.5 km');
  expect(text('.live-unit p')).toBe('km/h at most');
  expect(screen.queryByText(/^Next:/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Next step' })).toBeNull();
});

it('calls a step without a speed a walk', () => {
  show(walkMessage());
  expect(title()).toBe('Walk · 2:00');
});

it('counts an open step up, without a bar or a length', () => {
  const { text, container } = show(openMessage());
  expect(title()).toBe('Walk');
  expect(text('.live-left')).toBe('0:36 so far');
  expect(container.querySelector('.live-track')).toBeNull();
});

it.each([606.8, 26])('gives no length to an open step that comes next: %s m left', (leftMetres) => {
  const { steps } = openMessage();
  const { container } = show(liveMessage({ steps, state: { leftMetres } }));
  const said = container.textContent;
  expect(said).toContain('5.0');
  expect(said).not.toMatch(/undefined| for /);
});

it('gives the last ten seconds to the next step, and says it once', () => {
  const { text } = show(liveMessage({ state: { leftMetres: 26 } }));
  expect(text('.live-speed-now')).toBe('11.8 km/h now');
  expect(text('.live-left')).toBe('26 m left');
  expect(text('.live-countdown')).toBe('Walk in 8');
  expect(text('.live-speed')).toBe('5.0');
  expect(screen.getByRole('status').textContent?.replaceAll('\u00a0', ' ')).toBe(
    'Next: walk, 5.0 km/h',
  );
  expect(button('Pause').disabled).toBe(false);
});

it('offers to go on while paused', () => {
  const { onPress } = show(liveMessage({ state: { phase: 'paused' } }));
  expect(title()).toBe('Paused');
  fireEvent.click(button('Go on'));
  expect(onPress).toHaveBeenCalledExactlyOnceWith('resume');
});

it('shows that a press waits, and takes only the speed again meanwhile', () => {
  const { onPress } = show(RECORDED, {
    presses: [
      { key: 1, kind: 'pause' },
      { key: 2, kind: 'faster', id: 'B' },
    ],
  });
  expect(button('Pause').getAttribute('aria-busy')).toBe('true');
  expect(button('Faster').getAttribute('aria-busy')).toBe('true');
  expect(button('Slower').getAttribute('aria-busy')).toBeNull();
  fireEvent.click(button('Pause'));
  fireEvent.click(button('Faster'));
  expect(onPress.mock.calls.flat()).toEqual(['faster']);
});

it('says that the watch is lost, with every button off', () => {
  const { container } = show(RECORDED, { ageMs: LOST_AFTER_MS });
  expect(container.querySelector('[data-lost]')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe(
    'No connection to your watch. It keeps recording your run.',
  );
  expect(screen.queryByText(/^Next: walk/)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
  for (const b of screen.getAllByRole<HTMLButtonElement>('button')) expect(b.disabled).toBe(true);
});

it('shows the whole run once the plan is done, without buttons', () => {
  const { text } = show(afterPlan('planDone'));
  expect(title()).toBe('Plan done');
  expect(text('.live-total')).toBe('8.62 km');
  expect(text('.live-time')).toBe('52:10');
  expect(screen.getByText('Finish on your watch, or keep running there.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('counts what is run after the plan', () => {
  const { text } = show(afterPlan('extra', { stepMetres: 405 }));
  expect(title()).toBe('After the plan');
  expect(text('.live-left')).toBe('0.40 km more');
});
