import { test, expect, type Page } from '@playwright/test';

async function createGame(page: Page, opponent: string, saved = false) {
  await page.getByRole('button', { name: '+ New game', exact: true }).click();
  if (saved)
    await page
      .getByLabel('Home team selection')
      .selectOption({ label: 'Roots 15-2 Blue' });
  else
    await page.getByLabel('Home team', { exact: true }).fill('Roots 15-2 Blue');
  await page.getByLabel('Away team', { exact: true }).fill(opponent);
  await page.getByRole('button', { name: 'Create game', exact: true }).click();
}

test('a permanent team page backfills results and follows new published games, timeouts and unsharing', async ({
  page,
  browser,
  browserName,
}, testInfo) => {
  await page.goto('./');
  await createGame(page, 'Eagles');
  await expect(
    page.getByRole('button', { name: 'Sign in with Google', exact: true }),
  ).toBeEnabled();
  const popupPromise = page.waitForEvent('popup');
  await page
    .getByRole('button', { name: 'Sign in with Google', exact: true })
    .click();
  const popup = await popupPromise;
  await popup.waitForLoadState('load');
  await popup.getByRole('button', { name: 'Add new account' }).click();
  await popup
    .locator('#email-input')
    .fill(`parent-page-${browserName}@example.com`);
  await popup.locator('#display-name-input').fill('Roots Scorer');
  await popup.locator('form button[type=submit]').click();
  await page
    .getByRole('button', { name: 'Start live sharing', exact: true })
    .click();
  await expect(page.getByLabel('Live score link')).toBeVisible();
  await page.getByRole('button', { name: 'Start Set 1', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add point for Roots 15-2 Blue', exact: true })
    .click();
  await page.getByRole('button', { name: 'End set', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'End set', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Complete match', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Complete match', exact: true })
    .click();
  await page.getByRole('button', { name: 'All games' }).click();
  await page.getByText('Parent page', { exact: true }).click();
  await expect(page.getByLabel('Page address', { exact: true })).toHaveValue(
    'roots-15-2-blue',
  );
  await page
    .getByLabel('Page address', { exact: true })
    .fill(`roots-15-2-blue-${browserName}`);
  await page
    .getByRole('button', { name: 'Create parent page', exact: true })
    .click();
  const url = await page
    .getByLabel('Parent page link', { exact: true })
    .inputValue();
  expect(url).toContain(`/teams/roots-15-2-blue-${browserName}`);
  const viewerContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const viewer = await viewerContext.newPage();
  try {
    await viewer.goto(url);
    await expect(
      viewer.getByRole('heading', { name: 'Roots 15-2 Blue', exact: true }),
    ).toBeVisible();
    await expect(
      viewer.getByRole('heading', { name: 'Latest result', exact: true }),
    ).toBeVisible();
    await expect(viewer.locator('.team-game-card')).toHaveCount(1);
    await expect(viewer.locator('.team-game-card')).toContainText('1–0 sets');
    await expect(viewer).toHaveTitle('Roots 15-2 Blue — Games & live scores');
    const html = await (await viewer.request.get(url)).text();
    expect(html).toContain('Roots 15-2 Blue — Games &amp; live scores');
    await createGame(page, 'Falcons', true);
    await page
      .getByRole('button', { name: 'Start live sharing', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Start Set 1', exact: true })
      .click();
    await expect(
      viewer.getByRole('heading', { name: 'Live now', exact: true }),
    ).toBeVisible();
    await expect(viewer.locator('.team-game-card')).toHaveCount(2);
    await page
      .getByRole('button', {
        name: 'Add point for Roots 15-2 Blue',
        exact: true,
      })
      .click();
    await expect(viewer.locator('.featured-game')).toContainText('1–0');
    await page.getByRole('button', { name: 'Timeout', exact: true }).click();
    await expect(viewer.locator('.featured-game')).toContainText(
      'Timeout · Play is paused',
    );
    await viewer.screenshot({
      path: testInfo.outputPath('roots-parent-page.png'),
      fullPage: true,
    });
    expect(
      await viewer.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await viewer.reload();
    await expect(viewer.locator('.team-game-card')).toHaveCount(2);
    expect(
      await viewer.evaluate(async () =>
        (await indexedDB.databases()).map((db) => db.name),
      ),
    ).not.toContain('firebaseLocalStorageDb');
    await viewer.locator('.featured-game').click();
    await expect(
      viewer.getByText('Timeout — play is paused', { exact: true }),
    ).toBeVisible();
    await viewer.goto(url);
    await page
      .getByRole('button', { name: 'Stop sharing', exact: true })
      .click();
    await expect(
      viewer.getByRole('heading', { name: 'Latest result', exact: true }),
    ).toBeVisible();
    await expect(viewer.locator('.team-game-card')).toHaveCount(1);
    await expect(viewer.locator('.team-game-card')).not.toContainText(
      'Falcons',
    );
    await page.getByRole('button', { name: 'Save & leave scoring' }).click();
    await createGame(page, 'Private opponent', true);
    await page.getByRole('button', { name: 'All games' }).click();
    await viewer.reload();
    await expect(viewer.locator('.team-game-card')).toHaveCount(1);
    await expect(viewer.locator('.team-game-card')).not.toContainText(
      'Private opponent',
    );
  } finally {
    await viewerContext.close();
  }
});
