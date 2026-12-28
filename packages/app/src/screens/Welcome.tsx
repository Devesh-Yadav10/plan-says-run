import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import type { TrainingPlace } from '@plansays/text';
import { ConnectSheet } from '../components/ConnectSheet';
import type { Connected } from '../components/ConnectSheet';
import { RestorePreview } from '../components/ExportRows';
import { KeepWhichSheet } from '../components/KeepWhichSheet';
import { StatusNotes, exportNote, restoreNote } from '../components/RestoreRow';
import type { ServerSync } from '../components/ServerGroup';
import { Button } from '../components/ui/Button';
import { useExport } from '../lib/export/useExport';
import type { HealthConnectSync } from '../lib/health/useHealthConnect';
import type { GarminSync } from '../lib/intervals/useIntervalsSync';
import { onFirstClick } from '../lib/navigation';
import { OWN_WORDS } from '../lib/ownWords';
import { device } from '../lib/phone';
import { backupTypes } from '../lib/restore/backupTypes';
import { useRestore } from '../lib/restore/useRestore';
import { writeStorage } from '../lib/storage';
import type { Summary, SyncState } from '../lib/sync/types';
import { WELCOME_KEY, markWelcomed } from '../lib/welcome';
import { WelcomeHowAndroid } from './WelcomeHowAndroid';
import { WelcomeHowIPhone } from './WelcomeHowIPhone';
import { SetupFrame } from './setup/SetupFrame';
import { useText } from '../lib/text';

const PLACES: readonly TrainingPlace[] = ['phone', 'server', 'file'];

// One sheet at a time. choose: the phone has runs from Health and the server has training too
type Open = { kind: 'connect' } | { kind: 'choose'; phone: Summary; server: Summary };

type IPhone = {
  watchSupported: boolean;
  permissionsAsked: boolean; // Watch and Health both asked already: page 1 is left out
  onAllow(): Promise<void>;
  onNotNow(): void;
};
type Android = { garmin: GarminSync; health: HealthConnectSync };
type Props = (IPhone | Android) & { server: ServerSync; onDone(): void; restart?: () => void };

// On a phone's first launch. Page 1 explains how the app works and asks for what this phone needs,
// page 2 asks where the training lives
export const Welcome: FC<Props> = (props) => {
  const { server, onDone, restart } = props;
  const permissionsAsked = 'permissionsAsked' in props && props.permissionsAsked;
  const [page, setPage] = useState<'how' | 'where'>(permissionsAsked ? 'where' : 'how');
  // The pages aren't routes, so nothing else scrolls back up
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  const [place, setPlace] = useState<TrainingPlace>('phone');
  const [open, setOpen] = useState<Open>();
  const [gaps, setGaps] = useState(false);
  const flow = useMemo(() => server.flow(() => setGaps(true)), [server.flow]);
  const exporter = useExport(__APP_VERSION__);
  const restore = useRestore(restart);
  // Marked before the restore starts: once it worked, storage is held until the restart and
  // refuses the flag. A failed restore releases storage, so the mark is taken back
  const restoreHere = {
    ...restore,
    confirm: async () => {
      markWelcomed(writeStorage);
      await restore.confirm();
      writeStorage.removeItem(WELCOME_KEY);
    },
  };
  const file = useRef<HTMLInputElement>(null);
  const name = useId();
  const text = useText();
  const { shared, welcome } = text;
  const toWhere = useCallback(() => setPage('where'), []);
  const close = () => setOpen(undefined);

  const connected = (state: SyncState) => {
    server.connect(state);
    onDone();
  };
  const signedIn = (result: Connected) => {
    if (result.kind === 'connected') connected(result.state);
    else if (result.kind === 'resumed') onDone();
    else setOpen({ kind: 'choose', phone: result.phone, server: result.server });
  };

  const next = () => {
    if (place === 'phone') onDone();
    else if (place === 'server') setOpen({ kind: 'connect' });
    else file.current?.click();
  };

  if (page === 'how') {
    if ('garmin' in props)
      return <WelcomeHowAndroid garmin={props.garmin} health={props.health} onNext={toWhere} />;
    const { watchSupported, onAllow, onNotNow } = props;
    return (
      <WelcomeHowIPhone
        watchSupported={watchSupported}
        onAllow={onAllow}
        onNotNow={onNotNow}
        onNext={toWhere}
      />
    );
  }

  const { where } = welcome;
  const option = where.option(device());
  return (
    <SetupFrame
      eyebrow={where.eyebrow}
      title={where.title}
      why={where.why}
      position={permissionsAsked ? 1 : 2}
      total={permissionsAsked ? 1 : 2}
      onBack={permissionsAsked ? undefined : () => setPage('how')}
      footer={
        <Button disabled={restore.phase !== 'idle'} onClick={onFirstClick(next)}>
          {shared.continue}
        </Button>
      }
    >
      <div className="setup-fields">
        <div className="choice-list" role="radiogroup" aria-label={where.label}>
          {PLACES.map((value) => (
            <label key={value} className="choice-line">
              <input
                type="radio"
                name={name}
                checked={place === value}
                onChange={() => setPlace(value)}
              />
              <span className="choice-text">
                <span className={`choice-label ${OWN_WORDS}`}>{option[value].label}</span>
                <span className="choice-detail">{option[value].detail}</span>
              </span>
            </label>
          ))}
        </div>
        <input
          ref={file}
          type="file"
          accept={backupTypes()}
          aria-label={where.pickFile}
          hidden
          onChange={(e) => {
            const [picked] = e.target.files ?? [];
            e.target.value = '';
            if (picked) void restore.pick(picked);
          }}
        />
        <StatusNotes
          notes={[restoreNote(restore.problem, text), exportNote(gaps ? 'gaps' : undefined, text)]}
        />
      </div>
      {open?.kind === 'connect' && (
        <ConnectSheet connect={flow.connect} onResult={signedIn} onClose={close} />
      )}
      {open?.kind === 'choose' && (
        <KeepWhichSheet
          phone={open.phone}
          server={open.server}
          choose={flow.finishChoice}
          onConnected={connected}
          onCancel={async () => {
            await flow.abandonChoice();
            close();
          }}
          cancelFailed={text.data.server.connect.cancelFailed}
        />
      )}
      {restore.summary && (
        <RestorePreview summary={restore.summary} restore={restoreHere} exporter={exporter} />
      )}
    </SetupFrame>
  );
};
