import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ProviderError,
  type AgentProvider,
  type AgentSession,
  type ApprovalDecision,
  type OpenSessionRequest,
  type PromptRequest,
  type ProviderCapabilities,
  type SessionBinding,
  type SessionConfigOption,
  type SetSessionConfigRequest,
  type TurnEvent,
} from '@warmsea/octo-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostLogger, HostProviderRegistry } from '../src/host.js';
import { ChatRuntime } from '../src/runtime.js';
import { ChatStorage } from '../src/storage.js';

const tempDirs: string[] = [];

const silentLogger: HostLogger = {
  info() {},
  warn() {},
  error() {},
};

function createTestEnv(
  providersMap: Record<string, AgentProvider>,
  options?: { cancelGraceMs?: number },
) {
  const dir = mkdtempSync(join(tmpdir(), 'octo-chat-runtime-'));
  tempDirs.push(dir);
  const dbPath = join(dir, 'chat.db');
  const storage = new ChatStorage(dbPath);
  const registry: HostProviderRegistry = {
    async list() {
      const result = [];
      for (const [id, provider] of Object.entries(providersMap)) {
        result.push({
          id,
          label: id,
          capabilities: await provider.describe(),
          available: true,
        });
      }
      return result;
    },
    get(id) {
      return providersMap[id];
    },
    async getDescriptor(id) {
      const provider = providersMap[id];
      if (!provider) return undefined;
      return {
        id,
        label: id,
        capabilities: await provider.describe(),
        available: true,
      };
    },
  };
  const runtime = new ChatRuntime(storage, registry, silentLogger, options);
  return { dir, dbPath, storage, registry, runtime };
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 3000,
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const baseCaps: ProviderCapabilities = {
  tools: true,
  approvals: true,
  resume: true,
  fork: 'none',
};

describe('ChatRuntime', () => {
  it('streams deltas, persists assistant message, and stores resumeToken on completion', async () => {
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        const binding: SessionBinding = {
          branch: req.branch,
          tip: req.start === 'resume' ? req.tip : null,
        };
        return {
          binding,
          capabilities: baseCaps,
          async *prompt(request: PromptRequest): AsyncIterable<TurnEvent> {
            yield { type: 'text.delta', text: 'Echo: ' };
            yield { type: 'text.delta', text: request.input };
            yield {
              type: 'completed',
              resumeToken: 'tok-1',
            };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime, storage } = createTestEnv({ fake: provider });
    try {
      const conv = runtime.createConversation({ providerId: 'fake' });
      const seenTypes: string[] = [];
      const unsub = runtime.subscribe(conv.id, (ev) => {
        seenTypes.push(ev.type);
      });

      const admitted = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-1',
        text: 'Hello',
      });
      expect(admitted.kind).toBe('created');
      if (admitted.kind !== 'created') throw new Error('expected created');

      await waitFor(
        () => storage.getTurn(admitted.turn.id)?.status === 'completed',
      );
      unsub();

      const messages = storage.listMessages(conv.id);
      expect(messages).toHaveLength(2);
      expect(messages[1].role).toBe('assistant');
      expect(messages[1].text).toBe('Echo: Hello');

      const updatedConv = storage.getConversation(conv.id);
      expect(updatedConv?.resumeToken).toBe('tok-1');
      expect(updatedConv?.tipTurnId).toBe(admitted.turn.id);
      expect(updatedConv?.sessionState).toBe('ready');
      expect(seenTypes).toContain('turn.delta');
      expect(seenTypes).toContain('turn.completed');
    } finally {
      await runtime.stop();
    }
  });

  it('relays approval requests verbatim and resumes turn on first-wins decision', async () => {
    let observedDecision: ApprovalDecision | undefined;
    let resolveDecision: (() => void) | undefined;
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: baseCaps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield {
              type: 'approval.requested',
              requestId: 'apr-provider-1',
              action: 'Run bun test',
              choices: ['allow_once', 'deny_once'],
            };
            await new Promise<void>((r) => {
              resolveDecision = r;
            });
            yield {
              type: 'text.delta',
              text: `Decision: ${observedDecision?.choice ?? 'none'}`,
            };
            yield { type: 'completed' };
          },
          async decide(decision: ApprovalDecision) {
            observedDecision = decision;
            resolveDecision?.();
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime, storage } = createTestEnv({ fake: provider });
    try {
      const conv = runtime.createConversation({ providerId: 'fake' });
      const admitted = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-apr',
        text: 'Please run tests',
      });
      if (admitted.kind !== 'created') throw new Error('expected created');

      await waitFor(() => storage.listPendingApprovals(conv.id).length === 1);
      const pending = storage.listPendingApprovals(conv.id)[0];
      expect(pending.action).toBe('Run bun test');
      expect(pending.choices).toEqual(['allow_once', 'deny_once']);

      const first = await runtime.decideApproval(pending.id, 'allow_once');
      expect(first.kind).toBe('decided');

      const second = await runtime.decideApproval(pending.id, 'deny_once');
      expect(second.kind).toBe('already_resolved');

      await waitFor(
        () => storage.getTurn(admitted.turn.id)?.status === 'completed',
      );
      expect(observedDecision).toEqual({
        turnId: admitted.turn.id,
        requestId: 'apr-provider-1',
        choice: 'allow_once',
      });
      expect(storage.listMessages(conv.id)[1].text).toBe(
        'Decision: allow_once',
      );
    } finally {
      await runtime.stop();
    }
  });

  it('evicts wedged provider after cancelGraceMs timeout and unblocks conversation', async () => {
    let closedCount = 0;
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: baseCaps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'text.delta', text: 'partial...' };
            await new Promise(() => {});
          },
          async cancel() {},
          async close() {
            closedCount += 1;
          },
        };
      },
    };

    const { runtime, storage } = createTestEnv(
      { fake: provider },
      { cancelGraceMs: 60 },
    );
    try {
      const conv = runtime.createConversation({ providerId: 'fake' });
      const admitted = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-wedge',
        text: 'Hang forever',
      });
      if (admitted.kind !== 'created') throw new Error('expected created');

      await waitFor(() =>
        storage
          .listEventsAfter(conv.id, 0)
          .some((e) => e.type === 'turn.delta'),
      );

      await runtime.cancelTurn(conv.id, admitted.turn.id);
      await waitFor(
        () => storage.getTurn(admitted.turn.id)?.status === 'interrupted',
      );

      expect(storage.getTurn(admitted.turn.id)?.failureCode).toBe(
        'outcome_unknown',
      );
      expect(closedCount).toBe(1);
      expect(storage.getActiveTurn(conv.id)).toBeUndefined();
      expect(storage.getConversation(conv.id)?.sessionState).toBe(
        'session_lost',
      );
    } finally {
      await runtime.stop();
    }
  });

  it('calls session.cancel without aborting connectionLoss first and safely deletes active conversation', async () => {
    let signalAbortedDuringCancel: boolean | undefined;
    let cancelCalled = false;
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        let cancelResolve: (() => void) | undefined;
        let currentSignal: AbortSignal | undefined;
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: baseCaps,
          async *prompt(_req, connectionLoss): AsyncIterable<TurnEvent> {
            currentSignal = connectionLoss;
            yield { type: 'text.delta', text: 'working' };
            await new Promise<void>((r) => {
              cancelResolve = r;
            });
            yield { type: 'cancelled' };
          },
          async cancel() {
            cancelCalled = true;
            signalAbortedDuringCancel = currentSignal?.aborted;
            cancelResolve?.();
          },
          async close() {},
        };
      },
    };

    const { runtime, storage } = createTestEnv({ fake: provider });
    try {
      const conv = runtime.createConversation({ providerId: 'fake' });
      const admitted = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-cancel-clean',
        text: 'Stop me cleanly',
      });
      if (admitted.kind !== 'created') throw new Error('expected created');

      await waitFor(() =>
        storage
          .listEventsAfter(conv.id, 0)
          .some((e) => e.type === 'turn.delta'),
      );

      await runtime.cancelTurn(conv.id, admitted.turn.id);
      await waitFor(
        () => storage.getTurn(admitted.turn.id)?.status === 'cancelled',
      );
      expect(cancelCalled).toBe(true);
      expect(signalAbortedDuringCancel).toBe(false);

      // Delete conversation while another turn is active must not throw
      const conv2 = runtime.createConversation({ providerId: 'fake' });
      const admitted2 = runtime.submitTurn({
        conversationId: conv2.id,
        clientRequestId: 'c-del-active',
        text: 'Delete while active',
      });
      if (admitted2.kind !== 'created') throw new Error('expected created');
      await waitFor(() =>
        storage
          .listEventsAfter(conv2.id, 0)
          .some((e) => e.type === 'turn.delta'),
      );
      await expect(runtime.deleteConversation(conv2.id)).resolves.toBe(true);
    } finally {
      await runtime.stop();
    }
  });

  it('marks conversation session_lost on failed resume and never silently starts fresh', async () => {
    const openCalls: OpenSessionRequest[] = [];
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCalls.push(req);
        if (req.start === 'resume') {
          throw new ProviderError(
            'context_unavailable',
            'Saved session missing',
          );
        }
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: baseCaps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'text.delta', text: 'ok' };
            yield { type: 'completed', resumeToken: 'tok-saved' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime, storage } = createTestEnv({ fake: provider });
    try {
      const conv = runtime.createConversation({ providerId: 'fake' });
      storage.updateSessionBinding(conv.id, {
        sessionState: 'ready',
        tipTurnId: 'prev-turn-1',
        resumeToken: 'tok-stale',
      });

      const admitted = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-resume',
        text: 'Continue',
      });
      if (admitted.kind !== 'created') throw new Error('expected created');

      await waitFor(
        () => storage.getTurn(admitted.turn.id)?.status === 'failed',
      );

      expect(openCalls).toHaveLength(1);
      expect(openCalls[0]).toMatchObject({
        start: 'resume',
        tip: 'prev-turn-1',
        resumeToken: 'tok-stale',
      });
      expect(storage.getConversation(conv.id)?.sessionState).toBe(
        'session_lost',
      );
      expect(storage.getTurn(admitted.turn.id)?.failureCode).toBe(
        'context_unavailable',
      );
    } finally {
      await runtime.stop();
    }
  });

  it('deduplicates concurrent eager session opens, tracks config listeners, and cleans up on eviction', async () => {
    let openCalls = 0;
    let unsubCalls = 0;
    let emitConfigChange:
      ((options: SessionConfigOption[]) => void) | undefined;
    let currentOptions: SessionConfigOption[] = [
      {
        id: 'model',
        category: 'model',
        label: 'Model',
        currentValue: 'model-a',
        options: [
          { value: 'model-a', label: 'Model A' },
          { value: 'model-b', label: 'Model B' },
        ],
      },
      {
        id: 'effort',
        category: 'effort',
        label: 'Effort',
        currentValue: 'medium',
        options: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
        ],
      },
    ];

    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return {
          binding: { branch: req.branch, tip: null, resumeToken: 'tok-cfg' },
          capabilities: baseCaps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          getConfigOptions() {
            return currentOptions;
          },
          async setConfigOption(request: SetSessionConfigRequest) {
            if (request.optionId === 'model' && request.value === 'model-b') {
              currentOptions = [
                { ...currentOptions[0], currentValue: 'model-b' },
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
              ];
              // Simulate provider firing onConfigOptionsChanged before returning
              emitConfigChange?.(currentOptions);
              return currentOptions;
            }
            throw new ProviderError('invalid_request', 'Unknown option');
          },
          onConfigOptionsChanged(listener) {
            emitConfigChange = listener;
            return () => {
              unsubCalls += 1;
              if (emitConfigChange === listener) {
                emitConfigChange = undefined;
              }
            };
          },
          async close() {},
        };
      },
    };

    const { runtime, storage } = createTestEnv({ fake: provider });
    try {
      const conv = runtime.createConversation({ providerId: 'fake' });
      const [snap1, snap2] = await Promise.all([
        runtime.ensureConversationSession(conv.id),
        runtime.ensureConversationSession(conv.id),
      ]);
      expect(openCalls).toBe(1);
      expect(snap1?.conversation.sessionState).toBe('ready');
      expect(snap2?.configOptions).toHaveLength(2);

      const seenConfigEvents: unknown[] = [];
      const unsub = runtime.subscribe(conv.id, (ev) => {
        if (ev.type === 'session.config') {
          seenConfigEvents.push(ev.payload);
        }
      });

      const updated = await runtime.setSessionConfigOption(conv.id, {
        optionId: 'model',
        value: 'model-b',
      });
      expect(updated.kind).toBe('updated');
      if (updated.kind === 'updated') {
        expect(updated.configOptions[0].currentValue).toBe('model-b');
        expect(updated.configOptions[1].currentValue).toBe('high');
      }
      // Provider fired onConfigOptionsChanged AND returned the same options -> no duplicate event
      expect(seenConfigEvents).toHaveLength(1);

      // Push an out-of-band provider config change
      const pushedOptions: SessionConfigOption[] = [
        currentOptions[0],
        { ...currentOptions[1], currentValue: 'medium' },
      ];
      currentOptions = pushedOptions;
      emitConfigChange?.(pushedOptions);
      expect(seenConfigEvents).toHaveLength(2);
      expect(
        storage
          .listEventsAfter(conv.id, 0)
          .filter((e) => e.type === 'session.config'),
      ).toHaveLength(2);

      unsub();
      await runtime.deleteConversation(conv.id);
      expect(unsubCalls).toBe(1);
    } finally {
      await runtime.stop();
    }
  });
});
