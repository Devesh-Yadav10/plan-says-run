import type { FC } from 'react';
import type { PlanKind } from '@plansays/engine';
import { Panel } from '../../../components/ui/Panel';
import { Row } from '../../../components/ui/Row';
import { setupHash } from '../../../lib/route';
import { useText } from '../../../lib/text';
import { ChoiceRow } from '../ChoiceRow';
import type { StepProps } from '../StepProps';

const KINDS: readonly PlanKind[] = ['race', 'runWalk', 'base', 'recovery'];

// Other kinds' answers stay in the draft; the setup lib ignores answers off the chosen path.
// The style is cleared because its recommendation depends on the kind, and a plan of another kind is
// not one taken over.
export const KindStep: FC<StepProps> = ({ draft, update }) => {
  const { setup, takeover } = useText();
  return (
    <div className="setup-fields">
      <div className="choice-list">
        {KINDS.map((kind) => (
          <ChoiceRow
            key={kind}
            {...setup.kind[kind]}
            selected={draft.kind === kind}
            onSelect={() => {
              if (kind !== draft.kind) update({ kind, style: undefined, takeover: undefined });
            }}
          />
        ))}
      </div>
      {/* A plan that follows the current one starts anew */}
      {draft.mode !== 'next' && (
        <Panel>
          <Row {...takeover.row} ownWords href={setupHash('import')} />
        </Panel>
      )}
    </div>
  );
};
