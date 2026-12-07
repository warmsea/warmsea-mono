import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatStorage } from '../src/storage.js';

const tempDirs: string[] = [];

function createTempStorage(): { storage: ChatStorage; dbPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'octo-chat-storage-'));
  tempDirs.push(dir);
  const dbPath = join(dir, 'chat.db');
  return { storage: new ChatStorage(dbPath), dbPath };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('ChatStorage', () => {
  it('enables WAL mode and creates conversations with monotonic seq events', () => {
    const { storage } = createTempStorage();
    try {
      expect(storage.journalMode().toLowerCase()).toBe('wal');

      const conv = storage.createConversation({
        providerId: 'copilot',
        title: 'First chat',
      });
      expect(conv.id).toBeTruthy();
      expect(conv.providerId).toBe('copilot');
      expect(conv.title).toBe('First chat');
      expect(conv.sessionState).toBe('unbound');
      expect(conv.latestSeq).toBe(0);

      const e1 = storage.appendEvent(conv.id, 'message.created', {
        text: 'hello',
      });
      const e2 = storage.appendEvent(conv.id, 'turn.delta', {
        delta: 'world',
      });
      expect(e1.seq).toBe(1);
      expect(e2.seq).toBe(2);

      const after1 = storage.listEventsAfter(conv.id, 1);
      expect(after1).toHaveLength(1);
      expect(after1[0].seq).toBe(2);
      expect(after1[0].type).toBe('turn.delta');
      expect(after1[0].payload).toEqual({ delta: 'world' });

      const refreshed = storage.getConversation(conv.id);
      expect(refreshed?.latestSeq).toBe(2);
    } finally {
      storage.close();
    }
  });

  it('deduplicates turn admission by (conversation_id, client_request_id) and rejects concurrent active turns', () => {
    const { storage } = createTempStorage();
    try {
      const conv = storage.createConversation({ providerId: 'copilot' });

      const first = storage.admitTurn({
        conversationId: conv.id,
        clientRequestId: 'req-1',
        text: 'Hello',
      });
      expect(first.kind).toBe('created');
      if (first.kind !== 'created') throw new Error('expected created');
      expect(first.turn.status).toBe('queued');
      expect(first.userMessage.role).toBe('user');
      expect(first.userMessage.text).toBe('Hello');

      const dup = storage.admitTurn({
        conversationId: conv.id,
        clientRequestId: 'req-1',
        text: 'Hello',
      });
      expect(dup.kind).toBe('duplicate');
      if (dup.kind !== 'duplicate') throw new Error('expected duplicate');
      expect(dup.turn.id).toBe(first.turn.id);
      expect(dup.userMessage.id).toBe(first.userMessage.id);

      const conflict = storage.admitTurn({
        conversationId: conv.id,
        clientRequestId: 'req-2',
        text: 'Second while running',
      });
      expect(conflict.kind).toBe('conflict');
      if (conflict.kind !== 'conflict') throw new Error('expected conflict');
      expect(conflict.activeTurnId).toBe(first.turn.id);

      storage.completeTurn(first.turn.id, {
        status: 'completed',
        assistantText: 'Hi there',
      });
      const second = storage.admitTurn({
        conversationId: conv.id,
        clientRequestId: 'req-2',
        text: 'Second after done',
      });
      expect(second.kind).toBe('created');
      expect(storage.listMessages(conv.id).map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'user',
      ]);
    } finally {
      storage.close();
    }
  });

  it('enforces first-wins semantics for approval decisions', () => {
    const { storage } = createTempStorage();
    try {
      const conv = storage.createConversation({ providerId: 'copilot' });
      const admitted = storage.admitTurn({
        conversationId: conv.id,
        clientRequestId: 'req-a',
        text: 'Run command',
      });
      if (admitted.kind !== 'created') throw new Error('expected created');

      const { approval } = storage.createApproval({
        id: 'apr-1',
        requestId: 'req-apr-1',
        conversationId: conv.id,
        turnId: admitted.turn.id,
        action: 'Run ls',
        choices: ['allow', 'deny'],
      });
      expect(approval.status).toBe('pending');

      const first = storage.decideApproval('apr-1', 'allow');
      expect(first.kind).toBe('decided');
      if (first.kind !== 'decided') throw new Error('expected decided');
      expect(first.approval.status).toBe('decided');
      expect(first.approval.selectedChoice).toBe('allow');

      const second = storage.decideApproval('apr-1', 'deny');
      expect(second.kind).toBe('already_resolved');
      if (second.kind !== 'already_resolved')
        throw new Error('expected already_resolved');
      expect(second.approval.selectedChoice).toBe('allow');
    } finally {
      storage.close();
    }
  });

  it('persists session bindings and recovers unfinished turns & pending approvals on restart', () => {
    const { storage, dbPath } = createTempStorage();
    const conv = storage.createConversation({ providerId: 'pi' });
    storage.updateSessionBinding(conv.id, {
      sessionState: 'ready',
      resumeToken: 'sess-123:leaf-456',
      providerBindingJson: JSON.stringify({ provider: 'pi' }),
    });

    const admitted = storage.admitTurn({
      conversationId: conv.id,
      clientRequestId: 'req-restart',
      text: 'Working...',
    });
    if (admitted.kind !== 'created') throw new Error('expected created');
    storage.markTurnRunning(admitted.turn.id);
    storage.createApproval({
      id: 'apr-restart',
      requestId: 'req-apr-restart',
      conversationId: conv.id,
      turnId: admitted.turn.id,
      action: 'Edit file',
      choices: ['allow', 'deny'],
    });
    storage.close();

    const reopened = new ChatStorage(dbPath);
    try {
      const recovered = reopened.recoverOnStartup();
      expect(recovered.interruptedTurns).toHaveLength(1);
      expect(recovered.interruptedTurns[0].id).toBe(admitted.turn.id);
      expect(recovered.expiredApprovals).toHaveLength(1);

      const turn = reopened.getTurn(admitted.turn.id);
      expect(turn?.status).toBe('interrupted');
      expect(turn?.failureCode).toBe('outcome_unknown');

      const approval = reopened.getApproval('apr-restart');
      expect(approval?.status).toBe('expired');

      const reloadedConv = reopened.getConversation(conv.id);
      expect(reloadedConv?.resumeToken).toBe('sess-123:leaf-456');
      expect(reloadedConv?.sessionState).toBe('ready');

      const events = reopened.listEventsAfter(conv.id, 0);
      expect(events.some((e) => e.type === 'turn.interrupted')).toBe(true);
      expect(events.some((e) => e.type === 'approval.resolved')).toBe(true);
    } finally {
      reopened.close();
    }
  });

  it('bounds listEventsAfter with LIMIT, keeps persisted seq above ephemeral seq, and prunes turn.delta on turn completion', () => {
    const { storage } = createTempStorage();
    try {
      const conv = storage.createConversation({ providerId: 'copilot' });
      const admitted = storage.admitTurn({
        conversationId: conv.id,
        clientRequestId: 'req-prune',
        text: 'Prune deltas',
      });
      if (admitted.kind !== 'created') throw new Error('expected created');

      // Simulate legacy/persisted turn.delta rows
      storage.appendEvent(conv.id, 'turn.delta', { text: 'a' });
      storage.appendEvent(conv.id, 'turn.delta', { text: 'b' });
      storage.appendEvent(conv.id, 'turn.delta', { text: 'c' });

      // Ephemeral seq advances above persisted seq without writing to SQLite
      const eph1 = storage.allocateEphemeralSeq(conv.id);
      const eph2 = storage.allocateEphemeralSeq(conv.id);
      expect(eph1).toBe(6);
      expect(eph2).toBe(7);

      // listEventsAfter respects limit
      const limited = storage.listEventsAfter(conv.id, 0, 2);
      expect(limited).toHaveLength(2);
      expect(limited.map((e) => e.seq)).toEqual([1, 2]);

      // Completing the turn persists events strictly above ephemeral seq and prunes turn.delta rows
      const completed = storage.completeTurn(admitted.turn.id, {
        status: 'completed',
        assistantText: 'abc',
      });
      expect(completed.messageEvent?.seq).toBe(8);
      expect(completed.turnEvent.seq).toBe(9);

      const remaining = storage.listEventsAfter(conv.id, 0, 100);
      expect(remaining.some((e) => e.type === 'turn.delta')).toBe(false);
      expect(remaining.map((e) => e.type)).toEqual([
        'message.created',
        'turn.started',
        'message.created',
        'turn.completed',
      ]);
    } finally {
      storage.close();
    }
  });

  it('persists chat settings, honors fallback defaults, and keeps explicitly cleared fields cleared across reopens', () => {
    const { storage, dbPath } = createTempStorage();
    const fallbacks = {
      defaultProvider: 'copilot',
      defaultModel: 'gpt-5',
      defaultCwd: '/fallback/workspace',
    };
    try {
      // Initial read returns fallback defaults
      expect(storage.getSettings(fallbacks)).toEqual(fallbacks);

      // Partial update overrides selected fields and adds new ones
      const updated = storage.updateSettings(
        {
          defaultModel: 'claude-sonnet-4',
          defaultEffort: 'high',
          defaultContextWindow: '200k',
        },
        fallbacks,
      );
      expect(updated).toEqual({
        defaultProvider: 'copilot',
        defaultModel: 'claude-sonnet-4',
        defaultEffort: 'high',
        defaultContextWindow: '200k',
        defaultCwd: '/fallback/workspace',
      });

      // Explicitly clearing a field overrides its fallback default
      const cleared = storage.updateSettings(
        {
          defaultProvider: null,
          defaultCwd: null,
        },
        fallbacks,
      );
      expect(cleared).toEqual({
        defaultModel: 'claude-sonnet-4',
        defaultEffort: 'high',
        defaultContextWindow: '200k',
      });
    } finally {
      storage.close();
    }

    const reopened = new ChatStorage(dbPath);
    try {
      expect(reopened.getSettings(fallbacks)).toEqual({
        defaultModel: 'claude-sonnet-4',
        defaultEffort: 'high',
        defaultContextWindow: '200k',
      });
    } finally {
      reopened.close();
    }
  });

  it('heals empty 0-turn conversations stuck in session_lost on startup while preserving interrupted-turn session_lost', () => {
    const { storage, dbPath } = createTempStorage();
    const emptyLost = storage.createConversation({ providerId: 'copilot' });
    storage.updateSessionBinding(emptyLost.id, {
      sessionState: 'session_lost',
      resumeToken: 'a87ed910-b3fe-49fc-9045-e2fe32938b2c',
      providerBindingJson: JSON.stringify({
        branch: emptyLost.id,
        tip: null,
        resumeToken: 'a87ed910-b3fe-49fc-9045-e2fe32938b2c',
      }),
    });

    const interruptedLost = storage.createConversation({
      providerId: 'copilot',
    });
    const admitted = storage.admitTurn({
      conversationId: interruptedLost.id,
      clientRequestId: 'req-interrupted',
      text: 'Interrupted before completion',
    });
    if (admitted.kind !== 'created') throw new Error('expected created');
    storage.completeTurn(admitted.turn.id, {
      status: 'interrupted',
      failureCode: 'outcome_unknown',
      failureMessage: 'Interrupted',
    });
    storage.updateSessionBinding(interruptedLost.id, {
      sessionState: 'session_lost',
    });
    storage.close();

    const reopened = new ChatStorage(dbPath);
    try {
      reopened.recoverOnStartup();

      const healed = reopened.getConversation(emptyLost.id);
      expect(healed?.sessionState).toBe('unbound');
      expect(healed?.resumeToken).toBeNull();
      expect(healed?.providerBindingJson).toBeNull();

      const stillLost = reopened.getConversation(interruptedLost.id);
      expect(stillLost?.sessionState).toBe('session_lost');
    } finally {
      reopened.close();
    }
  });
});
