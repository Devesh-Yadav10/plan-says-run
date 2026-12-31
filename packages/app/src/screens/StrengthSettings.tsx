import { useState } from 'react';
import type { FC } from 'react';
import { deepEqual, sameStrength, strengthOn } from '@plansays/engine';
import type { IsoDate, Plan, StrengthPrefs } from '@plansays/engine';
import { unbroken } from '@plansays/text';
import type { StrengthApp } from '@plansays/training';
import { BackLink } from '../components/BackLink';
import { StartMonday } from '../components/StartMonday';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { PageHeader } from '../components/ui/PageHeader';
import { changeMondays } from '../lib/dates';
import { goBack, onFirstClick } from '../lib/navigation';
import type { Propose } from '../lib/planStore';
import { mondayMessages, useProblem } from '../lib/problemMessage';
import { toHash } from '../lib/route';
import { strengthFrom, strengthMode } from '../lib/setup/draft';
import { strengthValid } from '../lib/setup/steps';
import { strengthChange } from '../lib/setup/strengthChange';
import { useText } from '../lib/text';
import { START_STRENGTH, StrengthFields } from './setup/StrengthFields';
import type { StrengthAnswer } from './setup/StrengthFields';

const answerOf = (prefs: StrengthPrefs, how: ReturnType<typeof strengthMode>): StrengthAnswer =>
  prefs.enabled && prefs.sessionsPerWeek > 0 ? { ...prefs, ...how } : { mode: 'off' };

// Off keeps the other choices, for when strength is on again
const prefsOf = (answer: StrengthAnswer, now: StrengthPrefs): StrengthPrefs =>
  answer.mode === 'off' ? { ...now, enabled: false } : strengthFrom(answer);

// An answer on top of the choices it was given for. On other choices, which a sync can bring, only what
// the runner chose differently stays
type Edit = { on: StrengthAnswer; answer: StrengthAnswer };

function editedOn({ on, answer }: Edit, start: StrengthAnswer): StrengthAnswer {
  const keys = Object.keys({ ...start, ...on, ...answer }) as (keyof StrengthAnswer)[];
  const chosen = keys.map((k) => [k, deepEqual(on[k], answer[k]) ? start[k] : answer[k]] as const);
  return Object.fromEntries(chosen.filter(([, value]) => value !== undefined));
}

// What setup asks about strength, for the plan that runs. openGym and the experience belong to the
// runner and apply at once; the rest is a change of the plan from a Monday on, with a preview.
// onApp: keeps the runner's part of the answer
export const StrengthSettings: FC<{
  plan: Plan;
  date: IsoDate;
  today: IsoDate;
  pendingIds: readonly string[];
  strengthApp: StrengthApp | undefined;
  propose: Propose;
  onApp: (answer: StrengthAnswer) => void;
}> = ({ plan, date, today, pendingIds, strengthApp, propose, onApp }) => {
  const { adjust, openGym, setup, shared } = useText();
  const mondays = changeMondays(plan, today, pendingIds);
  const [picked, setPicked] = useState<IsoDate>();
  const [edited, setEdited] = useState<Edit>();
  const [error, setError] = useProblem();
  // A run imported while the page is open can take the picked Monday away
  const from = picked !== undefined && mondays.includes(picked) ? picked : mondays[0];
  const how = strengthMode(strengthApp);
  const now = from === undefined ? undefined : strengthOn(plan, from);
  const start = now ? answerOf(now, how) : how;
  const answer = edited ? editedOn(edited, start) : start;

  const isValid = now === undefined || strengthValid(answer);
  const next = now !== undefined && isValid ? prefsOf(answer, now) : undefined;
  const planChanges = now !== undefined && (next === undefined || !sameStrength(next, now));
  const appChanges = strengthChange(answer, strengthApp) !== undefined;
  const page = toHash({ name: 'openGym' }, date);

  const edit = (changed: StrengthAnswer) => {
    setEdited({ on: start, answer: changed });
    setError(undefined);
  };
  const pickMonday = (monday: IsoDate) => {
    setPicked(monday);
    setError(undefined);
    const then = strengthOn(plan, monday);
    // What the runner changed stays, unless it was a change of other choices than those of that week
    if (edited === undefined || (now && sameStrength(now, then))) return;
    const { mode, experience } = answer;
    const kept =
      mode === undefined || mode === 'off' ? how : { mode, ...(experience && { experience }) };
    setEdited({ on: answerOf(then, how), answer: answerOf(then, kept) });
  };

  const save = () => {
    if (appChanges) onApp(answer);
    goBack(page);
  };
  const preview = () => {
    if (from === undefined || next === undefined) throw new Error('No change of strength to show');
    try {
      propose(
        { op: 'changeStrength', args: { change: { from, strength: next } } },
        {
          detail: setup.builtFrom.strength(
            next,
            answer.mode === 'openGym' ? answer.experience : undefined,
          ),
          afterApply: save,
        },
      );
    } catch (e) {
      setError(e, mondayMessages);
    }
  };

  return (
    <div className="plan">
      <PageHeader
        back={
          <BackLink className="icon-button" href={page}>
            <Icon name="back" />
          </BackLink>
        }
        title={openGym.settings}
      />
      <div className="setup-fields">
        <StrengthFields
          answer={answer}
          start={now && now.sessionsPerWeek > 0 ? now : START_STRENGTH}
          experience={strengthApp?.experience}
          appOnly={from === undefined}
          onChange={edit}
        />
        {from === undefined ? (
          <p className="setup-hint">{adjust.noWeekLeft}</p>
        ) : (
          (planChanges || picked !== undefined) && (
            <StartMonday mondays={mondays} today={today} value={from} onChange={pickMonday} />
          )
        )}
      </div>
      {error !== undefined && (
        <p role="alert" className="sheet-message">
          {unbroken(error)}
        </p>
      )}
      {planChanges ? (
        <Button disabled={!isValid} onClick={onFirstClick(preview)}>
          {shared.previewChange}
        </Button>
      ) : (
        <Button disabled={!appChanges} onClick={onFirstClick(save)}>
          {shared.save}
        </Button>
      )}
    </div>
  );
};
