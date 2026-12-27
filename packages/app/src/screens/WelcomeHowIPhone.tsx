import { useState } from 'react';
import type { FC } from 'react';
import type { Text } from '@plansays/text';
import { RichText } from '../components/RichText';
import { SheetForm } from '../components/SheetForm';
import { Button } from '../components/ui/Button';
import type { IconName } from '../components/ui/Icon';
import { onFirstClick } from '../lib/navigation';
import { useText } from '../lib/text';
import { WelcomeHowFrame } from './WelcomeHowFrame';

type Part = keyof Text['welcome']['how']['part'];

const PARTS: readonly { part: Part; icon: IconName }[] = [
  { part: 'plan', icon: 'plan' },
  { part: 'watch', icon: 'watch' },
  { part: 'health', icon: 'heart' },
];

const STRONG = { strong: (text: string) => <strong>{text}</strong> };

// Page 1 on the iPhone: explains why the Watch and Health are asked for
export const WelcomeHowIPhone: FC<{
  watchSupported: boolean;
  onAllow(): Promise<void>;
  onNotNow(): void;
  onNext(): void;
}> = ({ watchSupported, onAllow, onNotNow, onNext }) => {
  const [asking, setAsking] = useState(false);
  const [refusing, setRefusing] = useState(false); // the Not now sheet is open
  const { shared, welcome } = useText();
  const { how, without } = welcome;

  const allow = async () => {
    setRefusing(false);
    setAsking(true);
    await onAllow();
    setAsking(false);
    onNext();
  };

  return (
    <WelcomeHowFrame
      why={how.why(watchSupported)}
      rows={PARTS.filter(({ part }) => watchSupported || part !== 'watch').map(
        ({ part, icon }) => ({
          part,
          icon,
          title: how.part[part].title,
          text: part === 'health' && !watchSupported ? how.healthWithoutWatch : how.part[part].text,
        }),
      )}
      footer={
        <>
          <p className="welcome-note">{how.asksNext(watchSupported)}</p>
          <Button disabled={asking} onClick={onFirstClick(() => void allow())}>
            {shared.continue}
          </Button>
          <Button kind="quiet" disabled={asking} onClick={() => setRefusing(true)}>
            {shared.notNow}
          </Button>
        </>
      }
    >
      {refusing && (
        <SheetForm
          title={without.title}
          onClose={() => setRefusing(false)}
          actions={
            <>
              <Button disabled={asking} onClick={onFirstClick(() => void allow())}>
                {without.allow}
              </Button>
              <Button
                kind="quiet"
                onClick={() => {
                  onNotNow();
                  onNext();
                }}
              >
                {shared.notNow}
              </Button>
            </>
          }
        >
          {watchSupported && (
            <p className="body welcome-without" data-part="watch">
              <span>
                <RichText value={without.watch} marks={STRONG} />
              </span>
            </p>
          )}
          <p className="body welcome-without" data-part="health">
            <span>
              <RichText value={without.health} marks={STRONG} />
            </span>
          </p>
          <p className="body">{without.later(watchSupported)}</p>
        </SheetForm>
      )}
    </WelcomeHowFrame>
  );
};
