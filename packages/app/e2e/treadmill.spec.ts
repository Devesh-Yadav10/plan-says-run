import { readFileSync } from 'node:fs';
import { generatePlan } from '@plansays/engine';
import { createRacePlan, runPanel, storedPlan } from './helpers';
import { expect, test } from './test';

test('the treadmill choice of a session survives a reload', async ({ page }) => {
  await createRacePlan(page);
  await runPanel(page).click();
  const treadmill = page.getByRole('button', { name: 'Treadmill' });
  await treadmill.click();
  await expect(treadmill).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(treadmill).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Outdoor' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Outdoor' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('the ask for treadmill speeds shows on Today without scrolling', async ({ page }) => {
  const day = '2026-12-10';
  const benchmark = JSON.parse(
    readFileSync(new URL('../../engine/fixtures/benchmark.json', import.meta.url), 'utf8'),
  );
  const plan = generatePlan({ ...benchmark, startDate: '2026-11-23' });
  const waiting = { planId: 'e2e', plannedId: `${day}-run-1`, date: day, effort: 7 };
  await page.clock.setFixedTime(new Date(`${day}T12:00:00`));
  await page.addInitScript(
    (items) => {
      for (const [key, value] of Object.entries(items))
        localStorage.setItem(key, JSON.stringify(value));
    },
    { ...storedPlan(plan), 'plansays.import': { fromWatch: [], treadmill: [waiting] } },
  );
  await page.goto('/');
  await expect(runPanel(page)).toContainText('Recorded');
  const ask = page.getByRole('button', { name: 'Add your treadmill speeds' });
  const askBox = await ask.boundingBox();
  const tabs = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
  if (!askBox || !tabs) throw new Error('nothing to measure');
  expect(askBox.y + askBox.height).toBeLessThan(tabs.y);
  await ask.click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(runPanel(page)).toContainText('Done');
  await expect(ask).toHaveCount(0);
});
