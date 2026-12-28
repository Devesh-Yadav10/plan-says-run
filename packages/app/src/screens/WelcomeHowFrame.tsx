import type { FC, ReactNode } from 'react';
import { Icon } from '../components/ui/Icon';
import type { IconName } from '../components/ui/Icon';
import { Panel } from '../components/ui/Panel';
import { useText } from '../lib/text';
import { useKeptFocus } from '../lib/useKeptFocus';
import { SetupFrame } from './setup/SetupFrame';

type HowRowProps = {
  part: 'plan' | 'watch' | 'health' | 'afterRun'; // gives the icon its colour
  icon: IconName;
  title: string;
  text: string;
  live?: boolean; // a screen reader announces the text when it changes
  button?: ReactNode;
};

function HowRow({ part, icon, title, text, live = false, button }: HowRowProps) {
  const keepsFocus = useKeptFocus<HTMLLIElement>(button === undefined ? 'text' : 'button');
  return (
    <li {...keepsFocus} className="row">
      <span className="row-icon welcome-icon" data-part={part}>
        <Icon name={icon} />
      </span>
      <span className="row-text">
        <span className="row-title">{title}</span>{' '}
        <span className="row-sub" role={live ? 'status' : undefined}>
          {text}
        </span>
      </span>
      {button}
    </li>
  );
}

// Page 1 of the welcome, on every phone. children: an open sheet
export const WelcomeHowFrame: FC<{
  why?: string;
  rows: readonly HowRowProps[];
  footer: ReactNode;
  children?: ReactNode;
}> = ({ why, rows, footer, children }) => {
  const { how } = useText().welcome;
  return (
    <SetupFrame
      eyebrow={how.eyebrow}
      title={how.title}
      why={why}
      position={1}
      total={2}
      footer={<div className="welcome-footer">{footer}</div>}
    >
      <Panel>
        <ul className="rows">
          {rows.map((row) => (
            <HowRow key={row.part} {...row} />
          ))}
        </ul>
      </Panel>
      <p className="welcome-note welcome-privacy">
        <Icon name="lock" size={18} />
        <span>{how.privacy}</span>
      </p>
      {children}
    </SetupFrame>
  );
};
