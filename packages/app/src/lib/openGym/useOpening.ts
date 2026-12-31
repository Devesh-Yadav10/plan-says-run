import { useRef, useState } from 'react';
import { errorName } from '../wipe/launch';

export type OpeningProblem = 'missing' | 'failed';

// Opens openGym one tap at a time. problem: why the last tap didn't open it, as it isn't
// installed or for another reason.
// open: resolves with whether openGym opened, also false for a tap that came too soon
export function useOpening(): {
  problem: OpeningProblem | undefined;
  open: (opens: () => Promise<boolean>) => Promise<boolean>;
} {
  const isOpening = useRef(false);
  const [problem, setProblem] = useState<OpeningProblem>();
  const open = async (opens: () => Promise<boolean>) => {
    if (isOpening.current) return false;
    isOpening.current = true;
    try {
      const opened = await opens();
      setProblem(opened ? undefined : 'missing');
      return opened;
    } catch (e) {
      console.error(`Could not open openGym: ${errorName(e)}`);
      setProblem('failed');
      return false;
    } finally {
      isOpening.current = false;
    }
  };
  return { problem, open };
}
