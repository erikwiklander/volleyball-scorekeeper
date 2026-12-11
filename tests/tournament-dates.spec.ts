import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

test('tournament date ranges validate, survive reload and backup, and can be cleared', async ({
  page,
}, testInfo) => {
  await page.goto('./');
  await page.getByText('Tournaments (optional)', { exact: false }).click();
  await page.getByRole('button', { name: '+ New tournament' }).click();
  await page.getByLabel('Tournament name').fill('FAST Warm Up');
  await page.getByLabel('End date (optional)').fill('2026-12-13');
  await page.getByRole('button', { name: 'Save tournament' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'Choose a start date',
  );
  await page.getByLabel('Start date').fill('2026-12-14');
  await page.getByRole('button', { name: 'Save tournament' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'End date must be on or after',
  );
  await page.getByLabel('Start date').fill('2026-12-12');
  await page.getByRole('button', { name: 'Save tournament' }).click();
  await expect(page.locator('.intro .eyebrow')).toHaveText(
    'Dec 12, 2026 – Dec 13, 2026',
  );
  await page.getByRole('button', { name: 'All tournaments' }).click();
  await page.getByText('Tournaments (optional)', { exact: false }).click();
  const card = page.locator('.tournament-card');
  await expect(card).toContainText('Dec 12, 2026 – Dec 13, 2026');
  await page.reload();
  await page.getByText('Tournaments (optional)', { exact: false }).click();
  await card.click();
  await page.getByRole('button', { name: 'Edit details' }).click();
  await expect(page.getByLabel('Start date')).toHaveValue('2026-12-12');
  await expect(page.getByLabel('End date (optional)')).toHaveValue(
    '2026-12-13',
  );
  await page.getByRole('button', { name: 'Save tournament' }).click();
  await page.screenshot({
    path: testInfo.outputPath('tournament-date-form.png'),
  });
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export tournament JSON' }).click();
  const download = await pending;
  const bytes = await readFile((await download.path())!);
  expect(JSON.parse(bytes.toString()).tournament).toMatchObject({
    date: '2026-12-12',
    endDate: '2026-12-13',
  });
  await page.getByRole('button', { name: 'All tournaments' }).click();
  await page.getByText('Tournaments (optional)', { exact: false }).click();
  await page.locator('input[accept=".json,application/json"]').setInputFiles({
    name: 'tournament.json',
    mimeType: 'application/json',
    buffer: bytes,
  });
  await expect(page.locator('.intro .eyebrow')).toHaveText(
    'Dec 12, 2026 – Dec 13, 2026',
  );
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByLabel('Tournament name').fill('FAST Warm Up restored');
  await page.getByLabel('End date (optional)').fill('2026-12-12');
  await page.getByRole('button', { name: 'Save tournament' }).click();
  await expect(page.locator('.intro .eyebrow')).toHaveText('Dec 12, 2026');
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByLabel('End date (optional)').fill('');
  await page.getByLabel('Tournament name').click();
  await page.getByRole('button', { name: 'Save tournament' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.reload();
  await page.getByText('Tournaments (optional)', { exact: false }).click();
  await page
    .locator('.tournament-card')
    .filter({ hasText: 'FAST Warm Up restored' })
    .click();
  await page.getByRole('button', { name: 'Edit details' }).click();
  await expect(page.getByLabel('End date (optional)')).toHaveValue('');
});
