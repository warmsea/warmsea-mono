import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';
import type {
  AgentSessionEvent,
  PromptOptions,
} from '@earendil-works/pi-coding-agent';
import { PiSession } from '../src/pi-agent-session.js';

function fixture() {
  const events = new EventEmitter();
  let settle!: () => void;
  let reject!: (e: Error) => void;
  const native = {
    subscribe(fn: (e: AgentSessionEvent) => void) {
      events.on('event', fn);
      return () => {
        events.off('event', fn);
      };
    },
    prompt: vi.fn(async (_input: string, options?: PromptOptions) => {
      options?.preflightResult?.('started');
      delta('first');
      await new Promise<void>((ok, fail) => {
        settle = ok;
        reject = fail;
      });
    }),
    abort: vi.fn(async () => {}),
    dispose: vi.fn(),
  };
  function delta(text: string) {
    events.emit('event', {
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: text },
    });
  }
  function end(stopReason: string, text = 'first') {
    events.emit('event', {
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text }],
        stopReason,
      },
    });
    settle();
  }
  const session = new PiSession('a', native);
  const turn = (id = 'one', parent: string | null = null) =>
    session
      .prompt({ turnId: id, parentTurnId: parent, input: 'hello' })
      [Symbol.asyncIterator]();
  return {
    session,
    native,
    turn,
    end,
    delta,
    events,
    reject: () => reject(new Error('secret')),
  };
}

test('streams immediately, rejects overlap and stale tips, and preserves a completion racing abort', async () => {
  const f = fixture();
  const it = f.turn();
  expect((await it.next()).value).toEqual({
    type: 'text.delta',
    text: 'first',
  });
  await expect(f.turn('two').next()).rejects.toMatchObject({
    code: 'conflict',
  });
  await expect(f.session.cancel('other')).rejects.toMatchObject({
    code: 'conflict',
  });
  await f.session.cancel('one');
  f.end('stop');
  expect((await it.next()).value).toEqual({ type: 'completed' });
  expect(f.session.binding.tip).toBe('one');
  expect((await it.next()).done).toBe(true);
  f.delta('late');
  await expect(f.turn('two').next()).rejects.toMatchObject({
    code: 'conflict',
  });
  const second = f.turn('two', 'one');
  expect((await second.next()).value).toEqual({
    type: 'text.delta',
    text: 'first',
  });
  f.end('aborted');
  expect((await second.next()).value).toEqual({ type: 'cancelled' });
  expect(f.session.binding.tip).toBe('one');
  expect(f.native.dispose).toHaveBeenCalledOnce();
});

test.each(['length', 'error', 'toolUse', 'rejected'])(
  'invalidates after %s without exposing upstream diagnostics',
  async (reason) => {
    const f = fixture();
    const it = f.turn();
    await it.next();
    if (reason === 'rejected') f.reject();
    else f.end(reason);
    const result = (await it.next()).value;
    expect(result).toMatchObject({
      type: 'failed',
      error: {
        code:
          reason === 'rejected'
            ? 'outcome_unknown'
            : reason === 'toolUse'
              ? 'unsupported'
              : 'upstream_failure',
      },
    });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(f.session.binding.tip).toBeNull();
    await expect(f.turn().next()).rejects.toMatchObject({
      code: 'context_unavailable',
    });
  },
);

test('preflight failures before dispatch have a known outcome', async () => {
  const f = fixture();
  f.native.prompt.mockRejectedValueOnce(new Error('private configuration'));
  expect((await f.turn().next()).value).toMatchObject({
    type: 'failed',
    error: { code: 'upstream_failure' },
  });
});

test('emits only missing final text and rejects a rewritten prefix', async () => {
  for (const text of ['first answer', 'rewritten answer']) {
    const f = fixture();
    const it = f.turn();
    await it.next();
    f.end('stop', text);
    if (text.startsWith('first')) {
      expect((await it.next()).value).toEqual({
        type: 'text.delta',
        text: ' answer',
      });
      expect((await it.next()).value).toEqual({ type: 'completed' });
    } else {
      expect((await it.next()).value).toMatchObject({ type: 'failed' });
      expect(f.session.binding.tip).toBeNull();
    }
  }
});

test('return while waiting for the next chunk immediately interrupts Pi', async () => {
  const f = fixture();
  const it = f.turn();
  await it.next();
  const pending = it.next();
  const closing = it.return?.();
  expect(f.native.dispose).toHaveBeenCalledOnce();
  await Promise.all([pending, closing]);
  expect(f.events.listenerCount('event')).toBe(0);
});

test('abandoning or overflowing a stream releases its native session', async () => {
  for (const overflow of [false, true]) {
    const f = fixture();
    const it = f.turn();
    await it.next();
    if (overflow) {
      for (let i = 0; i < 300; i++) f.delta('queued');
      expect(f.native.dispose).toHaveBeenCalledOnce();
    }
    await it.return?.();
    expect(f.native.dispose).toHaveBeenCalledOnce();
    expect(f.events.listenerCount('event')).toBe(0);
  }
});
