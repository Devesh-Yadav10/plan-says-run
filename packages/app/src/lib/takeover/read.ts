import type { IsoDate } from '@plansays/engine';
import type { TakeoverProblem } from '@plansays/text';
import { NotRunnaExportError, ZipError, readRunnaExport } from '@plansays/training';
import type { Takeover } from '@plansays/training';
import { errorName } from '../wipe/launch';

export type TakeoverRead =
  | { readonly kind: 'read'; readonly takeover: Takeover }
  | { readonly kind: Exclude<TakeoverProblem, 'noRoom' | 'notSaved'> };

// How long the screen can wait while the file is read
const BUSY_MS = 50;

function problemOf(e: unknown): Exclude<TakeoverRead['kind'], 'read'> {
  if (e instanceof NotRunnaExportError) return 'notRunna';
  if (e instanceof ZipError) return e.reason === 'notZip' ? 'notRunna' : e.reason;
  // Only its name: a message can hold a part of the file
  console.error(`Could not read the file: ${errorName(e)}`);
  return 'failed';
}

// Reads the file on the device; nothing is stored
export async function readTakeover(
  file: File,
  today: IsoDate,
  onProgress: (done: number, of: number) => void,
): Promise<TakeoverRead> {
  let shown = performance.now();
  try {
    const takeover = await readRunnaExport(file, today, async (done, of) => {
      const now = performance.now();
      if (now - shown < BUSY_MS && done < of) return;
      onProgress(done, of);
      await new Promise((resolve) => setTimeout(resolve, 0));
      shown = performance.now();
    });
    return { kind: 'read', takeover };
  } catch (e) {
    return { kind: problemOf(e) };
  }
}
