import type { FC } from 'react';
import type { PlanRequest } from '@plansays/engine';
import { Line } from '../../../components/RestoreSheet';
import { SheetForm } from '../../../components/SheetForm';
import { Button } from '../../../components/ui/Button';
import { useExport } from '../../../lib/export/useExport';
import { useSheetExport } from '../../../lib/export/useSheetExport';
import { onFirstClick } from '../../../lib/navigation';
import { useText } from '../../../lib/text';
import { useUnit } from '../../../lib/unit';

// Asked before a plan here makes room. replaced: the plan that goes to the past plans; removed: the
// lined-up plan that goes for good
export const TakeoverSheet: FC<{
  isAgain: boolean;
  replaced: PlanRequest | undefined;
  removed: PlanRequest | undefined;
  confirm: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ isAgain, replaced, removed, confirm, onConfirm, onCancel }) => {
  const { takeover, shared, data } = useText();
  const unit = useUnit();
  const words = takeover.replaceSheet;
  const { canExport, exporting, exportNote, onExport } = useSheetExport(useExport(__APP_VERSION__));
  return (
    <SheetForm
      title={replaced ? words.replaceTitle : isAgain ? words.updateTitle : words.removeTitle}
      onClose={exporting ? undefined : onCancel}
      actions={
        <>
          <Button disabled={exporting} onClick={onFirstClick(onConfirm)}>
            {confirm}
          </Button>
          <Button kind="quiet" disabled={exporting} onClick={onCancel}>
            {shared.cancel}
          </Button>
        </>
      }
    >
      <dl className="restore-list">
        {replaced && (
          <Line label={words.plan} lines={[shared.planName(replaced, unit), words.toPastPlans]} />
        )}
        {removed && (
          <Line label={words.next} lines={[shared.planName(removed, unit), words.linedUp]} />
        )}
      </dl>
      <div role="status">{exportNote && <p className="sheet-message">{exportNote}</p>}</div>
      {canExport && (
        <Button kind="quiet" disabled={exporting} onClick={onExport}>
          {exporting ? data.exports.preparing : data.exports.current}
        </Button>
      )}
    </SheetForm>
  );
};
