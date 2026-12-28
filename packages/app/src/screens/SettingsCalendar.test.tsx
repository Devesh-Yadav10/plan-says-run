import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSwitch } from '../lib/calendar/useCalendarSync';
import { calendarSwitch } from '../test/calendarSwitch';
import { SettingsCalendar } from './SettingsCalendar';

const platform = vi.hoisted(() => ({ name: 'ios' }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, getPlatform: () => platform.name },
  };
});

const show = (calendar: CalendarSwitch, connected = false) =>
  render(<SettingsCalendar date="2026-12-15" calendar={calendar} connected={connected} />);

// The switch, which the note under its panel describes
const calendarRow = (description: string | RegExp) =>
  screen.getByRole<HTMLInputElement>('switch', { name: 'Sessions in a calendar', description });

afterEach(cleanup);
beforeEach(() => {
  platform.name = 'ios';
});

describe('SettingsCalendar', () => {
  it('is titled Calendar and goes back to Settings', () => {
    show(calendarSwitch());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Calendar');
    expect(screen.getByRole('link', { name: 'Back to Settings' }).getAttribute('href')).toBe(
      '#/settings?date=2026-12-15',
    );
  });

  it('turns the calendar on and off, and says what each does', () => {
    const off = calendarSwitch();
    show(off);
    const row = calendarRow(
      'Plan Says Run adds a calendar of its own for your sessions and leaves your other calendars alone. It goes to a calendar account, such as iCloud, and includes the time and distance of your finished runs.',
    );
    expect(row.checked).toBe(false);
    fireEvent.click(row);
    expect(off.turnOn).toHaveBeenCalledOnce();
    expect(off.turnOff).not.toHaveBeenCalled();
    cleanup();

    const on = calendarSwitch({ on: true, state: 'on' });
    show(on);
    const turnedOn = calendarRow(
      'Plan Says Run keeps your sessions up to date in a calendar of its own. Turning this off removes them, and the calendar too unless it has events of your own.',
    );
    expect(turnedOn.checked).toBe(true);
    fireEvent.click(turnedOn);
    expect(on.turnOff).toHaveBeenCalledOnce();
    expect(on.turnOn).not.toHaveBeenCalled();
  });

  const NOT_REMOVED =
    "Couldn't remove your sessions from the calendar. Plan Says Run will try again. Check that it has full access in iOS Settings › Apps › Plan Says Run › Calendars.";
  const OFF_NOT_KEPT =
    "Couldn't save your choice. The calendar may come back when you open Plan Says Run again. If it does, turn this off again.";
  it.each<[Partial<CalendarSwitch>, string]>([
    [
      { on: true, state: 'denied' },
      "Plan Says Run can't update the calendar without full access. Allow it in iOS Settings › Apps › Plan Says Run › Calendars.",
    ],
    [
      { on: true, state: 'noAccount' },
      'No account on this iPhone accepts a new calendar. Check in iOS Settings that iCloud Calendar is turned on.',
    ],
    [
      { on: true, state: 'failed' },
      "Couldn't update the calendar. Plan Says Run will try again the next time you open it.",
    ],
    [
      { on: true, state: 'unreadable', unread: 'plan' },
      "Your saved plan couldn't be read, so the calendar isn't being updated. Start a new plan to update it again.",
    ],
    [
      { on: true, state: 'unreadable', unread: 'startTimes' },
      "Your saved start times couldn't be read, so the calendar isn't being updated. Set them again in your plan to update it.",
    ],
    [
      { on: true, state: 'unreadable', unread: 'records' },
      "Some of your saved training couldn't be read, so the calendar isn't being updated. Close Plan Says Run and open it again. If that doesn't help, restoring an exported file may.",
    ],
    [
      { on: true, state: 'gone' },
      "Plan Says Run can't find its calendar, so your sessions aren't being updated there. If you deleted it and want it back, turn this off and on again.",
    ],
    [{ removeFailed: 'denied' }, NOT_REMOVED],
    [
      { removeFailed: 'failed' },
      "Couldn't remove your sessions from the calendar. Plan Says Run will try again the next time you open it.",
    ],
    [
      { removeFailed: 'restricted' },
      "Couldn't remove your sessions from the calendar because this iPhone blocks access to calendars. Screen Time or whoever manages the iPhone can do that. Plan Says Run will try again.",
    ],
    [
      { on: true, state: 'restricted' },
      "Plan Says Run can't update the calendar because this iPhone blocks access to calendars. Screen Time or whoever manages the iPhone can do that.",
    ],
    [
      { notKept: 'on' },
      "Couldn't save your choice, so this stays off. Try turning it on again later.",
    ],
    [{ notKept: 'off' }, OFF_NOT_KEPT],
    [{ removeFailed: 'denied', notKept: 'off' }, `${NOT_REMOVED} ${OFF_NOT_KEPT}`],
  ])('keeps the switch where it stands and says what is wrong: %j', (state, said) => {
    const calendar = calendarSwitch(state);
    show(calendar);
    const row = calendarRow(said);
    expect(row.checked).toBe(calendar.on);
    fireEvent.click(row);
    expect(calendar.on ? calendar.turnOff : calendar.turnOn).toHaveBeenCalledOnce();
  });

  it('announces why the calendar could not be turned on, in the place that was there before', () => {
    const view = show(calendarSwitch());
    const place = screen.getByRole('status');
    view.rerender(
      <SettingsCalendar
        date="2026-12-15"
        calendar={calendarSwitch({ notKept: 'on' })}
        connected={false}
      />,
    );
    expect(screen.getByRole('status')).toBe(place);
    expect(place.textContent).toMatch(/^Couldn't save your choice/);
  });

  it('says while off and connected to a server not to use both calendars', () => {
    const both = /Use this or your server's calendar link, not both/;
    show(calendarSwitch(), true);
    calendarRow(/^Plan Says Run adds a calendar of its own.* you see each session twice\.$/);
    screen.getByText(both);
    for (const [calendar, connected] of [
      [calendarSwitch(), false],
      [calendarSwitch({ on: true, state: 'on' }), true],
      [calendarSwitch({ on: true, state: 'denied' }), true],
      [calendarSwitch({ removeFailed: 'denied' }), true],
      [calendarSwitch({ notKept: 'on' }), true],
    ] as const) {
      cleanup();
      show(calendar, connected);
      calendarRow(/./);
      expect(screen.queryByText(both)).toBeNull();
    }
  });

  it.each<[Partial<CalendarSwitch>, boolean, string]>([
    [
      {},
      false,
      "Plan Says Run adds a calendar of its own for your sessions and leaves your other calendars alone. It stays on this phone: you see it in calendar apps that show the phone's own calendars, but not on your other devices. It includes the time and distance of your finished runs.",
    ],
    [
      {},
      true,
      "Plan Says Run adds a calendar of its own for your sessions and leaves your other calendars alone. It stays on this phone: you see it in calendar apps that show the phone's own calendars, but not on your other devices. It includes the time and distance of your finished runs. For your other devices, use your server's calendar link. Don't show both on this phone, or you see each session twice.",
    ],
    [
      { on: true, state: 'on' },
      true,
      'Plan Says Run keeps your sessions up to date in a calendar of its own on this phone. Turning this off removes them, and the calendar too unless it has events of your own. Do that before you uninstall the app, or the calendar stays.',
    ],
    [
      { on: true, state: 'denied' },
      false,
      "Plan Says Run can't update the calendar without access. Allow Calendar for the app in Android's settings.",
    ],
    [
      { removeFailed: 'denied' },
      false,
      "Couldn't remove your sessions from the calendar. Plan Says Run will try again. Check in Android's settings that Calendar is allowed for the app.",
    ],
    [
      { on: true, state: 'failed' },
      false,
      "Couldn't update the calendar. Plan Says Run will try again the next time you open it.",
    ],
  ])('says on Android what goes for a calendar on the phone: %j, %s', (state, connected, said) => {
    platform.name = 'android';
    show(calendarSwitch(state), connected);
    calendarRow(said);
  });
});
