import { useMemo, useState } from 'react';
import type { FC, ReactNode } from 'react';
import type { IsoDate, Plan, PlanRequest } from '@plansays/engine';
import { unbroken } from '@plansays/text';
import type { Takeover, TrainingDocument } from '@plansays/training';
import { PlanOverview } from '../../../components/PlanOverview';
import { Button } from '../../../components/ui/Button';
import { Notice } from '../../../components/ui/Notice';
import { Panel } from '../../../components/ui/Panel';
import { Row } from '../../../components/ui/Row';
import { SwitchRow } from '../../../components/ui/Switch';
import { weekOn } from '../../../lib/dates';
import { onFirstClick } from '../../../lib/navigation';
import { useLoggedFault } from '../../../lib/problemMessage';
import { setupHash } from '../../../lib/route';
import type { SetupDraft } from '../../../lib/setup/draft';
import { missingAnswers } from '../../../lib/takeover/draft';
import { takeoverFacts } from '../../../lib/takeover/facts';
import { reviewTakeover } from '../../../lib/takeover/review';
import type { PlanToSave } from '../../../lib/takeover/save';
import { useText } from '../../../lib/text';
import { useUnit } from '../../../lib/unit';
import { ChoiceGroup, ChoiceRow } from '../ChoiceRow';
import { SetupFrame } from '../SetupFrame';
import type { FrameProps } from '../SetupFrame';
import type { DraftPatch } from '../useSetupDraft';
import { BringsIn } from './BringsIn';
import { progressLabel } from './progress';
import type { Progress } from './progress';
import { SaveFooter } from './SaveFooter';
import { TakeoverSheet } from './TakeoverSheet';

const WEEKS_SHOWN = 4;

const ListPanel: FC<{ title: string; sentences?: boolean; children: ReactNode }> = ({
  title,
  sentences = false,
  children,
}) => (
  <Panel title={title}>
    <ul className={sentences ? 'rows setup-sentences' : 'rows'} aria-label={title}>
      {children}
    </ul>
  </Panel>
);

// The injury question, which no file answers, on the page itself, as it is often the only one
const InjuryQuestion: FC<{
  you: NonNullable<SetupDraft['you']>;
  update: (patch: DraftPatch) => void;
}> = ({ you, update }) => {
  const { you: words } = useText().setup;
  // The recommended style depends on it
  const choose = (injuryHistory: boolean) =>
    update({ you: { ...you, injuryHistory }, style: undefined });
  return (
    <Panel>
      <p className="takeover-question">{unbroken(words.injuryQuestion)}</p>
      <p className="setup-why-inline">{unbroken(words.injuryWhy)}</p>
      <ChoiceGroup label={words.injuries} hideLabel chips>
        <ChoiceRow
          variant="chip"
          label={words.no}
          selected={you.injuryHistory === false}
          onSelect={() => choose(false)}
        />
        <ChoiceRow
          variant="chip"
          label={words.yes}
          selected={you.injuryHistory === true}
          onSelect={() => choose(true)}
        />
      </ChoiceGroup>
    </Panel>
  );
};

const ComingWeeks: FC<{ plan: Plan; today: IsoDate }> = ({ plan, today }) => {
  const text = useText();
  const unit = useUnit();
  const current = weekOn(plan, today);
  const from = Math.max(
    0,
    plan.weeks.findIndex((w) => w === current),
  );
  const weeks = plan.weeks.slice(from, from + WEEKS_SHOWN);
  return (
    <ListPanel title={text.takeover.review.comingWeeks}>
      {weeks.map((week) => (
        <li key={week.index}>
          <Row
            title={text.plan.week.title(week.index)}
            sub={week.sessions
              .filter((s) => s.kind !== 'strength' && s.kind !== 'activity' && s.date >= today)
              .map((s) => text.sessionName(s, unit))
              .join(' · ')}
            value={
              week.plannedDistanceM === undefined
                ? text.format.duration(week.plannedDurationS)
                : text.format.distance(week.plannedDistanceM, unit)
            }
          />
        </li>
      ))}
    </ListPanel>
  );
};

