import { mkdtempSync, rmSync } from 'node:fs';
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
import { afterEach, describe, expect, it } from 'vitest';
import type {
  HostHttpRequest,
  HostJsonResponse,
  HostSseEvent,
  HostSseResponse,
} from '../src/host.js';
import { createChatPlugin } from '../src/routes.js';

const tempDirs: string[] = [];

const caps: ProviderCapabilities = {
  tools: false,
  approvals: false,
  resume: true,
  fork: 'none',
};

function makeFakeProvider(): AgentProvider {
  return {
    async describe() {
      return caps;
    },
    async open(req: OpenSessionRequest): Promise<AgentSession> {
      return {
        binding: { branch: req.branch, tip: null },
        capabilities: caps,
        async *prompt(request: PromptRequest): AsyncIterable<TurnEvent> {
          yield { type: 'text.delta', text: `Reply: ${request.input}` };
          yield {
            type: 'completed',
            resumeToken: 'tok-route',
          };
        },
        async cancel() {},
        async close() {},
      };
    },
  };
}

function makeReq(init: {
  method: string;
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
}): HostHttpRequest {
  const controller = new AbortController();
  return {
    method: init.method,
    path: init.path,
    params: init.params ?? {},
    query: new URLSearchParams(init.query ?? {}),
    headers: init.headers ?? {},
    async json<T>() {
      return init.body as T;
    },
    signal: controller.signal,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('createChatPlugin routes', () => {
  it('handles conversation lifecycle, idempotent turn submission, and SSE replay via Last-Event-ID', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-routes-'));
    tempDirs.push(dir);
    const provider = makeFakeProvider();
    const plugin = createChatPlugin({
      dataDir: dir,
      logger: { info() {}, warn() {}, error() {} },
      providers: {
        async list() {
          return [
            {
              id: 'fake',
              label: 'Fake',
              capabilities: caps,
              available: true,
            },
          ];
        },
        get(id) {
          return id === 'fake' ? provider : undefined;
        },
        async getDescriptor(id) {
          return id === 'fake'
            ? { id: 'fake', label: 'Fake', capabilities: caps, available: true }
            : undefined;
        },
      },
    });
    await plugin.start?.();
    try {
      expect(plugin.id).toBe('chat');
      expect(plugin.basePath).toBe('/api/chat');

      const findRoute = (method: string, pattern: string) => {
        const route = plugin.routes.find(
          (r) => r.method === method && r.pattern === pattern,
        );
        if (!route) throw new Error(`Missing route ${method} ${pattern}`);
        return route;
      };

      const createRes = (await findRoute('POST', '/conversations').handle(
        makeReq({
          method: 'POST',
          path: '/conversations',
          body: { providerId: 'fake' },
        }),
      )) as HostJsonResponse;
      expect(createRes.status).toBe(201);
      const convId = (createRes.body as { conversation: { id: string } })
        .conversation.id;

      const submitRes = (await findRoute(
        'POST',
        '/conversations/:id/turns',
      ).handle(
        makeReq({
          method: 'POST',
          path: `/conversations/${convId}/turns`,
          params: { id: convId },
          body: { text: 'Hi', clientRequestId: 'req-1' },
        }),
      )) as HostJsonResponse;
      expect(submitRes.status).toBe(202);

      const dupRes = (await findRoute(
        'POST',
        '/conversations/:id/turns',
      ).handle(
        makeReq({
          method: 'POST',
          path: `/conversations/${convId}/turns`,
          params: { id: convId },
          body: { text: 'Hi', clientRequestId: 'req-1' },
        }),
      )) as HostJsonResponse;
      expect(dupRes.status).toBe(200);
      expect((dupRes.body as { duplicate: boolean }).duplicate).toBe(true);

      await new Promise((r) => setTimeout(r, 80));

      const detailRes = (await findRoute('GET', '/conversations/:id').handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}`,
          params: { id: convId },
        }),
      )) as HostJsonResponse;
      expect(detailRes.status).toBe(200);
      const detail = detailRes.body as {
        messages: { role: string; text: string }[];
        latestSeq: number;
      };
      expect(detail.messages.map((m) => m.text)).toEqual(['Hi', 'Reply: Hi']);
      expect(detail.latestSeq).toBeGreaterThanOrEqual(4);

      const sseRes = (await findRoute(
        'GET',
        '/conversations/:id/events',
      ).handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}/events`,
          params: { id: convId },
          headers: { 'last-event-id': '1' },
        }),
      )) as HostSseResponse;
      expect(sseRes.kind).toBe('sse');

      const replayed: HostSseEvent[] = [];
      let onCloseCb: (() => void) | undefined;
      await sseRes.stream({
        send(ev) {
          replayed.push(ev);
        },
        comment() {},
        close() {},
        onClose(cb) {
          onCloseCb = cb;
        },
      });
      onCloseCb?.();

      expect(replayed.length).toBeGreaterThanOrEqual(3);
      expect(Number(replayed[0].id)).toBe(2);
      expect(replayed.some((e) => e.event === 'turn.completed')).toBe(true);
    } finally {
      await plugin.stop?.();
    }
  });
});
