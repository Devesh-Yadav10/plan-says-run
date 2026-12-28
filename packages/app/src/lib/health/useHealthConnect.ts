import { useCallback, useEffect, useRef, useState } from 'react';
import { HealthConnect } from '@plansays/capacitor-watch';
import type { HealthConnectStatus } from '@plansays/capacitor-watch';
import { phone } from '../phone';
import { errorName } from '../wipe/launch';
import { answerInTime } from './answerInTime';

export type HealthConnectSync = {
  // As last read; undefined: not on this device, or not known yet
  status: HealthConnectStatus | undefined;
  // refused: the runner didn't allow runs. failed: the last call got no answer
  problem?: 'refused' | 'failed';
  busy: boolean; // connects or disconnects
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  openStore(): void;
  openSettings(): void;
};

const logFailure = (what: string, e: unknown) => console.warn(`Could not ${what}: ${errorName(e)}`);

// The connection with Health Connect, read at the start and on each return to the app. Go by
// connected: Android lists the permissions for a while after a disconnect
export function useHealthConnect(): HealthConnectSync {
  const available = phone().health === 'connect';
  const [status, setStatus] = useState<HealthConnectStatus>();
  const [problem, setProblem] = useState<HealthConnectSync['problem']>();
  const [busy, setBusy] = useState(false);
  const isBusy = useRef(false);
  // The newest read counts, and none that began before a connect or disconnect
  const reads = useRef(0);

  const read = useCallback(() => {
    if (!available || isBusy.current) return;
    const mine = ++reads.current;
    const answer = HealthConnect.status();
    // Also one that comes after the limit
    answer.then(
      (next) => {
        if (mine !== reads.current) return;
        setStatus(next);
        // Android's own question can lead to a read, which must not take the refusal away
        setProblem((prev) => (prev === 'refused' && !next.connected ? prev : undefined));
      },
      () => undefined,
    );
    answerInTime(answer).catch((e: unknown) => {
      if (mine !== reads.current) return;
      logFailure('read the state of Health Connect', e);
      setProblem((prev) => prev ?? 'failed');
    });
  }, [available]);

  useEffect(() => {
    if (!available) return;
    read();
    const onVisible = () => {
      if (document.visibilityState === 'visible') read();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [available, read]);

  const change = async (task: () => Promise<void>) => {
    if (!available || isBusy.current) return;
    isBusy.current = true;
    reads.current++;
    setBusy(true);
    try {
      await task();
    } finally {
      isBusy.current = false;
      setBusy(false);
    }
  };

  return {
    status,
    ...(problem !== undefined && { problem }),
    busy,
    connect: () =>
      change(async () => {
        try {
          const next = await HealthConnect.connect();
          setStatus(next);
          setProblem(!next.connected && next.phone === 'ready' ? 'refused' : undefined);
        } catch (e) {
          logFailure('connect Health Connect', e);
          setProblem('failed');
        }
      }),
    disconnect: () =>
      change(async () => {
        try {
          setStatus(await HealthConnect.disconnect());
          setProblem(undefined);
        } catch (e) {
          logFailure('give the permissions of Health Connect back', e);
          setProblem('failed');
          // It is off all the same
          setStatus((prev) => {
            if (prev === undefined) return prev;
            const { phone, granted } = prev;
            return { phone, granted, connected: false, waiting: 0 };
          });
        }
      }),
    openStore() {
      if (!available) return;
      HealthConnect.openStore().catch((e: unknown) => logFailure('open the store', e));
    },
    openSettings() {
      if (!available) return;
      HealthConnect.openSettings().catch((e: unknown) =>
        logFailure('open the settings of Health Connect', e),
      );
    },
  };
}
