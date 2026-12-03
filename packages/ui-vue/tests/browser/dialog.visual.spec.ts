import { expect, test } from '@playwright/test';

test('Dialog native modal surface, title, body, and footer actions', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-shared--forms-and-modal&viewMode=story',
  );
  await page
    .getByRole('button', { name: 'Open shared dialog', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Review notes',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveScreenshot('dialog-open.png', {
    animations: 'disabled',
  });
});
