import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  InMemoryCredentialStore,
  fauxAssistantMessage,
  fauxProvider,
} from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { PiAgentProvider } from '@warmsea/octo-agent-pi';
import type { HostProviderRegistry } from '@warmsea/octo-chat';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../src/server.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function makeOfflinePiRegistry(
  sessionDir: string,
  responses: ReturnType<typeof fauxAssistantMessage>[],
): Promise<HostProviderRegistry> {
  const backend = fauxProvider();
  backend.setResponses(responses);
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(backend.provider);

  const provider = new PiAgentProvider({
    cwd: process.cwd(),
    model: backend.getModel(),
    modelRuntime,
    sessionDir,
  });

  return {
    async list() {
      return [
        {
          id: 'pi-local',
          label: 'Pi Local',
          capabilities: await provider.describe(),
          available: true,
        },
      ];
    },
    get(id) {
      return id === 'pi-local' ? provider : undefined;
    },
    async getDescriptor(id) {
      return id === 'pi-local'
        ? {
            id: 'pi-local',
            label: 'Pi Local',
            capabilities: await provider.describe(),
            available: true,
          }
        : undefined;
    },
  };
}

async function waitUntilDone(
  url: string,
  convId: string,
  expectedMessages: number,
) {
  const start = Date.now();
  while (Date.now() - start < 5000) {
    const res = await fetch(`${url}/api/chat/conversations/${convId}`);
    const data = (await res.json()) as {
      messages: { role: string; text: string }[];
      activeTurn: { status: string } | null;
      conversation: { sessionState: string; resumeToken: string | null };
    };
    if (!data.activeTurn && data.messages.length >= expectedMessages) {
      return data;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for conversation turn');
}

describe('octo-server Pi session resume across restart', () => {
  it('persists Pi sessionDir token and resumes across server restart, and marks session_lost if session files disappear', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'octo-server-pi-resume-'));
    tempDirs.push(dataDir);
    const sessionDir = join(dataDir, 'pi-sessions', 'pi-local');

    // Boot 1: fresh turn
    const server1 = await createServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      providers: await makeOfflinePiRegistry(sessionDir, [
        fauxAssistantMessage('First reply from Pi.'),
      ]),
    });

    let convId: string;
    try {
      const createRes = await fetch(`${server1.url}/api/chat/conversations`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: server1.url,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({ providerId: 'pi-local' }),
      });
      expect(createRes.status).toBe(201);
      convId = ((await createRes.json()) as { conversation: { id: string } })
        .conversation.id;

      const turn1Res = await fetch(
        `${server1.url}/api/chat/conversations/${convId}/turns`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: server1.url,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({
            text: 'Remember alpha',
            clientRequestId: 't1',
          }),
        },
      );
      expect(turn1Res.status).toBe(202);

      const after1 = await waitUntilDone(server1.url, convId, 2);
      expect(after1.messages[1].text).toBe('First reply from Pi.');
      expect(after1.conversation.resumeToken).toBeTruthy();
      expect(after1.conversation.sessionState).toBe('ready');
    } finally {
      await server1.close();
    }

    // Boot 2: restart server on same dataDir + sessionDir, resume existing conversation
    const server2 = await createServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      providers: await makeOfflinePiRegistry(sessionDir, [
        fauxAssistantMessage('Resumed reply from Pi.'),
      ]),
    });

    try {
      const turn2Res = await fetch(
        `${server2.url}/api/chat/conversations/${convId}/turns`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: server2.url,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({
            text: 'What did I say?',
            clientRequestId: 't2',
          }),
        },
      );
      expect(turn2Res.status).toBe(202);

      const after2 = await waitUntilDone(server2.url, convId, 4);
      expect(after2.messages[3].text).toBe('Resumed reply from Pi.');
      expect(after2.conversation.sessionState).toBe('ready');
    } finally {
      await server2.close();
    }

    // Delete saved Pi session files, then restart server -> must mark session_lost, never silently start fresh
    rmSync(sessionDir, { recursive: true, force: true });
    const server3 = await createServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      providers: await makeOfflinePiRegistry(sessionDir, [
        fauxAssistantMessage('Should never be used'),
      ]),
    });

    try {
      const turn3Res = await fetch(
        `${server3.url}/api/chat/conversations/${convId}/turns`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: server3.url,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({ text: 'After wipe', clientRequestId: 't3' }),
        },
      );
      expect(turn3Res.status).toBe(202);

      const start = Date.now();
      let state = 'ready';
      while (Date.now() - start < 4000) {
        const res = await fetch(
          `${server3.url}/api/chat/conversations/${convId}`,
        );
        const data = (await res.json()) as {
          conversation: { sessionState: string };
          activeTurn: unknown;
        };
        if (
          !data.activeTurn &&
          data.conversation.sessionState === 'session_lost'
        ) {
          state = data.conversation.sessionState;
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(state).toBe('session_lost');

      // Further turns on session_lost conversation rejected with 409
      const turn4Res = await fetch(
        `${server3.url}/api/chat/conversations/${convId}/turns`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: server3.url,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({ text: 'Blocked', clientRequestId: 't4' }),
        },
      );
      expect(turn4Res.status).toBe(409);
    } finally {
      await server3.close();
    }
  });
});
