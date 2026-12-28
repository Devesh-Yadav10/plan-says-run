import { Row } from './ui/Row';
import type { RunChecksState } from '../lib/intervals/useRunChecks';
import { useText } from '../lib/text';
import { useKeptFocus } from '../lib/useKeptFocus';

// Whether a notification says that a run is in. looks: where the app looks for it while it is closed, and
// how often. missing: what else has to be allowed for that once notifications are on
export function NoticeRow({
  checks,
  looks,
  missing,
}: {
  checks: RunChecksState;
  looks: string;
  missing?: { title: string; sub: string; onClick: () => void } | undefined;
}) {
  const { notice } = useText().garmin.runs;
  const { notifications, explain, openSettings } = checks;
  const keepsFocus = useKeptFocus(`${notifications} ${missing?.sub}`);
  if (notifications === undefined) return null;
  const row = {
    on: missing ?? { title: notice.on, sub: looks },
    ask: { title: notice.ask, sub: looks, onClick: explain },
    off: { ...notice.off, onClick: openSettings },
  }[notifications];
  return (
    <div {...keepsFocus} className="rows">
      <Row {...row} ownWords />
    </div>
  );
}
