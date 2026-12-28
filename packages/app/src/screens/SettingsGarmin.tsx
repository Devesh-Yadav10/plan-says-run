import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent } from 'react';
import type { IsoDate } from '@plansays/engine';
import type { Text } from '@plansays/text';
import { BackLink } from '../components/BackLink';
import { GarminConnectSteps, INTERVALS_CONNECTIONS } from '../components/GarminConnectSteps';
import { SheetForm } from '../components/SheetForm';
import { Button } from '../components/ui/Button';
import { Group } from '../components/ui/Group';
import { Icon } from '../components/ui/Icon';
import { PageHeader } from '../components/ui/PageHeader';
import { Row } from '../components/ui/Row';
import { localToday } from '../lib/dates';
import { garminRemovalText } from '../lib/intervals/removalText';
import type { PastState, PastSync } from '../lib/intervals/usePastRuns';
import type { RunsState, RunsSync } from '../lib/intervals/useIntervalsRuns';
import type { RunChecksState } from '../lib/intervals/useRunChecks';
import type { GarminState, GarminSync } from '../lib/intervals/useIntervalsSync';
import { focusOn } from '../lib/pageFocus';
import { device } from '../lib/phone';
import { toHash } from '../lib/route';
import { useText } from '../lib/text';

const INTERVALS_SETTINGS = 'https://intervals.icu/settings';

type Status = {
  title: string;
  sub?: string;
  tone?: 'good' | 'warn' | 'off';
  // settings, connections: those of intervals.icu
  action?: 'connect' | 'settings' | 'connections';
};

// The most pressing of what is wrong
function statusOf(state: GarminState, words: Text['garmin']): Status {
  switch (state.kind) {
    case 'off':
    case 'updating':
      return { title: words.updating };
    case 'ended':
      return { ...words.ended, tone: 'off', action: 'connect' };
    case 'offline':
    case 'failed':
    case 'unreadable':
      return { ...words[state.kind], tone: 'warn' };
    case 'on': {
      const { watch, refused, unsent, noThreshold, sent, checking } = state;
      if (watch === 'none') return { ...words.noWatch, tone: 'warn', action: 'connections' };
      if (watch === 'uploadOff') return { ...words.uploadOff, tone: 'warn', action: 'connections' };
      if (refused > 0) return { ...words.refused(refused), tone: 'warn' };
      if (unsent > 0) return { ...words.unsent(unsent), tone: 'warn' };
      if (noThreshold) return { ...words.noThreshold, tone: 'warn', action: 'settings' };
      if (watch === 'unknown') return { title: words.sent(sent), sub: words.unknown, tone: 'warn' };
      if (checking && sent > 0) return { title: words.sent(sent), sub: words.checking };
      return { title: words.upToDate, sub: words.sent(sent), tone: 'good' };
    }
  }
}

function runsStatusOf(state: RunsState, words: Text['garmin']): Status {
  const { runs } = words;
  switch (state.kind) {
    case 'off':
    case 'checking':
      return { title: runs.checking };
    case 'notAllowed':
      return runs.offer;
    case 'ended':
      return { ...runs.ended, tone: 'off' };
    case 'failed':
      return { ...runs.failed, tone: 'warn' };
    case 'offline':
    case 'unreadable':
      return { ...words[state.kind], tone: 'warn' };
    case 'on': {
      if (state.closed) return { ...runs.closed(device()), tone: 'warn' };
      const at = new Date(state.at);
      const day = localToday(at);
      const said = day === localToday(new Date()) ? 'today' : day;
      const sub = runs.lastChecked(said, at.getHours(), at.getMinutes());
      if (state.unread > 0) {
        return { title: runs.on, sub: `${runs.unread(state.unread)} ${sub}`, tone: 'warn' };
      }
      return { title: runs.on, sub, tone: 'good' };
    }
  }
}

