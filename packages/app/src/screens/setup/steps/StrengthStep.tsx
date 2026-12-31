import type { FC } from 'react';
import type { IsoDate, Plan } from '@plansays/engine';
import { Hint } from '../../../components/ui/Hint';
import { localToday } from '../../../lib/dates';
import { strengthChange } from '../../../lib/setup/strengthChange';
import { useText } from '../../../lib/text';
import { START_STRENGTH, StrengthFields } from '../StrengthFields';
import type { StepProps } from '../StepProps';

const hasStrengthFrom = (plan: Plan, date: IsoDate): boolean =>
  plan.weeks.some((w) => w.sessions.some((s) => s.kind === 'strength' && s.date >= date));

export const StrengthStep: FC<StepProps> = ({ draft, update, strengthApp, follows }) => {
  const { setup } = useText();
  const { strength } = draft;
  const appliesNow =
    follows !== undefined &&
    strengthChange(strength, strengthApp) !== undefined &&
    hasStrengthFrom(follows, localToday(new Date()));

  return (
    <div className="setup-fields">
      <StrengthFields
        answer={strength}
        start={START_STRENGTH}
        experience={strengthApp?.experience}
        hideLabel
        onChange={(answer) => update({ strength: answer })}
      >
        <Hint>{appliesNow && setup.strength.appliesNow}</Hint>
      </StrengthFields>
    </div>
  );
};
