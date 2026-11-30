import { fauxAssistantMessage } from '@earendil-works/pi-ai';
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
