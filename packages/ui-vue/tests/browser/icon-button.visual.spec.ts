import { expect, test } from '@playwright/test';

test('IconButton variants, sizes, and disabled states', async ({ page }) => {
  await page.goto('/iframe.html?id=warmsea-icon-button--demos&viewMode=story');
  await expect(page.locator('#icon-button-variants')).toHaveScreenshot(
    'icon-button-variants.png',
    {
      animations: 'disabled',
    },
  );
  await expect(page.locator('#icon-button-sizes')).toHaveScreenshot(
    'icon-button-sizes.png',
    {
      animations: 'disabled',
    },
  );
  await expect(page.locator('#icon-button-states')).toHaveScreenshot(
    'icon-button-states.png',
    {
      animations: 'disabled',
    },
  );
});
