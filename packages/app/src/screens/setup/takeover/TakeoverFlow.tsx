import { useEffect, useMemo, useState } from 'react';
import type { FC } from 'react';
import type { IsoDate, PlanRequest } from '@plansays/engine';
import type { TakeoverStep } from '@plansays/text';
import { doneFor } from '@plansays/training';
import type { Takeover, TrainingDocument } from '@plansays/training';
import { Button } from '../../../components/ui/Button';
import {
  cameFromHash,
  closeSetup,
  goBack,
  onFirstClick,
  pushHash,
  replaceHash,
  showSetupBack,
} from '../../../lib/navigation';
import { localToday } from '../../../lib/dates';
import { setupHash } from '../../../lib/route';
import { isRefusal } from '../../../lib/sync/queue';
import type { SetupDraft } from '../../../lib/setup/draft';
import { faultOf } from '../../../lib/problemMessage';
import { setupMessage } from '../../../lib/setup/errors';
import { firstIncomplete } from '../../../lib/setup/steps';
import {
  missingAnswers,
  prefilledDraft,
  takeoverDraft,
  withAnswers,
} from '../../../lib/takeover/draft';
import { reviewTakeover } from '../../../lib/takeover/review';
import type { PlanToSave, TakeoverSaved } from '../../../lib/takeover/save';
import { useText } from '../../../lib/text';
import { UnitContext, useUnit } from '../../../lib/unit';
import { SetupFrame } from '../SetupFrame';
import type { StepProps } from '../StepProps';
import { RaceStep } from '../steps/RaceStep';
import { StrengthStep } from '../steps/StrengthStep';
import { StyleStep } from '../steps/StyleStep';
import { WeekStep } from '../steps/WeekStep';
import { YouStep } from '../steps/YouStep';
import type { DraftPatch } from '../useSetupDraft';
import { DistanceStep } from './DistanceStep';
import { ImportStep } from './ImportStep';
import { NoPlanStep } from './NoPlanStep';
import { ResultStep } from './ResultStep';
import { ReviewStep } from './ReviewStep';
import type { Progress } from './progress';
import { useIsOpen } from './useIsOpen';

// Stores what the file brought, with the plan when there is one to go on with. strength: the answer
// about it, which the plan itself does not hold
export type SaveTakeover = (
  takeover: Takeover,
  plan: PlanToSave | undefined,
  onProgress: (done: number, of: number) => void,
  strength: SetupDraft['strength'],
) => Promise<TakeoverSaved>;

export type TakeoverContext = {
  readonly doc: TrainingDocument;
  // The treadmill runs that wait for their speeds
  readonly waiting: readonly string[];
  // What is stored here also goes to the runner's own server
  readonly hasServer: boolean;
  readonly onTakeOver: SaveTakeover;
  // Leaves setup once it is stored. strength: as above, none without a plan
  readonly onDone: (strength: SetupDraft['strength']) => void;
};

const BODIES = {
  race: RaceStep,
  you: YouStep,
  week: WeekStep,
  strength: StrengthStep,
  style: StyleStep,
};
type ReviewAnswer = keyof typeof BODIES | 'fitness';

type Mark = NonNullable<SetupDraft['takeover']>;

const IMPORT = setupHash('import');
const REVIEW = setupHash('review');

const isReviewAnswer = (step: string): step is ReviewAnswer =>
  step === 'fitness' || Object.hasOwn(BODIES, step);

export type TakeoverPage = TakeoverStep | ReviewAnswer;

// The pages of a plan taken over from another app: each has one way back, to the review or the file
export const isTakeoverPage = (step: string, draft: SetupDraft): step is TakeoverPage =>
  step === 'import' ||
  step === 'review' ||
  step === 'distance' ||
  (draft.takeover !== undefined && isReviewAnswer(step));

const AnswerPage: FC<
  StepProps & { step: ReviewAnswer | 'distance'; takeover: Takeover } & Omit<
      TakeoverContext,
      'hasServer' | 'onTakeOver' | 'onDone'
    > & { today: IsoDate; onBack: () => void; onClose: () => void }
