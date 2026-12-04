import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('semantic state overrides inherit without leaking to sibling buttons', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-button--matrix-and-palette&viewMode=story',
  );
  const button = page.getByTestId('custom-button');
  await button.evaluate((element) => {
    const scope = element.parentElement!;
    scope.style.setProperty('--wui-color-primary-hover', '#112233');
    scope.style.setProperty('--wui-color-primary-active', '#223344');
  });
  await button.hover();
  await expect(button).toHaveCSS('background-color', 'rgb(17, 34, 51)');
  await button.evaluate((element) => {
    element.style.setProperty('--wui-color-primary', '#1d4ed8');
  });
  await expect(button).toHaveCSS('background-color', 'rgb(17, 34, 51)');
  await page.mouse.down();
  await expect(button).toHaveCSS('background-color', 'rgb(34, 51, 68)');
  await page.mouse.up();
  const nested = page.getByTestId('light-button');
  await nested.evaluate((element) => {
    element.style.setProperty('--wui-color-primary-hover', '#334455');
  });
  await nested.hover();
  await expect(nested).toHaveCSS('background-color', 'rgb(51, 68, 85)');
  await button.hover();
  await expect(button).toHaveCSS('background-color', 'rgb(17, 34, 51)');
  const sibling = page.getByTestId('counter');
  await sibling.hover();
  await expect(sibling).not.toHaveCSS('background-color', 'rgb(17, 34, 51)');
  await page.mouse.down();
  await expect(sibling).not.toHaveCSS('background-color', 'rgb(34, 51, 68)');
  await page.mouse.up();
});

test('outlined consumes the default subtle surface and explicit active state', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-button--matrix-and-palette&viewMode=story',
  );
  const button = page.locator('#matrix .wui-button--outlined:enabled');
  await button.hover();
  const hoverBg = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(hoverBg).not.toBe('rgba(0, 0, 0, 0)');
  await page.mouse.down();
  const activeBg = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(activeBg).not.toBe(hoverBg);
  await page.mouse.up();
  await button.evaluate((element) => {
    element.style.setProperty('--wui-color-surface-subtle-active', '#ddeeff');
  });
  await page.mouse.down();
  await expect(button).toHaveCSS('background-color', 'rgb(221, 238, 255)');
  await page.mouse.up();
});

test('supports native keyboard activation, visible focus, and disabled tab order', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-button--matrix-and-palette&viewMode=story',
  );
  const button = page.getByTestId('counter');
  await button.focus();
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS('outline-style', 'solid');
  await expect(button).toHaveCSS('outline-width', '2px');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('click-count')).toHaveText('Activations: 2');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Destination', { exact: true })).toBeFocused();
  await expect(page.getByTestId('disabled')).toBeDisabled();
});

test('preserves default button, submit, and reset semantics', async ({
  page,
  browserName,
}) => {
  await page.goto(
    '/iframe.html?id=warmsea-button--form-behavior&viewMode=story',
  );
  const form = page.getByRole('region', { name: 'Button form behavior' });
  await expect(form).toBeVisible();
  if (browserName === 'chromium')
    expect(
      (
        await new AxeBuilder({ page })
          .include('[aria-label="Button form behavior"]')
          .analyze()
      ).violations,
    ).toEqual([]);
  await form
    .getByRole('button', { name: 'Default button', exact: true })
    .click();
  await expect(form.locator('output')).toHaveText('Submissions: 0 / Resets: 0');
  await form.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(form.locator('output')).toContainText('Submissions: 1');
  await form.getByLabel('Destination', { exact: true }).fill('Open sea');
  await form.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(form.getByLabel('Destination', { exact: true })).toHaveValue(
    'Warmsea',
  );
  await expect(form.locator('output')).toHaveText('Submissions: 1 / Resets: 1');
});

test('default retains borderless disabled colors through pointer interaction', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-button--matrix-and-palette&viewMode=story',
  );
  const button = page.locator('#matrix .wui-button--default:disabled');
  await expect(button).toBeDisabled();
  const initial = await button.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      color: style.color,
    };
  });
  await expect(button).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await button.hover();
  await page.mouse.down();
  await expect(button).toHaveCSS('background-color', initial.backgroundColor);
  await expect(button).toHaveCSS('color', initial.color);
  await expect(button).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await page.mouse.up();
});

