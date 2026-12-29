import { useRef, useState } from 'react';
import type { FC } from 'react';
import { Capacitor } from '@capacitor/core';
import { unbroken } from '@plansays/text';
import type { TakeoverProblem } from '@plansays/text';
import type { Takeover } from '@plansays/training';
import { Button } from '../../../components/ui/Button';
import { Icon } from '../../../components/ui/Icon';
import { Notice } from '../../../components/ui/Notice';
import { Panel } from '../../../components/ui/Panel';
import { localToday } from '../../../lib/dates';
import { readTakeover } from '../../../lib/takeover/read';
import { useText } from '../../../lib/text';
import { SetupFrame } from '../SetupFrame';
import type { FrameProps } from '../SetupFrame';
import { progressLabel } from './progress';
import type { Progress } from './progress';
import { useIsOpen } from './useIsOpen';

// A phone can give a downloaded zip no type of its own
const zipTypes = (): string =>
  Capacitor.getPlatform() === 'android'
    ? 'application/zip,application/x-zip-compressed,application/octet-stream'
    : 'application/zip,application/x-zip-compressed,.zip';

// again: answers for a file are here, but the file is not
export const ImportStep: FC<{
  frame: Omit<FrameProps, 'title' | 'why'>;
  again: boolean;
  hasServer: boolean;
  onRead: (takeover: Takeover) => void;
}> = ({ frame, again, hasServer, onRead }) => {
  const words = useText().takeover.import;
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState<Progress>();
  const [problem, setProblem] = useState<TakeoverProblem>();
  const isOpen = useIsOpen();

  const read = async (file: File) => {
    setProblem(undefined);
    setReading('started');
    const result = await readTakeover(file, localToday(new Date()), (done, of) => {
      if (isOpen.current) setReading({ done, of });
    });
    if (!isOpen.current) return;
    setReading(undefined);
    if (result.kind === 'read') onRead(result.takeover);
    else setProblem(result.kind);
  };

  return (
    <SetupFrame
      {...frame}
      title={words.title}
      why={words.why}
      footer={
        <Button disabled={reading !== undefined} onClick={() => input.current?.click()}>
          {progressLabel(reading, words.choose, words.reading, words.progress)}
        </Button>
      }
    >
      <input
        ref={input}
        type="file"
        accept={zipTypes()}
        aria-label={words.choose}
        hidden
        disabled={reading !== undefined}
        onChange={(e) => {
          const [file] = e.target.files ?? [];
          e.target.value = '';
          if (file) void read(file);
        }}
      />
      {problem !== undefined && <Notice role="alert" text={words.problem[problem]} />}
      {again && problem === undefined && <Notice role="status" text={words.again} />}
      <Panel>
        <ol className="takeover-steps">
          {words.steps.map((step) => (
            <li key={step}>{unbroken(step)}</li>
          ))}
        </ol>
      </Panel>
      <p className="welcome-note welcome-privacy">
        <Icon name="lock" size={18} />
        <span>{unbroken(words.privacy(hasServer ? 'ownServer' : 'nowhere'))}</span>
      </p>
    </SetupFrame>
  );
};
