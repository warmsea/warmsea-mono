import { expect, test } from '@playwright/test';

test('Textarea default, disabled, readonly, invalid, and embedded states', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-textarea--forms&viewMode=story',
  );
  await expect(page.locator('#textarea-examples')).toHaveScreenshot(
    'textarea-fields.png',
    {
      animations: 'disabled',
    },
  );
});
