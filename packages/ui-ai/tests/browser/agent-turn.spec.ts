import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('renders full-width borderless unboxed layout with chronological blocks and passes axe', async ({
  page,
}) => {
  await page.goto('/?agent-turn');
  const article = page.getByRole('article', { name: 'Assistant response' });
  await expect(article).toBeVisible();
  await expect(article).not.toHaveAttribute('aria-busy');
  await expect(article).not.toHaveAttribute('data-streaming');

  const styles = await article.evaluate((el) => {
    const computed = getComputedStyle(el);
    const parent = el.parentElement!;
    const parentStyle = getComputedStyle(parent);
    const parentContentWidth =
      parent.getBoundingClientRect().width -
      parseFloat(parentStyle.paddingLeft) -
      parseFloat(parentStyle.paddingRight);
    const width = el.getBoundingClientRect().width;
    return {
      borderTopWidth: computed.borderTopWidth,
      borderRightWidth: computed.borderRightWidth,
      borderBottomWidth: computed.borderBottomWidth,
      borderLeftWidth: computed.borderLeftWidth,
      borderRadius: computed.borderRadius,
      backgroundColor: computed.backgroundColor,
      width,
      parentContentWidth,
    };
  });

  expect(styles.borderTopWidth).toBe('0px');
  expect(styles.borderRightWidth).toBe('0px');
  expect(styles.borderBottomWidth).toBe('0px');
  expect(styles.borderLeftWidth).toBe('0px');
  expect(styles.borderRadius).toBe('0px');
  expect(styles.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(
    Math.abs(styles.width - styles.parentContentWidth),
  ).toBeLessThanOrEqual(1);

  const blocks = article.locator('.wui-agent-turn__body > [data-block]');
  await expect(blocks).toHaveCount(3);
  const order = await blocks.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-block')),
  );
  expect(order).toEqual(['reasoning', 'tool', 'prose']);

  const firstBottom = await blocks
    .nth(0)
    .evaluate((el) => el.getBoundingClientRect().bottom);
  const secondTop = await blocks
    .nth(1)
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(secondTop).toBeGreaterThan(firstBottom);

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});

test('toggles streaming aria-busy and state attributes cleanly', async ({
  page,
}) => {
  await page.goto('/?agent-turn&streaming');
  const article = page.getByRole('article', { name: 'Assistant response' });
  await expect(article).toHaveAttribute('aria-busy', 'true');
  await expect(article).toHaveAttribute('data-streaming', 'true');
  await expect(article).toHaveClass(/wui-agent-turn--streaming/);

  await page.getByRole('button', { name: 'Toggle streaming' }).click();
  await expect(article).not.toHaveAttribute('aria-busy');
  await expect(article).not.toHaveAttribute('data-streaming');
  await expect(article).not.toHaveClass(/wui-agent-turn--streaming/);
});

test('preserves RTL direction and avoids horizontal overflow on narrow viewports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/?agent-turn&rtl');
  const article = page.getByRole('article', { name: 'Assistant response' });
  await expect(article).toBeVisible();
  const metrics = await article.evaluate((el) => ({
    direction: getComputedStyle(el).direction,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
  }));
  expect(metrics.direction).toBe('rtl');
  expect(metrics.overflowX).toBeLessThanOrEqual(0);
});
