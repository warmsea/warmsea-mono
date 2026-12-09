import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type {
  AgentProvider,
  AgentSession,
  ProviderCapabilities,
  SessionConfigOption,
  TurnEvent,
} from '@warmsea/octo-agent-sdk';
import {
  agentAdapterPlugin,
  agentProviderSlot,
} from '@warmsea/octo-agent-sdk/plugin';
import { createReefServer } from '@warmsea/reef-server';
import { resolveWebDistDir } from '@warmsea/reef-web/host';
import { definePlugin } from '@warmsea/reef';
import { chatServerPlugin } from '../dist/server.js';

function makeMockProvider(): AgentProvider {
  const capabilities: ProviderCapabilities = {
    tools: true,
    approvals: true,
    resume: true,
    fork: 'none',
  };

  return {
    async describe() {
      return capabilities;
    },
    async open() {
      let approvalResolver: ((choice: string) => void) | undefined;
      let cancelFlag = false;
      let configOptions: SessionConfigOption[] = [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'gpt-5',
          options: [
            { value: 'gpt-5', label: 'GPT-5' },
            { value: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
          ],
        },
      ];

      const session: AgentSession = {
        binding: { branch: 'main', tip: '', resumeToken: 'e2e-tok' },
        capabilities,
        getConfigOptions() {
          return configOptions.map((opt) => ({
            ...opt,
            options: opt.options.map((choice) => ({ ...choice })),
          }));
        },
        async setConfigOption({ optionId, value }) {
          configOptions = configOptions.map((opt) =>
            opt.id === optionId ? { ...opt, currentValue: value } : opt,
          );
          return this.getConfigOptions!();
        },
        async *prompt({ turnId, input }): AsyncIterable<TurnEvent> {
          cancelFlag = false;
          if (input.includes('APPROVE')) {
            yield {
              type: 'approval.requested',
              requestId: `req-${turnId}`,
              action: 'Execute migration script',
              choices: ['allow_once', 'reject_once'],
            };
            const choice = await new Promise<string>((resolveChoice) => {
              approvalResolver = resolveChoice;
            });
            yield { type: 'text.delta', text: `Approved with: ${choice}` };
            yield { type: 'completed', resumeToken: 'e2e-tok' };
            return;
          }

          if (input.includes('SLOW')) {
            yield { type: 'text.delta', text: 'Working...' };
            for (let i = 0; i < 60; i++) {
              if (cancelFlag) {
                yield { type: 'cancelled' };
                return;
              }
              await new Promise((r) => setTimeout(r, 50));
            }
            yield { type: 'completed', resumeToken: 'e2e-tok' };
            return;
          }

          yield { type: 'text.delta', text: 'Hello ' };
          await new Promise((r) => setTimeout(r, 20));
          yield { type: 'text.delta', text: `from Octo: ${input}` };
          yield { type: 'completed', resumeToken: 'e2e-tok' };
        },
        async cancel() {
          cancelFlag = true;
        },
        async decide({ choice }) {
          approvalResolver?.(choice);
          approvalResolver = undefined;
        },
        async close() {},
      };

      return session;
    },
  };
}

function makeMockProviderPlugin() {
  const provider = makeMockProvider();
  return definePlugin({
    id: 'mock-provider',
    contributesTo: [agentProviderSlot],
    activate(ctx) {
      ctx.inject(agentProviderSlot, {
        id: 'mock',
        label: 'Mock E2E',
        provider,
      });
    },
  });
}

