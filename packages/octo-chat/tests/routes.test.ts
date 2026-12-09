import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AgentProviderRegistry,
  ProviderError,
  type AgentProvider,
  type AgentSession,
  type OpenSessionRequest,
  type PromptRequest,
  type ProviderCapabilities,
  type SessionConfigOption,
  type SetSessionConfigRequest,
  type TurnEvent,
} from '@warmsea/octo-agent-sdk';
import type {
  HttpJsonResponse,
  HttpMethod,
  HttpRequest,
  HttpSseEvent,
  HttpSseResponse,
} from '@warmsea/reef-server';
import { afterEach, describe, expect, it } from 'vitest';
import { createChatRoutes } from '../src/routes.js';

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
  method: HttpMethod;
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
}): HttpRequest {
  const controller = new AbortController();
  const query = new URLSearchParams(init.query ?? {});
  const url = new URL(
    `http://127.0.0.1${init.path}${query.size > 0 ? `?${query.toString()}` : ''}`,
  );
  const serialized = init.body === undefined ? '' : JSON.stringify(init.body);
  return {
    method: init.method,
    url,
    pathname: init.path,
    params: init.params ?? {},
    query,
    headers: init.headers ?? {},
    body: new ReadableStream({
      start(c) {
        if (serialized.length > 0) {
          c.enqueue(new TextEncoder().encode(serialized));
        }
        c.close();
      },
    }),
    async json<T>() {
      return init.body as T;
    },
    async text() {
      return serialized;
    },
    async bytes() {
      return new TextEncoder().encode(serialized);
    },
    signal: controller.signal,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('createChatRoutes routes', () => {
  it('handles conversation lifecycle, idempotent turn submission, and SSE replay via Last-Event-ID', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-routes-'));
    tempDirs.push(dir);
    const provider = makeFakeProvider();
    const plugin = createChatRoutes({
      dataDir: dir,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      providers: new AgentProviderRegistry([
        { id: 'fake', label: 'Fake', provider },
      ]),
    });
    await plugin.start();
    try {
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
      )) as HttpJsonResponse;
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
      )) as HttpJsonResponse;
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
      )) as HttpJsonResponse;
      expect(dupRes.status).toBe(200);
      expect((dupRes.body as { duplicate: boolean }).duplicate).toBe(true);

      await new Promise((r) => setTimeout(r, 80));

      const detailRes = (await findRoute('GET', '/conversations/:id').handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}`,
          params: { id: convId },
        }),
      )) as HttpJsonResponse;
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
      )) as HttpSseResponse;
      expect(sseRes.kind).toBe('sse');

      const replayed: HttpSseEvent[] = [];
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

  it('eagerly opens session with configOptions and handles PATCH /conversations/:id/config (including mid-turn and errors)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-config-routes-'));
    tempDirs.push(dir);

    let openCount = 0;
    let releaseTurn: (() => void) | undefined;
    let configOptions: SessionConfigOption[] = [
      {
        id: 'model',
        category: 'model',
        label: 'Model',
        currentValue: 'fast',
        options: [
          { value: 'fast', label: 'Fast' },
          { value: 'deep', label: 'Deep' },
        ],
      },
      {
        id: 'effort',
        category: 'effort',
        label: 'Effort',
        currentValue: 'low',
        options: [
          { value: 'low', label: 'Low' },
          { value: 'high', label: 'High' },
        ],
      },
    ];

    const configurableProvider: AgentProvider = {
      async describe() {
        return caps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCount += 1;
        return {
          binding: { branch: req.branch, tip: null, resumeToken: 'tok-cfg' },
          capabilities: caps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'text.delta', text: 'working...' };
            await new Promise<void>((resolve) => {
              releaseTurn = resolve;
            });
            yield { type: 'completed', resumeToken: 'tok-cfg' };
          },
          async cancel() {},
          getConfigOptions() {
            return configOptions;
          },
          async setConfigOption(request: SetSessionConfigRequest) {
            const target = configOptions.find(
              (opt) => opt.id === request.optionId,
            );
            if (!target) {
              throw new ProviderError(
                'invalid_request',
                `Unknown option "${request.optionId}".`,
              );
            }
            if (!target.options.some((o) => o.value === request.value)) {
              throw new ProviderError(
                'invalid_request',
                `Unsupported value "${request.value}".`,
              );
            }
            if (request.optionId === 'model' && request.value === 'deep') {
              configOptions = [
                { ...configOptions[0], currentValue: 'deep' },
                {
                  id: 'effort',
                  category: 'effort',
                  label: 'Effort',
                  currentValue: 'high',
                  options: [
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                  ],
                },
              ];
            } else {
              configOptions = configOptions.map((opt) =>
                opt.id === request.optionId
                  ? { ...opt, currentValue: request.value }
                  : opt,
              );
            }
            return configOptions;
          },
          async close() {},
        };
      },
    };

    const basicProvider = makeFakeProvider();
    const plugin = createChatRoutes({
      dataDir: dir,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      providers: new AgentProviderRegistry([
        { id: 'cfg', label: 'Cfg', provider: configurableProvider },
        { id: 'basic', label: 'Basic', provider: basicProvider },
      ]),
    });
    await plugin.start?.();

    try {
      const findRoute = (method: string, pattern: string) => {
        const route = plugin.routes.find(
          (r) => r.method === method && r.pattern === pattern,
        );
        if (!route) throw new Error(`Missing route ${method} ${pattern}`);
        return route;
      };

      // POST /conversations eagerly opens session and returns configOptions
      const createRes = (await findRoute('POST', '/conversations').handle(
        makeReq({
          method: 'POST',
          path: '/conversations',
          body: { providerId: 'cfg' },
        }),
      )) as HttpJsonResponse;
      expect(createRes.status).toBe(201);
      const createdBody = createRes.body as {
        conversation: { id: string; sessionState: string };
        configOptions: SessionConfigOption[];
      };
      expect(createdBody.conversation.sessionState).toBe('ready');
      expect(createdBody.configOptions).toHaveLength(2);
      expect(openCount).toBe(1);
      const convId = createdBody.conversation.id;

      // GET /conversations/:id returns configOptions without reopening
      const getRes = (await findRoute('GET', '/conversations/:id').handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}`,
          params: { id: convId },
        }),
      )) as HttpJsonResponse;
      expect(getRes.status).toBe(200);
      expect(
        (getRes.body as { configOptions: SessionConfigOption[] }).configOptions,
      ).toHaveLength(2);
      expect(openCount).toBe(1);

      // Start SSE stream before PATCH
      const sseRes = (await findRoute(
        'GET',
        '/conversations/:id/events',
      ).handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}/events`,
          params: { id: convId },
          query: { afterSeq: '0' },
        }),
      )) as HttpSseResponse;
      const streamed: HttpSseEvent[] = [];
      let closeSse: (() => void) | undefined;
      await sseRes.stream({
        send(ev) {
          streamed.push(ev);
        },
        comment() {},
        close() {},
        onClose(cb) {
          closeSse = cb;
        },
      });

      // PATCH /conversations/:id/config updates model and dependent effort option
      const patchRes = (await findRoute(
        'PATCH',
        '/conversations/:id/config',
      ).handle(
        makeReq({
          method: 'PATCH',
          path: `/conversations/${convId}/config`,
          params: { id: convId },
          body: { optionId: 'model', value: 'deep' },
        }),
      )) as HttpJsonResponse;
      expect(patchRes.status).toBe(200);
      const patched = patchRes.body as { configOptions: SessionConfigOption[] };
      expect(patched.configOptions[0].currentValue).toBe('deep');
      expect(patched.configOptions[1].currentValue).toBe('high');
      expect(streamed.some((e) => e.event === 'session.config')).toBe(true);

      // Mid-turn PATCH succeeds while a turn is streaming
      const turnRes = (await findRoute(
        'POST',
        '/conversations/:id/turns',
      ).handle(
        makeReq({
          method: 'POST',
          path: `/conversations/${convId}/turns`,
          params: { id: convId },
          body: { text: 'Stream now', clientRequestId: 'req-stream' },
        }),
      )) as HttpJsonResponse;
      expect(turnRes.status).toBe(202);
      await new Promise((r) => setTimeout(r, 30));

      const midTurnPatch = (await findRoute(
        'PATCH',
        '/conversations/:id/config',
      ).handle(
        makeReq({
          method: 'PATCH',
          path: `/conversations/${convId}/config`,
          params: { id: convId },
          body: { optionId: 'effort', value: 'medium' },
        }),
      )) as HttpJsonResponse;
      expect(midTurnPatch.status).toBe(200);
      expect(
        (midTurnPatch.body as { configOptions: SessionConfigOption[] })
          .configOptions[1].currentValue,
      ).toBe('medium');

      releaseTurn?.();
      await new Promise((r) => setTimeout(r, 30));
      closeSse?.();

      // Error handling: 400 invalid body
      const badBodyRes = (await findRoute(
        'PATCH',
        '/conversations/:id/config',
      ).handle(
        makeReq({
          method: 'PATCH',
          path: `/conversations/${convId}/config`,
          params: { id: convId },
          body: { optionId: '', value: 'deep' },
        }),
      )) as HttpJsonResponse;
      expect(badBodyRes.status).toBe(400);

      // Error handling: 400 invalid option value
      const badOptRes = (await findRoute(
        'PATCH',
        '/conversations/:id/config',
      ).handle(
        makeReq({
          method: 'PATCH',
          path: `/conversations/${convId}/config`,
          params: { id: convId },
          body: { optionId: 'model', value: 'unknown' },
        }),
      )) as HttpJsonResponse;
      expect(badOptRes.status).toBe(400);

      // Error handling: 404 missing conversation
      const missingRes = (await findRoute(
        'PATCH',
        '/conversations/:id/config',
      ).handle(
        makeReq({
          method: 'PATCH',
          path: '/conversations/missing-id/config',
          params: { id: 'missing-id' },
          body: { optionId: 'model', value: 'fast' },
        }),
      )) as HttpJsonResponse;
      expect(missingRes.status).toBe(404);

      // Error handling: 400 unsupported provider
      const basicConvRes = (await findRoute('POST', '/conversations').handle(
        makeReq({
          method: 'POST',
          path: '/conversations',
          body: { providerId: 'basic' },
        }),
      )) as HttpJsonResponse;
      const basicConvId = (
        basicConvRes.body as { conversation: { id: string } }
      ).conversation.id;
      const unsupportedRes = (await findRoute(
        'PATCH',
        '/conversations/:id/config',
      ).handle(
        makeReq({
          method: 'PATCH',
          path: `/conversations/${basicConvId}/config`,
          params: { id: basicConvId },
          body: { optionId: 'model', value: 'fast' },
        }),
      )) as HttpJsonResponse;
      expect(unsupportedRes.status).toBe(400);

      // Error handling: 409 session_lost when resume fails
      const lostDir = mkdtempSync(join(tmpdir(), 'octo-chat-config-lost-'));
      tempDirs.push(lostDir);
      let failResume = false;
      const resumableProvider: AgentProvider = {
        async describe() {
          return caps;
        },
        async open(req: OpenSessionRequest): Promise<AgentSession> {
          if (req.start === 'resume' && failResume) {
            throw new ProviderError('context_unavailable', 'Session missing');
          }
          return {
            binding: { branch: req.branch, tip: null, resumeToken: 'tok-lost' },
            capabilities: caps,
            async *prompt(): AsyncIterable<TurnEvent> {
              yield { type: 'completed', resumeToken: 'tok-lost' };
            },
            async cancel() {},
            getConfigOptions() {
              return configOptions;
            },
            async setConfigOption() {
              return configOptions;
            },
            async close() {},
          };
        },
      };
      const lostPlugin1 = createChatRoutes({
        dataDir: lostDir,
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        providers: new AgentProviderRegistry([
          { id: 'res', label: 'Res', provider: resumableProvider },
        ]),
      });
      await lostPlugin1.start?.();
      const lostCreate = (await lostPlugin1.routes
        .find((r) => r.method === 'POST' && r.pattern === '/conversations')!
        .handle(
          makeReq({
            method: 'POST',
            path: '/conversations',
            body: { providerId: 'res' },
          }),
        )) as HttpJsonResponse;
      const lostConvId = (lostCreate.body as { conversation: { id: string } })
        .conversation.id;
      const lostTurnRes = (await lostPlugin1.routes
        .find(
          (r) =>
            r.method === 'POST' && r.pattern === '/conversations/:id/turns',
        )!
        .handle(
          makeReq({
            method: 'POST',
            path: `/conversations/${lostConvId}/turns`,
            params: { id: lostConvId },
            body: { text: 'Establish history', clientRequestId: 'req-lost-1' },
          }),
        )) as HttpJsonResponse;
      expect(lostTurnRes.status).toBe(202);
      await new Promise((r) => setTimeout(r, 30));
      await lostPlugin1.stop?.();

      failResume = true;
      const lostPlugin2 = createChatRoutes({
        dataDir: lostDir,
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        providers: new AgentProviderRegistry([
          { id: 'res', label: 'Res', provider: resumableProvider },
        ]),
      });
      await lostPlugin2.start?.();
      try {
        const lostPatch = (await lostPlugin2.routes
          .find(
            (r) =>
              r.method === 'PATCH' && r.pattern === '/conversations/:id/config',
          )!
          .handle(
            makeReq({
              method: 'PATCH',
              path: `/conversations/${lostConvId}/config`,
              params: { id: lostConvId },
              body: { optionId: 'model', value: 'fast' },
            }),
          )) as HttpJsonResponse;
        expect(lostPatch.status).toBe(409);
        expect((lostPatch.body as { error: string }).error).toBe(
          'session_lost',
        );
      } finally {
        await lostPlugin2.stop?.();
      }
    } finally {
      await plugin.stop?.();
    }
  });

  it('falls back to conversation.snapshot on SSE replay when missed events exceed maxReplayEvents and surfaces approval errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-snapshot-apr-'));
    tempDirs.push(dir);
    let releaseApproval: (() => void) | undefined;

    const approvalProvider: AgentProvider = {
      async describe() {
        return { ...caps, approvals: true };
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        return {
          binding: { branch: req.branch, tip: null, resumeToken: 'tok-sa' },
          capabilities: { ...caps, approvals: true },
          async *prompt(request: PromptRequest): AsyncIterable<TurnEvent> {
            if (request.input === 'ask') {
              yield {
                type: 'approval.requested',
                requestId: 'apr-http-1',
                action: 'Run rm',
                choices: ['allow', 'deny'],
              };
              await new Promise<void>((r) => {
                releaseApproval = r;
              });
            }
            yield { type: 'text.delta', text: 'done' };
            yield { type: 'completed', resumeToken: 'tok-sa' };
          },
          async decide() {
            throw new ProviderError('upstream_failure', 'Bridge disconnected');
          },
          async cancel() {
            releaseApproval?.();
          },
          async close() {
            releaseApproval?.();
          },
        };
      },
    };

    const plugin = createChatRoutes(
      {
        dataDir: dir,
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        providers: new AgentProviderRegistry([
          { id: 'apr', label: 'Apr', provider: approvalProvider },
        ]),
      },
      { maxReplayEvents: 2 },
    );
    await plugin.start?.();
    try {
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
          body: { providerId: 'apr' },
        }),
      )) as HttpJsonResponse;
      const convId = (createRes.body as { conversation: { id: string } })
        .conversation.id;

      // Submit a turn that requests approval
      await findRoute('POST', '/conversations/:id/turns').handle(
        makeReq({
          method: 'POST',
          path: `/conversations/${convId}/turns`,
          params: { id: convId },
          body: { text: 'ask', clientRequestId: 'req-ask' },
        }),
      );
      await new Promise((r) => setTimeout(r, 40));

      const detailRes = (await findRoute('GET', '/conversations/:id').handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}`,
          params: { id: convId },
        }),
      )) as HttpJsonResponse;
      const approvals = (
        detailRes.body as { pendingApprovals: Array<{ id: string }> }
      ).pendingApprovals;
      expect(approvals).toHaveLength(1);

      // POST /approvals/:approvalId/decision returns 502 on provider error, not 200
      const decideRes = (await findRoute(
        'POST',
        '/approvals/:approvalId/decision',
      ).handle(
        makeReq({
          method: 'POST',
          path: `/approvals/${approvals[0].id}/decision`,
          params: { approvalId: approvals[0].id },
          body: { choice: 'allow' },
        }),
      )) as HttpJsonResponse;
      expect(decideRes.status).toBe(502);
      expect((decideRes.body as { error: string }).error).toBe(
        'upstream_failure',
      );

      // Approval remains pending
      const afterFail = (await findRoute('GET', '/conversations/:id').handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}`,
          params: { id: convId },
        }),
      )) as HttpJsonResponse;
      expect(
        (afterFail.body as { pendingApprovals: Array<{ id: string }> })
          .pendingApprovals,
      ).toHaveLength(1);

      // SSE replay with afterSeq=0 exceeds maxReplayEvents=2 -> emits conversation.snapshot
      const sseRes = (await findRoute(
        'GET',
        '/conversations/:id/events',
      ).handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}/events`,
          params: { id: convId },
          query: { afterSeq: '0' },
        }),
      )) as HttpSseResponse;
      const replayed: HttpSseEvent[] = [];
      let closeSse: (() => void) | undefined;
      await sseRes.stream({
        send(ev) {
          replayed.push(ev);
        },
        comment() {},
        close() {},
        onClose(cb) {
          closeSse = cb;
        },
      });
      closeSse?.();

      expect(replayed).toHaveLength(1);
      expect(replayed[0].event).toBe('conversation.snapshot');
      expect(
        (
          replayed[0].data as {
            payload: { snapshot: { conversation: { id: string } } };
          }
        ).payload.snapshot.conversation.id,
      ).toBe(convId);
      expect(
        'providerBindingJson' in
          (
            replayed[0].data as {
              payload: { snapshot: { conversation: Record<string, unknown> } };
            }
          ).payload.snapshot.conversation,
      ).toBe(false);
    } finally {
      await plugin.stop?.();
    }
  });

  it('strips internal providerBindingJson from all HTTP JSON conversation responses and SSE events', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-wire-dto-'));
    tempDirs.push(dir);
    const provider = makeFakeProvider();
    const plugin = createChatRoutes({
      dataDir: dir,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      providers: new AgentProviderRegistry([
        { id: 'fake', label: 'Fake', provider },
      ]),
    });
    await plugin.start?.();
    try {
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
      )) as HttpJsonResponse;
      expect(createRes.status).toBe(201);
      const createdConv = (
        createRes.body as { conversation: Record<string, unknown> }
      ).conversation;
      expect('providerBindingJson' in createdConv).toBe(false);
      const convId = String(createdConv.id);

      const listRes = (await findRoute('GET', '/conversations').handle(
        makeReq({ method: 'GET', path: '/conversations' }),
      )) as HttpJsonResponse;
      expect(listRes.status).toBe(200);
      const listed = (
        listRes.body as { conversations: Array<Record<string, unknown>> }
      ).conversations;
      expect(listed).toHaveLength(1);
      expect('providerBindingJson' in listed[0]).toBe(false);

      const getRes = (await findRoute('GET', '/conversations/:id').handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}`,
          params: { id: convId },
        }),
      )) as HttpJsonResponse;
      expect(getRes.status).toBe(200);
      expect(
        'providerBindingJson' in
          (getRes.body as { conversation: Record<string, unknown> })
            .conversation,
      ).toBe(false);

      // Submit a turn so conversation.updated is emitted when title is derived
      await findRoute('POST', '/conversations/:id/turns').handle(
        makeReq({
          method: 'POST',
          path: `/conversations/${convId}/turns`,
          params: { id: convId },
          body: { text: 'Summarize quarterly report', clientRequestId: 'r-1' },
        }),
      );
      await new Promise((r) => setTimeout(r, 80));

      const sseRes = (await findRoute(
        'GET',
        '/conversations/:id/events',
      ).handle(
        makeReq({
          method: 'GET',
          path: `/conversations/${convId}/events`,
          params: { id: convId },
          query: { afterSeq: '0' },
        }),
      )) as HttpSseResponse;
      const replayed: HttpSseEvent[] = [];
      let closeSse: (() => void) | undefined;
      await sseRes.stream({
        send(ev) {
          replayed.push(ev);
        },
        comment() {},
        close() {},
        onClose(cb) {
          closeSse = cb;
        },
      });
      closeSse?.();

      const updatedEvent = replayed.find(
        (ev) => ev.event === 'conversation.updated',
      );
      expect(updatedEvent).toBeDefined();
      const updatedPayload = (
        updatedEvent!.data as {
          payload: { conversation?: Record<string, unknown> };
        }
      ).payload;
      expect(updatedPayload.conversation).toBeDefined();
      expect('providerBindingJson' in updatedPayload.conversation!).toBe(false);
    } finally {
      await plugin.stop?.();
    }
  });

  it('reads, validates, updates, clears, and persists chat settings via GET/PATCH /settings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-settings-routes-'));
    tempDirs.push(dir);
    const provider = makeFakeProvider();
    const plugin = createChatRoutes(
      {
        dataDir: dir,
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        providers: new AgentProviderRegistry([
          { id: 'fake', label: 'Fake', provider },
        ]),
      },
      {
        defaultSettings: {
          defaultProvider: 'fake',
          defaultModel: 'gpt-5',
        },
      },
    );
    await plugin.start();
    try {
      const findRoute = (method: string, pattern: string) => {
        const route = plugin.routes.find(
          (r) => r.method === method && r.pattern === pattern,
        );
        if (!route) throw new Error(`Missing route ${method} ${pattern}`);
        return route;
      };

      const initialRes = (await findRoute('GET', '/settings').handle(
        makeReq({ method: 'GET', path: '/settings' }),
      )) as HttpJsonResponse;
      expect(initialRes.status).toBe(200);
      expect(initialRes.body).toEqual({
        settings: {
          defaultProvider: 'fake',
          defaultModel: 'gpt-5',
        },
      });

      // Invalid relative defaultCwd returns 400
      const invalidCwdRes = (await findRoute('PATCH', '/settings').handle(
        makeReq({
          method: 'PATCH',
          path: '/settings',
          body: { defaultCwd: 'relative/workspace' },
        }),
      )) as HttpJsonResponse;
      expect(invalidCwdRes.status).toBe(400);
      expect((invalidCwdRes.body as { error: string }).error).toBe(
        'invalid_request',
      );

      // Valid PATCH persists all fields
      const patchRes = (await findRoute('PATCH', '/settings').handle(
        makeReq({
          method: 'PATCH',
          path: '/settings',
          body: {
            defaultProvider: 'copilot',
            defaultModel: 'claude-sonnet-4',
            defaultEffort: 'high',
            defaultContextWindow: '200k',
            defaultCwd: '/workspace/project',
          },
        }),
      )) as HttpJsonResponse;
      expect(patchRes.status).toBe(200);
      expect(patchRes.body).toEqual({
        settings: {
          defaultProvider: 'copilot',
          defaultModel: 'claude-sonnet-4',
          defaultEffort: 'high',
          defaultContextWindow: '200k',
          defaultCwd: '/workspace/project',
        },
      });

      // Clearing via null and empty string removes those keys
      const clearRes = (await findRoute('PATCH', '/settings').handle(
        makeReq({
          method: 'PATCH',
          path: '/settings',
          body: {
            defaultProvider: null,
            defaultEffort: '',
            defaultCwd: '   ',
          },
        }),
      )) as HttpJsonResponse;
      expect(clearRes.status).toBe(200);
      expect(clearRes.body).toEqual({
        settings: {
          defaultModel: 'claude-sonnet-4',
          defaultContextWindow: '200k',
        },
      });
    } finally {
      await plugin.stop();
    }
  });

  it('serves GET /providers/:providerId/config-options with model preview and 404/503 errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-provider-config-'));
    tempDirs.push(dir);

    const configurableProvider: AgentProvider = {
      async describe() {
        return caps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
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

        return {
          binding: { branch: req.branch, tip: null },
          capabilities: caps,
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
            }
            return options.map((o) => ({
              ...o,
              options: o.options.map((c) => ({ ...c })),
            }));
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const registry = new AgentProviderRegistry([
      { id: 'fake', label: 'Fake', provider: configurableProvider },
      {
        id: 'offline',
        label: 'Offline',
        unavailableReason: 'Missing credentials',
      },
    ]);

    const plugin = createChatRoutes({
      dataDir: dir,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      providers: registry,
    });
    await plugin.start();
    try {
      const route = plugin.routes.find(
        (r) =>
          r.method === 'GET' &&
          r.pattern === '/providers/:providerId/config-options',
      );
      if (!route) throw new Error('Missing config-options route');

      const defaultRes = (await route.handle(
        makeReq({
          method: 'GET',
          path: '/providers/fake/config-options',
          params: { providerId: 'fake' },
        }),
      )) as HttpJsonResponse;
      expect(defaultRes.status).toBe(200);
      expect(
        (
          defaultRes.body as { configOptions: SessionConfigOption[] }
        ).configOptions.map((o) => o.category),
      ).toEqual(['model', 'effort']);

      const modelPreviewRes = (await route.handle(
        makeReq({
          method: 'GET',
          path: '/providers/fake/config-options',
          params: { providerId: 'fake' },
          query: { model: 'claude-sonnet-4' },
        }),
      )) as HttpJsonResponse;
      expect(modelPreviewRes.status).toBe(200);
      expect(
        (
          modelPreviewRes.body as { configOptions: SessionConfigOption[] }
        ).configOptions.map((o) => o.category),
      ).toEqual(['model', 'effort', 'context_window']);

      const missingRes = (await route.handle(
        makeReq({
          method: 'GET',
          path: '/providers/unknown/config-options',
          params: { providerId: 'unknown' },
        }),
      )) as HttpJsonResponse;
      expect(missingRes.status).toBe(404);
      expect((missingRes.body as { error: string }).error).toBe(
        'provider_not_found',
      );

      const unavailableRes = (await route.handle(
        makeReq({
          method: 'GET',
          path: '/providers/offline/config-options',
          params: { providerId: 'offline' },
        }),
      )) as HttpJsonResponse;
      expect(unavailableRes.status).toBe(503);
      expect((unavailableRes.body as { error: string }).error).toBe(
        'provider_unavailable',
      );

      // Empty registry -> 503 no_provider_loaded
      registry.replaceAll([]);
      const emptyRes = (await route.handle(
        makeReq({
          method: 'GET',
          path: '/providers/fake/config-options',
          params: { providerId: 'fake' },
        }),
      )) as HttpJsonResponse;
      expect(emptyRes.status).toBe(503);
      expect((emptyRes.body as { error: string }).error).toBe(
        'no_provider_loaded',
      );
    } finally {
      await plugin.stop();
    }
  });

  it('switches provider on an empty conversation via PATCH /conversations/:id/provider and rejects after first turn', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-switch-provider-'));
    tempDirs.push(dir);

    function makeNamedProvider(
      modelValue: string,
      modelLabel: string,
    ): AgentProvider {
      return {
        async describe() {
          return caps;
        },
        async open(req: OpenSessionRequest): Promise<AgentSession> {
          const opts: SessionConfigOption[] = [
            {
              id: 'model',
              category: 'model',
              label: 'Model',
              currentValue: modelValue,
              options: [{ value: modelValue, label: modelLabel }],
            },
          ];
          return {
            binding: { branch: req.branch, tip: null },
            capabilities: caps,
            getConfigOptions() {
              return opts;
            },
            async *prompt(request: PromptRequest): AsyncIterable<TurnEvent> {
              yield {
                type: 'text.delta',
                text: `${modelValue}: ${request.input}`,
              };
              yield { type: 'completed', resumeToken: `tok-${modelValue}` };
            },
            async cancel() {},
            async close() {},
          };
        },
      };
    }

    const plugin = createChatRoutes({
      dataDir: dir,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      providers: new AgentProviderRegistry([
        {
          id: 'alpha',
          label: 'Alpha',
          provider: makeNamedProvider('alpha-1', 'Alpha 1'),
        },
        {
          id: 'beta',
          label: 'Beta',
          provider: makeNamedProvider('beta-1', 'Beta 1'),
        },
      ]),
    });
    await plugin.start();
    try {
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
          body: { providerId: 'alpha' },
        }),
      )) as HttpJsonResponse;
      expect(createRes.status).toBe(201);
      const convId = (createRes.body as { conversation: { id: string } })
        .conversation.id;

      // Switch provider before any messages are sent -> 200 with updated conversation & configOptions
      const switchRes = (await findRoute(
        'PATCH',
        '/conversations/:id/provider',
      ).handle(
        makeReq({
          method: 'PATCH',
          path: `/conversations/${convId}/provider`,
          params: { id: convId },
          body: { providerId: 'beta' },
        }),
      )) as HttpJsonResponse;
      expect(switchRes.status).toBe(200);
      const switchedBody = switchRes.body as {
        conversation: { id: string; providerId: string };
        configOptions: SessionConfigOption[];
      };
      expect(switchedBody.conversation.providerId).toBe('beta');
      expect(switchedBody.configOptions[0]?.currentValue).toBe('beta-1');

      // Submit first turn -> conversation is now non-empty
      const turnRes = (await findRoute(
        'POST',
        '/conversations/:id/turns',
      ).handle(
        makeReq({
          method: 'POST',
          path: `/conversations/${convId}/turns`,
          params: { id: convId },
          body: { text: 'hello beta', clientRequestId: 'req-switch-1' },
        }),
      )) as HttpJsonResponse;
      expect(turnRes.status).toBe(202);
      await new Promise((r) => setTimeout(r, 40));

      // Attempting to switch provider after first message returns 409 conversation_not_empty
      const lockedRes = (await findRoute(
        'PATCH',
        '/conversations/:id/provider',
      ).handle(
        makeReq({
          method: 'PATCH',
          path: `/conversations/${convId}/provider`,
          params: { id: convId },
          body: { providerId: 'alpha' },
        }),
      )) as HttpJsonResponse;
      expect(lockedRes.status).toBe(409);
      expect((lockedRes.body as { error: string }).error).toBe(
        'conversation_not_empty',
      );
    } finally {
      await plugin.stop();
    }
  });
});
