import { useEffect } from 'react';
import type { PhoneQuestions, RunCheckPlaces } from '@plansays/text';
import { SheetForm } from './SheetForm';
import { Button } from './ui/Button';
import { useText } from '../lib/text';

// Before the checks start, and before Android asks about notifications and Health Connect in the background
export function RunNoticeSheet({
  looksAt,
  asks,
  onShown,
  onContinue,
  onNotNow,
}: {
  looksAt: RunCheckPlaces;
  asks: PhoneQuestions;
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
      <p className="body">{explain.body(looksAt)}</p>
      <p className="body">{explain.next(asks)}</p>
    </SheetForm>
  );
}
