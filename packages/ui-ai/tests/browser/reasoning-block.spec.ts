import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('expands and collapses via click and keyboard and passes axe', async ({
  page,
}) => {
  await page.goto('/?reasoning-block');
  const block = page.getByTestId('uncontrolled-reasoning');
  const trigger = block.getByRole('button', { name: 'Thought for 9s' });
  const panel = block.locator('.wui-reasoning-block__panel');

  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toBeHidden();

  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Inspected package exports');

  await page.keyboard.press('Space');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toBeHidden();

  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).toBeVisible();

  const controlled = page.getByTestId('controlled-reasoning');
  const controlledTrigger = controlled.getByRole('button', {
    name: 'Controlled reasoning',
  });
  await expect(controlledTrigger).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Toggle controlled open' }).click();
  await expect(controlledTrigger).toHaveAttribute('aria-expanded', 'true');
  await expect(controlled.locator('.wui-reasoning-block__panel')).toBeVisible();

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});

test('renders thinking state with aria-busy and respects prefers-reduced-motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?reasoning-block&thinking');
  const block = page.getByTestId('uncontrolled-reasoning');
  await expect(block).toHaveAttribute('aria-busy', 'true');
  await expect(block).toHaveAttribute('data-thinking', 'true');
  await expect(block).toHaveClass(/wui-reasoning-block--thinking/);
  await expect(block.getByRole('button', { name: 'Thinking…' })).toBeVisible();

  const indicator = block.locator('.wui-reasoning-block__indicator');
  await expect(indicator).toBeVisible();
  const animationName = await indicator.evaluate(
    (el) => getComputedStyle(el).animationName,
  );
  expect(animationName).toBe('none');

  await page.getByRole('button', { name: 'Toggle thinking' }).click();
  await expect(block).not.toHaveAttribute('aria-busy');
  await expect(block).not.toHaveAttribute('data-thinking');
  await expect(indicator).toHaveCount(0);
});

test('renders static non-expandable status row when no content or slot is provided', async ({
  page,
}) => {
  await page.goto('/?reasoning-block&static');
  const block = page.locator('.wui-reasoning-block');
  await expect(block).toBeVisible();
  await expect(block.locator('button')).toHaveCount(0);
  await expect(block.locator('.wui-reasoning-block__panel')).toHaveCount(0);
  await expect(block.locator('.wui-reasoning-block__status')).toHaveText(
    'Thought for 2s',
  );

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});

test('preserves RTL direction, logical panel border, and avoids horizontal overflow on narrow viewports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/?reasoning-block&rtl&open');
  const controlled = page.getByTestId('controlled-reasoning');
  const panel = controlled.locator('.wui-reasoning-block__panel');
  await expect(panel).toBeVisible();

  const metrics = await panel.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      direction: style.direction,
      borderRightWidth: style.borderRightWidth,
      borderLeftWidth: style.borderLeftWidth,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

  expect(metrics.direction).toBe('rtl');
  expect(metrics.borderRightWidth).toBe('1px');
  expect(metrics.borderLeftWidth).toBe('0px');
  expect(metrics.overflowX).toBeLessThanOrEqual(0);
});
