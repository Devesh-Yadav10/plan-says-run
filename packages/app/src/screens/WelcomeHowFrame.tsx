import type { FC, ReactNode } from 'react';
import { Icon } from '../components/ui/Icon';
import type { IconName } from '../components/ui/Icon';
import { Panel } from '../components/ui/Panel';
import { useText } from '../lib/text';
import { SetupFrame } from './setup/SetupFrame';

type HowRow = {
  part: 'plan' | 'watch' | 'health' | 'afterRun'; // gives the icon its colour
  icon: IconName;
  title: string;
  text: string;
};

// Page 1 of the welcome, on every phone. children: an open sheet
export const WelcomeHowFrame: FC<{
  why?: string;
  rows: readonly HowRow[];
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
          {rows.map(({ part, icon, title, text }) => (
            <li key={part} className="row">
              <span className="row-icon welcome-icon" data-part={part}>
                <Icon name={icon} />
              </span>
              <span className="row-text">
                <span className="row-title">{title}</span> <span className="row-sub">{text}</span>
              </span>
            </li>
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
