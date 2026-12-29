import { expect, test } from '@playwright/test';
import site from '../src/data/site.json' with { type: 'json' };

const brand = site.title.trim();

test('home and about render', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(brand);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(brand);

  await page.goto('/about');
  await expect(page).toHaveTitle(`Quién soy · ${brand}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alfonso Reyes');
});
