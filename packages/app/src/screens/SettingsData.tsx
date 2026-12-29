import type { IsoDate } from '@plansays/engine';
import { BackLink } from '../components/BackLink';
import { ExportRows } from '../components/ExportRows';
import { Group } from '../components/ui/Group';
import { Icon } from '../components/ui/Icon';
import { PageHeader } from '../components/ui/PageHeader';
import { Row } from '../components/ui/Row';
import { setupHash, toHash } from '../lib/route';
import { readStorage } from '../lib/storage';
import { useText } from '../lib/text';

export function SettingsData({
  date,
  version,
  serverAddress,
  exportOnly = false,
}: {
  date: IsoDate;
  version: string;
  serverAddress?: string | undefined;
  exportOnly?: boolean;
}) {
  const { shared, takeover } = useText();
  return (
    <div className="settings">
      <PageHeader
        back={
          <BackLink className="icon-button" href={toHash({ name: 'settings' }, date)}>
            <Icon name="back" />
          </BackLink>
        }
        title={shared.place.data}
      />
      <ExportRows version={version} serverAddress={serverAddress} exportOnly={exportOnly} />
      {readStorage.loaded() && (
        <Group>
          <Row title={takeover.dataRow} ownWords href={setupHash('import')} />
        </Group>
      )}
    </div>
  );
}
