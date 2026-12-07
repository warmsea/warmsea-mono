// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createChatApiClient,
  type ChatSseEvent,
  type ConversationSnapshotDto,
  type SessionConfigOptionDto,
} from '../src/web/client.js';

const SAMPLE_CONFIG_OPTIONS: SessionConfigOptionDto[] = [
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

describe('ChatApiClient', () => {
  it('calls /api/chat endpoints with JSON payloads and parses ApiError codes', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/chat/providers')) {
          return new Response(
            JSON.stringify({
              providers: [
                {
                  id: 'copilot',
                  label: 'Copilot',
                  capabilities: {
                    tools: true,
                    approvals: true,
                    resume: true,
                    fork: 'none',
                  },
                  available: true,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (
          url.endsWith('/api/chat/conversations') &&
          init?.method === 'POST'
        ) {
          return new Response(
            JSON.stringify({
              conversation: {
                id: 'conv-1',
                providerId: 'copilot',
                title: 'New chat',
                sessionState: 'ready',
                tipTurnId: null,
                resumeToken: null,
                latestSeq: 0,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z',
              },
              configOptions: SAMPLE_CONFIG_OPTIONS,
            }),
            { status: 201, headers: { 'content-type': 'application/json' } },
          );
        }
        if (
          url.endsWith('/api/chat/conversations/conv-1/turns') &&
          init?.method === 'POST'
        ) {
          return new Response(
            JSON.stringify({
              error: 'no_provider_loaded',
              message: 'No agent provider is loaded.',
            }),
            { status: 503, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 200 });
      },
    );

    const client = createChatApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const providers = await client.listProviders();
    expect(providers).toHaveLength(1);
    expect(providers[0]!.id).toBe('copilot');

    const created = await client.createConversation('copilot');
    expect(created.conversation.id).toBe('conv-1');
    expect(created.configOptions).toEqual(SAMPLE_CONFIG_OPTIONS);

    await expect(
      client.submitTurn('conv-1', 'hello', 'req-1'),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 503,
      code: 'no_provider_loaded',
    });

    try {
      await client.submitTurn('conv-1', 'hello', 'req-2');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
    }
  });

  it('subscribes to and delivers conversation.snapshot SSE events', () => {
    const listeners = new Map<string, Set<EventListener>>();
    const close = vi.fn();
    const fakeEventSource = {
      onerror: null as (() => void) | null,
      onopen: null as (() => void) | null,
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(listener);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListener) => {
        listeners.get(type)?.delete(listener);
      }),
      close,
    };

    const client = createChatApiClient({
      eventSourceFactory: () => fakeEventSource as unknown as EventSource,
    });

    const received: ChatSseEvent[] = [];
    const unsubscribe = client.subscribeEvents('conv-1', 0, (ev) => {
      received.push(ev);
    });

    const snapshot: ConversationSnapshotDto = {
      conversation: {
        id: 'conv-1',
        providerId: 'copilot',
        title: 'Replayed chat',
        sessionState: 'ready',
        tipTurnId: 't-1',
        resumeToken: null,
        latestSeq: 25,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:05Z',
      },
      messages: [
        {
          id: 'm-1',
          conversationId: 'conv-1',
          turnId: 't-1',
          role: 'user',
          text: 'Hello',
          createdAt: '2026-01-01T00:00:01Z',
        },
      ],
      activeTurn: null,
      pendingApprovals: [],
      latestSeq: 25,
      streamingText: '',
      toolStatuses: [],
      configOptions: SAMPLE_CONFIG_OPTIONS,
    };

    const snapshotEvent: ChatSseEvent = {
      conversationId: 'conv-1',
      seq: 25,
      type: 'conversation.snapshot',
      payload: { snapshot },
      createdAt: '2026-01-01T00:00:05Z',
    };

    const snapshotListeners = listeners.get('conversation.snapshot');
    expect(snapshotListeners?.size).toBe(1);
    for (const listener of snapshotListeners ?? []) {
      listener(
        new MessageEvent('conversation.snapshot', {
          data: JSON.stringify(snapshotEvent),
        }),
      );
    }

    expect(received).toEqual([snapshotEvent]);
    unsubscribe();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('subscribes to /api/plugins/events for plugin.loaded and plugin.unloaded', () => {
    const listeners = new Map<string, Set<EventListener>>();
    const close = vi.fn();
    let requestedUrl = '';
    const fakeEventSource = {
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(listener);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListener) => {
        listeners.get(type)?.delete(listener);
      }),
      close,
    };

    const client = createChatApiClient({
      baseUrl: 'http://localhost:3000/',
      eventSourceFactory: (url) => {
        requestedUrl = url;
        return fakeEventSource as unknown as EventSource;
      },
    });

    const onChange = vi.fn();
    const unsubscribe = client.subscribePluginEvents!(onChange);

    expect(requestedUrl).toBe('http://localhost:3000/api/plugins/events');
    for (const listener of listeners.get('plugin.loaded') ?? []) {
      listener(new MessageEvent('plugin.loaded', { data: '{}' }));
    }
    for (const listener of listeners.get('plugin.unloaded') ?? []) {
      listener(new MessageEvent('plugin.unloaded', { data: '{}' }));
    }
    expect(onChange).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(close).toHaveBeenCalledTimes(1);
    expect(listeners.get('plugin.loaded')?.size).toBe(0);
    expect(listeners.get('plugin.unloaded')?.size).toBe(0);
  });

  it('fetches and updates chat settings via GET/PATCH /api/chat/settings', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/chat/settings') && !init?.method) {
          return new Response(
            JSON.stringify({
              settings: { defaultProvider: 'copilot', defaultModel: 'gpt-5' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/chat/settings') && init?.method === 'PATCH') {
          const parsed = JSON.parse(String(init.body)) as Record<
            string,
            unknown
          >;
          if (parsed.defaultCwd === 'relative/path') {
            return new Response(
              JSON.stringify({
                error: 'invalid_request',
                message: 'Default working directory must be an absolute path.',
              }),
              { status: 400, headers: { 'content-type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              settings: {
                defaultProvider: 'pi',
                defaultModel: 'claude-sonnet-4',
                defaultCwd: '/workspace',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      },
    );

    const client = createChatApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(await client.getSettings()).toEqual({
      defaultProvider: 'copilot',
      defaultModel: 'gpt-5',
    });

    expect(
      await client.updateSettings({
        defaultProvider: 'pi',
        defaultModel: 'claude-sonnet-4',
        defaultCwd: '/workspace',
      }),
    ).toEqual({
      defaultProvider: 'pi',
      defaultModel: 'claude-sonnet-4',
      defaultCwd: '/workspace',
    });

    await expect(
      client.updateSettings({ defaultCwd: 'relative/path' }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      code: 'invalid_request',
    });
  });

  it('fetches provider config options with optional model preview and parses errors', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/chat/providers/copilot/config-options')) {
        return new Response(
          JSON.stringify({ configOptions: SAMPLE_CONFIG_OPTIONS }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (
        url.endsWith(
          '/api/chat/providers/copilot/config-options?model=claude-sonnet-4',
        )
      ) {
        return new Response(
          JSON.stringify({
            configOptions: [
              ...SAMPLE_CONFIG_OPTIONS,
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
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/chat/providers/missing/config-options')) {
        return new Response(
          JSON.stringify({
            error: 'provider_not_found',
            message: 'Agent provider "missing" was not found.',
          }),
          { status: 404, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const client = createChatApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const baseOptions = await client.getProviderConfigOptions('copilot');
    expect(baseOptions).toEqual(SAMPLE_CONFIG_OPTIONS);

    const modelOptions = await client.getProviderConfigOptions('copilot', {
      model: 'claude-sonnet-4',
    });
    expect(modelOptions).toHaveLength(2);
    expect(modelOptions[1]!.category).toBe('effort');

    await expect(
      client.getProviderConfigOptions('missing'),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      code: 'provider_not_found',
    });
  });
});
