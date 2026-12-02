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
