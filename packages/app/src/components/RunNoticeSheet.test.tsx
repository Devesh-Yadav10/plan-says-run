import { fireEvent, render, screen } from '@testing-library/react';
import type { PhoneQuestions, RunCheckPlaces } from '@plansays/text';
import { expect, it, vi } from 'vitest';
import { RunNoticeSheet } from './RunNoticeSheet';

const ONLY_INTERVALS = { intervals: true, health: false };
const show = (
  looksAt: RunCheckPlaces = ONLY_INTERVALS,
  asks: PhoneQuestions = { notifications: true, background: false },
) => {
  const on = { onShown: vi.fn(), onContinue: vi.fn(), onNotNow: vi.fn() };
  render(<RunNoticeSheet looksAt={looksAt} asks={asks} {...on} />);
  return on;
};

it('explains the notification before the phone asks, and says that it shows', () => {
  const { onShown, onContinue, onNotNow } = show();
  expect(screen.getByRole('heading', { name: 'Know when your run is in' })).toBeTruthy();
  expect(screen.getByText(/at most twice a day\. When it's there, you get a/)).toBeTruthy();
  expect(screen.getByText(/^Your phone asks for your permission next\./)).toBeTruthy();
  expect(screen.queryByText(/Health Connect/)).toBeNull();
  expect(onShown).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(onContinue).toHaveBeenCalledOnce();
  expect(onNotNow).not.toHaveBeenCalled();
});

it('names only Health Connect, and both questions, when that is the one that is on', () => {
  show({ intervals: false, health: true }, { notifications: true, background: true });
  expect(screen.getByText(/in Health Connect .* sends nothing anywhere/)).toBeTruthy();
  expect(screen.getByText(/^Android asks two things next/)).toBeTruthy();
  expect(screen.queryByText(/intervals\.icu/)).toBeNull();
});

it('says that the checks start with Continue on a phone that asks nothing', () => {
  show(ONLY_INTERVALS, { notifications: false, background: false });
  expect(screen.getByText(/^The checks start when you tap Continue\./)).toBeTruthy();
  expect(screen.queryByText(/asks for your permission/)).toBeNull();
});

it.each([
  ['Not now', () => fireEvent.click(screen.getByRole('button', { name: 'Not now' }))],
  ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
])('asks for nothing after %s', (_, leave) => {
  const { onContinue, onNotNow } = show();
  leave();
  expect(onNotNow).toHaveBeenCalledOnce();
  expect(onContinue).not.toHaveBeenCalled();
});
