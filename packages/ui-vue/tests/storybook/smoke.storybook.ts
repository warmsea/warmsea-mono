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
