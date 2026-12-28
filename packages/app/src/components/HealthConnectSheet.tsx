import { SheetForm } from './SheetForm';
import { Button } from './ui/Button';
import { useText } from '../lib/text';

// Before Android asks what may be read
export function HealthConnectSheet({
  onContinue,
  onNotNow,
}: {
  onContinue: () => void;
  onNotNow: () => void;
}) {
  const { shared, healthConnect } = useText();
  const { title, reads, next } = healthConnect.ask;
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
      <p className="body">{reads}</p>
      <p className="body">{healthConnect.privacy.kept}</p>
      <p className="body">{next}</p>
    </SheetForm>
  );
}
