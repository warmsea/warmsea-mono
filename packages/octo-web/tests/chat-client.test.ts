import { describe, expect, it, vi } from 'vitest';
import {
  createChatApiClient,
  type ChatSseEvent,
  type ConversationSnapshotDto,
  type SessionConfigOptionDto,
} from '../src/api/client.js';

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
  it('calls /api/chat endpoints with JSON payloads', async () => {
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
          url.endsWith('/api/chat/conversations/conv-1/config') &&
          init?.method === 'PATCH'
        ) {
          const body = JSON.parse(String(init.body)) as {
            optionId: string;
            value: string;
          };
          expect(body).toEqual({
            optionId: 'model',
            value: 'claude-sonnet-4',
          });
          return new Response(
            JSON.stringify({
              configOptions: [
                {
                  ...SAMPLE_CONFIG_OPTIONS[0],
                  currentValue: 'claude-sonnet-4',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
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
    expect(providers[0].id).toBe('copilot');

    const created = await client.createConversation('copilot');
    expect(created.conversation.id).toBe('conv-1');
    expect(created.configOptions).toEqual(SAMPLE_CONFIG_OPTIONS);

    const updated = await client.updateConfigOption(
      'conv-1',
      'model',
      'claude-sonnet-4',
    );
    expect(updated.configOptions[0].currentValue).toBe('claude-sonnet-4');
  });

  it('subscribes to session.config SSE events', () => {
    const listeners = new Map<string, Set<EventListener>>();
    const close = vi.fn();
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
    } as unknown as EventSource;

    const client = createChatApiClient({
      eventSourceFactory: () => fakeEventSource,
    });

    const received: ChatSseEvent[] = [];
    const unsubscribe = client.subscribeEvents('conv-1', 0, (ev) => {
      received.push(ev);
    });

    const eventPayload: ChatSseEvent = {
      conversationId: 'conv-1',
      seq: 1,
      type: 'session.config',
      payload: { configOptions: SAMPLE_CONFIG_OPTIONS },
      createdAt: '2026-01-01T00:00:00Z',
    };

    const configListeners = listeners.get('session.config');
    expect(configListeners?.size).toBe(1);
    for (const listener of configListeners ?? []) {
      listener(
        new MessageEvent('session.config', {
          data: JSON.stringify(eventPayload),
        }),
      );
    }

    expect(received).toEqual([eventPayload]);
    unsubscribe();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('subscribes to and delivers conversation.snapshot SSE events', () => {
    const listeners = new Map<string, Set<EventListener>>();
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
      close: vi.fn(),
    } as unknown as EventSource;

    const client = createChatApiClient({
      eventSourceFactory: () => fakeEventSource,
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
  });

  it('forwards AbortSignal to getConversation and wires conversation.updated, onError, and onOpen', async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | null | undefined;
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        capturedSignal = init?.signal;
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
            messages: [],
            activeTurn: null,
            pendingApprovals: [],
            latestSeq: 0,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    );

    const listeners = new Map<string, Set<EventListener>>();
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
      close: vi.fn(),
    };

    const client = createChatApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      eventSourceFactory: () => fakeEventSource as unknown as EventSource,
    });

    await client.getConversation('conv-1', { signal: controller.signal });
    expect(capturedSignal).toBe(controller.signal);

    const received: ChatSseEvent[] = [];
    const onError = vi.fn();
    const onOpen = vi.fn();
    const unsubscribe = client.subscribeEvents(
      'conv-1',
      0,
      (ev) => received.push(ev),
      onError,
      onOpen,
    );

    const titleEvent: ChatSseEvent = {
      conversationId: 'conv-1',
      seq: 2,
      type: 'conversation.updated',
      payload: { title: 'Updated title' },
      createdAt: '2026-01-01T00:00:01Z',
    };
    const updatedListeners = listeners.get('conversation.updated');
    expect(updatedListeners?.size).toBe(1);
    for (const listener of updatedListeners ?? []) {
      listener(
        new MessageEvent('conversation.updated', {
          data: JSON.stringify(titleEvent),
        }),
      );
    }
    expect(received).toEqual([titleEvent]);

    fakeEventSource.onerror?.();
    fakeEventSource.onopen?.();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);

    unsubscribe();
    expect(fakeEventSource.onerror).toBeNull();
    expect(fakeEventSource.onopen).toBeNull();
    expect(fakeEventSource.close).toHaveBeenCalledTimes(1);
  });
});
