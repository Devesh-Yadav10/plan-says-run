import type { StrengthItem, WorkoutExercise } from '@plansays/engine';
import { unbroken } from '@plansays/text';
import { OWN_WORDS } from '../lib/ownWords';
import { useText } from '../lib/text';
import { Panel } from './ui/Panel';

// items: of the checklist, or of the workout in openGym
export function StrengthBlock({ items }: { items: readonly (StrengthItem | WorkoutExercise)[] }) {
  const words = useText().plan.session;
  return (
    <Panel>
      <ul className={`checklist ${OWN_WORDS}`}>
        <li>{unbroken(words.strengthWarmUp)}</li>
        {items.map((item) => (
          <li key={'openGymId' in item ? item.openGymId : item.exerciseId}>
            {words.strengthItem(item, { unbroken: true })}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
