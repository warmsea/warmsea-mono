import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AgentProvider,
  AgentSession,
  OpenSessionRequest,
  PromptRequest,
  ProviderCapabilities,
  SessionConfigOption,
  SetSessionConfigRequest,
  TurnEvent,
} from '@warmsea/octo-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../src/server.js';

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
          yield { type: 'text.delta', text: `Echo: ${request.input}` };
          yield { type: 'completed', resumeToken: 'tok-server-1' };
        },
        async cancel() {},
        async close() {},
      };
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('createServer', () => {
  it('enforces Origin guard on mutating /api/* calls and mounts /api/chat over real HTTP + SSE', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'octo-server-test-'));
    const staticDir = mkdtempSync(join(tmpdir(), 'octo-server-static-'));
    tempDirs.push(dataDir, staticDir);
    writeFileSync(
      join(staticDir, 'index.html'),
      '<html><body>Octo</body></html>',
    );

    const server = await createServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      staticDir,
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
          return id === 'fake' ? makeFakeProvider() : undefined;
        },
        async getDescriptor(id) {
          return id === 'fake'
            ? { id: 'fake', label: 'Fake', capabilities: caps, available: true }
            : undefined;
        },
      },
    });

    try {
      const origin = server.url;

      // Static SPA served
      const indexRes = await fetch(`${origin}/`);
      expect(indexRes.status).toBe(200);
      expect(await indexRes.text()).toContain('Octo');

      // Health & capability discovery
      const healthRes = await fetch(`${origin}/api/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as {
        ok: boolean;
        capabilities: { id: string; basePath: string }[];
      };
      expect(health.ok).toBe(true);
      expect(health.capabilities).toEqual([
        { id: 'chat', basePath: '/api/chat' },
      ]);

      // Missing Origin on POST rejected with 403
      const noOriginRes = await fetch(`${origin}/api/chat/conversations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ providerId: 'fake' }),
      });
      expect(noOriginRes.status).toBe(403);

      // Foreign Origin on POST rejected with 403
      const evilOriginRes = await fetch(`${origin}/api/chat/conversations`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
        },
        body: JSON.stringify({ providerId: 'fake' }),
      });
      expect(evilOriginRes.status).toBe(403);

      // Same-origin POST succeeds
      const createRes = await fetch(`${origin}/api/chat/conversations`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({ providerId: 'fake' }),
      });
      expect(createRes.status).toBe(201);
      const { conversation } = (await createRes.json()) as {
        conversation: { id: string };
      };

      const turnRes = await fetch(
        `${origin}/api/chat/conversations/${conversation.id}/turns`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({ text: 'Hello HTTP', clientRequestId: 'r-1' }),
        },
      );
      expect(turnRes.status).toBe(202);

      // Stream SSE until turn.completed
      const abort = new AbortController();
      const sseRes = await fetch(
        `${origin}/api/chat/conversations/${conversation.id}/events?afterSeq=0`,
        { signal: abort.signal },
      );
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!buffer.includes('event: turn.completed')) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
      abort.abort();
      expect(buffer).toContain('Echo: Hello HTTP');

      // Malformed percent-encoding returns 400 instead of hanging
      const badEncodingRes = await fetch(
        `${origin}/api/chat/conversations/%E0%A4%A`,
      );
      expect(badEncodingRes.status).toBe(400);

      // Backslash/UNC-style static paths are rejected
      const uncRes = await fetch(`${origin}/%5C%5Cserver%5Cshare%5Cfile.txt`);
      expect(uncRes.status).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('enforces Origin guard on PATCH /api/chat/conversations/:id/config and round-trips config updates', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'octo-server-config-test-'));
    tempDirs.push(dataDir);

    let options: SessionConfigOption[] = [
      {
        id: 'model',
        category: 'model',
        label: 'Model',
        currentValue: 'default',
        options: [
          { value: 'default', label: 'Default' },
          { value: 'fast', label: 'Fast' },
        ],
      },
    ];
    const provider: AgentProvider = {
      async describe() {
        return caps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        return {
          binding: { branch: req.branch, tip: null, resumeToken: 'tok-cfg' },
          capabilities: caps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          getConfigOptions() {
            return options;
          },
          async setConfigOption(request: SetSessionConfigRequest) {
            options = options.map((opt) =>
              opt.id === request.optionId
                ? { ...opt, currentValue: request.value }
                : opt,
            );
            return options;
          },
          async close() {},
        };
      },
    };

    const server = await createServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      providers: {
        async list() {
          return [
            { id: 'cfg', label: 'Cfg', capabilities: caps, available: true },
          ];
        },
        get(id) {
          return id === 'cfg' ? provider : undefined;
        },
        async getDescriptor(id) {
          return id === 'cfg'
            ? { id: 'cfg', label: 'Cfg', capabilities: caps, available: true }
            : undefined;
        },
      },
    });

    try {
      const origin = server.url;
      const createRes = await fetch(`${origin}/api/chat/conversations`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({ providerId: 'cfg' }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as {
        conversation: { id: string };
        configOptions: SessionConfigOption[];
      };
      expect(created.configOptions[0].currentValue).toBe('default');

      // Missing Origin on PATCH rejected with 403
      const noOriginPatch = await fetch(
        `${origin}/api/chat/conversations/${created.conversation.id}/config`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ optionId: 'model', value: 'fast' }),
        },
      );
      expect(noOriginPatch.status).toBe(403);

      // Foreign Origin on PATCH rejected with 403
      const evilOriginPatch = await fetch(
        `${origin}/api/chat/conversations/${created.conversation.id}/config`,
        {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            origin: 'https://evil.example',
          },
          body: JSON.stringify({ optionId: 'model', value: 'fast' }),
        },
      );
      expect(evilOriginPatch.status).toBe(403);

      // Same-origin PATCH succeeds
      const okPatch = await fetch(
        `${origin}/api/chat/conversations/${created.conversation.id}/config`,
        {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            origin,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({ optionId: 'model', value: 'fast' }),
        },
      );
      expect(okPatch.status).toBe(200);
      const updated = (await okPatch.json()) as {
        configOptions: SessionConfigOption[];
      };
      expect(updated.configOptions[0].currentValue).toBe('fast');
    } finally {
      await server.close();
    }
  });
});
