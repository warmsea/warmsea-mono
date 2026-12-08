import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';
import type {
  AgentSessionEvent,
  PromptOptions,
} from '@earendil-works/pi-coding-agent';
import {
  PiSession,
  type NativePiModel,
  type NativePiSession,
  type NativePiThinkingLevel,
} from '../src/pi-agent-session.js';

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
      const chunk = 'q'.repeat(64 * 1024);
      for (let i = 0; i < 20; i++) f.delta(chunk);
      expect(f.native.dispose).toHaveBeenCalledOnce();
    }
    await it.return?.();
    expect(f.native.dispose).toHaveBeenCalledOnce();
    expect(f.events.listenerCount('event')).toBe(0);
  }
});

test('coalesces >256 consecutive text deltas without overflowing while preserving the 1 MiB cap', async () => {
  const f = fixture();
  const it = f.turn();
  expect((await it.next()).value).toEqual({
    type: 'text.delta',
    text: 'first',
  });
  for (let i = 0; i < 400; i++) f.delta('x');
  expect(f.native.dispose).not.toHaveBeenCalled();
  f.end('stop', 'first' + 'x'.repeat(400));
  expect((await it.next()).value).toEqual({
    type: 'text.delta',
    text: 'x'.repeat(400),
  });
  expect((await it.next()).value).toEqual({ type: 'completed' });
  expect(f.session.binding.tip).toBe('one');
});

function fakeModel(
  overrides: Partial<NativePiModel> & {
    id: string;
    provider: string;
    reasoning: boolean;
  },
): NativePiModel {
  return {
    name: overrides.id,
    api: 'openai-responses',
    baseUrl: 'https://example.invalid',
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 4096,
    ...overrides,
  };
}

function configurableFixture(
  initialModel: NativePiModel,
  availableModels: NativePiModel[],
  initialThinkingLevel: NativePiThinkingLevel = 'medium',
) {
  const events = new EventEmitter();
  let settle!: () => void;
  let currentModel = initialModel;
  let currentThinkingLevel: NativePiThinkingLevel = initialThinkingLevel;
  const setModel = vi.fn(async (model: NativePiModel) => {
    currentModel = model;
    if (!model.reasoning) currentThinkingLevel = 'off';
    else if (currentThinkingLevel === 'off') currentThinkingLevel = 'medium';
  });
  const setThinkingLevel = vi.fn((level: NativePiThinkingLevel) => {
    currentThinkingLevel = level;
  });
  const native: NativePiSession = {
    subscribe(fn: (e: AgentSessionEvent) => void) {
      events.on('event', fn);
      return () => {
        events.off('event', fn);
      };
    },
    prompt: vi.fn(async (_input: string, options?: PromptOptions) => {
      options?.preflightResult?.('started');
      events.emit('event', {
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', delta: 'ok' },
      });
      await new Promise<void>((ok) => {
        settle = ok;
      });
    }),
    abort: vi.fn(async () => {}),
    dispose: vi.fn(),
    get model() {
      return currentModel;
    },
    get thinkingLevel() {
      return currentThinkingLevel;
    },
    supportsThinking: () => currentModel.reasoning,
    getAvailableThinkingLevels: () =>
      currentModel.reasoning
        ? currentModel.thinkingLevelMap?.xhigh !== undefined
          ? ['off', 'minimal', 'low', 'medium', 'high', 'xhigh']
          : ['off', 'minimal', 'low', 'medium', 'high']
        : ['off'],
    setModel,
    setThinkingLevel,
  };
  const session = new PiSession('a', native, { availableModels });
  const end = () => {
    events.emit('event', {
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'ok' }],
        stopReason: 'stop',
      },
    });
    settle();
  };
  return { session, native, setModel, setThinkingLevel, end };
}