function pastStatusOf(
  state: Exclude<PastState, { kind: 'off' }>,
  words: Text['garmin'],
): { title: string; sub: string } {
  const { past } = words.runs;
  const { kind, added, oldest, leftOut } = state;
  const hasRead = added > 0 || oldest !== undefined;
  const progress = past.progress(added, oldest);
  const withProgress = (next: string) => (hasRead ? `${progress} ${next}` : next);
  switch (kind) {
    case 'idle':
      return past.offer(state.before);
    case 'reading':
      return { title: past.reading, sub: hasRead ? progress : past.looking };
    case 'stopped':
      return { title: past.stopped, sub: progress };
    case 'offline':
      return { title: words.offline.title, sub: withProgress(past.again) };
    case 'failed':
      return { title: past.failed, sub: withProgress(past.again) };
    case 'notStarted':
      return { title: past.failed, sub: withProgress(past.tryAgain) };
    case 'ended':
      return past.ended;
    case 'done':
      return {
        title: past.done(added),
        sub: leftOut ? `${past.leftOut} ${past.lookAgain}` : past.lookAgain,
      };
  }
}

const StatusDot = ({ tone }: { tone: Status['tone'] | undefined }) =>
  tone !== undefined && <span className="status-dot" data-tone={tone} aria-hidden="true" />;

function DisconnectSheet({ garmin, onClose }: { garmin: GarminSync; onClose(): void }) {
  const { garmin: words, shared } = useText();
  const ended = garmin.state.kind === 'ended';
  const disconnect = () => {
    garmin.disconnect();
    onClose();
  };
  return (
    <SheetForm
      title={words.disconnect.title}
      onClose={onClose}
      actions={
        <>
          {ended && (
            <Button
              onClick={() => {
                onClose();
                void garmin.connect();
              }}
            >
              {words.connectAgain}
            </Button>
          )}
          <Button {...(ended && { kind: 'quiet' as const })} onClick={disconnect}>
            {ended ? words.disconnect.anyway : words.disconnect.action}
          </Button>
          <Button kind="quiet" onClick={onClose}>
            {shared.cancel}
          </Button>
        </>
      }
    >
      <p className="sheet-note">{ended ? words.disconnect.ended : words.disconnect.note}</p>
    </SheetForm>
  );
}

// For the element around a row, whose control can be gone with a change of kind
function useKeptFocus(kind: string | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const hasFocus = useRef(false);
  useLayoutEffect(() => {
    // A row that is gone hears no blur
    if (!ref.current) hasFocus.current = false;
    if (!hasFocus.current || !ref.current) return;
    const control = ref.current.querySelector('button');
    if (control === null) ref.current.tabIndex = -1;
    const next = control ?? ref.current;
    if (next !== document.activeElement) focusOn(next);
  }, [kind]);
  return {
    ref,
    onFocus: () => void (hasFocus.current = true),
    // Still inside when the whole window loses it
    onBlur: (e: FocusEvent<HTMLDivElement>) =>
      void (hasFocus.current = e.currentTarget.contains(document.activeElement)),
  };
}

function PastRuns({ past }: { past: PastSync }) {
  const { garmin: words } = useText();
  const { state, start, stop } = past;
  const keepsFocus = useKeptFocus(state.kind);
  if (state.kind === 'off') return null;
  const row = { ...pastStatusOf(state, words), ownWords: true };
  return (
    <div {...keepsFocus} className="rows" role="status">
      {state.kind === 'reading' || state.kind === 'ended' ? (
        <Row
          {...row}
          end={
            state.kind === 'reading' && (
              <Button kind="quiet" onClick={stop}>
                {words.runs.past.stop}
              </Button>
            )
          }
        />
      ) : (
        <Row {...row} onClick={start} />
      )}
    </div>
  );
}

// Whether a notification says that a run is in
function NoticeRow({ checks }: { checks: RunChecksState }) {
  const { row } = useText().garmin.runs.notice;
  const { notifications, explain, openSettings } = checks;
  const keepsFocus = useKeptFocus(notifications);
  if (notifications === undefined) return null;
  return (
    <div {...keepsFocus} className="rows">
      {notifications === 'on' ? (
        <Row {...row.on} ownWords />
      ) : (
        <Row
          {...row[notifications]}
          ownWords
          onClick={notifications === 'ask' ? explain : openSettings}
        />
      )}
    </div>
  );
}

