import type { FC } from 'react';
import { STRENGTH_MINUTES } from '@plansays/engine';
import type { IsoDate, Plan, StrengthPrefs, Weekday } from '@plansays/engine';
import { Hint } from '../../../components/ui/Hint';
import { localToday } from '../../../lib/dates';
import type { SetupDraft } from '../../../lib/setup/draft';
import { strengthChange } from '../../../lib/setup/strengthChange';
import { useText } from '../../../lib/text';
import { ChoiceGroup, ChoiceRow } from '../ChoiceRow';
import { ExperienceChoice, START_EXPERIENCE } from '../ExperienceChoice';
import { DayPicker, toggleDay } from '../DayPicker';
import { Stepper } from '../Stepper';
import type { StepProps } from '../StepProps';

const START = {
  sessionsPerWeek: 2,
  availableDays: [],
  legDay: 'withHardRuns',
  focus: 'running',
  minutes: 30,
} as const;

const hasStrengthFrom = (plan: Plan, date: IsoDate): boolean =>
  plan.weeks.some((w) => w.sessions.some((s) => s.kind === 'strength' && s.date >= date));

export const StrengthStep: FC<StepProps> = ({ draft, update, strengthApp, follows }) => {
  const { format, setup } = useText();
  const words = setup.strength;
  const strength = draft.strength;
  const mode = strength?.mode;
  const isPlanned = mode === 'checklist' || mode === 'openGym';
  const days = strength?.availableDays ?? [];
  const legDay = strength?.legDay ?? START.legDay;
  const sessions = strength?.sessionsPerWeek ?? START.sessionsPerWeek;
  const set = (patch: NonNullable<SetupDraft['strength']>) =>
    update({ strength: { ...strength, ...patch } });
  const appliesNow =
    follows !== undefined &&
    strengthChange(strength, strengthApp) !== undefined &&
    hasStrengthFrom(follows, localToday(new Date()));

  return (
    <div className="setup-fields">
      <ChoiceGroup label={words.mode} hideLabel>
        <ChoiceRow
          {...words.modeOption.off}
          selected={mode === 'off'}
          onSelect={() => update({ strength: { mode: 'off' } })}
        />
        <ChoiceRow
          {...words.modeOption.checklist}
          selected={mode === 'checklist'}
          onSelect={() => set({ ...START, ...strength, mode: 'checklist' })}
        />
        <ChoiceRow
          {...words.modeOption.openGym}
          selected={mode === 'openGym'}
          onSelect={() =>
            set({
              ...START,
              experience: strengthApp?.experience ?? START_EXPERIENCE,
              ...strength,
              mode: 'openGym',
            })
          }
        />
      </ChoiceGroup>
      <Hint>{appliesNow && words.appliesNow}</Hint>
      {mode === 'openGym' && (
        <ExperienceChoice
          value={strength?.experience}
          onChange={(experience) => set({ experience })}
        />
      )}
      {isPlanned && (
        <>
          <ChoiceGroup label={words.focus}>
            <ChoiceRow
              {...words.focusOption.running}
              tag={setup.recommended}
              selected={strength?.focus === 'running'}
              onSelect={() => set({ focus: 'running' })}
            />
            <ChoiceRow
              {...words.focusOption.overall}
              selected={strength?.focus === 'overall'}
              onSelect={() => set({ focus: 'overall' })}
            />
          </ChoiceGroup>
          <ChoiceGroup label={words.equipment}>
            <ChoiceRow
              {...words.equipmentOption.gym}
              selected={strength?.equipment === 'gym'}
              onSelect={() => set({ equipment: 'gym' })}
            />
            <ChoiceRow
              {...words.equipmentOption.dumbbells}
              selected={strength?.equipment === 'dumbbells'}
              onSelect={() => set({ equipment: 'dumbbells' })}
            />
            <ChoiceRow
              {...words.equipmentOption.none}
              selected={strength?.equipment === 'none'}
              onSelect={() => set({ equipment: 'none' })}
            />
          </ChoiceGroup>
          <ChoiceGroup label={words.sessionLength} chips>
            {STRENGTH_MINUTES.map((m) => (
              <ChoiceRow
                key={m}
                variant="chip"
                label={format.minutes(m)}
                selected={strength?.minutes === m}
                onSelect={() => set({ minutes: m })}
              />
            ))}
          </ChoiceGroup>
          <Stepper
            label={words.sessionsPerWeek}
            value={sessions}
            min={1}
            max={4}
            decreaseLabel={words.fewerSessions}
            increaseLabel={words.moreSessions}
            onChange={(n) => set({ sessionsPerWeek: n as StrengthPrefs['sessionsPerWeek'] })}
          />
          <DayPicker
            label={words.days}
            selected={days}
            onToggle={(day: Weekday) => set({ availableDays: toggleDay(days, day) })}
          />
          <Hint>
            {days.length > 0 && sessions > days.length && words.tooFewDays(sessions, days.length)}
          </Hint>
          <ChoiceGroup label={words.legDay}>
            <ChoiceRow
              {...words.legDayOption.withHardRuns}
              tag={setup.recommended}
              selected={legDay === 'withHardRuns'}
              onSelect={() => set({ legDay: 'withHardRuns' })}
            />
            <ChoiceRow
              {...words.legDayOption.separate}
              selected={legDay === 'separate'}
              onSelect={() => set({ legDay: 'separate' })}
            />
          </ChoiceGroup>
        </>
      )}
    </div>
  );
};
