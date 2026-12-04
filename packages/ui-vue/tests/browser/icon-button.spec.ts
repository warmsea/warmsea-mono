import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('renders circular medium and small dimensions, zero padding, and decorative icon sizing', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=warmsea-icon-button--demos&viewMode=story');
  const medium = page.getByRole('button', {
    name: 'Add attachment',
    exact: true,
  });
  const small = page.getByRole('button', {
    name: 'Remove attachment',
    exact: true,
  });

  await expect(medium).toHaveCSS('border-radius', '9999px');
  await expect(medium).toHaveCSS('padding-top', '0px');
  await expect(medium).toHaveCSS('padding-left', '0px');
  const mediumBox = await medium.boundingBox();
  expect(mediumBox?.width).toBeCloseTo(32, 0.5);
  expect(mediumBox?.height).toBeCloseTo(32, 0.5);

  const mediumIcon = medium.locator('.wui-icon-button__icon');
  await expect(mediumIcon).toHaveAttribute('aria-hidden', 'true');
  const mediumIconBox = await mediumIcon.boundingBox();
  expect(mediumIconBox?.width).toBeCloseTo(16, 0.5);
  expect(mediumIconBox?.height).toBeCloseTo(16, 0.5);

  const smallBox = await small.boundingBox();
  expect(smallBox?.width).toBeCloseTo(24, 0.5);
  expect(smallBox?.height).toBeCloseTo(24, 0.5);

  const smallIconBox = await small
    .locator('.wui-icon-button__icon')
    .boundingBox();
  expect(smallIconBox?.width).toBeCloseTo(14, 0.5);
  expect(smallIconBox?.height).toBeCloseTo(14, 0.5);
});

test('variants consume semantic tokens, retain disabled colors, and show forced-colors borders', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=warmsea-icon-button--demos&viewMode=story');

  const primary = page.getByRole('button', {
    name: 'Send message',
    exact: true,
  });
  const primaryBase = await primary.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await primary.hover();
  const primaryHover = await primary.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(primaryHover).not.toBe(primaryBase);
  await page.mouse.down();
  const primaryActive = await primary.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(primaryActive).not.toBe(primaryHover);
  await page.mouse.up();

  const subtle = page.getByRole('button', {
    name: 'Close panel',
    exact: true,
  });
  await expect(subtle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(subtle).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await subtle.hover();
  const subtleHover = await subtle.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(subtleHover).not.toBe('rgba(0, 0, 0, 0)');
  await page.mouse.down();
  const subtleActive = await subtle.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(subtleActive).not.toBe(subtleHover);
  await page.mouse.up();

  const disabled = page.getByRole('button', {
    name: 'Send unavailable',
    exact: true,
  });
  await expect(disabled).toBeDisabled();
  const disabledInitial = await disabled.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      color: style.color,
    };
  });
  await expect(disabled).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await disabled.hover();
  await page.mouse.down();
  await expect(disabled).toHaveCSS(
    'background-color',
    disabledInitial.backgroundColor,
  );
  await expect(disabled).toHaveCSS('color', disabledInitial.color);
  await expect(disabled).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await page.mouse.up();

  await page.emulateMedia({ forcedColors: 'active' });
  await expect(subtle).toHaveCSS('border-style', 'solid');
  await expect(subtle).not.toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
});

test('supports keyboard focus, disabled tab order, and form button/submit/reset semantics', async ({
  page,
  browserName,
}) => {
  await page.goto('/iframe.html?id=warmsea-icon-button--demos&viewMode=story');
  if (browserName === 'chromium') {
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }

  const enabled = page.getByRole('button', {
    name: 'Send draft',
    exact: true,
  });
  await enabled.focus();
  await expect(enabled).toBeFocused();
  await expect(enabled).toHaveCSS('outline-style', 'solid');
  await expect(enabled).toHaveCSS('outline-width', '2px');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('button', { name: 'Copy link', exact: true }),
  ).toBeFocused();

  await page.goto(
    '/iframe.html?id=warmsea-icon-button--form-behavior&viewMode=story',
  );
  const form = page.getByRole('region', { name: 'IconButton form behavior' });
  await expect(form).toBeVisible();
  if (browserName === 'chromium') {
    expect(
      (
        await new AxeBuilder({ page })
          .include('[aria-label="IconButton form behavior"]')
          .analyze()
      ).violations,
    ).toEqual([]);
  }
  await form
    .getByRole('button', { name: 'Preview message', exact: true })
    .click();
  await expect(form.locator('output')).toHaveText('Submissions: 0 / Resets: 0');
  await form.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(form.locator('output')).toContainText('Submissions: 1');
  await form.getByLabel('Message', { exact: true }).fill('Updated');
  await form
    .getByRole('button', { name: 'Reset message', exact: true })
    .click();
  await expect(form.getByLabel('Message', { exact: true })).toHaveValue(
    'Hello',
  );
  await expect(form.locator('output')).toHaveText('Submissions: 1 / Resets: 1');
});
