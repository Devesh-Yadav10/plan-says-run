import { useEffect } from 'react';
import { SheetForm } from './SheetForm';
import { Button } from './ui/Button';
import { useText } from '../lib/text';

// Before Android asks whether the app may post notifications
export function RunNoticeSheet({
  onShown,
  onContinue,
  onNotNow,
}: {
  onShown: () => void;
  onContinue: () => void;
  onNotNow: () => void;
}) {
  const { shared, garmin } = useText();
  const { title, body } = garmin.runs.notice.explain;
  useEffect(() => onShown(), [onShown]);
  return (
    <SheetForm
      title={title}
      onClose={onNotNow}
      actions={
        <>
          <Button onClick={onContinue}>{shared.continue}</Button>
          <Button kind="quiet" onClick={onNotNow}>
            {shared.notNow}
          </Button>
        </>
      }
    >
      {body.map((paragraph, i) => (
        <p key={i} className="body">
          {paragraph}
        </p>
      ))}
    </SheetForm>
  );
}
