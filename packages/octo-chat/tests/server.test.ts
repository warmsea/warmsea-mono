import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AgentProvider,
  AgentSession,
  OpenSessionRequest,
  PromptRequest,
  ProviderCapabilities,
  TurnEvent,
} from '@warmsea/octo-agent-sdk';
import {
  agentAdapterPlugin,
  agentProviderSlot,
} from '@warmsea/octo-agent-sdk/plugin';
import { createReefServer, type ReefServer } from '@warmsea/reef-server';
import { definePlugin } from '@warmsea/reef';
import { afterEach, describe, expect, it } from 'vitest';
import { chatServerConfigSchema, chatServerPlugin } from '../src/server.js';

const tempDirs: string[] = [];
const cores: ReefServer[] = [];

const mockCapabilities: ProviderCapabilities = {
  tools: false,
  approvals: false,
  resume: true,
  fork: 'none',
};

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeMockProvider(options?: {
  onPrompt?: (
    request: PromptRequest,
    signal: AbortSignal,
  ) => AsyncIterable<TurnEvent>;
}): AgentProvider {
  return {
    async describe() {
      return mockCapabilities;
    },
    async open(req: OpenSessionRequest): Promise<AgentSession> {
      return {
        binding: { branch: req.branch, tip: null, resumeToken: 'tok-mock' },
        capabilities: mockCapabilities,
        prompt(request: PromptRequest, signal: AbortSignal) {
          if (options?.onPrompt) {
            return options.onPrompt(request, signal);
          }
          return (async function* () {
            yield { type: 'text.delta', text: `Echo: ${request.input}` };
            yield { type: 'completed', resumeToken: 'tok-mock' };
          })();
        },
        async cancel() {},
        async close() {},
      };
    },
  };
}

function makeMockProviderPlugin(
  id = 'mock-provider',
  providerId = 'mock',
  provider: AgentProvider = makeMockProvider(),
) {
  return definePlugin({
    id,
    contributesTo: [agentProviderSlot],
    activate(ctx) {
      ctx.inject(agentProviderSlot, {
        id: providerId,
        label: 'Mock Provider',
        provider,
      });
    },
  });
}

async function apiFetch(
  core: ReefServer,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('origin', core.url);
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
  }
  return fetch(`${core.url}${path}`, { ...init, headers });
}

async function waitFor<T>(
  fn: () => Promise<T | undefined>,
  timeoutMs = 3_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result !== undefined) return result;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

