import { useEffect, useState } from 'react';
import type { FC } from 'react';
import type { IsoDate, Plan } from '@plansays/engine';
import type { Takeover } from '@plansays/training';
import type { Loaded } from '../../lib/planSource';
import { replaceHash } from '../../lib/navigation';
import { setupHash } from '../../lib/route';
import type { SetupPage } from '../../lib/route';
import { localToday } from '../../lib/dates';
import { resumeDraft } from '../../lib/setup/draft';
import { loadDraft } from '../../lib/setup/storage';
import { canOpen, firstIncomplete } from '../../lib/setup/steps';
import { readStorage } from '../../lib/storage';
import { SetupFlow } from './SetupFlow';
import { TakeoverFlow, isTakeoverPage } from './takeover/TakeoverFlow';
import type { TakeoverContext } from './takeover/TakeoverFlow';
import { useSetupDraft } from './useSetupDraft';

// A next-plan draft is lined up after the current plan; any other draft with a plan stored
// replaces it, after asking when confirmReplace
export const SetupRoute: FC<{
  step: SetupPage;
  hasPlan: boolean;
  confirmReplace?: boolean;
  fixedStart?: IsoDate | undefined;
  currentPlan?: Plan | undefined;
  onCreate: (loaded: Loaded) => void;
  // false when the plan was not lined up, which keeps the draft
  onLineUp?: (loaded: Loaded) => boolean;
  takeover: TakeoverContext;
}> = ({
  step,
  hasPlan,
  confirmReplace = false,
  fixedStart,
  currentPlan,
  onCreate,
  onLineUp,
  takeover,
}) => {
  const [draft, update, clear, replace] = useSetupDraft(() =>
    resumeDraft(
      loadDraft(readStorage),
      hasPlan ? 'new' : 'first',
      localToday(new Date()),
      fixedStart,
    ),
  );
  const [read, setRead] = useState<Takeover>();
  // What is being stored ends on the review, wherever the browser goes back to
  const [isStoring, setIsStoring] = useState(false);
  const page = isStoring ? 'review' : step;
  const takesOver = isTakeoverPage(page, draft);
  const open = takesOver || canOpen(draft, page);
  const target = open ? undefined : firstIncomplete(draft);

  useEffect(() => {
    if (target !== undefined) replaceHash(setupHash(target));
  }, [target]);

  if (!open) return null;
  if (takesOver) {
    return (
      <TakeoverFlow
        {...takeover}
        step={page}
        draft={draft}
        update={update}
        replace={replace}
        clear={clear}
        takeover={read}
        onRead={setRead}
        onBusy={setIsStoring}
      />
    );
  }
  const next = draft.mode === 'next';
  const create = next
    ? onLineUp
    : (loaded: Loaded) => {
        onCreate(loaded);
        return true;
      };
  if (create === undefined) throw new Error('A next plan needs a plan to follow');
  return (
    <SetupFlow
      draft={draft}
      update={update}
      clear={clear}
      step={page}
      confirmReplace={draft.mode === 'new' && confirmReplace}
      fixedStart={next ? fixedStart : undefined}
      follows={next ? currentPlan : undefined}
      onCreate={create}
    />
  );
};