// All of it on one page: what comes in, what is still asked, and the plan it makes. Nothing is
// stored before the buttons below
export const ReviewStep: FC<{
  frame: Omit<FrameProps, 'title' | 'why'>;
  draft: SetupDraft;
  update: (patch: DraftPatch) => void;
  takeover: Takeover;
  doc: TrainingDocument;
  waiting: readonly string[];
  today: IsoDate;
  here: PlanRequest | undefined;
  isAgain: boolean;
  saving: Progress | undefined;
  problem: string | undefined;
  onSave: (plan: PlanToSave | undefined) => void;
}> = ({
  frame,
  draft,
  update,
  takeover,
  doc,
  waiting,
  today,
  here,
  isAgain,
  saving,
  problem,
  onSave,
}) => {
  const text = useText();
  const unit = useUnit();
  const words = text.takeover.review;
  const { plan } = takeover;
  if (plan === undefined) throw new Error('There is no plan to review');
  const review = useMemo(
    () => reviewTakeover(takeover, draft, doc, { unit, today, waiting, text }),
    [takeover, draft, doc, unit, today, waiting, text],
  );
  useLoggedFault(review.kind === 'refused' ? review.fault : undefined);
  const { chain, strengthApp } = doc;
  const facts = useMemo(
    () =>
      review.kind === 'open'
        ? []
        : takeoverFacts(plan, draft, here, isAgain, { unit, text, strengthApp }),
    [review.kind, plan, draft, here, isAgain, unit, text, strengthApp],
  );
  const [confirming, setConfirming] = useState(false);
  // Stays after the answer, so the page does not move under the finger
  const [asksInjury] = useState(draft.you?.injuryHistory === undefined);
  const you = draft.you ?? {};
  const missing = missingAnswers(draft);
  const questions = missing.filter((step) => step !== 'you' || you.level === undefined);

  const replaces = chain !== undefined && !chain.fallback && !isAgain;
  const raceDate = draft.race?.date;
  // As the operation does it: a plan that starts after the race stays
  const linedGoes =
    chain?.lined !== undefined && !(raceDate !== undefined && chain.lined.startDate > raceDate);
  const newAction = replaces ? words.replace : text.setup.preview.create;
  const action = isAgain ? words.update : newAction;
  const made = review.kind === 'ok' ? review : undefined;
  const canCreate = made !== undefined && missing.length === 0 && saving === undefined;
  const create = () => {
    if (made) onSave({ input: made.input, unit });
  };
  const isPaused = made?.warnings.some((w) => w.code === 'TAKEOVER_PAUSE');
  const warnings = made ? text.warnings(made.warnings, unit) : [];
  const mark = draft.takeover ?? { source: plan.sourceId };
  const easesBack = mark.easeBack ?? true;
  const week = made && weekOn(made.plan, today);

  return (
    <SetupFrame
      {...frame}
      title={
        made
          ? text.shared.planName(made.input.request, unit)
          : (draft.race?.name ?? text.setup.step.race.eyebrow)
      }
      why={
        made && week && raceDate !== undefined
          ? words.goesOn(week.index, made.plan.weeks.length, raceDate)
          : undefined
      }
      footer={
        <SaveFooter problem={problem}>
          <Button
            disabled={!canCreate}
            onClick={onFirstClick(() => (replaces || linedGoes ? setConfirming(true) : create()))}
          >
            {progressLabel(saving, action, words.saving, words.savingProgress)}
          </Button>
          <Button
            kind="quiet"
            disabled={saving !== undefined}
            onClick={onFirstClick(() => onSave(undefined))}
          >
            {words.onlyRuns}
          </Button>
          {confirming && (
            <TakeoverSheet
              isAgain={isAgain}
              replaced={replaces ? chain.current.plan.request : undefined}
              removed={linedGoes ? chain.lined : undefined}
              confirm={action}
              onConfirm={() => {
                setConfirming(false);
                create();
              }}
              onCancel={() => setConfirming(false)}
            />
          )}
        </SaveFooter>
      }
    >
      {asksInjury && you.level !== undefined && <InjuryQuestion you={you} update={update} />}
      {questions.length > 0 && (
        <ListPanel title={words.toAnswer}>
          {questions.map((step) => (
            <li key={step}>
              <Row title={text.setup.step[step].title} ownWords href={setupHash(step)} />
            </li>
          ))}
        </ListPanel>
      )}
      {review.kind === 'refused' && (
        <Notice role="alert" text={review.message}>
          <Button href={setupHash(review.step)}>
            {review.step === 'distance'
              ? text.takeover.distance.title
              : text.setup.preview.change[review.step]}
          </Button>
        </Notice>
      )}
      {made && (
        <>
          <PlanOverview plan={made.plan} shown={made.plan} current={week?.index} />
          <Panel>
            <ul className="rows">
              <li>
                <Row
                  title={words.startsFrom(made.startsFromKm, unit)}
                  sub={mark.fromKm === undefined ? words.fromRuns : words.fromYou}
                  href={setupHash('distance')}
                />
              </li>
              {isPaused && (
                <li>
                  <SwitchRow
                    title={words.easeBack.title}
                    sub={words.easeBack.sub}
                    on={easesBack}
                    onChange={() => update({ takeover: { ...mark, easeBack: !easesBack } })}
                  />
                </li>
              )}
            </ul>
          </Panel>
          {warnings.length > 0 && (
            <ListPanel title={text.setup.preview.warnings} sentences>
              {warnings.map((line, i) => (
                <li key={i}>
                  <Row title={line} />
                </li>
              ))}
            </ListPanel>
          )}
          <ComingWeeks plan={made.plan} today={today} />
        </>
      )}
      <BringsIn takeover={takeover} runs={doc.runs} />
      {facts.length > 0 && (
        <ListPanel title={text.setup.preview.builtFrom} sentences>
          {facts.map((fact) => (
            <li key={fact.step}>
              <Row
                title={fact.text}
                sub={fact.source && words.source[fact.source]}
                href={setupHash(fact.step)}
              />
            </li>
          ))}
        </ListPanel>
      )}
    </SetupFrame>
  );
};
