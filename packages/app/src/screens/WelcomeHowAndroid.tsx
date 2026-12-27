import { useEffect, useState } from 'react';
import type { FC } from 'react';
import { GarminConnectSteps } from '../components/GarminConnectSteps';
import { SheetForm } from '../components/SheetForm';
import { Button } from '../components/ui/Button';
import type { GarminSync } from '../lib/intervals/useIntervalsSync';
import { onFirstClick } from '../lib/navigation';
import { useText } from '../lib/text';
import { WelcomeHowFrame } from './WelcomeHowFrame';

// Page 1 on Android: connects a Garmin, COROS or Suunto watch and asks the phone for nothing
export const WelcomeHowAndroid: FC<{ garmin: GarminSync; onNext(): void }> = ({
  garmin,
  onNext,
}) => {
  const [connecting, setConnecting] = useState(false); // the sheet is open
  const { shared, welcome, garmin: words } = useText();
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
        { part: 'afterRun', icon: 'check', ...part.afterRun },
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
    </WelcomeHowFrame>
  );
};
