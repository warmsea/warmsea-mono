import { describe, expect, it, vi } from 'vitest';
import { createChatApiClient } from '../src/api/client.js';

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
                sessionState: 'unbound',
                tipTurnId: null,
                resumeToken: null,
                latestSeq: 0,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z',
              },
            }),
            { status: 201, headers: { 'content-type': 'application/json' } },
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

    const conv = await client.createConversation('copilot');
    expect(conv.id).toBe('conv-1');
  });
});
