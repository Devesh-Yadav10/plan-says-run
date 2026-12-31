import { useState } from 'react';
import type { FC } from 'react';
import type { LiftingExperience } from '@plansays/engine';
import { onFirstClick } from '../lib/navigation';
import type { Mark } from '../lib/openGym/sent';
import { useText } from '../lib/text';
import { ExperienceChoice } from '../screens/setup/ExperienceChoice';
import { SheetForm } from './SheetForm';
import { Button } from './ui/Button';

const ConfirmSheet: FC<{
  words: { title: string; body: string; confirm: string };
  onConfirm: () => void;
  onClose: () => void;
}> = ({ words, onConfirm, onClose }) => {
  const { shared } = useText();
  return (
    <SheetForm
      title={words.title}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onFirstClick(onConfirm)}>{words.confirm}</Button>
          <Button kind="quiet" onClick={onClose}>
            {shared.cancel}
          </Button>
        </>
      }
    >
      <p className="body">{words.body}</p>
    </SheetForm>
  );
};

// Before a workout goes to openGym a second time, where the first one may still be
export const SendAgainSheet: FC<{
  name: string;
  mark: Mark;
  onSend: () => void;
  onClose: () => void;
}> = ({ name, mark, onSend, onClose }) => {
  const { openGym } = useText();
  const words = mark === 'changed' ? openGym.changed : openGym.again;
  return (
    <ConfirmSheet
      words={{ ...words, title: words.title(name) }}
      onConfirm={onSend}
      onClose={onClose}
    />
  );
};

export const ExperienceSheet: FC<{
  experience: LiftingExperience;
  onSave: (experience: LiftingExperience) => void;
  onClose: () => void;
}> = ({ experience, onSave, onClose }) => {
  const { openGym, shared } = useText();
  const [picked, setPicked] = useState(experience);
  return (
    <SheetForm
      title={openGym.experience.title}
      sub={openGym.experience.note}
      onClose={onClose}
      actions={
        <>
          <Button disabled={picked === experience} onClick={() => onSave(picked)}>
            {shared.save}
          </Button>
          <Button kind="quiet" onClick={onClose}>
            {shared.cancel}
          </Button>
        </>
      }
    >
      <ExperienceChoice value={picked} onChange={setPicked} />
    </SheetForm>
  );
};

export const ChecklistSheet: FC<{ onConfirm: () => void; onClose: () => void }> = ({
  onConfirm,
  onClose,
}) => {
  const { openGym } = useText();
  return <ConfirmSheet words={openGym.toChecklist} onConfirm={onConfirm} onClose={onClose} />;
};
