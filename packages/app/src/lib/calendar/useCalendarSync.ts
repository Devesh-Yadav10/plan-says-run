import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarSync } from '@plansays/capacitor-watch';
import type { DistanceUnit } from '@plansays/engine';
import type { TrainingDocument } from '@plansays/training';
import { localToday } from '../dates';
import { phone } from '../phone';
import { readWriteStorage, storageHeld } from '../storage';
import { useText } from '../text';
import { calendarErrorLabel, calendarEvents, createCalendarSync, isCalendarOn } from './sync';
import type { CalendarFailure, CalendarResult } from './sync';

// The switch is on in all but off. In those that are neither on nor off nothing is updated, and every
// change or return tries again
export type CalendarState = 'off' | CalendarResult;

// Today says it in these
const STOPPED: readonly CalendarState[] = ['denied', 'restricted', 'noAccount', 'failed', 'gone'];
export const isStopped = (state: CalendarState): boolean => STOPPED.includes(state);

// What of the training can't be read. A new plan or new start times take the place of the first two;
// records: past plans, runs or activities, or a stored file
export type UnreadTraining = 'plan' | 'startTimes' | 'records';

export type CalendarSwitch = {
  // Where the switch stands
  on: boolean;
  state: CalendarState;
  // Why the calendar could not be removed yet, while the switch is off
  removeFailed: CalendarFailure | undefined;
  // The choice that could not be stored. The switch is off then; with off, only until the next
  // launch, also when turning on again was refused too
  notKept: 'on' | 'off' | undefined;
  unread: UnreadTraining | undefined;
  turnOn(): Promise<void>;
  turnOff(): void;
};

// Keeps the calendar on the phone in step with the training while the switch is on
export function useCalendarSync(
  doc: TrainingDocument | UnreadTraining,
  unit: DistanceUnit,
): CalendarSwitch {
  const hasCalendar = phone().calendar;
  const text = useText();
  const latest = useRef({ doc, unit, text });
  latest.current = { doc, unit, text };
  const [calendar] = useState(() =>
    createCalendarSync({
      plugin: CalendarSync,
      storage: readWriteStorage,
      events: () => {
        const { doc, unit, text } = latest.current;
        return typeof doc === 'string'
          ? undefined
          : calendarEvents(doc, unit, text, localToday(new Date()));
      },
    }),
  );
  const [state, setState] = useState<CalendarState>(() =>
    hasCalendar && calendar.isOn() ? 'on' : 'off',
  );
  const [removeFailed, setRemoveFailed] = useState<CalendarFailure>();
  const [notKept, setNotKept] = useState<CalendarSwitch['notKept']>();
  // The phone was asked for access since the launch, or need not be
  const asked = useRef(false);

  const send = useCallback(async () => {
    const result = await calendar.update();
    if (result !== undefined) setState(result);
  }, [calendar]);

  const askAndSend = useCallback(async () => {
    asked.current = true;
    // Turning off while the phone asks wins
    const show = (next: CalendarState) => {
      if (calendar.isOn()) setState(next);
    };
    try {
      const { authorization } = await CalendarSync.requestAuthorization();
      if (authorization === 'restricted') return show('restricted');
      if (authorization !== 'authorized') return show('denied');
    } catch (e) {
      console.error(`Could not ask for the calendars: ${calendarErrorLabel(e)}`);
      return show('failed');
    }
    await send();
  }, [calendar, send]);

  // On a new iPhone the switch can be on without iOS ever having asked for access. Android
  // can't tell that from a refusal, so nothing is asked there
  const update = useCallback(async () => {
    const result = await calendar.update();
    if (result === 'denied' && !asked.current) {
      const neverAsked = await CalendarSync.status().then(
        ({ authorization }) => authorization === 'notDetermined',
        (e: unknown) => {
          console.error(`Could not read the calendar access: ${calendarErrorLabel(e)}`);
          return false;
        },
      );
      // Turned off meanwhile, or asked, as turning on does
      if (!calendar.isOn() || asked.current) return;
      if (!neverAsked) asked.current = true;
      // A delete is under way, and one that fails leaves the question for later
      else if (!storageHeld()) return askAndSend();
    }
    if (result !== undefined) setState(result);
  }, [calendar, askAndSend]);

  const remove = useCallback(async () => {
    const removed = await calendar.remove();
    if (removed !== undefined)
      setRemoveFailed(removed === 'removed' || calendar.isOn() ? undefined : removed);
  }, [calendar]);

  const check = useCallback(() => {
    if (!hasCalendar) return;
    if (calendar.isOn()) return void update();
    const kept = calendar.keepOff();
    setNotKept((was) => (was === 'on' ? was : kept ? undefined : 'off'));
    if (calendar.isRemovalPending()) void remove();
  }, [hasCalendar, calendar, update, remove]);

  // Also when nothing changed: the runner can have changed an entry in the calendar
  useEffect(() => check(), [check, doc, unit, text]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [check]);

  return {
    on: state !== 'off',
    state,
    removeFailed,
    notKept,
    unread: typeof doc === 'string' ? doc : undefined,
    async turnOn() {
      if (!hasCalendar) return;
      const kept = calendar.turnOn();
      setNotKept(kept ? undefined : isCalendarOn(readWriteStorage) ? 'off' : 'on');
      if (!kept) return setState('off');
      setRemoveFailed(undefined);
      setState('on');
      await askAndSend();
    },
    turnOff() {
      if (!hasCalendar) return;
      setNotKept(calendar.turnOff() ? undefined : 'off');
      setState('off');
      void remove();
    },
  };
}
