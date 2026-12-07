import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { agentProviderSlot } from '@warmsea/octo-agent-sdk/plugin';
import { definePlugin } from '@warmsea/reef';
import { createOctoApp } from '../dist/index.js';

function makeLiveProvider(): AgentProvider {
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
        binding: { branch: 'main', tip: '', resumeToken: 'octo-e2e-tok' },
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
              action: 'Deploy release artifact',
              choices: ['allow_once', 'reject_once'],
            };
            const choice = await new Promise<string>((resolveChoice) => {
              approvalResolver = resolveChoice;
            });
            yield { type: 'text.delta', text: `Approved with: ${choice}` };
            yield { type: 'completed', resumeToken: 'octo-e2e-tok' };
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
            yield { type: 'completed', resumeToken: 'octo-e2e-tok' };
            return;
          }

          yield { type: 'text.delta', text: 'Hello ' };
          await new Promise((r) => setTimeout(r, 20));
          yield { type: 'text.delta', text: `from Octo: ${input}` };
          yield { type: 'completed', resumeToken: 'octo-e2e-tok' };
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

function makeLiveProviderPlugin() {
  const provider = makeLiveProvider();
  return definePlugin({
    id: 'e2e-provider',
    contributesTo: [agentProviderSlot],
    activate(ctx) {
      ctx.inject(agentProviderSlot, {
        id: 'e2e-live',
        label: 'E2E Live Provider',
        provider,
      });
    },
  });
}

