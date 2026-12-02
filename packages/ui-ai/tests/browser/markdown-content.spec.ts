import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('renders markdown blocks, safe links, horizontal-scroll code blocks, and passes axe', async ({
  page,
}) => {
  await page.goto('/?markdown-content');
  const root = page.locator('.wui-markdown-content');
  await expect(root).toBeVisible();

  await expect(
    root.getByRole('heading', { level: 2, name: 'Summary' }),
  ).toBeVisible();
  await expect(root.locator('strong')).toHaveText('bold');
  await expect(root.locator('em')).toHaveText('italic');
  await expect(root.locator('del')).toHaveText('strikethrough');
  await expect(
    root.locator('code.wui-markdown-content__inline-code').first(),
  ).toHaveText('inlineCode()');

  // Nested unordered list and ordered list
  await expect(
    root.locator('ul.wui-markdown-content__list--unordered'),
  ).toHaveCount(2);
  await expect(
    root.locator('ol.wui-markdown-content__list--ordered > li'),
  ).toHaveCount(2);
  await expect(
    root.locator('blockquote.wui-markdown-content__blockquote'),
  ).toBeVisible();
  await expect(root.locator('hr.wui-markdown-content__hr')).toBeVisible();

  // Fenced code block with language header and horizontal scrolling
  await expect(root.locator('.wui-markdown-content__code-language')).toHaveText(
    'ts',
  );
  const pre = root.locator('pre.wui-markdown-content__pre');
  await expect(pre).toBeVisible();
  await expect(pre).toHaveAttribute('tabindex', '0');

  // Safe links only
  const docsLink = root.getByRole('link', { name: 'Warmsea Docs' });
  await expect(docsLink).toHaveAttribute('href', 'https://example.com/docs');
  await expect(docsLink).toHaveAttribute('target', '_blank');
  await expect(docsLink).toHaveAttribute('rel', 'noopener noreferrer');

  const mailLink = root.getByRole('link', { name: 'Contact' });
  await expect(mailLink).toHaveAttribute('href', 'mailto:team@example.com');
  await expect(mailLink).toHaveAttribute('rel', 'noopener noreferrer');

  // Strict XSS safety: raw HTML tags and unsafe URL schemes stay inert
  await expect(root.locator('script')).toHaveCount(0);
  await expect(root.locator('img')).toHaveCount(0);
  await expect(root.locator('a')).toHaveCount(2);
  const xssTriggered = await page.evaluate(
    () => (window as { __xssTriggered?: boolean }).__xssTriggered === true,
  );
  expect(xssTriggered).toBe(false);
  await expect(root).toContainText(
    '<script>window.__xssTriggered = true;</script>',
  );
  await expect(root).toContainText('Blocked JS');
  await expect(root).toContainText('Blocked Data');

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});

test('updates partial streaming markdown gracefully without errors', async ({
  page,
}) => {
  await page.goto('/?markdown-content&streaming');
  const root = page.locator('.wui-markdown-content');
  await expect(root).toContainText('Streaming **partial');

  const button = page.getByRole('button', { name: 'Advance stream' });
  await button.click();
  await expect(root.locator('strong')).toHaveText('partial');
  await expect(root).toContainText('`unclosed');

  await button.click();
  await expect(
    root.locator('code.wui-markdown-content__inline-code'),
  ).toHaveText('code');
  await expect(root.locator('code.wui-markdown-content__code')).toHaveText(
    'const step = 1;',
  );

  await button.click();
  await expect(root.locator('code.wui-markdown-content__code')).toHaveText(
    'const step = 1;\nconsole.log(step);',
  );
});

test('preserves RTL direction and scrolls long code blocks internally on narrow viewports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/?markdown-content&rtl');
  const root = page.locator('.wui-markdown-content');
  await expect(root).toBeVisible();

  const metrics = await root.evaluate((el) => {
    const pre = el.querySelector('pre.wui-markdown-content__pre')!;
    return {
      direction: getComputedStyle(el).direction,
      pageOverflowX: document.documentElement.scrollWidth - window.innerWidth,
      preScrollable: pre.scrollWidth > pre.clientWidth,
    };
  });

  expect(metrics.direction).toBe('rtl');
  expect(metrics.pageOverflowX).toBeLessThanOrEqual(0);
  expect(metrics.preScrollable).toBe(true);
});
