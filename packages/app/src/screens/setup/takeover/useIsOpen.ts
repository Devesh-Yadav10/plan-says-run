import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

// Whether the page is still on screen, for work that can end after it closed
export function useIsOpen(): RefObject<boolean> {
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => void (isOpen.current = false);
  }, []);
  return isOpen;
}
