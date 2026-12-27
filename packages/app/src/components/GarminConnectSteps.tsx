import { garminRemovalText } from '../lib/intervals/removalText';
import type { GarminSync } from '../lib/intervals/useIntervalsSync';
import { useText } from '../lib/text';
import { Group } from './ui/Group';
import { Row } from './ui/Row';

// Where Garmin, COROS and Suunto are linked
export const INTERVALS_CONNECTIONS = 'https://intervals.icu/settings/connections';

// Before connecting, in Settings and in the welcome on Android
export function GarminConnectSteps({ garmin }: { garmin: GarminSync }) {
  const { garmin: words } = useText();
  const { removal, problem, connecting } = garmin;
  const said = [garminRemovalText(removal, words), problem && words.problem[problem]].filter(
    (note) => note !== undefined,
  );
  return (
    <Group note={said.length > 0 ? said.join(' ') : words.offer} noteLive>
      <Row {...words.steps.link} href={INTERVALS_CONNECTIONS} external />
      <Row
        {...(connecting ? { title: words.connecting } : words.steps.connect)}
        disabled={connecting}
        onClick={() => void garmin.connect()}
      />
    </Group>
  );
}
