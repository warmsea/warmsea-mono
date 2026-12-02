import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type {
  AgentProvider,
  AgentSession,
  ProviderCapabilities,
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

      const session: AgentSession = {
        binding: { branch: 'main', tip: '', resumeToken: 'e2e-tok' },
        capabilities,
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

  // 1. Send message and verify streamed response
  await textarea.fill('ping');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Hello from Octo: ping')).toBeVisible();

  // 2. Reload page and verify persistence
  await page.reload();
  await expect(page.getByText('Hello from Octo: ping')).toBeVisible();

  // 3. Approval flow with verbatim choice
  await textarea.fill('APPROVE');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Execute database migration')).toBeVisible();
  await page.getByRole('button', { name: 'allow_once' }).click();
  await expect(page.getByText('Approved with: allow_once')).toBeVisible();

  // 4. Cancel in-flight turn
  await textarea.fill('SLOW');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Working...')).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeHidden();
});
