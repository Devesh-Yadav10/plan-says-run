import { useState } from 'react';
import type { HealthConnectStatus } from '@plansays/capacitor-watch';
import type { IsoDate } from '@plansays/engine';
import type { Text } from '@plansays/text';
import { BackLink } from '../components/BackLink';
import { HealthConnectSheet } from '../components/HealthConnectSheet';
import { NoticeRow } from '../components/NoticeRow';
import { SheetForm } from '../components/SheetForm';
import { Button } from '../components/ui/Button';
import { Group } from '../components/ui/Group';
import { Icon } from '../components/ui/Icon';
import { PageHeader } from '../components/ui/PageHeader';
import { Row } from '../components/ui/Row';
import { StatusDot } from '../components/ui/StatusDot';
import type { StatusTone } from '../components/ui/StatusDot';
import { localToday } from '../lib/dates';
import { missingParts } from '../lib/health/missingParts';
import type { HealthConnectSync } from '../lib/health/useHealthConnect';
import type { RunChecksState } from '../lib/intervals/useRunChecks';
import { toHash } from '../lib/route';
import { useText } from '../lib/text';
import { useKeptFocus } from '../lib/useKeptFocus';

type Status = { title: string; sub?: string; tone: StatusTone; opensSettings?: true };

// While connected: the most pressing of what there is to say
function statusOf(
  status: HealthConnectStatus,
  problem: HealthConnectSync['problem'],
  unread: boolean,
  { garmin, healthConnect: words }: Text,
): Status {
  if (unread) return { ...garmin.unreadable, tone: 'warn' };
  if (problem === 'failed') return { ...words.noAnswer, tone: 'warn' };
  const title = words.row.on;
  const missing = missingParts(status);
  if (missing.length > 0)
    return { title, sub: words.missing(missing), tone: 'warn', opensSettings: true };
  if (status.waiting > 0) return { title, sub: words.waiting(status.waiting), tone: 'good' };
  return {
    title,
    ...(status.since !== undefined && { sub: words.since(status.since) }),
    tone: 'good',
  };
}

function DisconnectSheet({
  onDisconnect,
  onClose,
}: {
  onDisconnect: () => void;
  onClose: () => void;
}) {
  const { healthConnect, shared } = useText();
  const { title, note, action } = healthConnect.disconnect;
  return (
    <SheetForm
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onDisconnect}>{action}</Button>
          <Button kind="quiet" onClick={onClose}>
            {shared.cancel}
          </Button>
        </>
      }
    >
      <p className="sheet-note">{note}</p>
    </SheetForm>
  );
}

// The runs from before the first day. at: the end of the oldest one read
export type HealthPast = {
  kind: 'ask' | 'reading' | 'failed' | 'done';
  read?: number;
  total?: number;
  at?: string;
  onTap: () => void; // asks, goes on or looks again
};

// What to know about the runs from more than 30 days before the first day
function olderRunsOf(
  { granted, offersHistory }: HealthConnectStatus,
  { past }: Text['healthConnect'],
): string {
  if (granted.includes('history')) return past.lookAgain;
  return offersHistory ? past.onlyRecent : past.onlyMonth;
}

function pastStatusOf(
  { kind, read = 0, total = 0, at }: HealthPast,
  status: HealthConnectStatus & { since: IsoDate },
  words: Text['healthConnect'],
): { title: string; sub: string } {
  const { past } = words;
  const progress = past.progress(
    Math.min(read, total),
    total,
    at === undefined ? undefined : localToday(new Date(at)),
  );
  switch (kind) {
    case 'ask':
      return past.offer(status.since);
    case 'reading':
      return { title: past.reading, sub: read === 0 ? past.looking : progress };
    case 'failed':
      return {
        ...past.failed,
        sub: read === 0 ? past.failed.sub : `${progress} ${past.failed.sub}`,
      };
    case 'done':
      return { title: past.done(Math.min(read, total)), sub: olderRunsOf(status, words) };
  }
}

function PastRunsRow({ past, status }: { past: HealthPast; status: HealthConnectStatus }) {
  const { healthConnect: words } = useText();
  const { since } = status;
  if (since === undefined) return null;
  const row = { ...pastStatusOf(past, { ...status, since }, words), ownWords: true };
  return past.kind === 'reading' ? <Row {...row} /> : <Row {...row} onClick={past.onTap} />;
}