// problem: of the sign-in that the offer started
function FinishedRuns({
  garmin,
  state,
  past,
  checks,
  problem,
}: {
  garmin: GarminSync;
  state: RunsState;
  past: PastSync;
  checks: RunChecksState;
  problem: string | undefined;
}) {
  const { garmin: words } = useText();
  const { runs } = words;
  const { title, sub, tone } = runsStatusOf(state, words);
  if (state.kind === 'notAllowed')
    return (
      <Group
        label={runs.label}
        note={problem === undefined ? runs.offerNote : `${problem} ${runs.offerNote}`}
        noteLive
      >
        <Row
          {...(garmin.connecting ? { title: words.connecting } : { title, sub })}
          disabled={garmin.connecting}
          onClick={() => void garmin.connect()}
        />
      </Group>
    );
  // No new runs come in then
  const isOver = state.kind === 'ended' || (state.kind === 'on' && state.closed);
  return (
    <Group label={runs.label} note={isOver ? undefined : runs.note}>
      <Row title={title} ownWords sub={sub} end={<StatusDot tone={tone} />} />
      <NoticeRow checks={checks} />
      {state.kind !== 'ended' && <PastRuns past={past} />}
    </Group>
  );
}

function Connected({
  garmin,
  runs,
  past,
  checks,
  name,
}: {
  garmin: GarminSync;
  runs: RunsState;
  past: PastSync;
  checks: RunChecksState;
  name: string;
}) {
  const { garmin: words } = useText();
  const [leaving, setLeaving] = useState(false);
  const problem = garmin.problem && words.problem[garmin.problem];
  // Beside the button that was pressed: with the access ended that is Connect again
  const isOfOffer = runs.kind === 'notAllowed' && garmin.state.kind !== 'ended';
  const { title, sub, tone, action } = statusOf(garmin.state, words);
  const said = [
    isOfOffer ? undefined : problem,
    garminRemovalText(garmin.removal, words),
    words.note,
  ].filter((note) => note !== undefined);
  return (
    <>
      <Group note={said.join(' ')} noteLive>
        <Row title={words.service} sub={name === '' ? words.connected : words.connectedAs(name)} />
        <Row
          title={title}
          ownWords
          sub={sub}
          end={
            <>
              <StatusDot tone={tone} />
              {action === 'connect' && (
                <Button
                  kind="quiet"
                  disabled={garmin.connecting}
                  onClick={() => void garmin.connect()}
                >
                  {garmin.connecting ? words.connecting : words.connectAgain}
                </Button>
              )}
            </>
          }
        />
        {(action === 'settings' || action === 'connections') && (
          <Row
            title={words.openSettings}
            href={action === 'settings' ? INTERVALS_SETTINGS : INTERVALS_CONNECTIONS}
            external
          />
        )}
        <Row
          title={words.disconnect.action}
          disabled={garmin.connecting}
          onClick={() => setLeaving(true)}
        />
      </Group>
      <FinishedRuns
        garmin={garmin}
        state={runs}
        past={past}
        checks={checks}
        problem={isOfOffer ? problem : undefined}
      />
      {leaving && <DisconnectSheet garmin={garmin} onClose={() => setLeaving(false)} />}
    </>
  );
}

export function SettingsGarmin({
  date,
  garmin,
  runs,
  past,
  checks,
}: {
  date: IsoDate;
  garmin: GarminSync;
  runs: RunsSync;
  past: PastSync;
  checks: RunChecksState;
}) {
  const { shared } = useText();
  const { check } = garmin;
  const { check: checkRuns } = runs;
  const { check: checkPast } = past;
  useEffect(() => check(), [check]);
  useEffect(() => checkRuns(), [checkRuns]);
  useEffect(() => checkPast(), [checkPast]);
  const pastEnded = past.state.kind === 'ended';
  // It may be that finished runs are no longer allowed, which that check finds out
  useEffect(() => {
    if (pastEnded) checkRuns();
  }, [pastEnded, checkRuns]);
  // All use the same access, and only the sending part offers to connect again
  const onlyRunsEnded = (runs.state.kind === 'ended' || pastEnded) && garmin.state.kind !== 'ended';
  useEffect(() => {
    if (onlyRunsEnded) check();
  }, [onlyRunsEnded, check]);
  return (
    <div className="settings">
      <PageHeader
        back={
          <BackLink className="icon-button" href={toHash({ name: 'settings' }, date)}>
            <Icon name="back" />
          </BackLink>
        }
        title={shared.place.garmin}
      />
      {garmin.name === undefined ? (
        <GarminConnectSteps garmin={garmin} />
      ) : (
        <Connected
          garmin={garmin}
          runs={runs.state}
          past={past}
          checks={checks}
          name={garmin.name}
        />
      )}
    </div>
  );
}
