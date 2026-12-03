import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('renders bordered approval region, emits click decision, and passes axe', async ({
  page,
}) => {
  await page.goto('/?approval-card');
  const card = page.getByRole('region', { name: 'Command approval' });
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-status', 'pending');
  expect(await card.getAttribute('role')).toBeNull();
  const actionsGroup = card.getByRole('group', { name: 'Approval actions' });
  await expect(actionsGroup).toBeVisible();

  const borderWidth = await card.evaluate(
    (el) => getComputedStyle(el).borderTopWidth,
  );
  expect(borderWidth).toBe('1px');

  const pendingA11y = await new AxeBuilder({ page }).analyze();
  expect(pendingA11y.violations).toEqual([]);

  await card.getByRole('button', { name: 'Allow for session' }).click();
  await expect(card).toHaveAttribute('data-status', 'approved');
  await expect(card.locator('.wui-approval-card__badge')).toHaveText(
    'Approved',
  );
  await expect(card.locator('.wui-approval-card__resolution')).toHaveText(
    'Allow for session',
  );
  await expect(page.getByTestId('decisions')).toHaveText('["allow-session"]');

  const resolvedA11y = await new AxeBuilder({ page }).analyze();
  expect(resolvedA11y.violations).toEqual([]);
});

test('supports keyboard activation on decision choices', async ({ page }) => {
  await page.goto('/?approval-card');
  const card = page.getByRole('region', { name: 'Command approval' });
  const denyButton = card.getByRole('button', { name: 'Deny' });
  await denyButton.focus();
  await expect(denyButton).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(card).toHaveAttribute('data-status', 'rejected');
  await expect(card.locator('.wui-approval-card__badge')).toHaveText(
    'Rejected',
  );
  await expect(card.locator('.wui-approval-card__resolution')).toHaveText(
    'Deny',
  );
  await expect(page.getByTestId('decisions')).toHaveText('["deny"]');

  const rejectedA11y = await new AxeBuilder({ page }).analyze();
  expect(rejectedA11y.violations).toEqual([]);
});

test('disables decision buttons when disabled is true', async ({ page }) => {
  await page.goto('/?approval-card&disabled');
  const card = page.getByRole('region', { name: 'Command approval' });
  const approveButton = card.getByRole('button', { name: 'Approve' });
  await expect(approveButton).toBeDisabled();
  await expect(page.getByTestId('decisions')).toHaveText('[]');

  await page.getByRole('button', { name: 'Toggle disabled' }).click();
  await expect(approveButton).toBeEnabled();
  await approveButton.click();
  await expect(card).toHaveAttribute('data-status', 'approved');
  await expect(page.getByTestId('decisions')).toHaveText('["allow"]');
});

test('preserves RTL direction and avoids horizontal overflow on narrow viewports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/?approval-card&rtl');
  const card = page.getByRole('region', { name: 'Command approval' });
  await expect(card).toBeVisible();
  const metrics = await card.evaluate((el) => ({
    direction: getComputedStyle(el).direction,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
  }));
  expect(metrics.direction).toBe('rtl');
  expect(metrics.overflowX).toBeLessThanOrEqual(0);
});
