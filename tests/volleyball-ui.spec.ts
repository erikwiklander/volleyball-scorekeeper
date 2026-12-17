import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('volleyball setup needs no sport controls and saved scores survive reload', async ({
  page,
}) => {
  await page.goto('./');
  await expect(
    page.getByRole('group', { name: 'Filter games by sport' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Football', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '+ Add team', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('combobox', { name: 'Sport', exact: true }),
  ).toHaveCount(0);
  await dialog.getByLabel('Team name', { exact: true }).fill('Eagles');
  await dialog.getByRole('button', { name: 'Save team', exact: true }).click();
  await page.getByRole('button', { name: '+ New game', exact: true }).click();
  await expect(
    dialog.getByRole('combobox', { name: 'Sport', exact: true }),
  ).toHaveCount(0);
  await dialog
    .getByLabel('Home team selection')
    .selectOption({ label: 'Eagles' });
  await dialog.getByLabel('Away team', { exact: true }).fill('Hawks');
  await dialog
    .getByRole('button', { name: 'Create game', exact: true })
    .click();
  await page.getByRole('button', { name: 'Start Set 1', exact: true }).click();
  await page.getByRole('button', { name: 'Timeout', exact: true }).click();
  await expect(
    page.getByText('Timeout — play is paused', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Save & leave scoring' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Resume match', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Resume play', exact: true }),
  ).toBeVisible();

  await page
    .getByRole('button', { name: 'Add point for Eagles', exact: true })
    .click();
  await expect(
    page.getByText('Timeout — play is paused', { exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Save & leave scoring' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Resume match', exact: true }).click();
  await expect(
    page
      .getByRole('button', { name: 'Add point for Eagles', exact: true })
      .locator('.score'),
  ).toHaveText('1');
  await page.getByRole('button', { name: 'Save & leave scoring' }).click();
  await page
    .locator('.match-list')
    .getByRole('button', { name: /Eagles vs Hawks/ })
    .click();
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Export game backup', exact: true })
    .click();
  const backup = JSON.parse(
    await readFile((await (await download).path())!, 'utf8'),
  );
  expect(backup.schemaVersion).toBe(2);
  expect(backup.matches[0].sport).toBe('volleyball');
  expect(backup.teams.map((team: { sport: string }) => team.sport)).toEqual([
    'volleyball',
    'volleyball',
  ]);
  expect(
    backup.events.filter(
      (event: { action: string }) => event.action === 'HOME_POINT',
    ),
  ).toHaveLength(1);
});