test('exposes model and effort config options, omits effort for non-reasoning models, and updates dynamically', async () => {
  const reasoning = fakeModel({
    provider: 'acme',
    id: 'reason-1',
    name: 'Reason One',
    reasoning: true,
    contextWindow: 200000,
    thinkingLevelMap: { xhigh: 'xhigh' },
  });
  const plain = fakeModel({
    provider: 'acme',
    id: 'plain-1',
    name: '',
    reasoning: false,
    contextWindow: 128000,
  });
  const f = configurableFixture(reasoning, [plain], 'high');

  // Active model is included even when absent from availableModels; context_window is exposed as a single fixed choice.
  const initial = f.session.getConfigOptions();
  expect(initial).toEqual([
    {
      id: 'model',
      category: 'model',
      label: 'Model',
      currentValue: 'acme/reason-1',
      options: [
        { value: 'acme/plain-1', label: 'plain-1' },
        { value: 'acme/reason-1', label: 'Reason One' },
      ],
    },
    {
      id: 'effort',
      category: 'effort',
      label: 'Effort',
      currentValue: 'high',
      options: [
        { value: 'off', label: 'Off' },
        { value: 'minimal', label: 'Minimal' },
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
        { value: 'xhigh', label: 'Extra High' },
      ],
    },
    {
      id: 'context_window',
      category: 'context_window',
      label: 'Context window',
      currentValue: '200000',
      options: [{ value: '200000', label: '200K' }],
    },
  ]);

  // Returned options are defensive copies.
  initial[0]!.currentValue = 'mutated';
  initial[0]!.options.push({ value: 'x', label: 'X' });
  expect(f.session.getConfigOptions()[0]!.currentValue).toBe('acme/reason-1');
  expect(f.session.getConfigOptions()[0]!.options).toHaveLength(2);

  const notifications: ReturnType<typeof f.session.getConfigOptions>[] = [];
  const unsubscribe = f.session.onConfigOptionsChanged((opts) => {
    notifications.push(opts);
  });

  // Update effort level while idle.
  const afterEffort = await f.session.setConfigOption({
    optionId: 'effort',
    value: 'xhigh',
  });
  expect(f.setThinkingLevel).toHaveBeenCalledWith('xhigh');
  expect(afterEffort.find((o) => o.id === 'effort')?.currentValue).toBe(
    'xhigh',
  );
  expect(notifications).toHaveLength(1);

  // Switch to a non-reasoning model: effort option disappears, context_window updates to 128K.
  const afterPlain = await f.session.setConfigOption({
    optionId: 'model',
    value: 'acme/plain-1',
  });
  expect(f.setModel).toHaveBeenCalledWith(plain);
  expect(afterPlain.map((o) => o.id)).toEqual(['model', 'context_window']);
  expect(afterPlain[0]!.currentValue).toBe('acme/plain-1');
  expect(afterPlain[1]).toEqual({
    id: 'context_window',
    category: 'context_window',
    label: 'Context window',
    currentValue: '128000',
    options: [{ value: '128000', label: '128K' }],
  });
  expect(notifications).toHaveLength(2);
  expect(notifications[1]!.map((o) => o.id)).toEqual([
    'model',
    'context_window',
  ]);

  // Effort cannot be set on a non-reasoning model.
  await expect(
    f.session.setConfigOption({ optionId: 'effort', value: 'high' }),
  ).rejects.toMatchObject({ code: 'invalid_request' });

  // Switch back to reasoning model: effort option reappears and context_window updates back to 200K.
  const afterReasoning = await f.session.setConfigOption({
    optionId: 'model',
    value: 'acme/reason-1',
  });
  expect(afterReasoning.map((o) => o.id)).toEqual([
    'model',
    'effort',
    'context_window',
  ]);
  expect(afterReasoning[2]!.options[0]?.label).toBe('200K');

  // Unsubscribe is idempotent and stops notifications.
  unsubscribe();
  unsubscribe();
  await f.session.setConfigOption({ optionId: 'effort', value: 'low' });
  expect(notifications).toHaveLength(3);
});

test('queues mid-turn config option changes and applies them once the turn completes', async () => {
  const plain = fakeModel({
    provider: 'acme',
    id: 'plain-1',
    name: 'Plain One',
    reasoning: false,
  });
  const reasoning = fakeModel({
    provider: 'acme',
    id: 'reason-1',
    name: 'Reason One',
    reasoning: true,
  });
  const f = configurableFixture(plain, [plain, reasoning], 'off');
  const seen: ReturnType<typeof f.session.getConfigOptions>[] = [];
  f.session.onConfigOptionsChanged((opts) => seen.push(opts));

  const it = f.session
    .prompt({ turnId: '1', parentTurnId: null, input: 'hi' })
    [Symbol.asyncIterator]();
  expect((await it.next()).value).toEqual({ type: 'text.delta', text: 'ok' });

  // Mid-turn model switch updates reported options immediately without mutating native yet.
  const midModel = await f.session.setConfigOption({
    optionId: 'model',
    value: 'acme/reason-1',
  });
  expect(f.setModel).not.toHaveBeenCalled();
  expect(midModel.map((o) => o.id)).toEqual([
    'model',
    'effort',
    'context_window',
  ]);
  expect(midModel[0]!.currentValue).toBe('acme/reason-1');

  // Mid-turn effort switch also queues and reflects immediately.
  const midEffort = await f.session.setConfigOption({
    optionId: 'effort',
    value: 'high',
  });
  expect(f.setThinkingLevel).not.toHaveBeenCalled();
  expect(midEffort.find((o) => o.id === 'effort')?.currentValue).toBe('high');
  expect(seen).toHaveLength(2);

  // Completing the turn flushes queued model then effort onto native.
  f.end();
  expect((await it.next()).value).toEqual({ type: 'completed' });
  expect(f.setModel).toHaveBeenCalledExactlyOnceWith(reasoning);
  expect(f.setThinkingLevel).toHaveBeenCalledExactlyOnceWith('high');
  expect(f.session.getConfigOptions()).toEqual(midEffort);
});

test('rejects invalid config options, unknown values, and calls on closed sessions', async () => {
  const reasoning = fakeModel({
    provider: 'acme',
    id: 'reason-1',
    name: 'Reason One',
    reasoning: true,
  });
  const f = configurableFixture(reasoning, [reasoning], 'low');

  await expect(
    f.session.setConfigOption({ optionId: 'context_window', value: '128000' }),
  ).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(
    f.session.setConfigOption({ optionId: 'context_window', value: '200k' }),
  ).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(
    f.session.setConfigOption({ optionId: 'model', value: 'acme/missing' }),
  ).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(
    f.session.setConfigOption({ optionId: 'effort', value: 'ultra' }),
  ).rejects.toMatchObject({ code: 'invalid_request' });

  const listener = vi.fn();
  f.session.onConfigOptionsChanged(listener);
  await f.session.close();

  await expect(
    f.session.setConfigOption({ optionId: 'effort', value: 'high' }),
  ).rejects.toMatchObject({ code: 'invalid_request' });
  // Listeners are cleared on close and new registrations after close are no-ops.
  const unsub = f.session.onConfigOptionsChanged(listener);
  unsub();
  expect(listener).not.toHaveBeenCalled();
});
