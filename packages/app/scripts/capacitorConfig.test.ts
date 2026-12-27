import { expect, it } from 'vitest';
import config from '../capacitor.config';

it('keeps plugin replies, the server key among them, out of the device log', () => {
  expect(config.loggingBehavior).toBe('none');
});

it('starts only where the web view knows what the app uses', () => {
  expect(config.android?.minWebViewVersion).toBe(111);
  // Its page would show for any page that fails to load, on the iPhone too: see MainActivity.kt
  expect(config.server?.errorPath).toBeUndefined();
});

it("leaves the phone's bars to the app's own plugin", () => {
  expect(config.plugins?.SystemBars?.disabled).toBe(true);
});
