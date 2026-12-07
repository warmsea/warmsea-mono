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
    await expect(page.getByRole('button', { name: 'New chat' })).toBeDisabled();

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
