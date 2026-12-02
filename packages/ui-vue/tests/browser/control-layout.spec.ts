import { expect, test, type Locator, type Page } from '@playwright/test';

async function refreshSelectMetrics(page: Page, select: Locator) {
  // WebKit's initial select CSSOM can be stale despite correctly painted padding.
  const initial = await select.screenshot();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = getComputedStyle(
      document.documentElement,
    ).fontSize;
  });
  expect(await select.screenshot()).toEqual(initial);
}

async function expectControlMetrics(
  control: Locator,
  fontSize: number,
  paddingBlock = 5,
) {
  const lineHeight = Math.round((fontSize * 1.4) / 2) * 2;
  await expect(control).toHaveCSS('font-size', `${fontSize}px`);
  await expect(control).toHaveCSS('padding-top', `${paddingBlock}px`);
  await expect(control).toHaveCSS('padding-bottom', `${paddingBlock}px`);
  await expect(control).toHaveCSS('line-height', `${lineHeight}px`);
  expect((await control.boundingBox())!.height).toBe(
    lineHeight + paddingBlock * 2 + 2,
  );
}

async function expectTextFits(control: Locator) {
  const fits = await control.evaluate(
    (element) => element.scrollHeight <= element.clientHeight,
  );
  expect(fits).toBe(true);
}

test('default controls request 20px lines with 5px padding and allow native font metrics', async ({
  page,
  browserName,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-controls--layout&viewMode=story',
  );
  const row = page.getByTestId('control-layout-row');
  if (browserName === 'webkit') {
    await refreshSelectMetrics(page, row.locator('select'));
  }
  const controls = row.locator('button, select');
  await expect(controls).toHaveCount(2);
  const bottoms = [];
  for (const control of await controls.all()) {
    const bounds = (await control.boundingBox())!;
    await expectControlMetrics(control, 14);
    bottoms.push(bounds.y + bounds.height);
  }
  expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThanOrEqual(1);
  await expect(
    page.getByText(
      '16px body text, 14px controls, 20px lines and 5px control padding.',
    ),
  ).toHaveCSS('line-height', '20px');
});

test('scoped padding and line-height overrides retain larger controls locally', async ({
  page,
  browserName,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-controls--layout&viewMode=story',
  );
  if (browserName === 'webkit') {
    await refreshSelectMetrics(
      page,
      page.getByTestId('control-layout-scoped').locator('select'),
    );
  }
  const scoped = page
    .getByTestId('control-layout-scoped')
    .locator('button, select');
  for (const control of await scoped.all()) {
    expect((await control.boundingBox())!.height).toBe(48);
  }
  await expect(page.getByTestId('control-layout-scoped-button')).toHaveCSS(
    'line-height',
    '24px',
  );
  await expect(
    page.getByRole('combobox', { name: 'Larger scoped select', exact: true }),
  ).toHaveCSS('line-height', '24px');
  expect(
    (await page.getByTestId('control-layout-button').boundingBox())!.height,
  ).toBe(32);
});

test(
  'body and control typography can be overridden independently',
  { tag: '@chromium-only' },
  async ({ page }) => {
    await page.goto(
      '/iframe.html?id=wui-contract-controls--layout&viewMode=story',
    );
    const bodyText = page.getByTestId('text-default');
    await page.locator('main').evaluate((element) => {
      element.style.setProperty('--wui-font-size', '1.5rem');
    });
    await expect(bodyText).toHaveCSS('font-size', '24px');
    await expect(bodyText).toHaveCSS('line-height', '30px');
    const row = page.getByTestId('control-layout-row');
    const controls = row.locator('button, select');
    for (const control of await controls.all()) {
      await expect(control).toHaveCSS('font-size', '14px');
      await expect(control).toHaveCSS('line-height', '20px');
    }
    await row.evaluate((element) => {
      element.style.setProperty('--wui-font-size-control', '1.75rem');
    });
    for (const control of await controls.all()) {
      await expect(control).toHaveCSS('font-size', '28px');
      await expect(control).toHaveCSS('line-height', '40px');
    }
    await expect(bodyText).toHaveCSS('font-size', '24px');
    await expect(page.getByTestId('counter')).toHaveCSS('font-size', '14px');
  },
);

test('controls grow with the root font size while retaining 5px padding', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-controls--layout&viewMode=story',
  );
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  for (const control of await page
    .getByTestId('control-layout-row')
    .locator('button, select')
    .all()) {
    await expectControlMetrics(control, 28);
    await expectTextFits(control);
  }
  const wrapped = page.getByTestId('control-layout-wrapped');
  expect((await wrapped.boundingBox())!.height).toBeGreaterThan(32);
  await expectTextFits(wrapped);
});

test('small controls render at 24px total height across Button, Input, and Select and scale with root font size', async ({
  page,
  browserName,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-controls--layout&viewMode=story',
  );
  const row = page.getByTestId('control-layout-small-row');
  const smallSelect = page.getByTestId('control-layout-small-select');
  if (browserName === 'webkit') {
    await refreshSelectMetrics(page, smallSelect);
  }

  const smallInputControl = row.locator('.wui-input__control');
  const smallInputField = page.getByTestId('control-layout-small-input');
  await expect(smallInputField).toHaveCSS('font-size', '12px');
  await expect(smallInputField).toHaveCSS('line-height', '16px');
  await expect(smallInputField).toHaveCSS('padding-top', '3px');
  await expect(smallInputField).toHaveCSS('padding-bottom', '3px');
  await expect(smallInputControl).toHaveCSS('border-radius', '6px');
  expect((await smallInputControl.boundingBox())!.height).toBe(24);

  await expectControlMetrics(smallSelect, 12, 3);
  await expect(smallSelect).toHaveCSS('border-radius', '6px');

  for (const testId of [
    'control-layout-small-primary',
    'control-layout-small-default',
    'control-layout-small-outlined',
    'control-layout-small-subtle',
    'control-layout-small-disabled',
  ]) {
    const button = page.getByTestId(testId);
    await expectControlMetrics(button, 12, 3);
    await expect(button).toHaveCSS('border-radius', '6px');
  }

  const rtlRow = page.getByTestId('control-layout-small-rtl');
  const rtlControls = [
    rtlRow.locator('button.wui-button:not(.wui-input__action)'),
    rtlRow.locator('.wui-input__control'),
    rtlRow.locator('select'),
  ];
  for (const control of rtlControls) {
    expect((await control.boundingBox())!.height).toBe(24);
  }

  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await expectControlMetrics(smallSelect, 24, 3);
  await expectTextFits(smallSelect);
  await expectControlMetrics(
    page.getByTestId('control-layout-small-default'),
    24,
    3,
  );
  await expectTextFits(page.getByTestId('control-layout-small-default'));
  expect((await smallInputControl.boundingBox())!.height).toBe(42);
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(42);
});
