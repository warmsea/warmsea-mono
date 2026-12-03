import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type {
  AgentProvider,
  AgentSession,
  ProviderCapabilities,
  SessionConfigOption,
  TurnEvent,
} from '@warmsea/octo-agent-sdk';
import { createServer, type OctoServer } from '@warmsea/octo-server';

function makeE2eProvider(): AgentProvider {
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
        {
          id: 'effort',
          category: 'effort',
          label: 'Effort',
          currentValue: 'medium',
          options: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
          ],
        },
        {
          id: 'context_window',
          category: 'context_window',
          label: 'Context window',
          currentValue: '200k',
          options: [
            { value: '200k', label: '200K' },
            { value: '1m', label: '1M' },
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
              action: 'Execute database migration',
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

let tempDir: string;
let server: OctoServer;

test.beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'octo-web-e2e-'));
  const staticDir = resolve(import.meta.dirname, '..', 'dist');
  const provider = makeE2eProvider();
  const descriptor = {
    id: 'fake',
    label: 'Fake E2E',
    capabilities: await provider.describe(),
    available: true,
  };
  server = await createServer({
    host: '127.0.0.1',
    port: 0,
    dataDir: tempDir,
    staticDir,
    providers: {
      async list() {
        return [descriptor];
      },
      async getDescriptor(id: string) {
        return id === 'fake' ? descriptor : undefined;
      },
      get(id: string) {
        return id === 'fake' ? provider : undefined;
      },
    },
  });
});

test.afterAll(async () => {
  await server?.close();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('streams replies, persists across reload, handles approval and cancel', async ({
  page,
}) => {
  await page.goto(server.url);

  const primaryNav = page.getByRole('navigation', { name: 'Primary' });
  await expect(primaryNav).toBeVisible();
  const chatNavLink = primaryNav.getByRole('link', { name: 'Chat' });
  await expect(chatNavLink).toBeVisible();
  await expect(chatNavLink).toHaveAttribute('aria-current', 'page');

  const textarea = page.locator('textarea');
  await expect(textarea).toBeVisible();

  // 0. Verify model/effort/context-window selector works before turn 1
  const configTrigger = page.locator('.wui-chat-input__config > button');
  await expect(configTrigger).toBeVisible();
  await expect(configTrigger).toContainText('GPT-5 · Medium');
  await configTrigger.click();
  await page.getByRole('menuitem', { name: /Model/ }).click();
  await page.getByRole('menuitemradio', { name: 'Claude Sonnet 4' }).click();
  await expect(configTrigger).toContainText('Claude Sonnet 4 · Medium');

  // 1. Verify empty transcript, send message, and verify UserMessage + AgentTurn + MarkdownContent
  await expect(page.locator('.wui-chat-transcript')).toBeVisible();
  await expect(page.getByText('Start a conversation')).toBeVisible();
  await expect(page.locator('.octo-conv-title').first()).toHaveText('New chat');

  await textarea.fill('ping');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.wui-user-message')).toContainText('ping');
  await expect(
    page.locator('.wui-agent-turn .wui-markdown-content'),
  ).toContainText('Hello from Octo: ping');
  // Sidebar title updates immediately via conversation.updated SSE without reload
  await expect(page.locator('.octo-conv-title').first()).toHaveText('ping');

  // 2. Reload page and verify persistence
  await page.reload();
  await expect(
    page.locator('.wui-agent-turn .wui-markdown-content'),
  ).toContainText('Hello from Octo: ping');

  // 3. Approval flow with verbatim choice inside ApprovalCard
  await textarea.fill('APPROVE');
  await page.getByRole('button', { name: 'Send' }).click();
  const approvalCard = page.locator('.wui-approval-card');
  await expect(approvalCard).toBeVisible();
  await expect(approvalCard).toContainText('Execute database migration');
  await approvalCard.getByRole('button', { name: 'allow_once' }).click();
  await expect(page.getByText('Approved with: allow_once')).toBeVisible();

  // 4. Cancel in-flight turn
  await textarea.fill('SLOW');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(
    page.locator('.wui-agent-turn[data-streaming="true"]'),
  ).toContainText('Working...');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeHidden();

  // 5. Verify ui-vue Select and IconButton delete flow
  await expect(page.locator('select.wui-select')).toBeVisible();
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(page.locator('.octo-conv-item')).toHaveCount(2);
  await page
    .locator('button.wui-icon-button[aria-label="Delete New chat"]')
    .click();
  await expect(page.locator('.octo-conv-item')).toHaveCount(1);
});

test('surfaces reconnecting status when SSE stream disconnects', async ({
  page,
}) => {
  await page.route('**/api/chat/conversations/*/events*', (route) =>
    route.abort('failed'),
  );
  await page.goto(server.url);

  const statusBanner = page.getByRole('status');
  await expect(statusBanner).toBeVisible();
  await expect(statusBanner).toContainText('reconnecting');
});

test('skips auto-create without error banner when no provider is available', async ({
  page,
}) => {
  const unavailableDir = mkdtempSync(join(tmpdir(), 'octo-web-e2e-unavail-'));
  const staticDir = resolve(import.meta.dirname, '..', 'dist');
  const unavailableDescriptor = {
    id: 'fake',
    label: 'Fake E2E',
    capabilities: {
      tools: false,
      approvals: false,
      resume: false,
      fork: 'none' as const,
    },
    available: false,
    unavailableReason: 'Not configured',
  };
  const unavailableServer = await createServer({
    host: '127.0.0.1',
    port: 0,
    dataDir: unavailableDir,
    staticDir,
    providers: {
      async list() {
        return [unavailableDescriptor];
      },
      async getDescriptor(id: string) {
        return id === 'fake' ? unavailableDescriptor : undefined;
      },
      get() {
        return undefined;
      },
    },
  });

  try {
    await page.goto(unavailableServer.url);
    await expect(
      page.getByText('No providers are currently available.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'New chat' })).toBeDisabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('.octo-conv-item')).toHaveCount(0);
  } finally {
    await unavailableServer.close();
    rmSync(unavailableDir, { recursive: true, force: true });
  }
});
