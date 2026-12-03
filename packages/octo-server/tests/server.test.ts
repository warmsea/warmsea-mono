import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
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
import type { HostPlugin } from '@warmsea/octo-chat';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../src/server.js';

function rawHttpRequest(options: {
  port: number;
  host?: string;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: options.host ?? '127.0.0.1',
        port: options.port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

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

  it('rejects requests with disallowed Host headers to prevent DNS rebinding', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'octo-server-host-test-'));
    const staticDir = mkdtempSync(join(tmpdir(), 'octo-server-host-static-'));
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
          return [];
        },
        get() {
          return undefined;
        },
        async getDescriptor() {
          return undefined;
        },
      },
    });

    try {
      // Bound loopback host:port succeeds
      const okIp = await rawHttpRequest({
        port: server.port,
        path: '/api/health',
        headers: { host: `127.0.0.1:${server.port}` },
      });
      expect(okIp.status).toBe(200);

      // Localhost alias with bound port succeeds (case-insensitive)
      const okLocalhost = await rawHttpRequest({
        port: server.port,
        path: '/api/health',
        headers: { host: `LOCALHOST:${server.port}` },
      });
      expect(okLocalhost.status).toBe(200);

      // DNS-rebound Host on GET /api/health rejected with 403
      const evilHealth = await rawHttpRequest({
        port: server.port,
        path: '/api/health',
        headers: { host: `evil.example:${server.port}` },
      });
      expect(evilHealth.status).toBe(403);
      expect(JSON.parse(evilHealth.body)).toMatchObject({
        error: 'forbidden_host',
      });

      // DNS-rebound Host on GET /api/chat/conversations rejected with 403
      const evilConversations = await rawHttpRequest({
        port: server.port,
        path: '/api/chat/conversations',
        headers: { host: `rebind.attacker:${server.port}` },
      });
      expect(evilConversations.status).toBe(403);

      // DNS-rebound Host on SSE endpoint rejected with 403
      const evilSse = await rawHttpRequest({
        port: server.port,
        path: '/api/chat/conversations/conv-1/events?afterSeq=0',
        headers: { host: `rebind.attacker:${server.port}` },
      });
      expect(evilSse.status).toBe(403);

      // Loopback host with wrong port rejected with 403
      const wrongPort = await rawHttpRequest({
        port: server.port,
        path: '/api/health',
        headers: { host: '127.0.0.1:1' },
      });
      expect(wrongPort.status).toBe(403);

      // DNS-rebound Host on static asset rejected with 403
      const evilStatic = await rawHttpRequest({
        port: server.port,
        path: '/',
        headers: { host: `rebind.attacker:${server.port}` },
      });
      expect(evilStatic.status).toBe(403);
    } finally {
      await server.close();
    }
  });

  it('does not abort POST/PATCH req.signal after body read, and aborts on premature client disconnect', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'octo-server-abort-test-'));
    tempDirs.push(dataDir);

    let postAbortedEvents = 0;
    let patchAbortedEvents = 0;
    let hangAbortedResolve: (() => void) | undefined;
    const hangAborted = new Promise<void>((resolve) => {
      hangAbortedResolve = resolve;
    });
    let hangEnteredResolve: (() => void) | undefined;
    const hangEntered = new Promise<void>((resolve) => {
      hangEnteredResolve = resolve;
    });

    const probePlugin: HostPlugin = {
      id: 'probe',
      basePath: '/api/probe',
      routes: [
        {
          method: 'POST',
          pattern: '/echo',
          async handle(req) {
            req.signal.addEventListener('abort', () => {
              postAbortedEvents += 1;
            });
            const body = await req.json<{ msg: string }>();
            await new Promise((r) => setTimeout(r, 20));
            return {
              status: 200,
              body: {
                msg: body.msg,
                abortedDuringHandler: req.signal.aborted,
              },
            };
          },
        },
        {
          method: 'PATCH',
          pattern: '/echo',
          async handle(req) {
            req.signal.addEventListener('abort', () => {
              patchAbortedEvents += 1;
            });
            const body = await req.json<{ msg: string }>();
            await new Promise((r) => setTimeout(r, 20));
            return {
              status: 200,
              body: {
                msg: body.msg,
                abortedDuringHandler: req.signal.aborted,
              },
            };
          },
        },
        {
          method: 'POST',
          pattern: '/hang',
          async handle(req) {
            await req.json();
            req.signal.addEventListener('abort', () => {
              hangAbortedResolve?.();
            });
            hangEnteredResolve?.();
            await hangAborted;
            return { status: 200, body: { aborted: req.signal.aborted } };
          },
        },
      ],
    };

    const server = await createServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      plugins: [probePlugin],
      providers: {
        async list() {
          return [];
        },
        get() {
          return undefined;
        },
        async getDescriptor() {
          return undefined;
        },
      },
    });

    try {
      const origin = server.url;

      const postRes = await fetch(`${origin}/api/probe/echo`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ msg: 'hello-post' }),
      });
      expect(postRes.status).toBe(200);
      expect(await postRes.json()).toEqual({
        msg: 'hello-post',
        abortedDuringHandler: false,
      });
      expect(postAbortedEvents).toBe(0);

      const patchRes = await fetch(`${origin}/api/probe/echo`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ msg: 'hello-patch' }),
      });
      expect(patchRes.status).toBe(200);
      expect(await patchRes.json()).toEqual({
        msg: 'hello-patch',
        abortedDuringHandler: false,
      });
      expect(patchAbortedEvents).toBe(0);

      // Premature client disconnect while handler is in-flight aborts req.signal
      const abort = new AbortController();
      const hangPromise = fetch(`${origin}/api/probe/hang`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ wait: true }),
        signal: abort.signal,
      }).catch(() => undefined);

      await hangEntered;
      abort.abort();
      await Promise.race([
        hangAborted,
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error('Expected signal abort on disconnect')),
            2000,
          ),
        ),
      ]);
      await hangPromise;
    } finally {
      await server.close();
    }
  });

  it('cleans up SSE streams on client disconnect via res.on(close) without premature close', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'octo-server-sse-test-'));
    tempDirs.push(dataDir);

    let onCloseCount = 0;
    let closeResolve: (() => void) | undefined;
    const onCloseFired = new Promise<void>((resolve) => {
      closeResolve = resolve;
    });

    const ssePlugin: HostPlugin = {
      id: 'sse-probe',
      basePath: '/api/sse-probe',
      routes: [
        {
          method: 'POST',
          pattern: '/stream',
          async handle(req) {
            const body = await req.json<{ topic: string }>();
            return {
              kind: 'sse',
              async stream(writer) {
                writer.onClose(() => {
                  onCloseCount += 1;
                  closeResolve?.();
                });
                writer.send({ event: 'ready', data: { topic: body.topic } });
              },
            };
          },
        },
      ],
    };

    const server = await createServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      plugins: [ssePlugin],
      providers: {
        async list() {
          return [];
        },
        get() {
          return undefined;
        },
        async getDescriptor() {
          return undefined;
        },
      },
    });

    try {
      const origin = server.url;
      const abort = new AbortController();
      const res = await fetch(`${origin}/api/sse-probe/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ topic: 'updates' }),
        signal: abort.signal,
      });
      expect(res.status).toBe(200);

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let chunkText = '';
      while (!chunkText.includes('event: ready')) {
        const { value, done } = await reader.read();
        if (done) break;
        chunkText += decoder.decode(value, { stream: true });
      }
      expect(chunkText).toContain('"topic":"updates"');
      // After POST body is consumed and initial SSE event is delivered, stream must still be open
      expect(onCloseCount).toBe(0);

      // Disconnecting client triggers SSE cleanup once
      abort.abort();
      await Promise.race([
        onCloseFired,
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error('Expected SSE onClose to fire')),
            2000,
          ),
        ),
      ]);
      expect(onCloseCount).toBe(1);
    } finally {
      await server.close();
    }
  });

  it('serves static assets, SPA fallback, HEAD requests, and 404 asynchronously', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'octo-server-static-async-'));
    const staticDir = mkdtempSync(join(tmpdir(), 'octo-server-static-dir-'));
    tempDirs.push(dataDir, staticDir);

    mkdirSync(join(staticDir, 'assets'), { recursive: true });
    writeFileSync(
      join(staticDir, 'index.html'),
      '<!doctype html><html><body>SPA Index</body></html>',
    );
    writeFileSync(
      join(staticDir, 'assets', 'app.js'),
      'export const ready = true;\n',
    );

    const server = await createServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      staticDir,
      providers: {
        async list() {
          return [];
        },
        get() {
          return undefined;
        },
        async getDescriptor() {
          return undefined;
        },
      },
    });

    try {
      const origin = server.url;

      const [jsRes, spaRes, headRes, dirFallbackRes] = await Promise.all([
        fetch(`${origin}/assets/app.js`),
        fetch(`${origin}/conversations/abc-123`),
        fetch(`${origin}/assets/app.js`, { method: 'HEAD' }),
        fetch(`${origin}/assets`),
      ]);

      expect(jsRes.status).toBe(200);
      expect(jsRes.headers.get('content-type')).toContain('text/javascript');
      expect(await jsRes.text()).toBe('export const ready = true;\n');

      expect(spaRes.status).toBe(200);
      expect(spaRes.headers.get('content-type')).toContain('text/html');
      expect(await spaRes.text()).toContain('SPA Index');

      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('content-length')).toBe(
        String(Buffer.byteLength('export const ready = true;\n')),
      );
      expect(await headRes.text()).toBe('');

      // Directory request falls back to index.html
      expect(dirFallbackRes.status).toBe(200);
      expect(await dirFallbackRes.text()).toContain('SPA Index');

      // Missing fallback returns 404
      rmSync(join(staticDir, 'index.html'));
      const missingRes = await fetch(`${origin}/does-not-exist`);
      expect(missingRes.status).toBe(404);
    } finally {
      await server.close();
    }
  });
});
