import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('opens cascading submenus, emits selection, and passes axe', async ({
  page,
}) => {
  await page.goto('/?model-picker');
  const trigger = page.locator('.wui-model-picker > button');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveText('Gemini 4 Neon · Medium · 200K');

  const closedA11y = await new AxeBuilder({ page }).analyze();
  expect(closedA11y.violations).toEqual([]);

  await trigger.click();
  const effortItem = page.locator('[data-wui-menu-item-id="effort"]');
  await expect(effortItem).toBeVisible();
  await effortItem.click();

  const highChoice = page.getByRole('menuitemradio', { name: 'High' });
  await expect(highChoice).toBeVisible();
  await highChoice.click();

  await expect(trigger).toHaveText('Gemini 4 Neon · High · 200K');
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

test('renders single-choice context window as read-only disabled row without submenu and passes axe', async ({
  page,
}) => {
  await page.goto('/?model-picker&readonly-context');
  const trigger = page.locator('.wui-model-picker > button');
  await expect(trigger).toBeEnabled();

  await trigger.click();

  const modelItem = page.locator('[data-wui-menu-item-id="model"]');
  const effortItem = page.locator('[data-wui-menu-item-id="effort"]');
  const contextItem = page.locator('[data-wui-menu-item-id="context_window"]');

  await expect(contextItem).toBeVisible();
  await expect(contextItem).toContainText('Context window');
  await expect(contextItem).toContainText('200K');
  await expect(contextItem).toBeDisabled();
  await expect(contextItem).not.toHaveAttribute('aria-haspopup', 'menu');
  await expect(contextItem.locator('.wui-menu__chevron')).toHaveCount(0);

  // Keyboard navigation skips the disabled read-only row.
  await expect(modelItem).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(effortItem).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(modelItem).toBeFocused();

  const openA11y = await new AxeBuilder({ page }).analyze();
  expect(openA11y.violations).toEqual([]);
});

test('disables trigger as read-only when the sole category has one choice and passes axe', async ({
  page,
}) => {
  await page.goto('/?model-picker&single-readonly');
  const trigger = page.locator('.wui-model-picker > button');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveText('200K');
  await expect(trigger).toBeDisabled();

  const a11y = await new AxeBuilder({ page }).analyze();
  expect(a11y.violations).toEqual([]);
});
