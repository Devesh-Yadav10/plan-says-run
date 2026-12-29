import type { FC } from 'react';
import type { Takeover, TrainingDocument } from '@plansays/training';
import { Button } from '../../../components/ui/Button';
import { onFirstClick } from '../../../lib/navigation';
import { useText } from '../../../lib/text';
import { SetupFrame } from '../SetupFrame';
import type { FrameProps } from '../SetupFrame';
import { BringsIn } from './BringsIn';
import { progressLabel } from './progress';
import type { Progress } from './progress';
import { SaveFooter } from './SaveFooter';

// A file without a plan to go on with: its runs come in, and can be the start of a new plan
export const NoPlanStep: FC<{
  frame: Omit<FrameProps, 'title' | 'why'>;
  takeover: Takeover;
  doc: TrainingDocument;
  saving: Progress | undefined;
  problem: string | undefined;
  onSave: (then: 'today' | 'setup') => void;
}> = ({ frame, takeover, doc, saving, problem, onSave }) => {
  const text = useText();
  const words = text.takeover.review;
  const { plan, runs, activities } = takeover;
  const status = plan?.status === 'over' || plan?.status === 'ahead' ? plan.status : 'none';
  const { chain } = doc;
  const hasPlan = chain !== undefined && !chain.fallback;
  // A runner with a plan here goes on with it, unless the other one is still to come
  const setsUp = !hasPlan || status === 'ahead';
  const isEmpty = runs.length + activities.length === 0;
  const busy = saving !== undefined;
  const label = (idle: string) => progressLabel(saving, idle, words.saving, words.savingProgress);
  return (
    <SetupFrame
      {...frame}
      title={words.noPlanTitle}
      why={words.noPlanWhy[status]}
      footer={
        <SaveFooter problem={problem}>
          {setsUp && (
            <Button disabled={busy} onClick={onFirstClick(() => onSave('setup'))}>
              {label(words.setUp)}
            </Button>
          )}
          <Button
            kind={setsUp ? 'quiet' : 'primary'}
            disabled={busy || isEmpty}
            onClick={onFirstClick(() => onSave('today'))}
          >
            {setsUp ? words.onlyRuns : label(words.onlyRuns)}
          </Button>
        </SaveFooter>
      }
    >
      <BringsIn takeover={takeover} runs={doc.runs} />
    </SetupFrame>
  );
};
