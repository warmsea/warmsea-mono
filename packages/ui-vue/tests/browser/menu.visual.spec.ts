import { expect, test } from '@playwright/test';

test('Menu open popup and submenu with checked radio items and descriptions', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-menu--interactions&viewMode=story',
  );
  await page
    .getByRole('button', { name: 'Conversation actions', exact: true })
    .click();
  const menu = page.getByRole('menu', { name: 'Conversation actions' });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveScreenshot('menu-open.png', {
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await page
    .getByRole('button', { name: 'Chat settings', exact: true })
    .click();
  const settingsMenu = page.getByRole('menu', { name: 'Chat settings' });
  await expect(settingsMenu).toBeVisible();
  await settingsMenu.getByRole('menuitem', { name: /Model/ }).hover();
  const submenu = page.getByRole('menu', { name: 'Model' });
  await expect(submenu).toBeVisible();
  await expect(submenu).toHaveScreenshot('menu-submenu.png', {
    animations: 'disabled',
  });
});
