import { cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ name: 'android' }));
vi.mock('@capacitor/core', async (original) => ({
  ...(await original<typeof import('@capacitor/core')>()),
  Capacitor: {
    getPlatform: () => platform.name,
    isNativePlatform: () => platform.name !== 'web',
  },
}));
const saving = vi.hoisted(() => ({ now: false }));
vi.mock('./export/saveFile', () => ({ isSaving: () => saving.now }));

import { BackLink } from '../components/BackLink';
import { Sheet } from '../components/Sheet';
import { renderStep } from '../test/setupFlow';
import { followAndroidBack } from './androidBack';
import { followPlace, openPlace, pushHash } from './navigation';
import { blockSaving, holdStorage, unblockSaving } from './storage';

let stop: () => void = () => undefined;
const openOn = (...hashes: [string, ...string[]]) => {
  stop();
  history.replaceState(null, '', hashes[0]);
  openPlace();
  stop = followPlace(() => undefined);
  for (const hash of hashes.slice(1)) pushHash(hash);
};

beforeEach(() => {
  platform.name = 'android';
  saving.now = false;
  openOn('#/today');
  followAndroidBack();
});
afterEach(() => {
  cleanup();
  stop();
  delete window.plansaysBack;
  vi.restoreAllMocks();
});

const press = () => window.plansaysBack?.();
const page = () => window.location.hash;

const TestSheet = ({ onClose, busy = false }: { onClose: () => void; busy?: boolean }) => {
  const [open, setOpen] = useState(true);
  const close = () => {
    onClose();
    setOpen(false);
  };
  return open ? (
    <Sheet title="Adjust" onClose={busy ? undefined : close}>
      Inside
    </Sheet>
  ) : null;
};
const settings = () => render(<BackLink className="icon-button" href="#/today" label="Today" />);

it.each(['ios', 'web'])('leaves Back alone on %s', (name) => {
  delete window.plansaysBack;
  platform.name = name;
  followAndroidBack();
  expect(window.plansaysBack).toBeUndefined();
});

it('leaves the app on a tab', () => {
  expect(press()).toBe('leave');
  pushHash('#/settings');
  pushHash('#/plan');
  expect(press()).toBe('leave');
  expect(page()).toBe('#/plan');
});

it('closes an open sheet once, and leaves the page under it', () => {
  const onClose = vi.fn();
  openOn('#/today', '#/settings');
  settings();
  render(<TestSheet onClose={onClose} />);
  expect(press()).toBe('handled');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onClose).toHaveBeenCalledOnce();
  expect(page()).toBe('#/settings');
});

it('closes the sheet on top first', () => {
  const under = vi.fn();
  const top = vi.fn();
  render(<TestSheet onClose={under} />);
  render(<TestSheet onClose={top} />);
  press();
  expect(top).toHaveBeenCalledOnce();
  expect(under).not.toHaveBeenCalled();
  press();
  expect(under).toHaveBeenCalledOnce();
  expect(press()).toBe('leave');
});

it('changes nothing while a sheet is busy', () => {
  const onClose = vi.fn();
  openOn('#/today', '#/settings');
  settings();
  render(<TestSheet busy onClose={onClose} />);
  expect(press()).toBe('handled');
  screen.getByRole('dialog');
  expect(onClose).not.toHaveBeenCalled();
  expect(page()).toBe('#/settings');
});

it('changes nothing while a restore or a delete holds the storage', async () => {
  const onClose = vi.fn();
  openOn('#/today', '#/settings');
  settings();
  render(<TestSheet onClose={onClose} />);
  const hold = holdStorage();
  try {
    expect(press()).toBe('handled');
    expect(onClose).not.toHaveBeenCalled();
    expect(page()).toBe('#/settings');
  } finally {
    hold.release();
  }
  press();
  expect(onClose).toHaveBeenCalledOnce();
  expect(press()).toBe('handled');
  await vi.waitFor(() => expect(page()).toBe('#/today'));
});

it('changes nothing while a file is being saved', () => {
  openOn('#/today', '#/settings');
  settings();
  saving.now = true;
  expect(press()).toBe('handled');
  expect(page()).toBe('#/settings');
});

it('still goes back when the training cannot be saved for now', async () => {
  openOn('#/today', '#/settings');
  settings();
  blockSaving({ key: 'plansays.format', value: '8' });
  try {
    expect(press()).toBe('handled');
    await vi.waitFor(() => expect(page()).toBe('#/today'));
  } finally {
    await unblockSaving();
  }
});

it("does what the page's Back does, to the page it came from", async () => {
  openOn('#/plan', '#/settings');
  settings();
  expect(press()).toBe('handled');
  await vi.waitFor(() => expect(page()).toBe('#/plan'));
});

it('goes back once for two presses at once', () => {
  openOn('#/plan', '#/settings', '#/settings/data');
  settings();
  // A browser goes back later; this one at once
  const goBack = vi.spyOn(history, 'back').mockImplementation(() => undefined);
  expect(press()).toBe('handled');
  expect(press()).toBe('handled');
  expect(goBack).toHaveBeenCalledOnce();
});

it("goes to the page's parent with nothing before it", () => {
  openOn('#/settings');
  settings();
  expect(press()).toBe('handled');
  expect(page()).toBe('#/today');
});

it('leaves the app when Back would stay on the page', () => {
  openOn('#/today');
  settings();
  expect(press()).toBe('leave');
});

it('goes one step back in setup', async () => {
  openOn('#/plan', '#/setup/kind', '#/setup/race');
  renderStep('race', { mode: 'new', kind: 'race' });
  expect(press()).toBe('handled');
  await vi.waitFor(() => expect(page()).toBe('#/setup/kind'));
});

it('goes to the step before after a jump, as the button does', () => {
  openOn('#/setup/race');
  renderStep('race', { mode: 'new', kind: 'race' });
  expect(press()).toBe('handled');
  expect(page()).toBe('#/setup/kind');
});

it('leaves the app from the loading screen', () => {
  openOn('#/today', '#/settings');
  settings();
  const splash = document.createElement('div');
  splash.id = 'splash';
  document.body.append(splash);
  try {
    expect(press()).toBe('leave');
    expect(page()).toBe('#/settings');
  } finally {
    splash.remove();
  }
});