// Whether it also looks there while the app is closed, to say that a run is in
function HealthNoticeRow({
  checks,
  health,
  background,
}: {
  checks: RunChecksState;
  health: HealthConnectSync;
  background: HealthConnectStatus['background'];
}) {
  const { notice } = useText().healthConnect;
  if (background === 'unavailable') return <Row {...notice.unavailable} ownWords />;
  const { backgroundRefused, allowBackground, openSettings } = health;
  const missing = backgroundRefused
    ? { ...notice.refused, onClick: openSettings }
    : { ...notice.allow, onClick: () => void allowBackground() };
  return (
    <NoticeRow
      checks={checks}
      looks={notice.looks}
      missing={background === 'ask' ? missing : undefined}
    />
  );
}

type OpenSheet = 'ask' | 'disconnect';

function Rows({
  health,
  status,
  unread,
  past,
  checks,
  onOpen,
}: {
  health: HealthConnectSync;
  status: HealthConnectStatus;
  unread: boolean;
  past: HealthPast | undefined;
  checks: RunChecksState;
  onOpen: (sheet: OpenSheet) => void;
}) {
  const text = useText();
  const { healthConnect: words } = text;
  const { problem, busy, openStore, openSettings } = health;
  if (status.phone === 'unavailable') return <Row title={words.unavailable} ownWords />;
  if (status.phone !== 'ready')
    return <Row {...words[status.phone]} ownWords onClick={openStore} />;
  if (status.connected) {
    const { title, sub, tone, opensSettings } = statusOf(status, problem, unread, text);
    return (
      <>
        <Row
          title={title}
          ownWords
          sub={sub}
          end={<StatusDot tone={tone} />}
          {...(opensSettings && { onClick: openSettings })}
        />
        {!unread && (
          <HealthNoticeRow checks={checks} health={health} background={status.background} />
        )}
        {past !== undefined && <PastRunsRow past={past} status={status} />}
        <Row title={words.disconnect.action} ownWords onClick={() => onOpen('disconnect')} />
      </>
    );
  }
  return (
    <>
      {/* Not disabled while it connects, as it would lose the focus */}
      <Row
        {...(busy ? { title: words.connecting } : words.offer)}
        ownWords
        onClick={() => {
          if (!busy) onOpen('ask');
        }}
      />
      {problem === 'refused' && <Row title={words.open} ownWords onClick={openSettings} />}
    </>
  );
}

function noteOf(
  { status, problem }: HealthConnectSync,
  unread: boolean,
  words: Text['healthConnect'],
): string | undefined {
  if (status === undefined || status.phone === 'unavailable') return undefined;
  // No new runs come in then
  if (status.connected && unread) return undefined;
  if (status.phone !== 'ready' || status.connected || problem === undefined) return words.note;
  return `${problem === 'refused' ? words.refused : words.failed} ${words.note}`;
}

// unread: stored training can't be read, so nothing comes in
export function SettingsHealth({
  date,
  health,
  unread,
  past,
  checks,
}: {
  date: IsoDate;
  health: HealthConnectSync;
  unread: boolean;
  past?: HealthPast | undefined;
  checks: RunChecksState;
}) {
  const { shared, healthConnect: words } = useText();
  const { status, problem } = health;
  const [open, setOpen] = useState<OpenSheet>();
  const close = () => setOpen(undefined);
  const keepsFocus = useKeptFocus(status?.connected ? `connected ${past?.kind}` : status?.phone);
  return (
    <div className="settings">
      <PageHeader
        back={
          <BackLink className="icon-button" href={toHash({ name: 'settings' }, date)}>
            <Icon name="back" />
          </BackLink>
        }
        title={shared.place.healthConnect}
      />
      {(status !== undefined || problem === 'failed') && (
        <Group note={noteOf(health, unread, words)} noteLive>
          <div {...keepsFocus} className="rows" role="status">
            {status === undefined ? (
              <Row {...words.noAnswer} ownWords end={<StatusDot tone="warn" />} />
            ) : (
              <Rows
                health={health}
                status={status}
                unread={unread}
                past={past}
                checks={checks}
                onOpen={setOpen}
              />
            )}
          </div>
        </Group>
      )}
      {open === 'ask' && (
        <HealthConnectSheet
          onContinue={() => {
            close();
            void health.connect();
          }}
          onNotNow={close}
        />
      )}
      {open === 'disconnect' && (
        <DisconnectSheet
          onDisconnect={() => {
            close();
            void health.disconnect();
          }}
          onClose={close}
        />
      )}
    </div>
  );
}
