import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AgentProviderRegistry,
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
import type { PluginLogger } from '@warmsea/reef';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatRuntime, type ChatRuntimeOptions } from '../src/runtime.js';
import { ChatStorage } from '../src/storage.js';

const tempDirs: string[] = [];

const silentLogger: PluginLogger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};

function createTestEnv(
  providersMap: Record<string, AgentProvider>,
  options?: ChatRuntimeOptions,
) {
  const dir = mkdtempSync(join(tmpdir(), 'octo-chat-runtime-'));
  tempDirs.push(dir);
  const dbPath = join(dir, 'chat.db');
  const storage = new ChatStorage(dbPath);
  const registry = new AgentProviderRegistry(
    Object.entries(providersMap).map(([id, provider]) => ({
      id,
      label: id,
      provider,
    })),
  );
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

      await waitFor(
        () =>
          (runtime.getConversationSnapshot(conv.id)?.streamingText.length ??
            0) > 0,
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

      await waitFor(
        () =>
          (runtime.getConversationSnapshot(conv.id)?.streamingText.length ??
            0) > 0,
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
      await waitFor(
        () =>
          (runtime.getConversationSnapshot(conv2.id)?.streamingText.length ??
            0) > 0,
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

  it('keeps turn.delta ephemeral in memory without writing delta rows to SQLite and preserves monotonic seqs', async () => {
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: baseCaps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'text.delta', text: 'chunk-1 ' };
            yield { type: 'text.delta', text: 'chunk-2 ' };
            yield { type: 'text.delta', text: 'chunk-3' };
            yield { type: 'completed', resumeToken: 'tok-eph' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime, storage } = createTestEnv({ fake: provider });
    try {
      const conv = runtime.createConversation({ providerId: 'fake' });
      const liveEvents: Array<{ seq: number; type: string }> = [];
      const unsub = runtime.subscribe(conv.id, (ev) => {
        liveEvents.push({ seq: ev.seq, type: ev.type });
      });

      const admitted = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-eph',
        text: 'Stream many tokens',
      });
      if (admitted.kind !== 'created') throw new Error('expected created');

      await waitFor(
        () => storage.getTurn(admitted.turn.id)?.status === 'completed',
      );
      unsub();

      // Live subscribers received all deltas with strictly increasing seqs
      const deltaEvents = liveEvents.filter((e) => e.type === 'turn.delta');
      expect(deltaEvents).toHaveLength(3);
      for (let i = 1; i < liveEvents.length; i++) {
        expect(liveEvents[i].seq).toBeGreaterThan(liveEvents[i - 1].seq);
      }

      // SQLite events table has zero turn.delta rows
      const persisted = storage.listEventsAfter(conv.id, 0, 100);
      expect(persisted.some((e) => e.type === 'turn.delta')).toBe(false);
      expect(persisted.some((e) => e.type === 'turn.completed')).toBe(true);
    } finally {
      await runtime.stop();
    }
  });

  it('does not mark session_lost on transient resume errors (auth_required / upstream_failure) and allows retry', async () => {
    let attempt = 0;
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        attempt += 1;
        if (req.start === 'resume' && attempt === 1) {
          throw new ProviderError('auth_required', 'Sign in required');
        }
        if (req.start === 'resume' && attempt === 2) {
          throw new ProviderError('upstream_failure', 'Startup timed out');
        }
        return {
          binding: { branch: req.branch, tip: null, resumeToken: 'tok-ok' },
          capabilities: baseCaps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'text.delta', text: 'Recovered!' };
            yield { type: 'completed', resumeToken: 'tok-ok' };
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
        tipTurnId: 'prev-1',
        resumeToken: 'tok-ok',
      });

      // Attempt 1: auth_required -> turn fails, conversation remains ready
      const t1 = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-auth',
        text: 'Try 1',
      });
      if (t1.kind !== 'created') throw new Error('expected created');
      await waitFor(() => storage.getTurn(t1.turn.id)?.status === 'failed');
      expect(storage.getTurn(t1.turn.id)?.failureCode).toBe('auth_required');
      expect(storage.getConversation(conv.id)?.sessionState).toBe('ready');

      // Attempt 2: upstream_failure -> turn fails, conversation remains ready
      const t2 = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-timeout',
        text: 'Try 2',
      });
      if (t2.kind !== 'created') throw new Error('expected created');
      await waitFor(() => storage.getTurn(t2.turn.id)?.status === 'failed');
      expect(storage.getTurn(t2.turn.id)?.failureCode).toBe('upstream_failure');
      expect(storage.getConversation(conv.id)?.sessionState).toBe('ready');

      // Attempt 3: provider recovered -> resumes and completes
      const t3 = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-recover',
        text: 'Try 3',
      });
      if (t3.kind !== 'created') throw new Error('expected created');
      await waitFor(() => storage.getTurn(t3.turn.id)?.status === 'completed');
      expect(storage.getConversation(conv.id)?.sessionState).toBe('ready');
      expect(storage.listMessages(conv.id).at(-1)?.text).toBe('Recovered!');
    } finally {
      await runtime.stop();
    }
  });

  it('surfaces decideApproval provider errors without persisting decided state', async () => {
    let failFirst = true;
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
              requestId: 'apr-err-1',
              action: 'Delete file',
              choices: ['allow', 'deny'],
            };
            await new Promise<void>((r) => {
              resolveDecision = r;
            });
            yield { type: 'completed' };
          },
          async decide() {
            if (failFirst) {
              failFirst = false;
              throw new ProviderError(
                'upstream_failure',
                'Provider rejected decision',
              );
            }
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
        clientRequestId: 'c-apr-err',
        text: 'Do risky action',
      });
      if (admitted.kind !== 'created') throw new Error('expected created');

      await waitFor(() => storage.listPendingApprovals(conv.id).length === 1);
      const pending = storage.listPendingApprovals(conv.id)[0];

      // First attempt rejects -> error surfaced and approval stays pending
      await expect(runtime.decideApproval(pending.id, 'allow')).rejects.toThrow(
        'Provider rejected decision',
      );
      expect(storage.getApproval(pending.id)?.status).toBe('pending');
      expect(
        storage
          .listEventsAfter(conv.id, 0)
          .some((e) => e.type === 'approval.resolved'),
      ).toBe(false);

      // Retry succeeds -> approval becomes decided and turn completes
      const retry = await runtime.decideApproval(pending.id, 'allow');
      expect(retry.kind).toBe('decided');
      expect(storage.getApproval(pending.id)?.status).toBe('decided');
      await waitFor(
        () => storage.getTurn(admitted.turn.id)?.status === 'completed',
      );
    } finally {
      await runtime.stop();
    }
  });

  it('evicts idle sessions via LRU and TTL without evicting active turns, and re-opens via resumeToken on demand', async () => {
    const opened: OpenSessionRequest[] = [];
    const closedBranches: string[] = [];
    let releaseActiveTurn: (() => void) | undefined;

    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        opened.push(req);
        return {
          binding: {
            branch: req.branch,
            tip: req.start === 'resume' ? req.tip : null,
            resumeToken: `tok-${req.branch}`,
          },
          capabilities: baseCaps,
          async *prompt(request: PromptRequest): AsyncIterable<TurnEvent> {
            if (request.input === 'hold') {
              yield { type: 'text.delta', text: 'holding' };
              await new Promise<void>((r) => {
                releaseActiveTurn = r;
              });
            }
            yield { type: 'completed', resumeToken: `tok-${req.branch}` };
          },
          async cancel() {},
          async close() {
            closedBranches.push(req.branch);
          },
        };
      },
    };

    const { runtime, storage } = createTestEnv(
      { fake: provider },
      {
        maxIdleSessions: 2,
        idleSessionTtlMs: 100,
        idleEvictionIntervalMs: 20,
      },
    );
    try {
      const c1 = runtime.createConversation({ providerId: 'fake' });
      const c2 = runtime.createConversation({ providerId: 'fake' });
      const c3 = runtime.createConversation({ providerId: 'fake' });

      await runtime.ensureConversationSession(c1.id);
      // Complete a turn on c2 so it has persisted history and a resumeToken
      const c2Turn = runtime.submitTurn({
        conversationId: c2.id,
        clientRequestId: 'c-c2-turn',
        text: 'persist me',
      });
      if (c2Turn.kind !== 'created') throw new Error('expected created');
      await waitFor(
        () => storage.getTurn(c2Turn.turn.id)?.status === 'completed',
      );
      // Touch c1 so c2 becomes LRU
      await runtime.ensureConversationSession(c1.id);
      // Opening c3 exceeds maxIdleSessions=2 -> c2 should be evicted
      await runtime.ensureConversationSession(c3.id);
      await waitFor(() => closedBranches.includes(c2.id));
      expect(closedBranches).toContain(c2.id);
      expect(closedBranches).not.toContain(c1.id);
      expect(closedBranches).not.toContain(c3.id);

      // Start an active turn on c1 so it is protected from TTL eviction
      const activeTurn = runtime.submitTurn({
        conversationId: c1.id,
        clientRequestId: 'c-hold',
        text: 'hold',
      });
      if (activeTurn.kind !== 'created') throw new Error('expected created');
      await waitFor(
        () =>
          (runtime.getConversationSnapshot(c1.id)?.streamingText.length ?? 0) >
          0,
      );

      // Wait for TTL eviction to close idle c3, while active c1 stays open
      await waitFor(() => closedBranches.includes(c3.id), 1500);
      expect(closedBranches).toContain(c3.id);
      expect(closedBranches).not.toContain(c1.id);

      // Re-opening evicted c2 resumes using stored resumeToken
      await runtime.ensureConversationSession(c2.id);
      const reopenCall = opened.filter((o) => o.branch === c2.id).at(-1);
      expect(reopenCall).toMatchObject({
        start: 'resume',
        resumeToken: `tok-${c2.id}`,
      });

      releaseActiveTurn?.();
      await waitFor(
        () => storage.getTurn(activeTurn.turn.id)?.status === 'completed',
      );
    } finally {
      await runtime.stop();
    }
  });

  it('emits conversation.updated when turn 1 derives title from New chat', async () => {
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        return {
          binding: { branch: req.branch, tip: null, resumeToken: 'tok-title' },
          capabilities: baseCaps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed', resumeToken: 'tok-title' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime, storage } = createTestEnv({ fake: provider });
    try {
      const conv = runtime.createConversation({ providerId: 'fake' });
      expect(conv.title).toBe('New chat');

      const seen: Array<{
        seq: number;
        type: string;
        payload: Record<string, unknown>;
      }> = [];
      const unsub = runtime.subscribe(conv.id, (ev) => {
        seen.push({ seq: ev.seq, type: ev.type, payload: ev.payload });
      });

      const t1 = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-title-1',
        text: 'Explain SQLite WAL mode',
      });
      if (t1.kind !== 'created') throw new Error('expected created');
      await waitFor(() => storage.getTurn(t1.turn.id)?.status === 'completed');

      const titleEvents = seen.filter((e) => e.type === 'conversation.updated');
      expect(titleEvents).toHaveLength(1);
      expect(titleEvents[0].payload.title).toBe('Explain SQLite WAL mode');
      expect(
        (titleEvents[0].payload.conversation as { title: string }).title,
      ).toBe('Explain SQLite WAL mode');

      // Turn 2 should not re-emit conversation.updated
      const t2 = runtime.submitTurn({
        conversationId: conv.id,
        clientRequestId: 'c-title-2',
        text: 'Follow up question',
      });
      if (t2.kind !== 'created') throw new Error('expected created');
      await waitFor(() => storage.getTurn(t2.turn.id)?.status === 'completed');
      unsub();

      expect(
        seen.filter((e) => e.type === 'conversation.updated'),
      ).toHaveLength(1);
      expect(
        storage
          .listEventsAfter(conv.id, 0)
          .filter((e) => e.type === 'conversation.updated'),
      ).toHaveLength(1);
    } finally {
      await runtime.stop();
    }
  });

  it('passes defaultCwd on fresh open and applies model, effort, and context_window defaults sequentially', async () => {
    const openedRequests: OpenSessionRequest[] = [];
    const setConfigCalls: SetSessionConfigRequest[] = [];

    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openedRequests.push(req);
        // Initially model='fast' only allows effort=['low']; switching model='deep' unlocks effort=['medium','high'] and context_window=['200k']
        let options: SessionConfigOption[] = [
          {
            id: 'model-opt',
            category: 'model',
            label: 'Model',
            currentValue: 'fast',
            options: [
              { value: 'fast', label: 'Fast' },
              { value: 'deep', label: 'Deep' },
            ],
          },
          {
            id: 'effort-opt',
            category: 'effort',
            label: 'Effort',
            currentValue: 'low',
            options: [{ value: 'low', label: 'Low' }],
          },
        ];

        return {
          binding: { branch: req.branch, tip: null, resumeToken: 'tok-def' },
          capabilities: baseCaps,
          getConfigOptions() {
            return options.map((o) => ({
              ...o,
              options: o.options.map((c) => ({ ...c })),
            }));
          },
          async setConfigOption(change) {
            setConfigCalls.push(change);
            if (change.optionId === 'model-opt' && change.value === 'deep') {
              options = [
                { ...options[0], currentValue: 'deep' },
                {
                  id: 'effort-opt',
                  category: 'effort',
                  label: 'Effort',
                  currentValue: 'medium',
                  options: [
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                  ],
                },
                {
                  id: 'ctx-opt',
                  category: 'context_window',
                  label: 'Context window',
                  currentValue: '100k',
                  options: [
                    { value: '100k', label: '100k' },
                    { value: '200k', label: '200k' },
                  ],
                },
              ];
            } else {
              options = options.map((o) =>
                o.id === change.optionId
                  ? { ...o, currentValue: change.value }
                  : o,
              );
            }
            return options.map((o) => ({ ...o, options: [...o.options] }));
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed', resumeToken: 'tok-def' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime } = createTestEnv({ fake: provider });
    try {
      // Without defaults, cwd is omitted
      const c0 = runtime.createConversation({ providerId: 'fake' });
      await runtime.ensureConversationSession(c0.id);
      expect(openedRequests[0]).toEqual({ start: 'fresh', branch: c0.id });
      expect('cwd' in openedRequests[0]).toBe(false);
      expect(setConfigCalls).toEqual([]);

      // Configure defaults -> fresh session receives cwd and applies model -> effort -> context_window
      runtime.updateSettings({
        defaultModel: 'deep',
        defaultEffort: 'high',
        defaultContextWindow: '200k',
        defaultCwd: '/workspace/octo',
      });

      const c1 = runtime.createConversation({ providerId: 'fake' });
      const snapshot = await runtime.ensureConversationSession(c1.id);
      expect(openedRequests[1]).toEqual({
        start: 'fresh',
        branch: c1.id,
        cwd: '/workspace/octo',
      });
      expect(setConfigCalls).toEqual([
        { optionId: 'model-opt', value: 'deep' },
        { optionId: 'effort-opt', value: 'high' },
        { optionId: 'ctx-opt', value: '200k' },
      ]);
      expect(snapshot?.configOptions.map((o) => o.currentValue)).toEqual([
        'deep',
        'high',
        '200k',
      ]);
    } finally {
      await runtime.stop();
    }
  });

  it('gracefully skips non-matching defaults and setConfigOption errors without failing session creation', async () => {
    const setConfigCalls: SetSessionConfigRequest[] = [];
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        let options: SessionConfigOption[] = [
          {
            id: 'model',
            category: 'model',
            label: 'Model',
            currentValue: 'gpt-5',
            options: [
              { value: 'gpt-5', label: 'GPT-5' },
              { value: 'broken-model', label: 'Broken Model' },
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
              { value: 'high', label: 'High' },
            ],
          },
        ];
        return {
          binding: { branch: req.branch, tip: null, resumeToken: 'tok-skip' },
          capabilities: baseCaps,
          getConfigOptions() {
            return options;
          },
          async setConfigOption(change) {
            setConfigCalls.push(change);
            if (change.optionId === 'model') {
              throw new ProviderError(
                'upstream_failure',
                'Model switch failed',
              );
            }
            options = options.map((o) =>
              o.id === change.optionId
                ? { ...o, currentValue: change.value }
                : o,
            );
            return options;
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed', resumeToken: 'tok-skip' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime } = createTestEnv({ fake: provider });
    try {
      runtime.updateSettings({
        defaultModel: 'broken-model',
        defaultEffort: 'high',
        defaultContextWindow: '999k', // not advertised by provider -> skipped
      });

      const conv = runtime.createConversation({ providerId: 'fake' });
      const snapshot = await runtime.ensureConversationSession(conv.id);
      expect(snapshot?.conversation.sessionState).toBe('ready');
      expect(setConfigCalls).toEqual([
        { optionId: 'model', value: 'broken-model' },
        { optionId: 'effort', value: 'high' },
      ]);
      expect(
        snapshot?.configOptions.find((o) => o.id === 'effort')?.currentValue,
      ).toBe('high');
    } finally {
      await runtime.stop();
    }
  });

  it('re-opens empty conversations fresh instead of resuming a 0-turn token or marking session_lost', async () => {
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
            'Empty session has no persisted history',
          );
        }
        return {
          binding: {
            branch: req.branch,
            tip: null,
            resumeToken: 'tok-unpersisted',
          },
          capabilities: baseCaps,
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'text.delta', text: 'hello' };
            yield { type: 'completed', resumeToken: 'tok-persisted' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime, storage } = createTestEnv(
      { fake: provider },
      {
        maxIdleSessions: 1,
        idleSessionTtlMs: 60_000,
      },
    );
    try {
      const c1 = runtime.createConversation({ providerId: 'fake' });
      const c2 = runtime.createConversation({ providerId: 'fake' });

      // Eager open on empty conversation should not persist a 0-turn resumeToken
      const snap1 = await runtime.ensureConversationSession(c1.id);
      expect(snap1?.conversation.sessionState).toBe('ready');
      expect(snap1?.conversation.resumeToken).toBeNull();

      // Simulate a legacy DB row that already stored a stale 0-turn resumeToken
      storage.updateSessionBinding(c1.id, {
        resumeToken: 'tok-legacy-empty',
      });

      // Evict c1 via LRU by opening c2
      await runtime.ensureConversationSession(c2.id);

      // Re-opening empty c1 must open fresh, clear the stale token, and stay ready
      const reopened = await runtime.ensureConversationSession(c1.id);
      expect(reopened?.conversation.sessionState).toBe('ready');
      expect(reopened?.conversation.resumeToken).toBeNull();
      expect(openCalls.filter((o) => o.branch === c1.id)).toEqual([
        { start: 'fresh', branch: c1.id },
        { start: 'fresh', branch: c1.id },
      ]);
    } finally {
      await runtime.stop();
    }
  });

  it('resolves provider config options via live session reuse, short-lived probe, model preview, and reload/unload cache invalidation', async () => {
    let openCount = 0;
    let closeCount = 0;
    let version = 1;

    function makeConfigurableProvider(tag: string): AgentProvider {
      return {
        async describe() {
          return baseCaps;
        },
        async open(req: OpenSessionRequest): Promise<AgentSession> {
          openCount++;
          let options: SessionConfigOption[] = [
            {
              id: 'model',
              category: 'model',
              label: 'Model',
              currentValue: `gpt-5-${tag}`,
              options: [
                { value: `gpt-5-${tag}`, label: `GPT-5 ${tag}` },
                { value: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
              ],
            },
            {
              id: 'effort',
              category: 'effort',
              label: 'Effort',
              currentValue: 'low',
              options: [{ value: 'low', label: 'Low' }],
            },
          ];

          return {
            binding: { branch: req.branch, tip: null, resumeToken: 'tok-p' },
            capabilities: baseCaps,
            getConfigOptions() {
              return options.map((o) => ({
                ...o,
                options: o.options.map((c) => ({ ...c })),
              }));
            },
            async setConfigOption({ optionId, value }) {
              if (optionId === 'model' && value === 'claude-sonnet-4') {
                options = [
                  { ...options[0]!, currentValue: 'claude-sonnet-4' },
                  {
                    id: 'effort',
                    category: 'effort',
                    label: 'Effort',
                    currentValue: 'medium',
                    options: [
                      { value: 'medium', label: 'Medium' },
                      { value: 'high', label: 'High' },
                    ],
                  },
                  {
                    id: 'context_window',
                    category: 'context_window',
                    label: 'Context window',
                    currentValue: '100k',
                    options: [
                      { value: '100k', label: '100k' },
                      { value: '200k', label: '200k' },
                    ],
                  },
                ];
              }
              return options.map((o) => ({
                ...o,
                options: o.options.map((c) => ({ ...c })),
              }));
            },
            async *prompt(): AsyncIterable<TurnEvent> {
              yield { type: 'completed', resumeToken: 'tok-p' };
            },
            async cancel() {},
            async close() {
              closeCount++;
            },
          };
        },
      };
    }

    const { runtime, registry } = createTestEnv(
      { fake: makeConfigurableProvider(`v${version}`) },
      { providerConfigCacheTtlMs: 60_000 },
    );
    try {
      // 1. Probes a short-lived session and closes it cleanly
      const initial = await runtime.getProviderConfigOptions('fake');
      expect(openCount).toBe(1);
      expect(closeCount).toBe(1);
      expect(initial.map((o) => o.category)).toEqual(['model', 'effort']);
      expect(initial[0]!.currentValue).toBe('gpt-5-v1');

      // 2. Cached within TTL -> does not open another probe
      const cached = await runtime.getProviderConfigOptions('fake');
      expect(openCount).toBe(1);
      expect(cached).toEqual(initial);

      // 3. Querying with model='claude-sonnet-4' probes, applies model, returns dependent options, and closes probe
      const preview = await runtime.getProviderConfigOptions('fake', {
        model: 'claude-sonnet-4',
      });
      expect(openCount).toBe(2);
      expect(closeCount).toBe(2);
      expect(preview.map((o) => o.category)).toEqual([
        'model',
        'effort',
        'context_window',
      ]);
      expect(preview[1]!.options.map((c) => c.value)).toEqual([
        'medium',
        'high',
      ]);

      // 4. Reloading provider (new AgentProvider instance) invalidates cache
      version = 2;
      registry.register({
        id: 'fake',
        label: 'fake',
        provider: makeConfigurableProvider(`v${version}`),
      });
      const afterReload = await runtime.getProviderConfigOptions('fake');
      expect(openCount).toBe(3);
      expect(closeCount).toBe(3);
      expect(afterReload[0]!.currentValue).toBe('gpt-5-v2');

      // 5. Reuses an existing live session for the current provider without opening a probe
      const conv = runtime.createConversation({ providerId: 'fake' });
      await runtime.ensureConversationSession(conv.id);
      expect(openCount).toBe(4);
      // Force reload of cache by querying with a fresh runtime? Instead switch model on live session and query that model:
      await runtime.setSessionConfigOption(conv.id, {
        optionId: 'model',
        value: 'claude-sonnet-4',
      });
      const fromLive = await runtime.getProviderConfigOptions('fake', {
        model: 'claude-sonnet-4',
      });
      expect(openCount).toBe(4);
      expect(fromLive.map((o) => o.category)).toEqual([
        'model',
        'effort',
        'context_window',
      ]);

      // 6. Unloading provider invalidates cache and throws
      registry.unregister('fake');
      await expect(runtime.getProviderConfigOptions('fake')).rejects.toThrow();
    } finally {
      await runtime.stop();
    }
  });

  it('serves already-warmed SDK provider config options immediately without opening a probe', async () => {
    let openCount = 0;
    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCount++;
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: baseCaps,
          getConfigOptions() {
            return [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: 'gpt-5',
                options: [
                  { value: 'gpt-5', label: 'GPT-5' },
                  { value: 'o3', label: 'o3' },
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
          },
          async setConfigOption({ value }) {
            return [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: value,
                options: [
                  { value: 'gpt-5', label: 'GPT-5' },
                  { value: 'o3', label: 'o3' },
                ],
              },
              {
                id: 'effort',
                category: 'effort',
                label: 'Effort',
                currentValue: 'high',
                options: [{ value: 'high', label: 'High' }],
              },
            ];
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const { runtime, registry } = createTestEnv({ fake: provider });
    try {
      await registry.warmUpProvider('fake');
      expect(openCount).toBe(1);

      // Both default and model-specific queries hit the warmed SDK cache immediately
      const defaultOpts = await runtime.getProviderConfigOptions('fake');
      const o3Opts = await runtime.getProviderConfigOptions('fake', {
        model: 'o3',
      });
      expect(openCount).toBe(1);
      expect(defaultOpts[0]?.currentValue).toBe('gpt-5');
      expect(o3Opts.find((o) => o.category === 'effort')?.currentValue).toBe(
        'high',
      );
    } finally {
      await runtime.stop();
    }
  });

  it('serves stale SDK config options immediately and triggers background refresh', async () => {
    let openCount = 0;
    let effortLabel = 'v1';
    let releaseRefresh!: () => void;
    let refreshStarted!: () => void;
    const refreshStartedPromise = new Promise<void>((resolve) => {
      refreshStarted = resolve;
    });

    const provider: AgentProvider = {
      async describe() {
        return baseCaps;
      },
      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCount++;
        if (openCount === 2) {
          refreshStarted();
          await new Promise<void>((resolve) => {
            releaseRefresh = resolve;
          });
        }
        const label = effortLabel;
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: baseCaps,
          getConfigOptions() {
            return [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: 'gpt-5',
                options: [
                  { value: 'gpt-5', label: 'GPT-5' },
                  { value: 'o3', label: 'o3' },
                ],
              },
              {
                id: 'effort',
                category: 'effort',
                label: `Effort-${label}`,
                currentValue: 'medium',
                options: [{ value: 'medium', label: 'Medium' }],
              },
            ];
          },
          async setConfigOption({ value }) {
            return [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: value,
                options: [
                  { value: 'gpt-5', label: 'GPT-5' },
                  { value: 'o3', label: 'o3' },
                ],
              },
              {
                id: 'effort',
                category: 'effort',
                label: `Effort-${label}`,
                currentValue: 'high',
                options: [{ value: 'high', label: 'High' }],
              },
            ];
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {},
        };
      },
    };

    const dir = mkdtempSync(join(tmpdir(), 'octo-chat-runtime-swr-'));
    tempDirs.push(dir);
    const storage = new ChatStorage(join(dir, 'chat.db'));
    const registry = new AgentProviderRegistry(
      [{ id: 'fake', label: 'fake', provider }],
      { autoWarmUp: true, configCacheTtlMs: 25 },
    );
    const runtime = new ChatRuntime(storage, registry, silentLogger);
    try {
      await registry.warmUpProvider('fake');
      expect(openCount).toBe(1);

      await new Promise((r) => setTimeout(r, 40));
      effortLabel = 'v2';

      // Returns stale value immediately without waiting for releaseRefresh
      const staleO3 = await runtime.getProviderConfigOptions('fake', {
        model: 'o3',
      });
      expect(staleO3.find((o) => o.category === 'effort')?.label).toBe(
        'Effort-v1',
      );

      // Background refresh was triggered
      await refreshStartedPromise;
      releaseRefresh();
      await registry.warmUpProvider('fake');

      const freshO3 = await runtime.getProviderConfigOptions('fake', {
        model: 'o3',
      });
      expect(freshO3.find((o) => o.category === 'effort')?.label).toBe(
        'Effort-v2',
      );
    } finally {
      releaseRefresh?.();
      await runtime.stop();
      await registry.dispose();
    }
  });
});
