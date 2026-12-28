import { useEffect } from 'react';
import { SheetForm } from './SheetForm';
import { Button } from './ui/Button';
import { useText } from '../lib/text';

// Before the checks start, and from Android 13 on before Android asks about notifications
export function RunNoticeSheet({
  phoneAsks,
  onShown,
  onContinue,
  onNotNow,
}: {
  phoneAsks: boolean;
  onShown: () => void;
  onContinue: () => void;
  onNotNow: () => void;
}) {
  const { shared, garmin } = useText();
  const explain = garmin.runs.notice.explain;
  useEffect(() => onShown(), [onShown]);
  return (
    <SheetForm
      title={explain.title}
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
      <p className="body">{explain.body}</p>
      <p className="body">{phoneAsks ? explain.phoneAsks : explain.startsNow}</p>
    </SheetForm>
  );
}