test('replaces the full primary palette dynamically without changing a sibling theme', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-button--matrix-and-palette&viewMode=story',
  );
  const button = page.getByTestId('brand-button');
  const oceanBg = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  const sibling = page.getByTestId('custom-button');
  await sibling.hover();
  const siblingHoverBg = await sibling.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await page.getByLabel('Palette', { exact: true }).selectOption('blue');
  await expect(button).toHaveCSS('background-color', 'rgb(29, 78, 216)');
  await button.hover();
  const blueHoverBg = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(blueHoverBg).not.toBe('rgb(29, 78, 216)');
  await page.mouse.down();
  const blueActiveBg = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(blueActiveBg).not.toBe(blueHoverBg);
  await page.mouse.up();
  await sibling.hover();
  await expect(sibling).toHaveCSS('background-color', siblingHoverBg);
  await page.getByLabel('Palette', { exact: true }).selectOption('ocean');
  await expect(button).toHaveCSS('background-color', oceanBg);
});

test('default consumes scoped container states and retains contrast, focus and disabled behavior', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-button--matrix-and-palette&viewMode=story',
  );
  const button = page.getByTestId('brand-default');
  const baseBg = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await button.focus();
  await expect(button).toHaveCSS('outline-style', 'solid');
  await button.hover();
  const hoverBg = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(hoverBg).not.toBe(baseBg);
  expect(
    (
      await new AxeBuilder({ page })
        .include('[data-testid="brand-default"]')
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.mouse.down();
  const activeBg = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(activeBg).not.toBe(hoverBg);
  expect(
    (
      await new AxeBuilder({ page })
        .include('[data-testid="brand-default"]')
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.mouse.up();
  await expect(page.getByTestId('light-default')).toHaveCSS(
    'color',
    'rgb(41, 37, 36)',
  );
  const disabled = page.getByTestId('default-disabled');
  await expect(disabled).toBeDisabled();
  const disabledBg = await disabled.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await disabled.hover();
  await page.mouse.down();
  await expect(disabled).toHaveCSS('background-color', disabledBg);
  await page.mouse.up();
  await page.getByLabel('Palette', { exact: true }).selectOption('blue');
  await expect(button).not.toHaveCSS('background-color', baseBg);
});

test('subtle has no visible border or base fill and retains focus, interaction and scoped text colors', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-button--matrix-and-palette&viewMode=story',
  );
  const button = page.locator('#matrix .wui-button--subtle:enabled');
  await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(button).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await button.focus();
  await expect(button).toHaveCSS('outline-style', 'solid');
  await expect(button).toHaveCSS('outline-width', '2px');
  await button.hover();
  const hover = await button.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(hover).not.toBe('rgba(0, 0, 0, 0)');
  await expect(button).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  expect(
    (
      await new AxeBuilder({ page })
        .include('#matrix .wui-button--subtle:enabled')
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.mouse.down();
  expect(
    await button.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
  ).not.toBe(hover);
  await expect(button).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  expect(
    (
      await new AxeBuilder({ page })
        .include('#matrix .wui-button--subtle:enabled')
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.mouse.up();
  await button.evaluate((element) => {
    element.parentElement!.style.setProperty('--wui-color-text', '#881337');
    element.parentElement!.style.setProperty(
      '--wui-color-subtle-hover',
      'rgb(136 19 55 / 4%)',
    );
    element.parentElement!.style.setProperty(
      '--wui-color-subtle-active',
      'rgb(136 19 55 / 8%)',
    );
  });
  await expect(button).toHaveCSS('color', 'rgb(136, 19, 55)');
  await button.hover();
  await expect(button).toHaveCSS('background-color', 'rgba(136, 19, 55, 0.04)');
  await page.mouse.down();
  await expect(button).toHaveCSS('background-color', 'rgba(136, 19, 55, 0.08)');
  await page.mouse.up();
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(button).toHaveCSS('border-style', 'solid');
  await expect(button).not.toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await expect(button).toBeVisible();
});

test('has no automated accessibility violations in the baseline and primary hover or active states', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-button--matrix-and-palette&viewMode=story',
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const button = page.getByTestId('counter');
  await button.focus();
  await button.hover();
  expect(
    (
      await new AxeBuilder({ page })
        .include('[data-testid="counter"]')
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.mouse.down();
  expect(
    (
      await new AxeBuilder({ page })
        .include('[data-testid="counter"]')
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.mouse.up();
});
