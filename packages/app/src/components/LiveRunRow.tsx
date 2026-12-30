import type { IsoDate } from '@plansays/engine';
import { toHash } from '../lib/route';
import { useText } from '../lib/text';
import { Panel } from './ui/Panel';
import { Row } from './ui/Row';

// On Today while a run lasts on the watch: the way back to its page
export function LiveRunRow({ date }: { date: IsoDate }) {
  const { title, sub } = useText().live.row;
  return (
    <Panel>
      <Row icon="watch" title={title} sub={sub} href={toHash({ name: 'live' }, date)} />
    </Panel>
  );
}
