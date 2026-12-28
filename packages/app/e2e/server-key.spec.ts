import { textFor } from '@plansays/text';
import { emptyDocument, makeOperation } from '@plansays/training';
import type { Page } from '@playwright/test';
import { asPhone } from './phone';
import { expect, test } from './test';
import { DATA, expectFits, open } from './textFit';

test.use({ timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+01:00'));
});

const ADDRESS = 'https://run.example.com';
// One change that never reached the server
const operation = makeOperation(
  { op: 'setHr', args: { setting: { maxHr: 198 } } },
  { today: '2026-12-15', at: '2026-12-15T10:00:00.000Z' },
  [],
);
const RESTORED = {
  ...DATA,
  'plansays.sync': {
    connection: { address: ADDRESS, account: 'anna', generation: 'gen-1' },
    confirmed: { version: 3, doc: emptyDocument },
    queue: [{ id: 'q1', base: 3, operation }],
  },
};

type Platform = 'ios' | 'android';
async function onPhone(page: Page, platform: Platform, language: string, data: object) {
  await asPhone(page, platform, language, { ...data });
  await page.addInitScript(() => (window.plansaysSkipWelcome = true));
}

type Phone = { files: Map<string, string> };
const files = (page: Page) =>
  page.evaluate(() => Object.fromEntries((window as unknown as Phone).files));

// The app again, on a phone that holds what this one stored
async function restart(page: Page, platform: Platform, language: string) {
  const kept = Object.entries(await files(page)).map(([path, data]) => [
    path.replace(/^plansays\/(.*)\.json$/, '$1'),
    data,
  ]);
  await onPhone(page, platform, language, Object.fromEntries(kept));
  await page.reload();
}

for (const [platform, language] of [
  ['android', 'en'],
  ['ios', 'en'],
  ['android', 'de'],
  ['android', 'hu'],
] as const)
  test(`a phone restored without its key asks to connect again: ${platform}, ${language}`, async ({
    page,
  }) => {
    const { data, shared } = textFor(language);
    const words = data.server;
    const asked: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith(ADDRESS)) asked.push(r.url());
    });
    await onPhone(page, platform, language, RESTORED);

    const row = page.getByRole('link', { name: words.notSyncing });
    const asksToConnect = async () => {
      await expect(row).toBeVisible();
      await expectFits(page);
      await row.click();
      await expect(page.getByText(words.status.noKey.sub)).toBeVisible();
      await expect(page.getByText(words.account('anna'))).toBeVisible();
      await expectFits(page);
      await page.getByRole('button', { name: words.action.connect, exact: true }).click();
      await expect(page.getByLabel(words.connect.address)).toHaveValue(ADDRESS);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    };
    await open(page, '/');
    await asksToConnect();

    await page.evaluate(() => void (location.hash = '#/'));
    await expect(row).toBeVisible();
    await restart(page, platform, language);
    await asksToConnect();
    const stored = JSON.parse((await files(page))['plansays/plansays.sync.json'] ?? 'null');
    expect(stored).toMatchObject({ noKey: true, queue: [{ id: 'q1' }] });

    await page.evaluate(() => void (location.hash = '#/settings'));
    await expect(
      page.getByRole('link', { name: `${shared.place.server} ${words.status.noKey.sub}` }),
    ).toBeVisible();
    await expectFits(page);

    await page.evaluate(() => void (location.hash = '#/settings/server'));
    await page.getByRole('button', { name: words.disconnect.action, exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: words.disconnect.action, exact: true })
      .click();
    await expect(page.getByRole('button', { name: words.connect.title })).toBeVisible();
    await page.evaluate(() => void (location.hash = '#/'));
    await expect(page.locator('.week-page').first()).toBeVisible();
    await expect(row).toBeHidden();
    expect(asked).toEqual([]);
  });
