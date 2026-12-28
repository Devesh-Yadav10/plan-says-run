import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RunChecks } from '@plansays/capacitor-watch';
import type { RunCheckStatus } from '@plansays/capacitor-watch';
import type { RunSummary } from '@plansays/engine';
import type { PhoneQuestions, RunCheckPlaces } from '@plansays/text';
import { checkDays, heldRuns } from '@plansays/training';
import type { ChainState } from '@plansays/training';
import { isValidIsoDate } from '../dates';
import type { HealthConnectSync } from '../health/useHealthConnect';
import { goToHash } from '../navigation';
import { phone } from '../phone';
import { toHash } from '../route';
import { storageHeld } from '../storage';
import { useText } from '../text';
import { useToday } from '../useToday';
import { errorName } from '../wipe/launch';
import type { SharedPause } from './pause';
import type { Connection } from './sync';
import type { RunsState, RunsSync } from './useIntervalsRuns';

export type RunChecksState = {
  // undefined: not on this device, not known yet, or there is nowhere to look (any more)
  notifications: RunCheckStatus['notifications'] | undefined;
  looksAt: RunCheckPlaces; // while the app is closed, once the runner allows it
  asking: boolean; // the sheet that explains it is wanted
  asks: PhoneQuestions; // what the phone itself asks after the sheet
  shown(): void; // the sheet is on screen
  explain(): void;
  allow(): Promise<void>;
  notNow(): void;
  openSettings(): void;
  // No more looks at intervals.icu, at once: before the app renders without the connection
  stop(): void;
};

type Options = {
  connection: Connection | undefined; // a new object after each connect
  chain: ChainState | undefined;
  waiting: readonly string[]; // sessions whose run waits for its treadmill speeds
  enabled: boolean; // not during the welcome
  unread: boolean; // part of the training can't be read
  runs: RunsState;
  health: Pick<HealthConnectSync, 'status' | 'problem' | 'allowBackground'>;
  stored: readonly RunSummary[]; // every run in the app
} & Pick<RunsSync, 'isChecking' | 'check'>;

const failed = (what: string) => (e: unknown) => console.warn(`Could not ${what}: ${errorName(e)}`);

export const checksPause: SharedPause = {
  read: async () => (await RunChecks.pausedUntil()).until,
  write: (until) => RunChecks.pause({ until }),
};

// Whether no runs come through the connection any more. before: what an earlier check found, which
// one that runs or gets no answer doesn't change. undefined: the first one runs
function overOf(runs: RunsState, before: boolean | undefined): boolean | undefined {
  switch (runs.kind) {
    case 'off':
    case 'notAllowed':
    case 'ended':
      return true;
    case 'on':
      return runs.closed;
    case 'checking':
      return before;
    case 'offline':
    case 'failed':
    case 'unreadable':
      return before ?? false;
  }
}

