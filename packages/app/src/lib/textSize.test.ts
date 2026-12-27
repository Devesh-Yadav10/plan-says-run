import { watchTextSize } from './textSize';

let stop: () => void = () => {};
let resize: (size: number) => void;
const disconnect = vi.fn();

// size: the text size as a multiple of the normal one. The probe is 100 wide at the normal size
beforeEach(() => {
  disconnect.mockReset();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        resize = (size) => callback([{ contentRect: { width: 100 * size } }]);
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

const text = () => document.documentElement.dataset['text'];

it('marks the page as large from 1.1 times the normal text size', () => {
  stop = watchTextSize();
  resize(1);
  expect(text()).toBeUndefined();
  resize(1.09);
  expect(text()).toBeUndefined();
  resize(1.1);
  expect(text()).toBe('large');
});

it('stacks the rows with a picture only from 1.15 times', () => {
  const rows = () => document.documentElement.dataset['rows'];
  stop = watchTextSize();
  resize(1.12);
  expect(text()).toBe('large');
  expect(rows()).toBeUndefined();
  resize(1.14);
  expect(rows()).toBeUndefined();
  resize(1.15);
  expect(rows()).toBe('stacked');
  resize(1);
  expect(rows()).toBeUndefined();
});

it('follows a change while the app is open', () => {
  stop = watchTextSize();
  resize(2);
  expect(text()).toBe('large');
  resize(1.05);
  expect(text()).toBeUndefined();
});

it('leaves nothing behind when it ends', () => {
  const before = document.body.childElementCount;
  stop = watchTextSize();
  resize(2);
  stop();
  expect(disconnect).toHaveBeenCalled();
  expect(text()).toBeUndefined();
  expect(document.documentElement.dataset['rows']).toBeUndefined();
  expect(document.body.childElementCount).toBe(before);
});

describe('the font size of Android', () => {
  const root = document.documentElement;
  const change = (fontScale: number) => {
    window.plansaysPhone = { languages: ['en-US'], fontScale };
    window.dispatchEvent(new Event('plansaysfontscale'));
  };
  afterEach(() => {
    delete window.plansaysPhone;
  });

  it('is the size of the page, also when it changes while the app is open', () => {
    window.plansaysPhone = { languages: ['en-US'], fontScale: 1.3 };
    stop = watchTextSize();
    expect(root.style.fontSize).toBe('20.8px');
    change(0.85);
    expect(root.style.fontSize).toBe('13.6px');
    stop();
    expect(root.style.fontSize).toBe('');
    change(2);
    expect(root.style.fontSize).toBe('');
  });

  it.each([
    ['the iPhone', { languages: ['en-US'] }],
    ['a browser', undefined],
  ])('leaves %s as it is', (_, phone) => {
    if (phone) window.plansaysPhone = phone;
    stop = watchTextSize();
    window.dispatchEvent(new Event('plansaysfontscale'));
    expect(root.style.fontSize).toBe('');
  });
});