> = ({ step, draft, update, takeover, doc, waiting, today, onBack, onClose }) => {
  const text = useText();
  const unit = useUnit();
  const { setup, shared, takeover: words } = text;
  const mark = draft.takeover;
  if (mark === undefined) throw new Error('No plan is being taken over');
  const suggestedKm = useMemo(() => {
    if (step !== 'distance' || takeover.plan === undefined) return undefined;
    const byRuns = { ...draft, takeover: { source: mark.source } };
    const review = reviewTakeover(takeover, byRuns, doc, { unit, today, waiting, text });
    return review.kind === 'ok' ? review.startsFromKm : undefined;
  }, [step, takeover, draft, mark.source, doc, unit, today, waiting, text]);
  const heads =
    step === 'distance' ? { eyebrow: words.eyebrow, ...words.distance } : setup.step[step];
  const isAnswered = step === 'distance' || !missingAnswers(draft).includes(step);
  const Body = step === 'distance' || step === 'fitness' ? undefined : BODIES[step];
  return (
    <SetupFrame
      key={step}
      eyebrow={heads.eyebrow}
      title={heads.title}
      why={heads.why}
      position={1}
      total={1}
      onBack={onBack}
      onClose={onClose}
      footer={
        <Button disabled={!isAnswered} onClick={onFirstClick(onBack)}>
          {shared.done}
        </Button>
      }
    >
      {step === 'distance' && (
        <DistanceStep
          mark={mark}
          suggestedKm={suggestedKm}
          onChange={(next) => update({ takeover: next })}
        />
      )}
      {step === 'fitness' && (
        <ResultStep draft={draft} update={update} results={takeover.plan?.results ?? []} />
      )}
      {Body && <Body draft={draft} update={update} strengthApp={doc.strengthApp} />}
    </SetupFrame>
  );
};

// The file is only in memory, so a page that needs it goes back to choosing it. The answers are kept
// like those of any setup
export const TakeoverFlow: FC<
  TakeoverContext & {
    step: TakeoverPage;
    draft: SetupDraft;
    update: (patch: DraftPatch) => void;
    replace: (draft: SetupDraft) => void;
    clear: () => void;
    takeover: Takeover | undefined;
    onRead: (takeover: Takeover) => void;
    // Setup stays on the review until it is stored
    onBusy: (isBusy: boolean) => void;
  }
