import type { IsoDate, StrengthWorkout } from '@plansays/engine';
import { openOpenGym } from '../lib/openGym/open';
import { loadSent, markOf } from '../lib/openGym/sent';
import { useOpening } from '../lib/openGym/useOpening';
import { phone } from '../lib/phone';
import { toHash } from '../lib/route';
import { readStorage } from '../lib/storage';
import { useText } from '../lib/text';
import { OpenGymProblem } from './OpenGymProblem';
import { Button } from './ui/Button';

// Opens openGym for a strength session to do, and leads to the page that adds the workouts there.
// kind: quiet under a run, which stays the main thing of the day
export function OpenGymActions({
  workout,
  date,
  kind = 'primary',
  oneSetLess = false,
}: {
  workout: StrengthWorkout & { isReplaced?: boolean };
  date: IsoDate;
  kind?: 'primary' | 'quiet';
  oneSetLess?: boolean;
}) {
  const { openGym } = useText();
  const { problem, open } = useOpening();
  // The runner can have sent the one that replaces it already
  const isChanged = !workout.isReplaced && markOf(workout, loadSent(readStorage)) === 'changed';
  return (
    <div className="open-gym-actions">
      {oneSetLess && <p className="body">{openGym.oneSetLess}</p>}
      {isChanged && <p className="body">{openGym.changedSince}</p>}
      {phone().openGym && (
        <Button kind={kind} onClick={() => void open(openOpenGym)}>
          {openGym.open}
        </Button>
      )}
      <a className="open-gym-link" href={toHash({ name: 'openGym' }, date)}>
        {isChanged ? openGym.changed.confirm : openGym.notAdded}
      </a>
      {problem && <OpenGymProblem problem={problem} />}
    </div>
  );
}
