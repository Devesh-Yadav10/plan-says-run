import { useState } from 'react';
import type { FC } from 'react';
import type { RaceResult } from '@plansays/engine';
import type { DraftResult } from '../../../lib/setup/draft';
import { useText } from '../../../lib/text';
import { useUnit } from '../../../lib/unit';
import { ChoiceGroup, ChoiceRow } from '../ChoiceRow';
import type { StepProps } from '../StepProps';
import { setAnswer } from '../StepProps';
import { ResultFields, raceOptions } from '../steps/FitnessStep';

const isSame = (a: DraftResult, b: RaceResult) =>
  a.distanceM === b.distanceM && a.timeS === b.timeS && a.date === b.date;

// The result the paces come from: one of the file's, another one, or none
export const ResultStep: FC<StepProps & { results: readonly RaceResult[] }> = ({
  draft,
  update,
  results,
}) => {
  const text = useText();
  const unit = useUnit();
  const words = text.takeover.results;
  const fitness = draft.fitness ?? {};
  const { result } = fitness;
  const given = result === 'none' ? undefined : result;
  const ofFile = given && results.find((r) => isSame(given, r));
  const [other, setOther] = useState(
    results.length === 0 ? result !== 'none' : given !== undefined && ofFile === undefined,
  );
  const set = (value: DraftResult | 'none' | undefined) =>
    update({ fitness: setAnswer(fitness, 'result', value) });
  return (
    <div className="setup-fields">
      <ChoiceGroup label={words.label}>
        {results.map((r) => (
          <ChoiceRow
            key={`${r.date}-${r.distanceM}-${r.timeS}`}
            label={[
              text.format.raceDistance(r.distanceM, unit),
              text.format.raceTime(r.timeS),
            ].join(' · ')}
            detail={text.format.date(r.date, 'long')}
            selected={!other && r === ofFile}
            onSelect={() => {
              setOther(false);
              set(r);
            }}
          />
        ))}
        <ChoiceRow
          label={words.other}
          selected={other}
          onSelect={() => {
            if (other) return;
            setOther(true);
            set(undefined);
          }}
        />
        <ChoiceRow
          {...text.setup.fitness.noRecentTime}
          selected={!other && result === 'none'}
          onSelect={() => {
            setOther(false);
            set('none');
          }}
        />
      </ChoiceGroup>
      {other && (
        <ResultFields form="result" options={raceOptions(text)} value={given} onChange={set} />
      )}
    </div>
  );
};