// Tells Android on which days to look for a finished run while the app is closed, at intervals.icu and in
// Health Connect, and asks for the notification it then posts. When the runner opens the app after one,
// it fetches the run from intervals.icu; the import brings those of Health Connect
export function useRunChecks({
  connection,
  chain,
  waiting,
  enabled,
  unread,
  runs,
  health,
  stored,
  isChecking,
  check,
}: Options): RunChecksState {
  const available = phone().runChecks;
  const today = useToday();
  const { garmin, plan } = useText();
  const since = connection?.runsSince;
  const [found, setFound] = useState<{ of: Connection | undefined; isOver: boolean }>();
  const before = found?.of === connection ? found?.isOver : undefined;
  const isOver = since === undefined || overOf(runs, before);
  if (isOver !== undefined && isOver !== before) setFound({ of: connection, isOver });
  const { status: healthNow } = health;
  const isAtIntervals = isOver === false;
  const isAtHealth = healthNow?.connected === true && healthNow.background !== 'unavailable';
  const isSomewhere = isAtIntervals || isAtHealth;
  // Android looks there only when it is connected, so without an answer it can have the days
  const mayBeAtHealth = isAtHealth || healthNow === undefined;
  // One that fails must not keep the looks at intervals.icu going
  const isHealthKnown = healthNow !== undefined || health.problem === 'failed';
  // Until then Android keeps the days it has
  const isKnown = isOver !== undefined && (isAtIntervals || isHealthKnown);
  const isDecided = !enabled || unread || isKnown;
  const isWanted = available && enabled && !unread && isKnown && (isAtIntervals || mayBeAtHealth);
  const days = useMemo(
    () =>
      isWanted && chain !== undefined
        ? checkDays(chain, today, waiting).map(({ date, least }) => ({ date, ...least }))
        : [],
    [isWanted, chain, today, waiting],
  );
  const held = useMemo(() => (isWanted ? heldRuns(stored, today) : []), [isWanted, stored, today]);
  const asksBackground = isAtHealth && healthNow.background === 'ask';
  const handover = {
    // Without it Android doesn't look at intervals.icu
    ...(isAtIntervals && since !== undefined && { since }),
    days,
    held,
    words: {
      channel: garmin.runs.label,
      title: garmin.runs.notice.arrived,
      body: plan.session.howDidItFeel,
    },
  };
  const newest = {
    handover,
    isDecided,
    isAtIntervals,
    mayBeAtHealth,
    asksBackground,
    allowBackground: health.allowBackground,
    isChecking,
    check,
  };
  const latest = useRef(newest);
  latest.current = newest;

  // Never waits for the call before: the bridge keeps their order, so the newest wins
  const handOver = useCallback(
    (given: typeof handover) => {
      if (!available || storageHeld()) return;
      RunChecks.setDays(given).catch(failed('hand over the days to check'));
    },
    [available],
  );
  const handOverLatest = useCallback(() => {
    if (latest.current.isDecided) handOver(latest.current.handover);
  }, [handOver]);
  const content = JSON.stringify(handover);
  useEffect(handOverLatest, [handOverLatest, isDecided, content, connection]);

  const [status, setStatus] = useState<RunCheckStatus>();
  const reads = useRef(0);
  const readStatus = useCallback(() => {
    if (!available) return;
    const mine = ++reads.current;
    // One that the start or this return began finds the run too
    const wasChecking = latest.current.isChecking();
    RunChecks.status()
      .then((read) => {
        if (mine !== reads.current) return;
        setStatus(read);
        const { isAtIntervals, isChecking, check } = latest.current;
        // The last check can be too new for another one to be due
        if (read.found && isAtIntervals && !wasChecking && !isChecking()) check();
      })
      .catch(failed('read whether notifications are allowed'));
  }, [available]);

  useEffect(() => {
    readStatus();
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      handOverLatest();
      readStatus();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [handOverLatest, readStatus]);

  useEffect(() => {
    if (!available) return;
    const listening = RunChecks.addListener('noticeTap', ({ date }) => {
      if (isValidIsoDate(date)) goToHash(toHash({ name: 'today' }, date));
      else console.warn('Ignoring a notification without a valid date');
    }).catch(failed('listen for a tap on the notification'));
    return () =>
      void listening
        .then((handle) => handle?.remove())
        .catch(failed('stop listening for a tap on the notification'));
  }, [available]);

  // auto: opens by itself, once per install
  const [sheet, setSheet] = useState<'auto' | 'open' | 'closed'>('auto');
  // Else it would come back by itself
  if (sheet === 'open' && !isSomewhere) setSheet('closed');
  const notifications = isSomewhere ? status?.notifications : undefined;
  const opensItself = sheet === 'auto' && status?.offered === false && days.length > 0;

  return {
    notifications,
    looksAt: { intervals: isAtIntervals, health: isAtHealth },
    asking: notifications === 'ask' && (sheet === 'open' || opensItself),
    asks: { notifications: status?.phoneAsks === true, background: asksBackground },
    shown: useCallback(() => {
      if (!available || storageHeld()) return;
      setSheet('open');
      RunChecks.setOffered().catch(failed('mark the notification as explained'));
    }, [available]),
    explain: () => setSheet('open'),
    async allow() {
      if (!available) return;
      setSheet('closed');
      try {
        const answer = await RunChecks.requestNotifications();
        // One read before the answer is out of date
        reads.current++;
        setStatus(answer);
        handOverLatest();
        // Of no use without a notification
        const { asksBackground, allowBackground } = latest.current;
        if (answer.notifications === 'on' && asksBackground) await allowBackground();
      } catch (e) {
        failed('ask for notifications')(e);
      }
    },
    notNow: () => setSheet('closed'),
    openSettings() {
      if (!available) return;
      RunChecks.openNotificationSettings().catch(failed('open the settings for notifications'));
    },
    stop() {
      const { handover, mayBeAtHealth } = latest.current;
      const { days, held, words } = handover;
      handOver(mayBeAtHealth ? { days, held, words } : { days: [], held: [], words });
    },
  };
}