> = ({
  step,
  draft,
  update,
  replace,
  clear,
  takeover,
  onRead,
  onBusy,
  doc,
  waiting,
  hasServer,
  onTakeOver,
  onDone,
}) => {
  const text = useText();
  const { eyebrow } = text.takeover;
  const appUnit = useUnit();
  const unit = doc.unit ?? takeover?.unit ?? appUnit;
  const today = localToday(new Date());
  const [saving, setSaving] = useState<Progress>();
  const [problem, setProblem] = useState<string>();
  const [hasTried, setHasTried] = useState(false);
  // What is stored grows while it is saved, and the page stays as it was
  const [docBefore, setDocBefore] = useState<TrainingDocument>();
  const shownDoc = docBefore ?? doc;
  const isOpen = useIsOpen();

  const { chain, strengthApp } = shownDoc;
  const mode = chain === undefined ? 'first' : 'new';
  const here: PlanRequest | undefined = chain?.current.plan.request;
  const plan = takeover?.plan;
  const goesOn = plan?.status === 'running';
  const isHere = (sourceId: string) => chain?.current.plan.takeover?.source === sourceId;
  const isAgain = plan !== undefined && isHere(plan.sourceId);

  // Without the file, or with the answers of another kind of plan since, it is chosen again
  const isGone = takeover === undefined || (goesOn && draft.takeover === undefined);
  const isLost = step !== 'import' && (isGone || (step !== 'review' && !goesOn));
  const target = !isLost ? undefined : isGone ? IMPORT : REVIEW;
  useEffect(() => {
    if (target !== undefined) replaceHash(target);
  }, [target]);

  const home = mode === 'first' ? '#/today' : '#/plan';
  // Your data has its own way in
  const from = cameFromHash();
  const wayIn = from?.startsWith('#/settings') === true ? from : setupHash('kind');
  const parent = step === 'import' ? wayIn : step === 'review' ? IMPORT : REVIEW;
  const isBusy = saving !== undefined;
  useEffect(
    () => (isBusy ? undefined : showSetupBack(step, parent, { only: true })),
    [step, parent, isBusy],
  );
  const back = () => void goBack(parent, { only: true });
  const close = () => {
    if (draft.takeover !== undefined) clear();
    closeSetup(home);
  };
  const frame = {
    eyebrow,
    position: 1,
    total: 1,
    onBack: back,
    onClose: close,
    isBusy,
  };

  const read = (next: Takeover) => {
    setProblem(undefined);
    onRead(next);
    setHasTried(false);
    if (next.plan?.status === 'running') {
      const fresh = takeoverDraft(next.plan, mode, here, isHere(next.plan.sourceId), strengthApp);
      replace(withAnswers(fresh, draft));
    }
    pushHash(REVIEW);
  };

  const save = async (toSave: PlanToSave | undefined, then: 'today' | 'setup' = 'today') => {
    if (takeover === undefined) throw new Error('There is nothing to store');
    setProblem(undefined);
    setDocBefore(doc);
    setSaving('started');
    onBusy(true);
    const stop = (why: string) => {
      setSaving(undefined);
      setDocBefore(undefined);
      setHasTried(true);
      setProblem(why);
      if (isOpen.current) replaceHash(REVIEW);
      onBusy(false);
    };
    const { problem: words } = text.takeover.import;
    let result: TakeoverSaved;
    try {
      result = await onTakeOver(
        takeover,
        toSave,
        (done, of) => {
          if (isOpen.current) setSaving({ done, of });
        },
        draft.strength,
      );
    } catch (e) {
      const fault = faultOf(e);
      console.error(
        'Could not take the plan over',
        fault ?? (e instanceof Error ? e.name : typeof e),
      );
      stop(isRefusal(e) ? setupMessage(e, text, unit) : words.notSaved);
      return;
    }
    if (result.kind !== 'saved') {
      // After an earlier try some of it can be in already
      stop(result.kind === 'noRoom' && !hasTried ? words.noRoom : words.notSaved);
      return;
    }
    onBusy(false);
    // Also when setup was left meanwhile, as the answers are used up
    if (then === 'today' || !isOpen.current) {
      clear();
      if (isOpen.current) onDone(toSave && draft.strength);
      return;
    }
    const next = prefilledDraft(plan, doneFor(doc, takeover).done, mode, today, strengthApp);
    replace(next);
    replaceHash(setupHash(next.kind === undefined ? 'kind' : firstIncomplete(next)));
  };

  // Marks the step as the runner's own answer
  const answeredIn = (answer: ReviewAnswer | 'distance', patch: DraftPatch): Mark | undefined => {
    const mark = patch.takeover ?? draft.takeover;
    if (mark === undefined || answer === 'distance' || mark.answered?.includes(answer)) return mark;
    return { ...mark, answered: [...(mark.answered ?? []), answer] };
  };

  if (isLost) return null;
  const page = () => {
    if (step === 'import') {
      return (
        <ImportStep
          frame={frame}
          again={draft.takeover !== undefined && takeover === undefined}
          hasServer={hasServer}
          onRead={read}
        />
      );
    }
    if (takeover === undefined) return null;
    if (step !== 'review') {
      return (
        <AnswerPage
          step={step}
          draft={draft}
          update={(patch) => update({ ...patch, takeover: answeredIn(step, patch) })}
          takeover={takeover}
          doc={shownDoc}
          waiting={waiting}
          today={today}
          onBack={() => void goBack(REVIEW, { only: true })}
          onClose={close}
        />
      );
    }
    const shared = { frame, takeover, doc: shownDoc, saving, problem };
    if (!goesOn) return <NoPlanStep {...shared} onSave={(then) => void save(undefined, then)} />;
    return (
      <ReviewStep
        {...shared}
        draft={draft}
        update={update}
        waiting={waiting}
        today={today}
        here={here}
        isAgain={isAgain}
        onSave={(toSave) => void save(toSave)}
      />
    );
  };
  return <UnitContext.Provider value={unit}>{page()}</UnitContext.Provider>;
};
