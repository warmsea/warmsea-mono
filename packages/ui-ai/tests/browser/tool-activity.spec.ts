import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('supports expand/collapse, grouped items, keyboard toggle, non-expandable row, and passes axe', async ({
  page,
}) => {
  await page.goto('/?tool-activity');

  const grouped = page.getByTestId('grouped-activity');
  const groupedTrigger = grouped.locator('button.wui-tool-activity__trigger');
  const panel = grouped.locator('.wui-tool-activity__panel');
  await expect(groupedTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toBeHidden();
  const controlsId = await groupedTrigger.getAttribute('aria-controls');
  expect(controlsId).toBeTruthy();
  await expect(panel).toHaveAttribute('id', controlsId!);

  await groupedTrigger.focus();
  await page.keyboard.press('Enter');
  await expect(groupedTrigger).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.wui-tool-activity__item')).toHaveCount(4);

  const controlled = page.getByTestId('controlled-activity');
  const controlledTrigger = controlled.locator(
    'button.wui-tool-activity__trigger',
  );
  await expect(controlledTrigger).toHaveAttribute('aria-expanded', 'false');
  await page
    .getByRole('button', { name: 'Toggle controlled activity' })
    .click();
  await expect(controlledTrigger).toHaveAttribute('aria-expanded', 'true');
  await expect(controlled.locator('.wui-tool-activity__content')).toBeVisible();

  const staticRow = page.getByTestId('static-activity');
  await expect(
    staticRow.locator('button.wui-tool-activity__trigger'),
  ).toHaveCount(0);
  await expect(staticRow.locator('.wui-tool-activity__row')).toBeVisible();

  const emptySlotRow = page.getByTestId('empty-slot-activity');
  await expect(
    emptySlotRow.locator('button.wui-tool-activity__trigger'),
  ).toHaveCount(0);
  await expect(emptySlotRow.locator('.wui-tool-activity__panel')).toHaveCount(
    0,
  );
  await expect(emptySlotRow.locator('.wui-tool-activity__row')).toBeVisible();

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);

  await groupedTrigger.focus();
  await page.keyboard.press('Space');
  await expect(groupedTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toBeHidden();
});

test('truncates long summaries with ellipsis on narrow viewports without horizontal overflow and supports RTL', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/?tool-activity&rtl');

  const grouped = page.getByTestId('grouped-activity');
  const summary = grouped.locator('.wui-tool-activity__summary');
  await expect(summary).toBeVisible();

  const metrics = await summary.evaluate((el) => {
    const computed = getComputedStyle(el);
    return {
      direction: computed.direction,
      textOverflow: computed.textOverflow,
      whiteSpace: computed.whiteSpace,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

  expect(metrics.direction).toBe('rtl');
  expect(metrics.textOverflow).toBe('ellipsis');
  expect(metrics.whiteSpace).toBe('nowrap');
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
  expect(metrics.overflowX).toBeLessThanOrEqual(0);
});
