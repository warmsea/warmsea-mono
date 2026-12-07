import { test, expect } from 'vitest';
import {
  AgentProvider,
  AgentSession,
  ProviderError,
  type ApprovalDecision,
  type OpenSessionRequest,
  type PromptRequest,
  type SessionConfigOption,
  type SetSessionConfigRequest,
  type TurnEvent,
} from '../src/index.js';
import { connectProvider, serveProvider } from '../src/bridge/index.js';
import { channels } from './fixtures/memory-channel.js';

test('negotiates octo.agent with a peer using the public wire identifier', async () => {
  const [client, server] = channels();
  server.subscribe((frame) => {
    const request = JSON.parse(frame);
    expect(request.params.protocol).toBe('octo.agent');
    void server.send(
      JSON.stringify({
        jsonrpc: '2.0',
        id: request.id,
        result: { protocol: 'octo.agent' },
      }),
    );
  });
  const provider = await connectProvider(client, {
    forBranch() {
      throw new Error('No session opened');
    },
  });
  provider.disconnect();
});

test('approves a streaming turn without blocking control or exposing sibling history', async () => {
  const [client, server] = channels();
  const caps = {
    tools: false,
    approvals: true,
    resume: false,
    fork: 'none',
  } as const;
  const reads: string[] = [];
  const decisions: ApprovalDecision[] = [];
  let finish!: () => void;
  const service = serveProvider(
    (host) =>
      new (class extends AgentProvider {
        async describe() {
          return caps;
        }
        async open(r: OpenSessionRequest) {
          return new (class extends AgentSession {
            binding = { branch: r.branch, tip: null };
            capabilities = caps;
            async *prompt(req: PromptRequest): AsyncIterable<TurnEvent> {
              await host.forBranch(r.branch).readThrough(req.parentTurnId);
              await expect(
                host.forBranch('sibling').readThrough(req.parentTurnId),
              ).rejects.toThrow();
              const wait = new Promise<void>((resolve) => (finish = resolve));
              yield {
                type: 'approval.requested',
                requestId: 'approval',
                action: 'Read file',
                choices: ['allow', 'deny'],
              };
              await wait;
              yield { type: 'completed' };
            }
            async decide(d: ApprovalDecision) {
              decisions.push(d);
            }
            async cancel() {}
            async close() {}
          })();
        }
      })(),
    server,
  );
  const provider = await connectProvider(client, {
    forBranch: (branch) => ({
      async readThrough() {
        reads.push(branch);
        return [];
      },
    }),
  });
  const session = await provider.open({ start: 'fresh', branch: 'selected' });
  const stream = session
    .prompt({ turnId: 't', parentTurnId: null, input: 'hi' })
    [Symbol.asyncIterator]();
  expect((await stream.next()).value.type).toBe('approval.requested');
  await expect(
    session.decide!({ turnId: 't', requestId: 'wrong', choice: 'allow' }),
  ).rejects.toThrow();
  await session.decide!({
    turnId: 't',
    requestId: 'approval',
    choice: 'allow',
  });
  await session.decide!({
    turnId: 't',
    requestId: 'approval',
    choice: 'allow',
  });
  await expect(
    session.decide!({ turnId: 't', requestId: 'approval', choice: 'deny' }),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(decisions).toHaveLength(1);
  finish();
  expect((await stream.next()).value.type).toBe('completed');
  expect((await stream.next()).done).toBe(true);
  expect(reads).toEqual(['selected']);
  expect(session.binding.tip).toBe('t');
  await session.close();
  service.close();
});

test('bridges session config options, dependent updates, notifications, errors, and cleanup', async () => {
  const [client, server] = channels();
  const caps = {
    tools: false,
    approvals: false,
    resume: false,
    fork: 'none',
  } as const;
  let unsubscribed = 0;
  let pushUpdate!: (options: SessionConfigOption[]) => void;

  const makeOptions = (model: 'fast' | 'deep'): SessionConfigOption[] =>
    model === 'fast'
      ? [
          {
            id: 'model',
            category: 'model',
            label: 'Model',
            currentValue: 'fast',
            options: [
              { value: 'fast', label: 'Fast' },
              { value: 'deep', label: 'Deep', description: 'Reasoning' },
            ],
          },
          {
            id: 'effort',
            category: 'effort',
            label: 'Effort',
            currentValue: 'low',
            options: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
            ],
          },
        ]
      : [
          {
            id: 'model',
            category: 'model',
            label: 'Model',
            currentValue: 'deep',
            options: [
              { value: 'fast', label: 'Fast' },
              { value: 'deep', label: 'Deep', description: 'Reasoning' },
            ],
          },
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
          {
            id: 'context_window',
            category: 'context_window',
            label: 'Context Window',
            currentValue: '200k',
            options: [
              { value: '128k', label: '128K' },
              { value: '200k', label: '200K' },
            ],
          },
        ];

  const service = serveProvider(
    new (class extends AgentProvider {
      async describe() {
        return caps;
      }
      async open(r: OpenSessionRequest) {
        if (r.branch === 'legacy') {
          return new (class extends AgentSession {
            binding = { branch: r.branch, tip: null };
            capabilities = caps;
            async *prompt(): AsyncIterable<TurnEvent> {
              yield { type: 'completed' };
            }
            async cancel() {}
            async close() {}
          })();
        }
        if (r.branch === 'readonly') {
          return new (class extends AgentSession {
            binding = { branch: r.branch, tip: null };
            capabilities = caps;
            async *prompt(): AsyncIterable<TurnEvent> {
              yield { type: 'completed' };
            }
            getConfigOptions() {
              return makeOptions('fast');
            }
            async cancel() {}
            async close() {}
          })();
        }
        let current = makeOptions('fast');
        const listeners = new Set<(options: SessionConfigOption[]) => void>();
        pushUpdate = (next) => {
          current = next;
          for (const l of listeners) l(current);
        };
        return new (class extends AgentSession {
          binding = { branch: r.branch, tip: null };
          capabilities = caps;
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          }
          getConfigOptions() {
            return current;
          }
          async setConfigOption(req: SetSessionConfigRequest) {
            if (req.optionId === 'model' && req.value === 'deep') {
              current = makeOptions('deep');
              return current;
            }
            throw new ProviderError('invalid_request', 'Unknown config value');
          }
          onConfigOptionsChanged(
            listener: (options: SessionConfigOption[]) => void,
          ) {
            listeners.add(listener);
            return () => {
              if (listeners.delete(listener)) unsubscribed++;
            };
          }
          async cancel() {}
          async close() {}
        })();
      }
    })(),
    server,
  );

  try {
    const provider = await connectProvider(client, {
      forBranch() {
        throw new Error('Unexpected history read');
      },
    });

    const legacy = await provider.open({ start: 'fresh', branch: 'legacy' });
    expect(legacy.getConfigOptions).toBeUndefined();
    expect(legacy.setConfigOption).toBeUndefined();
    expect(legacy.onConfigOptionsChanged).toBeUndefined();
    await legacy.close();

    const readonly = await provider.open({
      start: 'fresh',
      branch: 'readonly',
    });
    expect(readonly.getConfigOptions!()).toHaveLength(2);
    await expect(
      readonly.setConfigOption!({ optionId: 'model', value: 'deep' }),
    ).rejects.toMatchObject({ code: 'unsupported' });
    await readonly.close();

    const session = await provider.open({ start: 'fresh', branch: 'main' });
    const initial = session.getConfigOptions!();
    expect(initial.map((o) => o.id)).toEqual(['model', 'effort']);
    initial[0]!.currentValue = 'mutated';
    expect(session.getConfigOptions!()[0]!.currentValue).toBe('fast');

    const updated = await session.setConfigOption!({
      optionId: 'model',
      value: 'deep',
    });
    expect(updated.map((o) => `${o.id}:${o.currentValue}`)).toEqual([
      'model:deep',
      'effort:high',
      'context_window:200k',
    ]);
    expect(session.getConfigOptions!()).toEqual(updated);

    await expect(
      session.setConfigOption!({ optionId: 'model', value: 'unknown' }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    const seen: SessionConfigOption[][] = [];
    const unsubscribe = session.onConfigOptionsChanged!((opts) => {
      seen.push(opts);
    });
    pushUpdate(makeOptions('fast'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(seen).toHaveLength(1);
    expect(seen[0]![0]!.currentValue).toBe('fast');
    expect(session.getConfigOptions!()[0]!.currentValue).toBe('fast');

    unsubscribe();
    pushUpdate(makeOptions('deep'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(seen).toHaveLength(1);
    expect(session.getConfigOptions!()[0]!.currentValue).toBe('deep');

    await session.close();
    expect(unsubscribed).toBe(1);
  } finally {
    service.close();
  }
});

test('preserves sanitized ProviderError.message across the bridge while hiding raw adapter errors', async () => {
  const [client, server] = channels();
  const caps = {
    tools: false,
    approvals: false,
    resume: false,
    fork: 'none',
  } as const;
  const longMessage = 'x'.repeat(600);
  const service = serveProvider(
    new (class extends AgentProvider {
      async describe() {
        return caps;
      }
      async open(r: OpenSessionRequest): Promise<AgentSession> {
        if (r.branch === 'auth') {
          throw new ProviderError(
            'auth_required',
            '  Run\tcopilot\nlogin\r\nnow  ',
          );
        }
        if (r.branch === 'long') {
          throw new ProviderError('invalid_request', longMessage);
        }
        throw new Error('raw-secret-token-payload');
      }
    })(),
    server,
  );
  try {
    const provider = await connectProvider(client, {
      forBranch() {
        throw new Error('Unexpected history read');
      },
    });
    const authErr = await provider
      .open({ start: 'fresh', branch: 'auth' })
      .catch((e: unknown) => e);
    expect(authErr).toBeInstanceOf(ProviderError);
    expect(authErr).toMatchObject({
      code: 'auth_required',
      message: 'Run copilot login now',
    });

    const longErr = await provider
      .open({ start: 'fresh', branch: 'long' })
      .catch((e: unknown) => e);
    expect(longErr).toBeInstanceOf(ProviderError);
    expect((longErr as ProviderError).code).toBe('invalid_request');
    expect((longErr as ProviderError).message).toHaveLength(512);

    const rawErr = await provider
      .open({ start: 'fresh', branch: 'raw' })
      .catch((e: unknown) => e);
    expect(rawErr).toBeInstanceOf(ProviderError);
    expect(rawErr).toMatchObject({
      code: 'upstream_failure',
      message: 'upstream_failure',
    });
    expect(String(rawErr)).not.toContain('raw-secret-token-payload');
  } finally {
    service.close();
  }
});

test('coalesces >256 consecutive text.delta events and isolates per-stream overflow from sibling sessions', async () => {
  const [client, server] = channels();
  const caps = {
    tools: true,
    approvals: false,
    resume: false,
    fork: 'none',
  } as const;
  let markBurstSent!: () => void;
  const burstSent = new Promise<void>((resolve) => {
    markBurstSent = resolve;
  });
  let releaseBurst!: () => void;
  const burstGate = new Promise<void>((resolve) => {
    releaseBurst = resolve;
  });
  let releaseSibling!: () => void;
  const siblingGate = new Promise<void>((resolve) => {
    releaseSibling = resolve;
  });
  let markOverflowSent!: () => void;
  const overflowSent = new Promise<void>((resolve) => {
    markOverflowSent = resolve;
  });
  let releaseOverflow!: () => void;
  const overflowGate = new Promise<void>((resolve) => {
    releaseOverflow = resolve;
  });
  const service = serveProvider(
    new (class extends AgentProvider {
      async describe() {
        return caps;
      }
      async open(r: OpenSessionRequest) {
        return new (class extends AgentSession {
          binding = { branch: r.branch, tip: null };
          capabilities = caps;
          async *prompt(req: PromptRequest): AsyncIterable<TurnEvent> {
            if (req.input === 'burst') {
              yield { type: 'text.delta', text: 'start' };
              await burstGate;
              for (let i = 0; i < 300; i++) {
                yield { type: 'text.delta', text: 'a' };
              }
              yield {
                type: 'tool.updated',
                toolId: 't1',
                description: 'step',
              };
              for (let i = 0; i < 300; i++) {
                yield { type: 'text.delta', text: 'b' };
              }
              markBurstSent();
              yield { type: 'completed' };
              return;
            }
            if (req.input === 'overflow-bytes') {
              const chunk = 'z'.repeat(64 * 1024);
              for (let i = 0; i < 20; i++) {
                yield { type: 'text.delta', text: chunk };
              }
              markOverflowSent();
              await overflowGate;
              yield { type: 'completed' };
              return;
            }
            yield { type: 'text.delta', text: 'sibling-start' };
            await siblingGate;
            yield { type: 'text.delta', text: '-end' };
            yield { type: 'completed' };
          }
          async cancel() {}
          async close() {}
        })();
      }
    })(),
    server,
  );
  try {
    const provider = await connectProvider(client, {
      forBranch() {
        throw new Error('Unexpected history read');
      },
    });
    const burstSession = await provider.open({
      start: 'fresh',
      branch: 'burst',
    });
    const burstIter = burstSession
      .prompt({ turnId: 'b1', parentTurnId: null, input: 'burst' })
      [Symbol.asyncIterator]();
    expect((await burstIter.next()).value).toEqual({
      type: 'text.delta',
      text: 'start',
    });
    releaseBurst();
    await burstSent;
    await new Promise((resolve) => setTimeout(resolve, 10));
    const burstEvents: TurnEvent[] = [];
    for (;;) {
      const next = await burstIter.next();
      if (next.done) break;
      burstEvents.push(next.value);
    }
    expect(burstEvents).toEqual([
      { type: 'text.delta', text: 'a'.repeat(300) },
      { type: 'tool.updated', toolId: 't1', description: 'step' },
      { type: 'text.delta', text: 'b'.repeat(300) },
      { type: 'completed' },
    ]);
    await burstSession.close();

    // Now test isolated overflow: session A overflows 1 MiB while session B stays alive.
    const overflowing = await provider.open({
      start: 'fresh',
      branch: 'overflow',
    });
    const sibling = await provider.open({
      start: 'fresh',
      branch: 'sibling',
    });
    const sibIter = sibling
      .prompt({ turnId: 's1', parentTurnId: null, input: 'sibling' })
      [Symbol.asyncIterator]();
    expect((await sibIter.next()).value).toEqual({
      type: 'text.delta',
      text: 'sibling-start',
    });

    const overIter = overflowing
      .prompt({ turnId: 'o1', parentTurnId: null, input: 'overflow-bytes' })
      [Symbol.asyncIterator]();
    // Kick off the lazy generator; first chunk wakes it, then remaining >1 MiB overflows.
    const firstOver = await overIter.next();
    expect(firstOver.done).toBe(false);
    await overflowSent;
    await new Promise((resolve) => setTimeout(resolve, 10));
    await expect(overIter.next()).rejects.toMatchObject({
      code: 'protocol_error',
      message: 'Event buffer exceeded',
    });
    releaseOverflow();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(overflowing.binding.tip).toBeNull();

    // Sibling session on the shared Peer must remain completely unaffected.
    releaseSibling();
    expect((await sibIter.next()).value).toEqual({
      type: 'text.delta',
      text: '-end',
    });
    expect((await sibIter.next()).value).toEqual({ type: 'completed' });
    expect(sibling.binding.tip).toBe('s1');
    await sibling.close();
  } finally {
    releaseBurst();
    releaseSibling();
    releaseOverflow();
    service.close();
  }
});

test('passes optional cwd intact across the bridge for fresh and resume opens', async () => {
  const [client, server] = channels();
  const caps = {
    tools: false,
    approvals: false,
    resume: true,
    fork: 'none',
  } as const;
  const received: OpenSessionRequest[] = [];
  const service = serveProvider(
    new (class extends AgentProvider {
      async describe() {
        return caps;
      }
      async open(r: OpenSessionRequest) {
        received.push(r);
        return new (class extends AgentSession {
          binding = {
            branch: r.branch,
            tip: r.start === 'resume' ? r.tip : null,
            ...(r.start === 'resume' ? { resumeToken: r.resumeToken } : {}),
          };
          capabilities = caps;
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          }
          async cancel() {}
          async close() {}
        })();
      }
    })(),
    server,
  );
  try {
    const provider = await connectProvider(client, {
      forBranch() {
        throw new Error('Unexpected history read');
      },
    });
    const freshWithCwd = await provider.open({
      start: 'fresh',
      branch: 'fresh-cwd',
      cwd: '/workspace/project-a',
    });
    await freshWithCwd.close();

    const freshDefault = await provider.open({
      start: 'fresh',
      branch: 'fresh-default',
    });
    await freshDefault.close();

    const resumedWithCwd = await provider.open({
      start: 'resume',
      branch: 'resume-cwd',
      tip: 't1',
      resumeToken: 'tok-1',
      cwd: '/workspace/project-b',
    });
    await resumedWithCwd.close();

    expect(received).toEqual([
      { start: 'fresh', branch: 'fresh-cwd', cwd: '/workspace/project-a' },
      { start: 'fresh', branch: 'fresh-default' },
      {
        start: 'resume',
        branch: 'resume-cwd',
        tip: 't1',
        resumeToken: 'tok-1',
        cwd: '/workspace/project-b',
      },
    ]);
  } finally {
    service.close();
  }
});
