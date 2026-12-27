import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { GarminSync } from '../lib/intervals/useIntervalsSync';
import { garminSync } from '../test/garminSync';
import { GarminConnectSteps } from './GarminConnectSteps';

const show = (overrides: Partial<GarminSync> = {}) => {
  const garmin = garminSync(overrides);
  render(<GarminConnectSteps garmin={garmin} />);
  return garmin;
};

afterEach(cleanup);

it('links the watch at intervals.icu first, then connects intervals.icu', () => {
  const garmin = show();
  const link = screen.getByRole('link', { name: /^1\. Link your watch at intervals\.icu/ });
  expect(link.getAttribute('href')).toBe('https://intervals.icu/settings/connections');
  fireEvent.click(screen.getByRole('button', { name: /^2\. Connect intervals\.icu/ }));
  expect(garmin.connect).toHaveBeenCalledOnce();
});

it('says what is sent, until there is something to say of the last connect', () => {
  show();
  expect(screen.getByRole('status').textContent).toMatch(/^Your planned runs go to intervals\.icu/);
  cleanup();
  show({ problem: 'offline' });
  expect(screen.getByRole('status').textContent).toBe(
    "Can't reach intervals.icu. Check your connection and try again.",
  );
});
