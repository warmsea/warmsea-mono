import { expect, test } from '@playwright/test';

interface StorybookIndexEntry {
  id: string;
  title: string;
  name: string;
  type: 'story' | 'docs';
}

interface StorybookIndex {
  entries: Record<string, StorybookIndexEntry>;
}

test('every Storybook entry renders without console, Vue, page, or Storybook errors', async ({
  page,
  request,
}) => {
  const response = await request.get('/index.json');
  expect(response.ok()).toBe(true);
  const index = (await response.json()) as StorybookIndex;
  const entries = Object.values(index.entries);
  expect(entries.length).toBeGreaterThan(0);

  const failures: string[] = [];

  for (const entry of entries) {
    const errors: string[] = [];
    const onConsole = (message: { type: () => string; text: () => string }) => {
      const type = message.type();
      const text = message.text();
      if (type === 'error') {
        errors.push(`console.error: ${text}`);
      } else if (type === 'warning' && text.includes('[Vue warn]')) {
        errors.push(`vue-warning: ${text}`);
      }
    };
    const onPageError = (error: Error) => {
      errors.push(`pageerror: ${error.message}`);
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);

    try {
      const url = `/iframe.html?id=${encodeURIComponent(entry.id)}&viewMode=${encodeURIComponent(entry.type)}`;
      await page.goto(url, { waitUntil: 'load' });

      const rootSelector =
        entry.type === 'docs' ? '#storybook-docs' : '#storybook-root';

      await page.waitForFunction(
        (selector) => {
          const body = document.body;
          if (body.classList.contains('sb-show-errordisplay')) return true;
          const root = document.querySelector(selector);
          if (!root) return false;
          return (
            root.children.length > 0 &&
            (root.textContent?.trim().length ?? 0) > 0
          );
        },
        rootSelector,
        { timeout: 10_000 },
      );

      const errorBanner = await page.evaluate(() => {
        if (!document.body.classList.contains('sb-show-errordisplay')) {
          return null;
        }
        const message =
          document.querySelector('#error-message')?.textContent?.trim() ?? '';
        const stack =
          document.querySelector('#error-stack')?.textContent?.trim() ?? '';
        return (
          [message, stack].filter(Boolean).join('\n') ||
          'Storybook error display visible'
        );
      });

      if (errorBanner) {
        errors.push(`storybook-error: ${errorBanner}`);
      }

      const hasContent = await page.evaluate((selector) => {
        const root = document.querySelector(selector);
        return Boolean(
          root &&
          root.children.length > 0 &&
          (root.textContent?.trim().length ?? 0) > 0,
        );
      }, rootSelector);

      if (!hasContent) {
        errors.push(`empty-render: ${rootSelector} had no rendered content`);
      }
    } catch (error) {
      errors.push(
        `navigation-or-render-error: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
    }

    if (errors.length > 0) {
      failures.push(
        `${entry.id} (${entry.title} / ${entry.name}):\n  - ${errors.join('\n  - ')}`,
      );
    }
  }

  expect(failures, `Storybook smoke failures:\n${failures.join('\n')}`).toEqual(
    [],
  );
});

const expectedComponents = [
  'AgentTurn',
  'ApprovalCard',
  'ChatComposer',
  'ChatInput',
  'ChatTranscript',
  'MarkdownContent',
  'ModelPicker',
  'ModePicker',
  'ReasoningBlock',
  'ToolActivity',
  'UserMessage',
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
