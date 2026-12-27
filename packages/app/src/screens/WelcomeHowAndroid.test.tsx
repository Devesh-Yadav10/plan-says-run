import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ServerSync } from '../components/ServerGroup';
import type { GarminSync } from '../lib/intervals/useIntervalsSync';
import { pressBack } from '../lib/navigation';
import { garminSync } from '../test/garminSync';
import { Welcome } from './Welcome';

const HOW = 'How Plan Says Run works';
const WHERE = 'Where should your training live?';

function show(first: Partial<GarminSync> = {}) {
  const server: ServerSync = {
    sync: undefined,
    status: undefined,
    connect: vi.fn(),
    disconnect: vi.fn(() => Promise.resolve()),
    flow: () => ({
      connect: vi.fn(),
      finishChoice: vi.fn(),
      abandonChoice: vi.fn(),
      resumeChoice: vi.fn(),
    }),
  };
  const garmin = garminSync(first);
  const page = (over: Partial<GarminSync> = {}) => (
    <Welcome garmin={{ ...garmin, ...over }} server={server} onDone={vi.fn()} />
  );
  const { rerender } = render(page());
  return { garmin, becomes: (over: Partial<GarminSync>) => rerender(page(over)) };
}

const heading = (name: string) => screen.getByRole('heading', { level: 1, name });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const sheet = () => within(screen.getByRole('dialog', { name: 'Connect your watch' }));

afterEach(cleanup);

it('explains the plan, the watch and what follows a run', () => {
  show();
  heading(HOW);
  screen.getByText('Welcome');
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Your plan Pick a goal and Plan Says Run builds the weeks.',
    'On your watch Your runs go to your Garmin, COROS or Suunto, step by step with their paces. Suunto is experimental.',
    'After a run Mark it as done, and your plan follows how it went.',
  ]);
  screen.getByText(
    'Your runs stay on this phone, or on your own server. They only go anywhere else if you turn that on.',
  );
  screen.getByRole('progressbar', { name: 'Step 1 of 2' });
  screen.getByRole('button', { name: 'Connect your watch' });
  screen.getByRole('button', { name: 'Not now' });
  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  expect(document.body.textContent).not.toMatch(/iPhone|iOS|Apple|Health/);
});

it('Not now opens page 2 without a sheet', () => {
  const { garmin } = show();
  click('Not now');
  heading(WHERE);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(garmin.connect).not.toHaveBeenCalled();
});

it('Connect your watch opens a sheet with the two steps', () => {
  const { garmin } = show();
  click('Connect your watch');
  sheet().getByRole('link', { name: /^1\. Link your watch at intervals\.icu/ });
  sheet().getByText(/^Your planned runs go to intervals\.icu/);
  fireEvent.click(sheet().getByRole('button', { name: /^2\. Connect intervals\.icu/ }));
  expect(garmin.connect).toHaveBeenCalledOnce();
  heading(HOW);
});

it('a connection closes the sheet and opens page 2, and Back shows page 1 as connected', () => {
  const { becomes } = show();
  click('Connect your watch');
  becomes({ connecting: true });
  heading(HOW);
  becomes({ name: 'Anna' });
  heading(WHERE);
  expect(screen.queryByRole('dialog')).toBeNull();

  act(() => expect(pressBack()).toBe(true));
  heading(HOW);
  expect(screen.getAllByRole('listitem')[1]?.textContent).toBe('On your watch Connected');
  expect(screen.queryByRole('button', { name: 'Connect your watch' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
  click('Continue');
  heading(WHERE);
});

it('a cancelled sign-in leaves the sheet open', () => {
  const { becomes } = show();
  click('Connect your watch');
  becomes({ connecting: true });
  becomes({ connecting: false });
  sheet().getByRole('button', { name: /^2\. Connect intervals\.icu/ });
  heading(HOW);
});

it('a failed sign-in leaves the sheet open and says why', () => {
  const { becomes } = show();
  click('Connect your watch');
  becomes({ problem: 'noSignIn' });
  sheet().getByText("The sign-in didn't finish. Try again.");
  heading(HOW);
});

it('closing the sheet stays on page 1', async () => {
  show();
  click('Connect your watch');
  fireEvent.click(sheet().getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  heading(HOW);
});

it('a watch disconnected before can be connected again', () => {
  show({ removal: 'left' });
  click('Connect your watch');
  sheet().getByText(/^Runs of the next 14 days may still be in intervals\.icu/);
});
