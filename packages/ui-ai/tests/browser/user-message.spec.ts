import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/?user-message');
});

test('aligns compact bubbles to the right in LTR and to the left in RTL and passes axe', async ({
  page,
}) => {
  const ltrArticle = page.getByTestId('short-message');
  const ltrBubble = ltrArticle.locator('.wui-user-message__bubble');
  const ltrArticleBox = (await ltrArticle.boundingBox())!;
  const ltrBubbleBox = (await ltrBubble.boundingBox())!;

  expect(ltrBubbleBox.width).toBeLessThan(ltrArticleBox.width * 0.5);
  expect(
    Math.abs(
      ltrBubbleBox.x +
        ltrBubbleBox.width -
        (ltrArticleBox.x + ltrArticleBox.width),
    ),
  ).toBeLessThanOrEqual(2);

  const rtlArticle = page.getByTestId('rtl-message');
  const rtlBubble = rtlArticle.locator('.wui-user-message__bubble');
  const rtlArticleBox = (await rtlArticle.boundingBox())!;
  const rtlBubbleBox = (await rtlBubble.boundingBox())!;

  expect(rtlBubbleBox.width).toBeLessThan(rtlArticleBox.width * 0.85 + 2);
  expect(Math.abs(rtlBubbleBox.x - rtlArticleBox.x)).toBeLessThanOrEqual(2);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('wraps long unbroken URLs cleanly without horizontal overflow, including on narrow viewports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const article = page.getByTestId('long-url-message');
  const bubble = article.locator('.wui-user-message__bubble');

  const metrics = await bubble.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    rectRight: el.getBoundingClientRect().right,
    viewportWidth: window.innerWidth,
  }));

  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  expect(metrics.rectRight).toBeLessThanOrEqual(metrics.viewportWidth + 1);

  const docOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth + 1,
  );
  expect(docOverflow).toBe(true);
});

test('renders attachments above and footer below the bubble with interactive consumer controls', async ({
  page,
}) => {
  const article = page.getByTestId('slotted-message');
  await expect(article).toHaveAttribute(
    'aria-label',
    'Message with attachments',
  );

  const attachmentsBox = (await article
    .locator('.wui-user-message__attachments')
    .boundingBox())!;
  const bubbleBox = (await article
    .locator('.wui-user-message__bubble')
    .boundingBox())!;
  const footerBox = (await article
    .locator('.wui-user-message__footer')
    .boundingBox())!;

  expect(attachmentsBox.y + attachmentsBox.height).toBeLessThanOrEqual(
    bubbleBox.y + 1,
  );
  expect(bubbleBox.y + bubbleBox.height).toBeLessThanOrEqual(footerBox.y + 1);

  const copyButton = article.getByRole('button', { name: 'Copy' });
  await copyButton.click();
  await expect(article.getByRole('button', { name: 'Copied' })).toBeVisible();

  const emptySlots = page.getByTestId('empty-slots-message');
  await expect(
    emptySlots.locator('.wui-user-message__attachments'),
  ).toHaveCount(0);
  await expect(emptySlots.locator('.wui-user-message__footer')).toHaveCount(0);
});

test('inherits nested token overrides on the bubble surface', async ({
  page,
}) => {
  const shortBubble = page
    .getByTestId('short-message')
    .locator('.wui-user-message__bubble');
  const defaultBg = await shortBubble.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  const themedBg = await page
    .getByTestId('themed-message')
    .locator('.wui-user-message__bubble')
    .evaluate((el) => getComputedStyle(el).backgroundColor);

  expect(themedBg).not.toBe(defaultBg);

  const resolvedRadius = await shortBubble.evaluate((el) => {
    const previous = el.style.getPropertyValue('--wui-radius-control');
    el.style.setProperty('--wui-radius-control', '10px');
    const radius = getComputedStyle(el).borderTopLeftRadius;
    if (previous) {
      el.style.setProperty('--wui-radius-control', previous);
    } else {
      el.style.removeProperty('--wui-radius-control');
    }
    return radius;
  });
  expect(resolvedRadius).toBe('10px');
});
