import { useState } from 'react';
import type { FC } from 'react';
import type { SetupDraft } from '../../../lib/setup/draft';
import { Button } from '../../../components/ui/Button';
import { useText } from '../../../lib/text';
import { DistanceField } from '../DistanceField';

type Mark = NonNullable<SetupDraft['takeover']>;

// The weekly distance the plan goes on from. suggestedKm: what the runs say
export const DistanceStep: FC<{
  mark: Mark;
  suggestedKm: number | undefined;
  onChange: (mark: Mark) => void;
}> = ({ mark, suggestedKm, onChange }) => {
  const words = useText().takeover.distance;
  // New for each reset, so the field shows what the runs say again
  const [resets, setResets] = useState(0);
  const { fromKm, ...rest } = mark;
  const set = (km: number | undefined) =>
    onChange(km === undefined || km <= 0 ? rest : { ...rest, fromKm: km });
  return (
    <div className="setup-fields">
      <DistanceField
        key={resets}
        label={words.field}
        km={fromKm ?? (suggestedKm === undefined ? undefined : Math.round(suggestedKm * 10) / 10)}
        onChange={set}
      />
      {fromKm !== undefined && (
        <Button
          kind="quiet"
          onClick={() => {
            set(undefined);
            setResets((n) => n + 1);
          }}
        >
          {words.useRuns}
        </Button>
      )}
    </div>
  );
};
