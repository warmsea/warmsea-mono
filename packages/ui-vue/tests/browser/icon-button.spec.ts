import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';

async function backgroundRgb(button: Locator) {
  return button.evaluate((element) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context)
      throw new Error('Cannot normalize the rendered IconButton color');
    context.fillStyle = 'white';
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(element).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
  });
}

test(
  'renders circular medium and small dimensions, zero padding, and decorative icon sizing',
  { tag: '@chromium-only' },
  async ({ page }) => {
    await page.goto(
      '/iframe.html?id=warmsea-icon-button--demos&viewMode=story',
    );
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
  },
);

test(
  'variants consume semantic tokens, retain disabled colors, and show forced-colors borders',
  { tag: '@chromium-only' },
  async ({ page }) => {
    await page.goto(
      '/iframe.html?id=warmsea-icon-button--demos&viewMode=story',
    );

    const primary = page.getByRole('button', {
      name: 'Send message',
      exact: true,
    });
    await primary.hover();
    expect(await backgroundRgb(primary)).toEqual([0, 112, 143]);
    await page.mouse.down();
    expect(await backgroundRgb(primary)).toEqual([0, 97, 124]);
    await page.mouse.up();

    const subtle = page.getByRole('button', {
      name: 'Close panel',
      exact: true,
    });
    await expect(subtle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(subtle).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
    await subtle.hover();
    expect(await backgroundRgb(subtle)).toEqual([246, 246, 246]);
    await page.mouse.down();
    expect(await backgroundRgb(subtle)).toEqual([238, 238, 238]);
    await page.mouse.up();

    const disabled = page.getByRole('button', {
      name: 'Send unavailable',
      exact: true,
    });
    await expect(disabled).toBeDisabled();
    await expect(disabled).toHaveCSS('background-color', 'rgb(229, 229, 229)');
    await expect(disabled).toHaveCSS('color', 'rgb(102, 102, 102)');
    await expect(disabled).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');

    await page.emulateMedia({ forcedColors: 'active' });
    await expect(subtle).toHaveCSS('border-style', 'solid');
    await expect(subtle).not.toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  },
);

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