test('boots default @warmsea/octo-app with built-in web shell, default plugins, and providers', async ({
  page,
}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'octo-default-e2e-'));
  const app = await createOctoApp({ port: 0, dataDir });
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    await page.goto(app.url);
    await expect(page).toHaveTitle('Octo');
    await expect(page.getByTestId('octo-chat-icon')).toBeVisible();
    await expect(page.getByTestId('octo-chat-view')).toBeVisible();
    await expect(page.locator('link[data-reef-plugin="chat"]')).toHaveCount(1);

    const pluginsRes = await fetch(`${app.url}/api/plugins`);
    expect(pluginsRes.status).toBe(200);
    const pluginsBody = (await pluginsRes.json()) as {
      plugins: Array<{ id: string }>;
    };
    expect(pluginsBody.plugins.map((p) => p.id)).toEqual(
      expect.arrayContaining([
        'server',
        'agent-sdk',
        'agent-copilot',
        'agent-pi',
        'chat',
      ]),
    );

    const providersRes = await fetch(`${app.url}/api/chat/providers`);
    expect(providersRes.status).toBe(200);
    const providersBody = (await providersRes.json()) as {
      providers: Array<{ id: string }>;
    };
    expect(providersBody.providers.map((p) => p.id)).toEqual(
      expect.arrayContaining(['copilot', 'pi']),
    );

    expect(pageErrors).toEqual([]);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('supports config.json plugin toggles and full-stack live provider chat interaction', async ({
  page,
}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'octo-live-e2e-'));
  writeFileSync(
    join(dataDir, 'config.json'),
    JSON.stringify({
      plugins: {
        'agent-copilot': { enabled: false },
        'agent-pi': { enabled: false },
      },
    }),
    'utf8',
  );

  const app = await createOctoApp({
    port: 0,
    dataDir,
    plugins: [makeLiveProviderPlugin()],
  });
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    await page.goto(app.url);
    await expect(page.getByTestId('octo-chat-view')).toBeVisible();
    await expect(page.getByTestId('octo-chat-no-provider')).toHaveCount(0);

    const textarea = page.locator('textarea');
    await expect(textarea).toBeEnabled();

    // Streaming reply + conversation title update
    await textarea.fill('hello octo');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.wui-user-message')).toContainText('hello octo');
    await expect(
      page.locator('.wui-agent-turn .wui-markdown-content'),
    ).toContainText('Hello from Octo: hello octo');
    await expect(page.locator('.octo-chat-conv-title').first()).toHaveText(
      'hello octo',
    );

    // Verbatim approval flow
    await textarea.fill('APPROVE');
    await page.getByRole('button', { name: 'Send' }).click();
    const approvalCard = page.locator('.wui-approval-card');
    await expect(approvalCard).toBeVisible();
    await expect(approvalCard).toContainText('Deploy release artifact');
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

    // Reload and verify persistence from SQLite
    await page.reload();
    await expect(
      page.locator('.wui-agent-turn .wui-markdown-content').first(),
    ).toContainText('Hello from Octo: hello octo');

    expect(pageErrors).toEqual([]);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('manages default plugins in Settings -> Plugins with hot-load, unload, cascade-unload, and config persistence', async ({
  page,
}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'octo-plugins-e2e-'));
  writeFileSync(
    join(dataDir, 'config.json'),
    JSON.stringify({
      plugins: {
        'agent-copilot': { enabled: false },
        'agent-pi': { enabled: false },
      },
    }),
    'utf8',
  );

  const app = await createOctoApp({ port: 0, dataDir });
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    await page.goto(app.url);
    await expect(page.getByTestId('octo-chat-icon')).toBeVisible();

    await page.getByTestId('settings-icon').click();
    await expect(page.getByTestId('plugins-settings')).toBeVisible();

    await expect(page.getByTestId('plugin-status-agent-copilot')).toHaveText(
      'unloaded',
    );
    await expect(page.getByTestId('plugin-status-agent-pi')).toHaveText(
      'unloaded',
    );
    await expect(page.getByTestId('plugin-status-agent-sdk')).toHaveText(
      'active',
    );
    await expect(page.getByTestId('plugin-status-chat')).toHaveText('active');

    // Hot-load disabled default plugin from Settings -> Plugins
    await page.getByTestId('plugin-load-agent-copilot').click();
    await expect(page.getByTestId('plugin-status-agent-copilot')).toHaveText(
      'active',
    );

    const providersAfterLoad = (await (
      await fetch(`${app.url}/api/chat/providers`)
    ).json()) as { providers: Array<{ id: string }> };
    expect(providersAfterLoad.providers.map((p) => p.id)).toContain('copilot');

    const configAfterLoad = JSON.parse(
      readFileSync(join(dataDir, 'config.json'), 'utf8'),
    ) as { plugins: Record<string, { enabled?: boolean }> };
    expect(configAfterLoad.plugins['agent-copilot']?.enabled).toBe(true);

    // Hot-unload agent-copilot
    await page.getByTestId('plugin-unload-agent-copilot').click();
    await expect(page.getByTestId('plugin-status-agent-copilot')).toHaveText(
      'unloaded',
    );

    const configAfterUnload = JSON.parse(
      readFileSync(join(dataDir, 'config.json'), 'utf8'),
    ) as { plugins: Record<string, { enabled?: boolean }> };
    expect(configAfterUnload.plugins['agent-copilot']?.enabled).toBe(false);

    // Cascade-unload agent-sdk and confirm dependent chat plugin is unloaded too
    await page.getByTestId('plugin-unload-agent-sdk').click();
    await expect(page.getByTestId('cascade-unload-dialog')).toBeVisible();
    await expect(page.getByTestId('cascade-dependents')).toContainText('chat');
    await page.getByTestId('cascade-confirm').click();

    await expect(page.getByTestId('plugin-status-agent-sdk')).toHaveText(
      'unloaded',
    );
    await expect(page.getByTestId('plugin-status-chat')).toHaveText('unloaded');
    await expect(page.getByTestId('octo-chat-icon')).toHaveCount(0);

    const configAfterCascade = JSON.parse(
      readFileSync(join(dataDir, 'config.json'), 'utf8'),
    ) as { plugins: Record<string, { enabled?: boolean }> };
    expect(configAfterCascade.plugins['agent-sdk']?.enabled).toBe(false);
    expect(configAfterCascade.plugins.chat?.enabled).toBe(false);

    expect(pageErrors).toEqual([]);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
