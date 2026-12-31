import type { FC } from 'react';
import type { IsoDate } from '@plansays/engine';
import { onFirstClick } from '../lib/navigation';
import type { Mark } from '../lib/openGym/sent';
import { useText } from '../lib/text';
import { SheetForm } from './SheetForm';
import { Button } from './ui/Button';

// Before a workout goes to openGym a second time, where the first one may still be. from: the day the new
// one is for, when the old one is used until then
export const SendAgainSheet: FC<{
  name: string;
  mark: Mark;
  from: IsoDate | undefined;
  onSend: () => void;
  onClose: () => void;
}> = ({ name, mark, from, onSend, onClose }) => {
  const { openGym, shared } = useText();
  const words = mark === 'changed' ? openGym.changed : openGym.again;
  return (
    <SheetForm
      title={words.title(name)}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onFirstClick(onSend)}>{words.confirm}</Button>
          <Button kind="quiet" onClick={onClose}>
            {shared.cancel}
          </Button>
        </>
      }
    >
      <p className="body">{words.body(from)}</p>
    </SheetForm>
  );
};
