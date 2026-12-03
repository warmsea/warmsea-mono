import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('native multiline editing, required form submission, association, and parent-owned reset', async ({
  page,
  browserName,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-textarea--forms&viewMode=story',
  );
  if (browserName === 'chromium') {
    expect(
      (await new AxeBuilder({ page }).include('#textarea-examples').analyze())
        .violations,
    ).toEqual([]);
  }

  const notes = page.getByRole('textbox', {
    name: 'Textarea notes',
    exact: true,
  });
  await page
    .getByRole('button', { name: 'Submit textarea', exact: true })
    .click();
  await expect(page.getByTestId('textarea-submitted')).toHaveText(
    'Not submitted',
  );
  await expect(notes).toBeFocused();

  await notes.fill('Line one\nLine two');
  await page
    .getByRole('button', { name: 'Submit textarea', exact: true })
    .click();
  await expect(page.getByTestId('textarea-submitted')).toHaveText(
    'Line one\nLine two',
  );

  await page
    .getByRole('textbox', { name: 'Associated textarea', exact: true })
    .fill('Harbor');
  const data = await page
    .locator('#textarea-form')
    .evaluate((form) =>
      Object.fromEntries(new FormData(form as HTMLFormElement)),
    );
  expect(data).toMatchObject({
    textareaNotes: 'Line one\nLine two',
    associatedTextarea: 'Harbor',
  });

  await page
    .getByRole('button', { name: 'Reset textarea', exact: true })
    .click();
  await expect(notes).toHaveValue('');
});

test('IME composition preserves intermediate text and commits once on compositionend', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-textarea--forms&viewMode=story',
  );
  const notes = page.getByRole('textbox', {
    name: 'Textarea notes',
    exact: true,
  });
  const updates = page.getByTestId('textarea-updates');

  await notes.focus();
  await notes.evaluate((element) => {
    const input = element as HTMLTextAreaElement;
    input.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }));
    input.value = 'にほ';
    input.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        isComposing: true,
        data: 'にほ',
      }),
    );
  });

  await expect(notes).toHaveValue('にほ');
  await expect(updates).toHaveText('0');

  await notes.evaluate((element) => {
    const input = element as HTMLTextAreaElement;
    input.value = '日本';
    input.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, data: '日本' }),
    );
    input.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        isComposing: false,
        data: '日本',
      }),
    );
  });

  await expect(notes).toHaveValue('日本');
  await expect(updates).toHaveText('1');
});

test('readonly textarea rejects edits including synthetic input', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-textarea--forms&viewMode=story',
  );
  const readonlyField = page.getByRole('textbox', {
    name: 'Textarea readonly',
    exact: true,
  });
  await expect(readonlyField).toHaveAttribute('readonly', '');
  await expect(readonlyField).toHaveValue('Stored coast notes');

  await readonlyField.evaluate((element) => {
    const input = element as HTMLTextAreaElement;
    input.value = 'Mutated';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(readonlyField).toHaveValue('Stored coast notes');
});

test('disabled fieldset disables textarea and rejects synthetic edits until re-enabled', async ({
  page,
}) => {
  await page.goto(
    '/iframe.html?id=wui-contract-textarea--forms&viewMode=story',
  );
  const fieldset = page.getByRole('group', {
    name: 'Textarea fieldset',
    exact: true,
  });
  const field = fieldset.getByRole('textbox', {
    name: 'Fieldset notes',
    exact: true,
  });

  await page.getByRole('button', { name: 'Toggle textarea fieldset' }).click();
  await expect(field).toBeDisabled();

  await field.evaluate((element) => {
    const input = element as HTMLTextAreaElement;
    input.value = 'Ignored edit';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(field).toHaveValue('Sea breeze');

  await page.getByRole('button', { name: 'Toggle textarea fieldset' }).click();
  await expect(field).toBeEnabled();
  await field.fill('Updated breeze');
  await expect(field).toHaveValue('Updated breeze');
});

test(
  'autoResize grows and shrinks with multiline content and embedded invalid stays borderless',
  { tag: '@chromium-only' },
  async ({ page }) => {
    await page.goto(
      '/iframe.html?id=wui-contract-textarea--forms&viewMode=story',
    );
    const autoField = page.getByRole('textbox', {
      name: 'Auto-resize textarea',
      exact: true,
    });
    const initialHeight = (await autoField.boundingBox())!.height;
    await autoField.fill('Line 1\nLine 2\nLine 3\nLine 4\nLine 5');
    await expect
      .poll(async () => (await autoField.boundingBox())!.height)
      .toBeGreaterThan(initialHeight);
    const grownHeight = (await autoField.boundingBox())!.height;

    await autoField.fill('');
    await expect
      .poll(async () => (await autoField.boundingBox())!.height)
      .toBeLessThan(grownHeight);

    const embeddedInvalid = page.getByRole('textbox', {
      name: 'Embedded invalid textarea',
      exact: true,
    });
    await expect(embeddedInvalid).toHaveAttribute('aria-invalid', 'true');
    await expect(embeddedInvalid).toHaveAccessibleDescription(
      'Outer surface owns the error border.',
    );
    await expect(embeddedInvalid).toHaveCSS(
      'border-top-color',
      'rgba(0, 0, 0, 0)',
    );
    await expect(embeddedInvalid).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
    await embeddedInvalid.hover();
    await embeddedInvalid.focus();
    await expect(embeddedInvalid).toHaveCSS(
      'border-top-color',
      'rgba(0, 0, 0, 0)',
    );
    await expect(embeddedInvalid).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );

    await page.emulateMedia({ forcedColors: 'active' });
    await expect(embeddedInvalid).not.toHaveCSS(
      'border-top-color',
      'rgba(0, 0, 0, 0)',
    );
  },
);
