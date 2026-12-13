import { expect, test } from '@playwright/test';

test('home and about render', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Alfonso Reyes');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alfonso Reyes');

  await page.goto('/about');
  await expect(page).toHaveTitle('Quién soy · Alfonso Reyes');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alfonso Reyes');
});

test('menu links use the trailing-slash URLs the build serves', async ({ page }) => {
  await page.goto('/');
  const hrefs = await page
    .locator('#pill-menu a[href^="/"]')
    .evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''));
  expect(hrefs.length).toBeGreaterThan(1);
  for (const href of hrefs) expect(href).toMatch(/\/$/);
});
