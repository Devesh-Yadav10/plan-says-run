import { readFileSync } from 'node:fs';
import { generatePlan, pacedReps } from '@plansays/engine';
import type { Page } from '@playwright/test';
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

const day = '2026-12-10';

// Opens Today with the run of the day waiting. waits: what is known of it
async function openWaiting(page: Page, waits: object) {
  const benchmark = JSON.parse(
    readFileSync(new URL('../../engine/fixtures/benchmark.json', import.meta.url), 'utf8'),
  );
  const plan = generatePlan({ ...benchmark, startDate: '2026-11-23' });
  const waiting = { planId: 'e2e', plannedId: `${day}-run-1`, date: day, ...waits };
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
  const session = plan.weeks.flatMap((w) => w.sessions).find((s) => s.id === waiting.plannedId);
  if (session?.kind !== 'run') throw new Error('expected a run on the day');
  return pacedReps(session, 'km').length;
}

test('the ask for treadmill speeds shows on Today without scrolling', async ({ page }) => {
  await openWaiting(page, { effort: 7 });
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

test('a treadmill run of our watch app asks only how it felt, with its speeds filled in', async ({
  page,
}) => {
  const reps = await openWaiting(page, {});
  const repKph = Array.from({ length: reps }, () => 12.3);
  await openWaiting(page, { speeds: { repKph, isComplete: true } });
  await expect(page.getByRole('button', { name: 'Add your treadmill speeds' })).toHaveCount(0);
  await page.getByRole('button', { name: 'How did it feel?' }).click();
  const sheet = page.getByRole('dialog', { name: 'Log run' });
  await expect(sheet.getByText('12.3')).toHaveCount(reps);
  await sheet.getByRole('button', { name: '7', exact: true }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(runPanel(page)).toContainText('Done');
  await expect(page.getByRole('button', { name: 'How did it feel?' })).toHaveCount(0);
});
