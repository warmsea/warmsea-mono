import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('opens cascading submenus, emits selection, and passes axe', async ({
  page,
}) => {
  await page.goto('/?model-picker');
  const trigger = page.locator('.wui-model-picker > button');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveText('Gemini 4 Neon · Medium');

  const closedA11y = await new AxeBuilder({ page }).analyze();
  expect(closedA11y.violations).toEqual([]);

  await trigger.click();
  const effortItem = page.locator('[data-wui-menu-item-id="effort"]');
  await expect(effortItem).toBeVisible();
  await effortItem.click();

  const highChoice = page.getByRole('menuitemradio', { name: 'High' });
  await expect(highChoice).toBeVisible();
  await highChoice.click();

  await expect(trigger).toHaveText('Gemini 4 Neon · High');
  await expect(trigger).toBeFocused();
  await expect(page.getByTestId('selections')).toHaveText(
    '[{"optionId":"effort","value":"high"}]',
  );
});

test('renders flat root menu for a single option and supports RTL', async ({
  page,
}) => {
  await page.goto('/?model-picker&single&rtl');
  const trigger = page.locator('.wui-model-picker > button');
  await expect(trigger).toHaveText('Gemini 4 Neon');

  const direction = await trigger.evaluate(
    (el) => getComputedStyle(el).direction,
  );
  expect(direction).toBe('rtl');

  await trigger.click();
  const codexChoice = page.getByRole('menuitemradio', {
    name: /GPT-5\.3 Codex/,
  });
  await expect(codexChoice).toBeVisible();
  await codexChoice.click();

  await expect(trigger).toHaveText('GPT-5.3 Codex');
  await expect(page.getByTestId('selections')).toHaveText(
    '[{"optionId":"model","value":"gpt-5.3-codex"}]',
  );
});
