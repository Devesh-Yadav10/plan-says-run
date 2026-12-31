import { useEffect, useRef } from 'react';
import type { OpeningProblem } from '../lib/openGym/useOpening';
import { device } from '../lib/phone';
import { useText } from '../lib/text';
import { Button } from './ui/Button';
import { Notice } from './ui/Notice';

const PAGES = {
  iPhone: 'https://apps.apple.com/app/id6822275400',
  // Not on Google Play yet
  android: 'https://opengym.ch',
} as const;

// After a tap that didn't open openGym. It can appear below the screen, so it is scrolled to
export function OpenGymProblem({ problem }: { problem: OpeningProblem }) {
  const { openGym } = useText();
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    container.current?.scrollIntoView({ block: 'nearest' });
  }, [problem]);
  const phone = device() === 'android' ? 'android' : 'iPhone';
  return (
    <div ref={container} className="open-gym-problem">
      {problem === 'failed' ? (
        <Notice role="alert" text={openGym.failed} />
      ) : (
        <Notice role="alert" text={openGym.notInstalled}>
          <Button kind="quiet" href={PAGES[phone]} external>
            {openGym.install[phone]}
          </Button>
        </Notice>
      )}
    </div>
  );
}
