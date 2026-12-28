import { RunImport } from '@plansays/capacitor-watch';
import { phone } from '../phone';
import { errorName } from '../wipe/launch';
import { answerInTime } from './answerInTime';

// undefined without an answer: nothing is read then, and nothing waits for it
export async function isHealthConnected(): Promise<boolean | undefined> {
  try {
    return (await answerInTime(RunImport.status())).historyAsked;
  } catch (e) {
    console.warn(`Could not ask Health Connect for runs: ${errorName(e)}`);
    return undefined;
  }
}

// The runner can disconnect, or take the permissions away, while runs are read
export const isDisconnected = async (): Promise<boolean> =>
  phone().health === 'connect' && (await isHealthConnected()) === false;
