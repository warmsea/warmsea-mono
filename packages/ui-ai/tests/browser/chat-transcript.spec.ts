import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('ChatTranscript', () => {
  test(
    'auto-scrolls on new messages, pauses on scroll up, and jumps back to latest',
    { tag: '@cross-browser' },
    async ({ page }) => {
      await page.goto('/?transcript');

      const viewport = page.getByRole('log', { name: 'Conversation' });
      await expect(viewport).toBeVisible();
      await expect(viewport).toHaveAttribute('aria-live', 'polite');
      await expect(viewport).toHaveAttribute('aria-relevant', 'additions');

      // Starts scrolled to the bottom on mount
      await expect
        .poll(async () =>
          viewport.evaluate(
            (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
          ),
        )
        .toBeLessThanOrEqual(2);
      await expect(
        page.getByRole('button', { name: 'Jump to latest' }),
      ).toHaveCount(0);

      // Appending while at the bottom keeps viewport pinned to bottom
      await page.getByRole('button', { name: 'Append message' }).click();
      await expect(page.getByTestId('turn-19')).toBeVisible();
      await expect
        .poll(async () =>
          viewport.evaluate(
            (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
          ),
        )
        .toBeLessThanOrEqual(2);
      await expect(
        page.getByRole('button', { name: 'Jump to latest' }),
      ).toHaveCount(0);

      // User scrolls up to read earlier messages
      await viewport.evaluate((el) => {
        el.scrollTop = 0;
      });
      const jumpSurface = page.locator('.wui-chat-transcript__jump-surface');
      const jumpButton = jumpSurface.getByRole('button', {
        name: 'Jump to latest',
      });
      await expect(jumpButton).toBeVisible();
      await expect(jumpButton).toHaveClass(/wui-button--small/);
      await expect(jumpSurface).not.toHaveCSS('box-shadow', 'none');
      await expect(jumpButton).toHaveCSS('box-shadow', 'none');

      // Appending while scrolled up does NOT pull the user back to bottom
      await page.getByRole('button', { name: 'Append message' }).click();
      await expect(page.getByTestId('turn-20')).toBeAttached();
      expect(await viewport.evaluate((el) => el.scrollTop)).toBeLessThan(100);
      await expect(jumpButton).toBeVisible();

      // Clicking Jump to latest scrolls to bottom, hides button, and resumes following
      await jumpButton.click();
      await expect(jumpButton).toHaveCount(0);
      await expect
        .poll(async () =>
          viewport.evaluate(
            (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
          ),
        )
        .toBeLessThanOrEqual(2);

      await page.getByRole('button', { name: 'Append message' }).click();
      await expect(page.getByTestId('turn-21')).toBeVisible();
      await expect
        .poll(async () =>
          viewport.evaluate(
            (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
          ),
        )
        .toBeLessThanOrEqual(2);

      // Exposed scrollToBottom() works when scrolled away
      await viewport.evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(jumpButton).toBeVisible();
      await page.getByRole('button', { name: 'Scroll to bottom' }).click();
      await expect(jumpButton).toHaveCount(0);
      await expect
        .poll(async () =>
          viewport.evaluate(
            (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
          ),
        )
        .toBeLessThanOrEqual(2);
    },
  );

  test('renders empty state and respects custom reading-column width', async ({
    page,
  }) => {
    await page.goto('/?transcript&empty&maxWidth=30rem');
    await expect(page.getByTestId('empty-state')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Jump to latest' }),
    ).toHaveCount(0);

    await page.getByRole('button', { name: 'Toggle empty' }).click();
    const content = page.locator('.wui-chat-transcript__content');
    await expect(content).toBeVisible();
    const width = await content.evaluate(
      (el) => el.getBoundingClientRect().width,
    );
    expect(width).toBeLessThanOrEqual(481);
  });

  test('supports RTL layout and passes axe accessibility checks', async ({
    page,
  }) => {
    await page.goto('/?transcript&rtl');
    const viewport = page.getByRole('log', { name: 'Conversation' });
    await expect(viewport).toBeVisible();
    await viewport.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(
      page.getByRole('button', { name: 'Jump to latest' }),
    ).toBeVisible();

    const overflow = await viewport.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('toggles streaming live-region attributes and keeps pinned during rapid burst appends', async ({
    page,
  }) => {
    await page.goto('/?transcript&streaming');
    const viewport = page.getByRole('log', { name: 'Conversation' });
    await expect(viewport).toHaveAttribute('aria-live', 'off');
    await expect(viewport).toHaveAttribute('aria-busy', 'true');
    await expect(viewport).toHaveAttribute('aria-relevant', 'additions');

    await page.getByRole('button', { name: 'Append burst' }).click();
    await expect(page.getByTestId('turn-23')).toBeVisible();
    await expect
      .poll(async () =>
        viewport.evaluate(
          (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
        ),
      )
      .toBeLessThanOrEqual(2);

    await page.getByRole('button', { name: 'Toggle streaming' }).click();
    await expect(viewport).toHaveAttribute('aria-live', 'polite');
    await expect(viewport).not.toHaveAttribute('aria-busy');

    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
});