afterEach(async () => {
  while (cores.length > 0) {
    await cores.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('chatServerConfigSchema', () => {
  it('defaults undefined to empty object and validates optional fields', () => {
    expect(chatServerConfigSchema.parse(undefined)).toEqual({});
    expect(
      chatServerConfigSchema.parse({
        cancelGraceMs: 5_000,
        dbPath: '/tmp/chat.db',
        maxReplayEvents: 200,
      }),
    ).toEqual({
      cancelGraceMs: 5_000,
      dbPath: '/tmp/chat.db',
      maxReplayEvents: 200,
    });
    expect(chatServerConfigSchema.safeParse({ cancelGraceMs: 0 }).success).toBe(
      false,
    );
    expect(chatServerConfigSchema.safeParse({ dbPath: '' }).success).toBe(
      false,
    );
  });
});

describe('chatServerPlugin integration with ReefServer', () => {
  it('handles zero providers cleanly, unlocks immediately on hot-load, and keeps history readable after provider unload', async () => {
    const dataDir = makeTempDir('octo-chat-server-');
    const core = await createReefServer({
      port: 0,
      dataDir,
      plugins: [agentAdapterPlugin, chatServerPlugin],
    });
    cores.push(core);

    expect(existsSync(join(dataDir, 'plugins', 'chat', 'chat.db'))).toBe(true);

    // Web bundle registration: chat plugin exposes dist/web/index.js & style.css via /api/plugins
    const pluginsRes = await apiFetch(core, '/api/plugins');
    expect(pluginsRes.status).toBe(200);
    const pluginsBody = (await pluginsRes.json()) as {
      plugins: Array<{
        id: string;
        web?: { jsUrl: string; cssUrl?: string };
      }>;
    };
    const chatDescriptor = pluginsBody.plugins.find((p) => p.id === 'chat');
    expect(chatDescriptor?.web).toMatchObject({
      jsUrl: '/api/plugins/chat/web.js',
      cssUrl: '/api/plugins/chat/web.css',
    });

    // Zero providers: GET /api/chat/providers returns []
    const providersRes = await apiFetch(core, '/api/chat/providers');
    expect(providersRes.status).toBe(200);
    expect(await providersRes.json()).toEqual({ providers: [] });

    // Zero providers: reading conversations succeeds
    const listRes = await apiFetch(core, '/api/chat/conversations');
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({ conversations: [] });

    // Zero providers: creating a conversation returns 503 no_provider_loaded
    const createZeroRes = await apiFetch(core, '/api/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({ providerId: 'mock', title: 'Should fail' }),
    });
    expect(createZeroRes.status).toBe(503);
    const createZeroBody = (await createZeroRes.json()) as {
      error: string;
      message: string;
    };
    expect(createZeroBody.error).toBe('no_provider_loaded');
    expect(createZeroBody.message.length).toBeGreaterThan(0);

    // Hot-load a mock provider plugin -> unlocks conversations immediately
    await core.load(makeMockProviderPlugin());

    const providersAfterRes = await apiFetch(core, '/api/chat/providers');
    expect(providersAfterRes.status).toBe(200);
    const providersAfter = (await providersAfterRes.json()) as {
      providers: Array<{ id: string; available: boolean }>;
    };
    expect(providersAfter.providers).toHaveLength(1);
    expect(providersAfter.providers[0]?.id).toBe('mock');
    expect(providersAfter.providers[0]?.available).toBe(true);

    const createRes = await apiFetch(core, '/api/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({ providerId: 'mock', title: 'Hello' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      conversation: { id: string };
    };
    const convId = created.conversation.id;

    const turnRes = await apiFetch(
      core,
      `/api/chat/conversations/${convId}/turns`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'req-1',
          text: 'Hi mock',
        }),
      },
    );
    expect(turnRes.status).toBe(202);

    // Wait for assistant reply to be persisted
    const snapshot = await waitFor(async () => {
      const res = await apiFetch(core, `/api/chat/conversations/${convId}`);
      const body = (await res.json()) as {
        messages: Array<{ role: string; text: string }>;
        activeTurn: unknown;
      };
      if (body.activeTurn === null && body.messages.length >= 2) {
        return body;
      }
      return undefined;
    });
    expect(snapshot.messages.map((m) => m.text)).toEqual([
      'Hi mock',
      'Echo: Hi mock',
    ]);

    // Unload mock provider -> history remains readable, creating a turn returns 503 no_provider_loaded
    await core.unload('mock-provider');

    const providersEmptyAgain = await apiFetch(core, '/api/chat/providers');
    expect(providersEmptyAgain.status).toBe(200);
    expect(await providersEmptyAgain.json()).toEqual({ providers: [] });

    const historyRes = await apiFetch(
      core,
      `/api/chat/conversations/${convId}`,
    );
    expect(historyRes.status).toBe(200);
    const history = (await historyRes.json()) as {
      messages: Array<{ text: string }>;
    };
    expect(history.messages.map((m) => m.text)).toEqual([
      'Hi mock',
      'Echo: Hi mock',
    ]);

    const turnZeroRes = await apiFetch(
      core,
      `/api/chat/conversations/${convId}/turns`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'req-2',
          text: 'After unload',
        }),
      },
    );
    expect(turnZeroRes.status).toBe(503);
    const turnZeroBody = (await turnZeroRes.json()) as {
      error: string;
      message: string;
    };
    expect(turnZeroBody.error).toBe('no_provider_loaded');
    expect(turnZeroBody.message.length).toBeGreaterThan(0);
  });

  it('returns 413 payload_too_large (not 400 invalid_json) for > 1 MiB streaming payloads', async () => {
    const dataDir = makeTempDir('octo-chat-413-');
    const core = await createReefServer({
      port: 0,
      dataDir,
      plugins: [agentAdapterPlugin, makeMockProviderPlugin(), chatServerPlugin],
    });
    cores.push(core);

    // Malformed JSON still returns 400 invalid_json
    const badJsonRes = await apiFetch(core, '/api/chat/conversations', {
      method: 'POST',
      body: '{not-valid-json',
    });
    expect(badJsonRes.status).toBe(400);
    expect((await badJsonRes.json()) as { error: string }).toMatchObject({
      error: 'invalid_json',
    });

    // Stream > 1 MiB without Content-Length so req.json() throws PayloadTooLargeError inside route handler
    const oversizedPayload = JSON.stringify({
      providerId: 'mock',
      title: 'x'.repeat(1_048_576 + 1_024),
    });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = new TextEncoder().encode(oversizedPayload);
        const chunkSize = 65_536;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          controller.enqueue(bytes.subarray(i, i + chunkSize));
        }
        controller.close();
      },
    });

    const largeRes = await apiFetch(core, '/api/chat/conversations', {
      method: 'POST',
      body: stream,
      // @ts-expect-error Node fetch requires duplex: 'half' for ReadableStream request bodies
      duplex: 'half',
    });
    expect(largeRes.status).toBe(413);
    expect((await largeRes.json()) as { error: string }).toMatchObject({
      error: 'payload_too_large',
    });
  });

  it('closes SQLite, active turns, and SSE streams cleanly on core.unload("chat") and returns 404', async () => {
    const dataDir = makeTempDir('octo-chat-unload-');
    let promptAborted = false;
    let resolvePromptStarted!: () => void;
    const promptStarted = new Promise<void>((r) => {
      resolvePromptStarted = r;
    });

    const slowProvider = makeMockProvider({
      onPrompt(_request, signal) {
        return (async function* () {
          resolvePromptStarted();
          yield { type: 'text.delta', text: 'working...' };
          await new Promise<void>((resolve) => {
            if (signal.aborted) {
              promptAborted = true;
              resolve();
              return;
            }
            signal.addEventListener(
              'abort',
              () => {
                promptAborted = true;
                resolve();
              },
              { once: true },
            );
          });
        })();
      },
    });

    const core = await createReefServer({
      port: 0,
      dataDir,
      plugins: [
        agentAdapterPlugin,
        makeMockProviderPlugin('slow-provider', 'mock', slowProvider),
        chatServerPlugin,
      ],
    });
    cores.push(core);

    const createRes = await apiFetch(core, '/api/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({ providerId: 'mock' }),
    });
    expect(createRes.status).toBe(201);
    const { conversation } = (await createRes.json()) as {
      conversation: { id: string };
    };

    // Open an SSE stream
    const sseRes = await apiFetch(
      core,
      `/api/chat/conversations/${conversation.id}/events`,
    );
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();

    // Start an in-flight turn
    const turnRes = await apiFetch(
      core,
      `/api/chat/conversations/${conversation.id}/turns`,
      {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: 'req-slow', text: 'Go slow' }),
      },
    );
    expect(turnRes.status).toBe(202);
    await promptStarted;

    // Unload chat plugin while turn & SSE are active
    await core.unload('chat');

    expect(promptAborted).toBe(true);

    // SSE stream should close cleanly (drain any remaining buffered chunks until done)
    const drainSse = async (): Promise<boolean> => {
      while (true) {
        const { done } = await reader.read();
        if (done) return true;
      }
    };
    const sseClosed = await Promise.race([
      drainSse(),
      new Promise<boolean>((r) => setTimeout(() => r(false), 3_000)),
    ]);
    expect(sseClosed).toBe(true);

    // Routes now return 404
    const afterUnloadProviders = await apiFetch(core, '/api/chat/providers');
    expect(afterUnloadProviders.status).toBe(404);

    const afterUnloadConversations = await apiFetch(
      core,
      '/api/chat/conversations',
    );
    expect(afterUnloadConversations.status).toBe(404);
  });
});
