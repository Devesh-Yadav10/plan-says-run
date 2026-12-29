import type { IsoDate } from '@plansays/engine';
import type { Page } from '@playwright/test';
import {
  HOUR_MS,
  activity,
  makeExport,
  order,
} from '../../training/src/runna/makeExport.test-helpers';
import { addDays } from '../src/lib/dates';

const run = (date: IsoDate, week: number, km: number, kind = 'EASY_RUN') =>
  activity({
    id: `run-${date}`,
    start: `${date}T07:00:00Z`,
    km,
    week,
    kind,
    tzOffset: HOUR_MS,
  });

// An invented runner in the sixth week of a ten-week plan, who ran three times a week. more: in the
// order and in its parameters
export function runnerOn(today: IsoDate) {
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(today, -weekday - 35);
  const race = addDays(start, 69);
  return {
    runs: Array.from({ length: 5 }, (_, w) => {
      const monday = addDays(start, w * 7);
      return [
        run(addDays(monday, 1), w + 1, 7),
        run(addDays(monday, 3), w + 1, 8, 'TEMPO_RUN'),
        run(addDays(monday, 6), w + 1, 13, 'LONG_RUN'),
      ];
    }).flat(),
    runToday: run(today, 6, 6),
    order: (more: Record<string, unknown> = {}, parameters: Record<string, unknown> = {}) =>
      order(
        {
          startDate: start,
          raceDate: race,
          createdOn: Date.parse(`${addDays(start, -3)}T09:00:00Z`),
          ...more,
        },
        {
          runsPerWeek: 4,
          daysAvailable: ['TUESDAY', 'THURSDAY', 'SATURDAY', 'SUNDAY'],
          goalRaceDate: race,
          planStartDate: start,
          planEndDate: race,
          ...parameters,
        },
      ),
  };
}

export type Export = Parameters<typeof makeExport>[0];

// Through the page's own button. runner: whose export it is, with what is different in it
export async function choose(
  page: Page,
  { runs, order: ofRunner }: ReturnType<typeof runnerOn>,
  over: Export = {},
  button = 'Choose the zip',
) {
  const zip = makeExport({ orders: [ofRunner()], activities: runs, ...over });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (
    await chooser
  ).setFiles({
    name: 'export.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(await zip.arrayBuffer()),
  });
}