test('boots real ReefServer + chatServerPlugin with zero-provider UX, mock streaming, and live unload', async ({
  page,
}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'octo-chat-e2e-'));
  const core = await createReefServer({
    port: 0,
    dataDir,
    webDir: resolveWebDistDir(),
    plugins: [agentAdapterPlugin, chatServerPlugin],
  });

  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    // 1. Zero-provider UX on initial boot
    await page.goto(core.url);
    await expect(page.getByTestId('octo-chat-icon')).toBeVisible();
    await expect(page.getByTestId('octo-chat-view')).toBeVisible();
    await expect(page.locator('link[data-reef-plugin="chat"]')).toHaveCount(1);

    const noProviderNotice = page.getByTestId('octo-chat-no-provider');
    await expect(noProviderNotice).toBeVisible();
    await expect(noProviderNotice).toContainText('No agent providers loaded');
    await expect(
      page.getByRole('button', { name: 'New', exact: true }),
    ).toBeDisabled();

    // Open Plugin Settings directly from the zero-provider empty state
    const openPluginSettingsBtn = page.getByTestId(
      'octo-chat-open-plugin-settings',
    );
    await expect(openPluginSettingsBtn).toBeVisible();
    await openPluginSettingsBtn.click();
    await expect(page.getByTestId('plugins-settings')).toBeVisible();

    // Return to Chat view
    await page.getByTestId('octo-chat-icon').click();
    await expect(page.getByTestId('octo-chat-view')).toBeVisible();
    await expect(noProviderNotice).toBeVisible();

    // 2. Hot-load mock provider plugin -> updates live without page reload
    await core.load(makeMockProviderPlugin());

    await expect(page.getByTestId('octo-chat-view')).toBeVisible();
    await expect(page.getByTestId('octo-chat-no-provider')).toHaveCount(0);

    const textarea = page.locator('textarea');
    await expect(textarea).toBeEnabled();

    // Stream a reply
    await textarea.fill('ping');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.wui-user-message')).toContainText('ping');
    await expect(
      page.locator('.wui-agent-turn .wui-markdown-content'),
    ).toContainText('Hello from Octo: ping');
    await expect(page.locator('.octo-chat-conv-title').first()).toHaveText(
      'ping',
    );

    // Approval flow with verbatim choice
    await textarea.fill('APPROVE');
    await page.getByRole('button', { name: 'Send' }).click();
    const approvalCard = page.locator('.wui-approval-card');
    await expect(approvalCard).toBeVisible();
    await expect(approvalCard).toContainText('Execute migration script');
    await approvalCard.getByRole('button', { name: 'allow_once' }).click();
    await expect(page.getByText('Approved with: allow_once')).toBeVisible();

    // Cancel in-flight turn
    await textarea.fill('SLOW');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(
      page.locator('.wui-agent-turn[data-streaming="true"]'),
    ).toContainText('Working...');
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(page.getByRole('button', { name: 'Stop' })).toBeHidden();

    // 3. Hot-unload mock provider -> updates live without page reload, history remains browsable
    await core.unload('mock-provider');

    await expect(page.getByTestId('octo-chat-no-provider')).toBeVisible();
    await expect(
      page.locator('.wui-agent-turn .wui-markdown-content').first(),
    ).toContainText('Hello from Octo: ping');
    await expect(textarea).toBeDisabled();

    // Navigate to Settings -> Plugins from the zero-provider banner, re-load provider, and switch back
    await page.getByTestId('octo-chat-open-plugin-settings').click();
    await expect(page.getByTestId('plugins-settings')).toBeVisible();

    await core.load(makeMockProviderPlugin());
    await page.getByTestId('octo-chat-icon').click();
    await expect(page.getByTestId('octo-chat-view')).toBeVisible();
    await expect(page.getByTestId('octo-chat-no-provider')).toHaveCount(0);
    await expect(textarea).toBeEnabled();

    // 4. Live core.unload('chat') removes icon, view, stylesheet, falls back to Settings view, returns 404
    await core.unload('chat');

    await expect(page.getByTestId('octo-chat-icon')).toHaveCount(0);
    await expect(page.getByTestId('octo-chat-view')).toHaveCount(0);
    await expect(page.locator('link[data-reef-plugin="chat"]')).toHaveCount(0);
    await expect(page.getByTestId('settings-view')).toBeVisible();

    const afterUnloadRes = await fetch(`${core.url}/api/chat/providers`);
    expect(afterUnloadRes.status).toBe(404);

    expect(pageErrors).toEqual([]);
  } finally {
    await core.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Settings -> Chat saves defaults and applies them to new conversations', async ({
  page,
}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'octo-chat-e2e-defaults-'));
  const openedCwds: Array<{ providerId: string; cwd?: string }> = [];

  function makeConfigurableProvider(providerId: string): AgentProvider {
    const capabilities: ProviderCapabilities = {
      tools: false,
      approvals: false,
      resume: true,
      fork: 'none',
    };
    return {
      async describe() {
        return capabilities;
      },
      async open(req) {
        openedCwds.push({
          providerId,
          cwd: req.start === 'fresh' ? req.cwd : undefined,
        });
        let options: SessionConfigOption[] = [
          {
            id: 'model',
            category: 'model',
            label: 'Model',
            currentValue: 'gpt-5',
            options: [
              { value: 'gpt-5', label: 'GPT-5' },
              { value: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
            ],
          },
          {
            id: 'effort',
            category: 'effort',
            label: 'Effort',
            currentValue: 'low',
            options: [{ value: 'low', label: 'Low' }],
          },
        ];

        const session: AgentSession = {
          binding: {
            branch: req.branch,
            tip: null,
            resumeToken: `tok-${providerId}`,
          },
          capabilities,
          getConfigOptions() {
            return options.map((o) => ({
              ...o,
              options: o.options.map((c) => ({ ...c })),
            }));
          },
          async setConfigOption({ optionId, value }) {
            if (optionId === 'model' && value === 'claude-sonnet-4') {
              options = [
                { ...options[0]!, currentValue: 'claude-sonnet-4' },
                {
                  id: 'effort',
                  category: 'effort',
                  label: 'Effort',
                  currentValue: 'medium',
                  options: [
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                  ],
                },
                {
                  id: 'context_window',
                  category: 'context_window',
                  label: 'Context window',
                  currentValue: '100k',
                  options: [
                    { value: '100k', label: '100k' },
                    { value: '200k', label: '200k' },
                  ],
                },
              ];
            } else {
              options = options.map((o) =>
                o.id === optionId ? { ...o, currentValue: value } : o,
              );
            }
            return this.getConfigOptions!();
          },
          async *prompt({ input }): AsyncIterable<TurnEvent> {
            yield { type: 'text.delta', text: `${providerId}: ${input}` };
            yield { type: 'completed', resumeToken: `tok-${providerId}` };
          },
          async cancel() {},
          async close() {},
        };
        return session;
      },
    };
  }

  const dualProviderPlugin = definePlugin({
    id: 'dual-providers',
    contributesTo: [agentProviderSlot],
    activate(ctx) {
      ctx.inject(agentProviderSlot, {
        id: 'alpha',
        label: 'Alpha Provider',
        provider: makeConfigurableProvider('alpha'),
      });
      ctx.inject(agentProviderSlot, {
        id: 'beta',
        label: 'Beta Provider',
        provider: makeConfigurableProvider('beta'),
      });
    },
  });

  const core = await createReefServer({
    port: 0,
    dataDir,
    webDir: resolveWebDistDir(),
    plugins: [agentAdapterPlugin, dualProviderPlugin, chatServerPlugin],
  });

  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    await page.goto(core.url);
    await expect(page.getByTestId('octo-chat-view')).toBeVisible();

    // Open Settings -> Chat
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByTestId('settings-view')).toBeVisible();
    await page.getByTestId('settings-nav-chat').click();
    await expect(page.getByTestId('chat-settings-section')).toBeVisible();

    // Reject relative working directory
    await page.getByTestId('chat-settings-cwd').fill('relative/path');
    await page.getByTestId('chat-settings-save').click();
    await expect(page.getByTestId('chat-settings-error')).toContainText(
      'absolute path',
    );

    // First available provider ('alpha') is auto-selected (no Auto option) and ModelPicker is enabled with Auto
    await expect(page.getByTestId('chat-settings-provider')).toHaveValue(
      'alpha',
    );
    const modelPickerTrigger = page
      .getByTestId('chat-settings-model-picker')
      .getByRole('button', { name: /Default model and session options/ });
    await expect(modelPickerTrigger).toBeEnabled();
    await expect(modelPickerTrigger).toContainText('Auto');

    // Save valid defaults via provider -> ModelPicker flow
    await page.getByTestId('chat-settings-provider').selectOption('beta');
    await expect(modelPickerTrigger).toBeEnabled();

    // Select model = Claude Sonnet 4 (unlocks effort [Medium, High] and context_window [100k, 200k])
    await modelPickerTrigger.click();
    await page.getByRole('menuitem', { name: /Model/ }).hover();
    await page.getByRole('menuitemradio', { name: 'Claude Sonnet 4' }).click();
    await expect(modelPickerTrigger).toContainText('Claude Sonnet 4');

    // Select effort = High
    await modelPickerTrigger.click();
    await page.getByRole('menuitem', { name: /Effort/ }).hover();
    await page.getByRole('menuitemradio', { name: 'High' }).click();
    await expect(modelPickerTrigger).toContainText('Claude Sonnet 4 · High');

    // Select context window = 200k
    await modelPickerTrigger.click();
    await page.getByRole('menuitem', { name: /Context window/ }).hover();
    await page.getByRole('menuitemradio', { name: '200k' }).click();

    await page.getByTestId('chat-settings-cwd').fill('/workspace/demo');
    await page.getByTestId('chat-settings-save').click();
    await expect(page.getByTestId('chat-settings-status')).toContainText(
      'Chat defaults saved.',
    );

    // Return to Chat -> sidebar shows "+ New" without provider select; start a new conversation
    await page.getByTestId('octo-chat-icon').click();
    await expect(page.getByTestId('octo-chat-view')).toBeVisible();
    await expect(page.locator('#octo-chat-provider-select')).toHaveCount(0);

    await page.getByRole('button', { name: 'New', exact: true }).click();
    await expect(page.locator('.octo-chat-conv-meta')).toHaveCount(0);
    await expect(page.getByTestId('octo-chat-provider-picker')).toContainText(
      'Beta Provider',
    );

    // Switch provider before first message from Beta Provider -> Alpha Provider in composer footer
    await page.getByTestId('octo-chat-provider-picker').click();
    await page.getByRole('menuitemradio', { name: 'Alpha Provider' }).click();
    await expect(page.getByTestId('octo-chat-provider-picker')).toContainText(
      'Alpha Provider',
    );

    // Switch back to Beta Provider and send first message -> provider locks to plain text
    await page.getByTestId('octo-chat-provider-picker').click();
    await page.getByRole('menuitemradio', { name: 'Beta Provider' }).click();
    await expect(page.getByTestId('octo-chat-provider-picker')).toContainText(
      'Beta Provider',
    );

    // Verify beta was opened with defaultCwd and all config defaults were applied
    await expect
      .poll(() =>
        openedCwds.some(
          (entry) =>
            entry.providerId === 'beta' && entry.cwd === '/workspace/demo',
        ),
      )
      .toBe(true);

    // Inspect the newest conversation via API to confirm configOptions applied
    const convsRes = await fetch(`${core.url}/api/chat/conversations`);
    const convsBody = (await convsRes.json()) as {
      conversations: Array<{ id: string; providerId: string }>;
    };
    const betaConv = convsBody.conversations.find(
      (c) => c.providerId === 'beta',
    );
    expect(betaConv).toBeDefined();

    const snapRes = await fetch(
      `${core.url}/api/chat/conversations/${betaConv!.id}`,
    );
    const snapBody = (await snapRes.json()) as {
      configOptions: SessionConfigOption[];
    };
    expect(
      snapBody.configOptions.map((o) => [o.category, o.currentValue]),
    ).toEqual([
      ['model', 'claude-sonnet-4'],
      ['effort', 'high'],
      ['context_window', '200k'],
    ]);

    // Send first message -> provider becomes plain text (no longer a picker)
    const composerTextarea = page.locator('footer.octo-chat-composer textarea');
    await composerTextarea.fill('hello beta');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(
      page.locator('.wui-agent-turn .wui-markdown-content'),
    ).toContainText('beta: hello beta');
    const lockedProviderPicker = page.getByTestId('octo-chat-provider-picker');
    await expect(lockedProviderPicker).toBeVisible();
    await expect(lockedProviderPicker).toContainText('Beta Provider');
    await expect(lockedProviderPicker).toBeDisabled();

    expect(pageErrors).toEqual([]);
  } finally {
    await core.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
