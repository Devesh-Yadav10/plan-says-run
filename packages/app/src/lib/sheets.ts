// Returns whether the sheet closes; false while it cannot
type Close = () => boolean;

// The sheets on screen, the top one last; the swipe back is off while one is open
let open: readonly { close: Close }[] = [];
let onChange: (() => void) | undefined;

export const isSheetOpen = (): boolean => open.length > 0;

// Counts a sheet as open until the returned function is called
export function showSheet(close: Close = () => false): () => void {
  const sheet = { close };
  open = [...open, sheet];
  onChange?.();
  return () => {
    open = open.filter((other) => other !== sheet);
    onChange?.();
  };
}

export function closeTopSheet(): 'closed' | 'busy' | 'none' {
  const top = open.at(-1);
  if (!top) return 'none';
  return top.close() ? 'closed' : 'busy';
}

export function followSheets(listener: () => void): () => void {
  onChange = listener;
  return () => {
    onChange = undefined;
  };
}
