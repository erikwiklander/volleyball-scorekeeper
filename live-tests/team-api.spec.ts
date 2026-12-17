import { test, expect } from '@playwright/test';

test('signed-in users can generate, hide and revoke a team API token', async ({
  page,
  context,
  browserName,
}) => {
  let active = false;
  const requests: string[] = [];
  await context.route('**/api/v1/team-access', async (route) => {
    const request = route.request();
    expect(request.headers().authorization).toMatch(/^Bearer .+/);
    requests.push(request.method());
    if (request.method() === 'DELETE') {
      active = false;
      await route.fulfill({ status: 204 });
      return;
    }
    if (request.method() === 'POST') active = true;
    await route.fulfill({
      json: {
        active,
        expiresAt: active ? Date.now() + 86_400_000 : null,
        ...(request.method() === 'POST' ? { token: 'test-only-token' } : {}),
      },
    });
  });
  await page.goto('./');
  await expect(page.getByText('Team API access', { exact: true })).toHaveCount(
    0,
  );
  const signIn = page.getByRole('button', {
    name: 'Sign in to sync your library',
    exact: true,
  });
  await expect(signIn).toBeEnabled();
  const popupPromise = page.waitForEvent('popup');
  await signIn.click();
  const popup = await popupPromise;
  await popup.waitForLoadState('load');
  await popup.getByRole('button', { name: 'Add new account' }).click();
  await popup
    .locator('#email-input')
    .fill(`team-api-${browserName}@example.com`);
  await popup.locator('#display-name-input').fill('API Tester');
  await popup.locator('form button[type=submit]').click();
  await page.getByText('Team API access', { exact: true }).click();
  await expect(
    page.getByText('No active token.', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Generate API token', exact: true })
    .click();
  await expect(page.getByLabel('New API token', { exact: true })).toHaveValue(
    'test-only-token',
  );
  await expect(
    page.getByLabel('New API token', { exact: true }),
  ).toHaveAttribute('type', 'password');
  await page.getByText('Team API access', { exact: true }).click();
  await expect(page.getByLabel('New API token', { exact: true })).toHaveCount(
    0,
  );
  await page.getByText('Team API access', { exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Replace API token', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Revoke API token', exact: true })
    .click();
  await expect(
    page.getByText('No active token.', { exact: true }),
  ).toBeVisible();
  expect(requests).toEqual(['GET', 'POST', 'DELETE']);
  await page
    .getByRole('button', { name: 'Sign out of sync', exact: true })
    .click();
  await expect(page.getByText('Team API access', { exact: true })).toHaveCount(
    0,
  );
});
