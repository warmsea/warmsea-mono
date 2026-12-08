import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/?chat-composer');
});

test('composes ChatInput with ModelPicker and ModePicker in footer-end and toggles optional slots cleanly', async ({
  page,
}) => {
  const card = page.locator('.wui-chat-input__card');
  const modelTrigger = page.locator(
    '.wui-chat-composer__footer-end .wui-model-picker > button',
  );
  const modeTrigger = page.locator(
    '.wui-chat-composer__footer-end .wui-mode-picker > button',
  );

  await expect(page.locator('.wui-chat-composer__header')).toHaveCount(0);
  await expect(modelTrigger).toBeVisible();
  await expect(modeTrigger).toBeVisible();

  const cardBox = (await card.boundingBox())!;
  const modelBox = (await modelTrigger.boundingBox())!;
  const modeBox = (await modeTrigger.boundingBox())!;
  expect(modelBox.y).toBeGreaterThanOrEqual(cardBox.y + cardBox.height);
  expect(modeBox.y).toBeGreaterThanOrEqual(cardBox.y + cardBox.height);
  expect(modelBox.height).toBe(24);
  expect(modeBox.height).toBe(24);

  await modelTrigger.click();
  await page.getByRole('menuitem', { name: /Effort/ }).click();
  await page.getByRole('menuitemradio', { name: 'High' }).click();
  await expect(modelTrigger).toHaveText('Gemini 4 Neon · High');

  await modeTrigger.click();
  await page.getByRole('menuitemradio', { name: /Plan/ }).click();
  await expect(modeTrigger).toHaveText('Plan');

  await page.getByRole('button', { name: 'Toggle header' }).click();
  const header = page.locator('.wui-chat-composer__header');
  await expect(header).toBeVisible();
  const headerBox = (await header.boundingBox())!;
  const updatedCardBox = (await card.boundingBox())!;
  expect(headerBox.y + headerBox.height).toBeLessThanOrEqual(updatedCardBox.y);

  await page.getByRole('button', { name: 'Toggle footer start' }).click();
  await page.getByRole('button', { name: 'Toggle footer end' }).click();
  await expect(page.locator('.wui-chat-composer__footer')).toHaveCount(0);

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('remains overflow-free in narrow RTL viewports', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page
    .locator('main')
    .evaluate((element) => element.setAttribute('dir', 'rtl'));
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
