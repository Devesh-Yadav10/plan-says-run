import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import type { DistanceUnit } from '@plansays/engine';
import { textFor } from '@plansays/text';
import type { Language } from '@plansays/text';
import type { TrainingDocument } from '@plansays/training';
import { vi } from 'vitest';
import { followPlace, leaveSetup, openPlace, pushHash } from '../lib/navigation';
import { parseHash } from '../lib/route';
import type { TakeoverSaved } from '../lib/takeover/save';
import { TextContext } from '../lib/text';
import { UnitContext } from '../lib/unit';
import { SetupRoute } from '../screens/setup/SetupRoute';
import type { SaveTakeover } from '../screens/setup/takeover/TakeoverFlow';
import { docWith } from './takeover';

export const SAVED: TakeoverSaved = { kind: 'saved', runs: 1, activities: 0, tracksLeftOut: 0 };

type Options = {
  hash?: string;
  doc?: TrainingDocument;
  unit?: DistanceUnit;
  language?: Language;
  hasServer?: boolean;
  save?: SaveTakeover;
};

// Setup as the app shows it, following the address. The test's mock of readTakeover says what the
// chosen file holds
export function renderTakeover({
  hash = '#/setup/import',
  doc = docWith(),
  unit = 'km',
  language = 'en',
  hasServer = false,
  save = async () => SAVED,
}: Options = {}) {
  history.replaceState(null, '', hash);
  const onTakeOver = vi.fn<SaveTakeover>(save);
  const { chain } = doc;
  const App = () => {
    const [shown, setShown] = useState(() => openPlace().hash);
    useEffect(() => followPlace((place) => setShown(place.hash)), []);
    const { route } = parseHash(shown);
    if (route.name !== 'setup') return <p>{`left to ${shown}`}</p>;
    return (
      <SetupRoute
        step={route.step}
        hasPlan={chain !== undefined}
        confirmReplace={chain !== undefined && !chain.fallback}
        currentPlan={chain?.current.plan}
        onCreate={() => undefined}
        onLineUp={() => true}
        takeover={{ doc, waiting: [], hasServer, onTakeOver, onDone: () => leaveSetup('#/today') }}
      />
    );
  };
  const view = render(
    <TextContext.Provider value={textFor(language)}>
      <UnitContext.Provider value={unit}>
        <App />
      </UnitContext.Provider>
    </TextContext.Provider>,
  );
  return { ...view, onTakeOver };
}

export const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

// A browser tells of one change of the address in two events. A runner can't press between them,
// but a test can
async function moved(change: () => void) {
  const settled = new Promise((resolve) =>
    window.addEventListener('hashchange', resolve, { once: true }),
  );
  await act(async () => {
    change();
    await settled;
  });
}

// As the browser would: jsdom gives the entry of a followed link the state of the page before
export const follow = (name: string | RegExp) =>
  act(() => pushHash(screen.getByRole('link', { name }).getAttribute('href') ?? ''));

export const answered = () => moved(() => press('Done'));

export async function chooseFile(name = 'Choose the zip') {
  fireEvent.change(screen.getByLabelText(name), {
    target: { files: [new File(['zip'], 'export.zip')] },
  });
  await waitFor(() => {
    if (window.location.hash !== '#/setup/review' && !screen.queryByRole('alert')) {
      throw new Error('Still reading');
    }
  });
}
