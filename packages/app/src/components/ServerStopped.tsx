import type { IsoDate } from '@plansays/engine';
import { toHash } from '../lib/route';
import { useText } from '../lib/text';
import { Row } from './ui/Row';

// Leads to the server's page, where the runner connects again. date: the day Today shows
export const ServerStopped = ({ date }: { date: IsoDate }) => (
  <Row
    icon="swap"
    title={useText().data.server.notSyncing}
    ownWords
    href={toHash({ name: 'settingsServer' }, date)}
  />
);
