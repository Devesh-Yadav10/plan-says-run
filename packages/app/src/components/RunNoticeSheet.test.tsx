import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RunNoticeSheet } from './RunNoticeSheet';

const show = () => {
  const on = { onShown: vi.fn(), onContinue: vi.fn(), onNotNow: vi.fn() };
  render(<RunNoticeSheet {...on} />);
  return on;
};

it('explains the notification before the phone asks, and says that it shows', () => {
  const { onShown, onContinue, onNotNow } = show();
  expect(screen.getByRole('heading', { name: 'Know when your run is in' })).toBeTruthy();
  expect(screen.getByText(/at most twice a day\. When it's there, you get a/)).toBeTruthy();
  expect(screen.getByText(/^Your phone asks for your permission next\./)).toBeTruthy();
  expect(onShown).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(onContinue).toHaveBeenCalledOnce();
  expect(onNotNow).not.toHaveBeenCalled();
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
