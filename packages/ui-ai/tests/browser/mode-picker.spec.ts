import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('opens mode menu, emits selection, and passes axe', async ({ page }) => {
  await page.goto('/?mode-picker');
  const trigger = page.locator('.wui-mode-picker > button');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveText('Interactive');

  const closedA11y = await new AxeBuilder({ page }).analyze();
  expect(closedA11y.violations).toEqual([]);

  await trigger.click();
  const autopilotChoice = page.getByRole('menuitemradio', {
    name: /Autopilot/,
  });
  await expect(autopilotChoice).toBeVisible();
  await autopilotChoice.click();

  await expect(trigger).toHaveText('Autopilot');
  await expect(trigger).toBeFocused();
  await expect(page.getByTestId('selections')).toHaveText('["autopilot"]');
});

test('supports outlined medium variant and RTL direction', async ({ page }) => {
  await page.goto('/?mode-picker&outlined&medium&rtl');
  const trigger = page.locator('.wui-mode-picker > button');
  await expect(trigger).toHaveClass(/wui-button--outlined/);
  await expect(trigger).not.toHaveClass(/wui-button--small/);

  const direction = await trigger.evaluate(
    (el) => getComputedStyle(el).direction,
  );
  expect(direction).toBe('rtl');
});
