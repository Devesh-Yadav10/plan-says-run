import { Capacitor } from '@capacitor/core';
import { strengthWorkout } from '@plansays/engine';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveSent } from '../lib/openGym/sent';
import { readWriteStorage } from '../lib/storage';
import { fixturePlans } from '../test/plans';
import { OpenGymActions } from './OpenGymActions';

const { open } = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@plansays/capacitor-watch', () => ({ OpenLink: { open } }));

const DATE = '2026-11-25';
const LEGS = strengthWorkout(fixturePlans.benchmark.request, 'some', 'legs');
const show = (oneSetLess = false) =>
  render(<OpenGymActions workout={LEGS} date={DATE} oneSetLess={oneSetLess} />);
const openButton = () => screen.queryByRole('button', { name: 'Open openGym' });
const tap = () => act(async () => void fireEvent.click(openButton() as HTMLElement));

beforeEach(() => {
  localStorage.clear();
  open.mockReset().mockResolvedValue({ opened: true });
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('opens openGym, and leads to the page that adds the workouts', async () => {
  show();
  await tap();
  expect(open).toHaveBeenCalledExactlyOnceWith({ url: 'opengym://home' });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('link', { name: "Haven't imported it yet?" }).getAttribute('href')).toBe(
    `#/opengym?date=${DATE}`,
  );
});

it('says in place that openGym is not installed, until it opens', async () => {
  open.mockResolvedValueOnce({ opened: false });
  show();
  await tap();
  expect(screen.getByRole('alert').textContent).toContain("openGym isn't installed");
  await tap();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('scrolls to why openGym did not open, as it can be below the screen', async () => {
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockReturnValue(undefined);
  open.mockResolvedValueOnce({ opened: false });
  show();
  expect(scroll).not.toHaveBeenCalled();
  await tap();
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
  expect(scroll.mock.contexts[0]).toHaveProperty('className', 'open-gym-problem');
});

it('leaves only the link in a browser', () => {
  vi.mocked(Capacitor.getPlatform).mockReturnValue('web');
  show();
  expect(openButton()).toBeNull();
  expect(screen.getByRole('link', { name: "Haven't imported it yet?" })).toBeTruthy();
});

it('says when each exercise has one set less', () => {
  show(true);
  expect(screen.getByText('Light week: one set less of each exercise.')).toBeTruthy();
  cleanup();
  show();
  expect(screen.queryByText(/one set less/)).toBeNull();
});

it('says that the workout is another now than the one in openGym', () => {
  const importLink = () => screen.queryByRole('link', { name: "Haven't imported it yet?" });
  saveSent(readWriteStorage, LEGS, 'PSR Legs', DATE);
  show();
  expect(screen.queryByText(/has changed/)).toBeNull();
  expect(importLink()).toBeTruthy();
  cleanup();

  const old = { ...LEGS, exercises: LEGS.exercises.map((e) => ({ ...e, sets: e.sets + 1 })) };
  saveSent(readWriteStorage, old, 'PSR Legs', DATE);
  show();
  expect(screen.getByText('This workout has changed since you sent it to openGym.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Add the new one' }).getAttribute('href')).toBe(
    `#/opengym?date=${DATE}`,
  );
  expect(importLink()).toBeNull();
});

it('does not ask for the new one again when the runner sent it ahead of its day', () => {
  const newer = { ...LEGS, exercises: LEGS.exercises.slice(1) };
  saveSent(readWriteStorage, newer, 'PSR Legs', DATE);
  render(<OpenGymActions workout={{ ...LEGS, isReplaced: true }} date={DATE} />);
  expect(screen.queryByText(/has changed/)).toBeNull();
});

it('says when openGym could not be opened', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  open.mockRejectedValueOnce(new Error('no bridge'));
  show();
  await tap();
  expect(screen.getByRole('alert').textContent).toBe("openGym couldn't be opened. Try again.");
});
