import { useEffect, useState } from 'react';
import type { ComponentProps, FC } from 'react';
import type { Text } from '@plansays/text';
import { GarminConnectSteps } from '../components/GarminConnectSteps';
import { HealthConnectSheet } from '../components/HealthConnectSheet';
import { SheetForm } from '../components/SheetForm';
import { Button } from '../components/ui/Button';
import type { HealthConnectSync } from '../lib/health/useHealthConnect';
import type { GarminSync } from '../lib/intervals/useIntervalsSync';
import { onFirstClick } from '../lib/navigation';
import { useText } from '../lib/text';
import { WelcomeHowFrame } from './WelcomeHowFrame';

type HowRow = ComponentProps<typeof WelcomeHowFrame>['rows'][number];

// How a run comes back: from Health Connect where the phone has it, else by hand
function afterRunRow(
  { status, problem, busy, openStore }: HealthConnectSync,
  { welcome, healthConnect: words }: Text,
  onAsk: () => void,
): HowRow {
  const row = { part: 'afterRun', icon: 'check', ...welcome.android.part.afterRun } as const;
  if (status === undefined || status.phone === 'unavailable') return row;
  const said = words.welcome;
  if (status.connected) return { ...row, text: said.connected, live: true };
  const button = (title: string, onClick: () => void, label = title) => (
    <Button kind="quiet" onClick={onClick} label={label}>
      {title}
    </Button>
  );
  if (status.phone !== 'ready')
    return {
      ...row,
      text: said.offer,
      live: true,
      button: button(words[status.phone].title, openStore),
    };
  let text = said.offer;
  if (problem === 'refused') text = said.refused;
  if (problem === 'failed') text = words.failed;
  // Not disabled while it connects, as it would lose the focus
  return {
    ...row,
    text,
    live: true,
    button: busy
      ? button(words.connecting, () => undefined)
      : button(said.connect, onAsk, said.connectSpoken),
  };
}

// Page 1 on Android: connects a Garmin, COROS or Suunto watch and Health Connect. Nothing is asked of the
// phone before the runner chooses it
export const WelcomeHowAndroid: FC<{
  garmin: GarminSync;
  health: HealthConnectSync;
  onNext(): void;
}> = ({ garmin, health, onNext }) => {
  const [connecting, setConnecting] = useState(false); // the sheet is open
  const [asking, setAsking] = useState(false); // the sheet of Health Connect is
  const text = useText();
  const { shared, welcome, garmin: words } = text;
  const { part, connect } = welcome.android;
  const connected = garmin.name !== undefined;

  useEffect(() => {
    if (connecting && connected) onNext();
  }, [connecting, connected, onNext]);

  return (
    <WelcomeHowFrame
      rows={[
        { part: 'plan', icon: 'plan', ...part.plan },
        {
          part: 'watch',
          icon: 'watch',
          title: part.watch.title,
          text: connected ? words.connected : part.watch.text,
        },
        afterRunRow(health, text, () => setAsking(true)),
      ]}
      footer={
        connected ? (
          <Button onClick={onFirstClick(onNext)}>{shared.continue}</Button>
        ) : (
          <>
            <Button onClick={() => setConnecting(true)}>{connect}</Button>
            <Button kind="quiet" onClick={onFirstClick(onNext)}>
              {shared.notNow}
            </Button>
          </>
        )
      }
    >
      {connecting && (
        <SheetForm
          title={connect}
          onClose={() => setConnecting(false)}
          actions={
            <Button kind="quiet" onClick={() => setConnecting(false)}>
              {shared.cancel}
            </Button>
          }
        >
          <GarminConnectSteps garmin={garmin} />
        </SheetForm>
      )}
      {asking && (
        <HealthConnectSheet
          onContinue={() => {
            setAsking(false);
            void health.connect();
          }}
          onNotNow={() => setAsking(false)}
        />
      )}
    </WelcomeHowFrame>
  );
};
