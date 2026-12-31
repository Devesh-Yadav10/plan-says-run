import type { FC } from 'react';
import type { LiftingExperience } from '@plansays/engine';
import { useText } from '../../lib/text';
import { ChoiceGroup, ChoiceRow } from './ChoiceRow';

const EXPERIENCES: readonly LiftingExperience[] = ['new', 'some', 'regular'];
// Chosen until the runner answers
export const START_EXPERIENCE: LiftingExperience = 'some';

export const ExperienceChoice: FC<{
  value: LiftingExperience | undefined;
  onChange: (experience: LiftingExperience) => void;
}> = ({ value, onChange }) => {
  const words = useText().setup.strength;
  return (
    <ChoiceGroup label={words.experience}>
      {EXPERIENCES.map((experience) => (
        <ChoiceRow
          key={experience}
          {...words.experienceOption[experience]}
          selected={value === experience}
          onSelect={() => onChange(experience)}
        />
      ))}
    </ChoiceGroup>
  );
};
