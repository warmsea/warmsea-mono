import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  contentText,
  fauxAssistantMessage,
  type FauxResponseFactory,
} from '@earendil-works/pi-ai';
import {
  connectProvider,
  serveProvider,
  type MessageChannel,
} from '@warmsea/octo-agent-sdk/bridge';
import { expect, test } from 'vitest';
import { PiAgentProvider } from '../src/index.js';
import { offline } from './fixtures/offline.js';

function pair(): [MessageChannel, MessageChannel] {
  const closed = new AbortController();
  const receivers = new Map<number, (frame: string) => void>();
  const endpoint = (id: number): MessageChannel => ({
    signal: closed.signal,
    close: () => closed.abort(),
    subscribe(receive) {
      receivers.set(id, receive);
      return () => receivers.delete(id);
    },
    async send(frame) {
      const receive = receivers.get(1 - id);
      if (closed.signal.aborted || !receive) throw Error('Disconnected');
      receive(frame);
    },
  });
  return [endpoint(0), endpoint(1)];
}

test('bridge disconnect during a real Pi request is uncertain and interrupts model work', async () => {
  const { backend, options } = await offline();
  const entered = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();
  backend.setResponses([
    fauxAssistantMessage('hello'),
    async (_context, streamOptions) => {
      const signal = streamOptions?.signal;
      if (!signal) throw Error('Pi request lacks an abort signal');
      entered.resolve(signal);
      await release.promise;
      return fauxAssistantMessage('late reply');
    },
  ]);
  const [host, adapter] = pair();
  const server = serveProvider(new PiAgentProvider(options), adapter);
  try {
    const provider = await connectProvider(host, {
      forBranch() {
        throw Error('Stateful provider must not read host history');
      },
    });
    const session = await provider.open({ branch: 'remote', start: 'fresh' });
    const first = await Array.fromAsync(
      session.prompt({ turnId: '1', parentTurnId: null, input: 'hello?' }),
    );
    expect(first.at(-1)).toEqual({ type: 'completed' });
    expect(
      first.flatMap((e) => (e.type === 'text.delta' ? [e.text] : [])).join(''),
    ).toBe('hello');

    const pending = Array.fromAsync(
      session.prompt({ turnId: '2', parentTurnId: '1', input: 'wait' }),
    );
    const signal = await entered.promise;
    const uncertain = expect(pending).rejects.toMatchObject({
      code: 'outcome_unknown',
    });
    provider.disconnect();
    await uncertain;
    await expect.poll(() => signal.aborted).toBe(true);
    expect(backend.state.callCount).toBe(2);
  } finally {
    release.resolve();
    server.close();
  }
});

test('bridge preserves persisted Pi session resume and rejects unknown tokens', async () => {
  const base = resolve('.artifacts', 'bridge-fixtures');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, 'resume-'));
  const sessionDir = join(dir, 'sessions');
  const [host, adapter] = pair();
  const { backend, options } = await offline(dir);
  const transcript: FauxResponseFactory = ({ messages }) =>
    fauxAssistantMessage(
      JSON.stringify(
        messages.flatMap((m) =>
          m.role === 'user' || m.role === 'assistant'
            ? [[m.role, contentText(m.content)]]
            : [],
        ),
      ),
    );
  backend.setResponses([fauxAssistantMessage('saved'), transcript]);
  const server = serveProvider(
    new PiAgentProvider({ ...options, sessionDir }),
    adapter,
  );
  try {
    const provider = await connectProvider(host, {
      forBranch() {
        throw Error('Stateful provider must not read host history');
      },
    });
    expect((await provider.describe()).resume).toBe(true);
    const first = await provider.open({ branch: 'remote', start: 'fresh' });
    const firstEvents = await Array.fromAsync(
      first.prompt({ turnId: '1', parentTurnId: null, input: 'first turn' }),
    );
    const terminal = firstEvents.at(-1);
    expect(terminal?.type).toBe('completed');
    const token =
      terminal?.type === 'completed' ? terminal.resumeToken : undefined;
    expect(token).toBeTruthy();
    expect(first.binding.resumeToken).toBe(token);
    await first.close();

    const resumed = await provider.open({
      branch: 'remote',
      start: 'resume',
      tip: '1',
      resumeToken: token!,
    });
    const secondEvents = await Array.fromAsync(
      resumed.prompt({ turnId: '2', parentTurnId: '1', input: 'second turn' }),
    );
    expect(secondEvents.pop()).toMatchObject({ type: 'completed' });
    const body = secondEvents
      .flatMap((e) => (e.type === 'text.delta' ? [e.text] : []))
      .join('');
    expect(JSON.parse(body)).toEqual([
      ['user', 'first turn'],
      ['assistant', 'saved'],
      ['user', 'second turn'],
    ]);
    await resumed.close();

    await expect(
      provider.open({
        branch: 'remote',
        start: 'resume',
        tip: '2',
        resumeToken: 'missing:leaf',
      }),
    ).rejects.toMatchObject({ code: 'context_unavailable' });
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
