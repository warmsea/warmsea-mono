import { expect, test } from '@playwright/test';

interface IndexEntry {
  id: string;
  title: string;
  tags?: string[];
}

test('built Storybook boots, renders Docs and Playground cleanly, and keeps contract fixtures private', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console.error: ${message.text()}`);
    }
  });

  const response = await page.request.get('/index.json');
  expect(response.ok()).toBe(true);
  const index = (await response.json()) as {
    entries: Record<string, IndexEntry>;
  };
  const entries = Object.values(index.entries);
  expect(entries.some((entry) => entry.id === 'warmsea-button--docs')).toBe(
    true,
  );
  expect(
    entries.some((entry) => entry.id === 'warmsea-button--playground'),
  ).toBe(true);

  const contractEntries = entries.filter((entry) =>
    entry.id.startsWith('wui-contract-'),
  );
  expect(contractEntries.length).toBeGreaterThan(0);
  for (const entry of contractEntries) {
    const tags = entry.tags ?? [];
    expect(tags).not.toContain('dev');
    expect(tags).not.toContain('autodocs');
  }

  await page.goto('/?path=/docs/warmsea-button--docs');
  await expect(
    page.getByRole('button', { name: 'Button', exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-item-id^="wui-contract-"]')).toHaveCount(0);

  const preview = page.frameLocator('#storybook-preview-iframe');
  await expect(
    preview.getByRole('heading', { name: 'Button', level: 1 }),
  ).toBeVisible();

  await page.goto('/?path=/story/warmsea-button--playground');
  await expect(
    preview.getByRole('button', { name: 'Set sail', exact: true }),
  ).toBeVisible();

  expect(errors).toEqual([]);
});

const expectedComponents = [
  'AppBar',
  'Button',
  'Dialog',
  'Heading',
  'IconButton',
  'Input',
  'Menu',
  'Select',
  'Text',
  'Textarea',
  'Tooltip',
];

const expectedChildOrder = ['Docs', 'Demos', 'Playground'];

test('Storybook sidebar lists components alphabetically with Docs, Demos, Playground order', async ({
  page,
}) => {
  await page.goto('/', { waitUntil: 'load' });

  const tree = page.locator('#storybook-explorer-tree');
  await expect(tree).toBeVisible({ timeout: 15_000 });

  const componentNodes = tree.locator('[data-nodetype="component"]');
  await expect(componentNodes).toHaveCount(expectedComponents.length, {
    timeout: 15_000,
  });

  const componentNames = (await componentNodes.allInnerTexts()).map((text) =>
    text.trim(),
  );
  expect(componentNames).toEqual(expectedComponents);
  expect(componentNames).toEqual(
    [...componentNames].sort((a, b) => a.localeCompare(b)),
  );

  for (let i = 0; i < expectedComponents.length; i += 1) {
    const node = componentNodes.nth(i);
    const componentId = await node.getAttribute('data-item-id');
    expect(componentId).toBeTruthy();

    const toggle = node.locator('button').first();
    const isToggleSelf = (await toggle.count()) === 0;
    const trigger = isToggleSelf ? node : toggle;

    if ((await trigger.getAttribute('aria-expanded')) === 'false') {
      await trigger.click();
    }

    const childLinks = tree.locator(
      `[data-parent-id="${componentId}"][data-nodetype="document"] a[href*="?path="], [data-parent-id="${componentId}"][data-nodetype="story"] a[href*="?path="], a[data-parent-id="${componentId}"][data-nodetype="document"], a[data-parent-id="${componentId}"][data-nodetype="story"]`,
    );
    await expect(childLinks).toHaveCount(expectedChildOrder.length, {
      timeout: 5_000,
    });

    const childNames = (await childLinks.allInnerTexts()).map((text) =>
      text.trim(),
    );
    expect(childNames, `Child order for ${expectedComponents[i]}`).toEqual(
      expectedChildOrder,
    );
  }
});

test('Menu, Input, Select, and Textarea demos isolate state and allow editing', async ({
  page,
}) => {
  // Menu demos: each section keeps independent selection state
  await page.goto('/iframe.html?id=warmsea-menu--demos&viewMode=story');
  const main = page.locator('main.wui-story.wui-story-demos');
  await expect(main).toBeVisible();

  const triggersSection = main.locator('section').nth(0);
  const checkedSection = main.locator('section').nth(1);
  const submenuSection = main.locator('section').nth(2);

  await triggersSection
    .getByRole('button', { name: 'Subtle button', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await expect(triggersSection).toContainText('Selected: Rename');
  await expect(checkedSection).toContainText('Selected: None');
  await expect(submenuSection).toContainText('Selected: None');

  await checkedSection
    .getByRole('button', { name: 'Model: Sonnet', exact: true })
    .click();
  await page.getByRole('menuitemradio', { name: /Opus/ }).click();
  await expect(
    checkedSection.getByRole('button', { name: 'Model: Opus', exact: true }),
  ).toBeVisible();
  await expect(checkedSection).toContainText('Selected: Opus');
  await expect(submenuSection).toContainText('Selected: None');

  await submenuSection
    .getByRole('button', { name: 'Chat settings', exact: true })
    .click();
  const modelItem = page.getByRole('menuitem', { name: /Model/ });
  await expect(modelItem).toContainText('Sonnet');
  await page.keyboard.press('Escape');

  // Input demos: editable fields accept typing and RTL/Scoped do not share state
  await page.goto('/iframe.html?id=warmsea-input--demos&viewMode=story');
  const smallDest = page.getByRole('textbox', {
    name: 'Small destination',
    exact: true,
  });
  await smallDest.fill('Harbor');
  await expect(smallDest).toHaveValue('Harbor');

  const invalidDest = page.getByRole('textbox', {
    name: 'Invalid destination',
    exact: true,
  });
  await invalidDest.fill('Lagoon');
  await expect(invalidDest).toHaveValue('Lagoon');

  const rtlAccount = page.getByRole('textbox', {
    name: 'RTL account',
    exact: true,
  });
  const scopedAccount = page.getByRole('textbox', {
    name: 'Scoped account',
    exact: true,
  });
  await rtlAccount.fill('harbor-rtl');
  await expect(rtlAccount).toHaveValue('harbor-rtl');
  await expect(scopedAccount).toHaveValue('warmsea');

  // Select demos: Fixed choice and Small choice keep independent selection and applied state
  await page.goto('/iframe.html?id=warmsea-select--demos&viewMode=story');
  const fixedSelect = page.getByLabel('Fixed choice', { exact: true });
  const smallSelect = page.getByLabel('Small choice', { exact: true });
  await fixedSelect.selectOption('coast');
  await expect(fixedSelect).toHaveValue('coast');
  await expect(smallSelect).toHaveValue('ocean');
  await page.getByRole('button', { name: 'Apply choice', exact: true }).click();
  await expect(page.getByLabel('Applied fixed choice')).toHaveText('coast');
  await expect(page.getByLabel('Applied small choice')).toHaveText(
    'Not applied',
  );

  // Textarea demos: editable fields accept typing and Destination/Embedded notes are isolated
  await page.goto('/iframe.html?id=warmsea-textarea--demos&viewMode=story');
  const destNotes = page.getByRole('textbox', {
    name: 'Destination notes',
    exact: true,
  });
  const embeddedNotes = page.getByRole('textbox', {
    name: 'Embedded notes',
    exact: true,
  });
  await destNotes.fill('Updated coast');
  await expect(destNotes).toHaveValue('Updated coast');
  await expect(embeddedNotes).toHaveValue('A quiet coast');

  const requiredNotes = page.getByRole('textbox', {
    name: 'Required notes',
    exact: true,
  });
  await requiredNotes.fill('Needed note');
  await expect(requiredNotes).toHaveValue('Needed note');

  const embeddedInvalidNotes = page.getByRole('textbox', {
    name: 'Embedded invalid notes',
    exact: true,
  });
  await embeddedInvalidNotes.fill('Invalid draft');
  await expect(embeddedInvalidNotes).toHaveValue('Invalid draft');
});
