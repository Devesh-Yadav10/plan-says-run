// In probe pixels; 100 is the normal text size. Rows with a picture keep it one step of iOS longer
// (1.12 times). From 1.19 times Plan's day names break on a 375 pt wide phone
const LARGE = 110;
const STACKED_ROWS = 115;

// What `calc(1rem / 16)` in tokens.css takes for the normal size
const NORMAL_PX = 16;

// Only the Android app gives its font size: iOS has a font that follows it, a browser its own setting
function followFontScale(root: HTMLElement): () => void {
  const set = () => {
    const scale = window.plansaysPhone?.fontScale;
    if (scale !== undefined) root.style.fontSize = `${NORMAL_PX * scale}px`;
  };
  set();
  window.addEventListener('plansaysfontscale', set);
  return () => {
    window.removeEventListener('plansaysfontscale', set);
    root.style.removeProperty('font-size');
  };
}

// Keeps the page at the text size of the phone, and marks it for the layouts of large text. Ends
// with the returned function
export function watchTextSize(): () => void {
  const root = document.documentElement;
  const unfollow = followFontScale(root);
  // As wide as 100 px of the design: the styles know the normal text size, and nothing else tells
  // when the size changes
  const probe = document.createElement('div');
  probe.style.cssText = 'position: fixed; visibility: hidden; width: calc(100 * var(--u))';
  document.body.append(probe);
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const size = Math.round(entry.contentRect.width);
    if (size >= LARGE) root.dataset['text'] = 'large';
    else delete root.dataset['text'];
    if (size >= STACKED_ROWS) root.dataset['rows'] = 'stacked';
    else delete root.dataset['rows'];
  });
  observer.observe(probe);
  return () => {
    unfollow();
    observer.disconnect();
    probe.remove();
    delete root.dataset['text'];
    delete root.dataset['rows'];
  };
}
