import { useLayoutEffect, useRef } from 'react';
import type { FocusEvent } from 'react';
import { focusOn } from './pageFocus';

// For the element around a row, whose control can be gone with a change of kind
export function useKeptFocus<T extends HTMLElement = HTMLDivElement>(kind: string | undefined) {
  const ref = useRef<T>(null);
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
    onBlur: (e: FocusEvent<T>) =>
      void (hasFocus.current = e.currentTarget.contains(document.activeElement)),
  };
}
