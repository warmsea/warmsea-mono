import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ApprovalStatus,
  ChatSettingsDto,
  NormalizedChatSettingsPatch,
  SessionState,
  TurnStatus,
} from './protocol.js';

export type { ApprovalStatus, SessionState, TurnStatus };

type ChatSettingsKey = keyof ChatSettingsDto;

const CHAT_SETTINGS_KEYS: readonly ChatSettingsKey[] = [
  'defaultProvider',
  'defaultModel',
  'defaultEffort',
  'defaultContextWindow',
  'defaultCwd',
];

export interface ConversationRecord {
  id: string;
  providerId: string;
  title: string;
  sessionState: SessionState;
  tipTurnId: string | null;
  resumeToken: string | null;
  providerBindingJson: string | null;
  latestSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  turnId: string | null;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

export interface TurnRecord {
  id: string;
  conversationId: string;
  clientRequestId: string;
  userMessageId: string;
  assistantMessageId: string | null;
  status: TurnStatus;
  failureCode: string | null;
  failureMessage: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface ApprovalRecord {
  id: string;
  requestId: string;
  conversationId: string;
  turnId: string;
  action: string;
  choices: string[];
  status: ApprovalStatus;
  selectedChoice: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ChatEventRecord {
  conversationId: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type AdmitTurnResult =
  | {
      kind: 'created';
      turn: TurnRecord;
      userMessage: MessageRecord;
      messageEvent: ChatEventRecord;
      turnEvent: ChatEventRecord;
    }
  | {
      kind: 'duplicate';
      turn: TurnRecord;
      userMessage: MessageRecord;
    }
  | {
      kind: 'conflict';
      activeTurnId: string;
    };

export type DecideApprovalResult =
  | { kind: 'not_found' }
  | { kind: 'invalid_option'; approval: ApprovalRecord }
  | { kind: 'already_resolved'; approval: ApprovalRecord }
  | {
      kind: 'decided';
      approval: ApprovalRecord;
      event: ChatEventRecord;
    };

export type UpdateConversationProviderResult =
  | { kind: 'not_found' }
  | { kind: 'not_empty' }
  | {
      kind: 'updated';
      conversation: ConversationRecord;
      event: ChatEventRecord;
    };

export interface StartupRecoveryResult {
  interruptedTurns: TurnRecord[];
  expiredApprovals: ApprovalRecord[];
}

interface ConversationRow {
  id: string;
  provider_id: string;
  title: string;
  session_state: SessionState;
  tip_turn_id: string | null;
  resume_token: string | null;
  provider_binding_json: string | null;
  latest_seq: number;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  turn_id: string | null;
  role: 'user' | 'assistant';
  text: string;
  created_at: string;
}

interface TurnRow {
  id: string;
  conversation_id: string;
  client_request_id: string;
  user_message_id: string;
  assistant_message_id: string | null;
  status: TurnStatus;
  failure_code: string | null;
  failure_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

interface ApprovalRow {
  id: string;
  request_id: string;
  conversation_id: string;
  turn_id: string;
  action: string;
  choices_json: string;
  status: ApprovalStatus;
  selected_choice: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface EventRow {
  conversation_id: string;
  seq: number;
  type: string;
  payload_json: string;
  created_at: string;
}

function mapConversation(row: ConversationRow): ConversationRecord {
  return {
    id: row.id,
    providerId: row.provider_id,
    title: row.title,
    sessionState: row.session_state,
    tipTurnId: row.tip_turn_id,
    resumeToken: row.resume_token,
    providerBindingJson: row.provider_binding_json,
    latestSeq: row.latest_seq,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row: MessageRow): MessageRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    turnId: row.turn_id,
    role: row.role,
    text: row.text,
    createdAt: row.created_at,
  };
}

function mapTurn(row: TurnRow): TurnRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    clientRequestId: row.client_request_id,
    userMessageId: row.user_message_id,
    assistantMessageId: row.assistant_message_id,
    status: row.status,
    failureCode: row.failure_code,
    failureMessage: row.failure_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

function mapApproval(row: ApprovalRow): ApprovalRecord {
  return {
    id: row.id,
    requestId: row.request_id,
    conversationId: row.conversation_id,
    turnId: row.turn_id,
    action: row.action,
    choices: JSON.parse(row.choices_json) as string[],
    status: row.status,
    selectedChoice: row.selected_choice,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function mapEvent(row: EventRow): ChatEventRecord {
  return {
    conversationId: row.conversation_id,
    seq: row.seq,
    type: row.type,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    createdAt: row.created_at,
  };
}

export const DEFAULT_LIST_EVENTS_LIMIT = 500;

export class ChatStorage {
  private readonly db: DatabaseSync;
  private readonly ephemeralSeq = new Map<string, number>();

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    try {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA foreign_keys = ON;');
      this.db.exec('PRAGMA busy_timeout = 5000;');
      this.migrate();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        title TEXT NOT NULL,
        session_state TEXT NOT NULL DEFAULT 'unbound',
        tip_turn_id TEXT,
        resume_token TEXT,
        provider_binding_json TEXT,
        latest_seq INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        turn_id TEXT,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conversation
        ON messages(conversation_id, created_at);

      CREATE TABLE IF NOT EXISTS turns (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        client_request_id TEXT NOT NULL,
        user_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        assistant_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
        status TEXT NOT NULL,
        failure_code TEXT,
        failure_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        UNIQUE(conversation_id, client_request_id)
      );

      CREATE INDEX IF NOT EXISTS idx_turns_conversation_status
        ON turns(conversation_id, status);

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        choices_json TEXT NOT NULL,
        status TEXT NOT NULL,
        selected_choice TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_approvals_conversation_status
        ON approvals(conversation_id, status);

      CREATE TABLE IF NOT EXISTS events (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, seq)
      );

      CREATE TABLE IF NOT EXISTS chat_settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT NOT NULL
      );
    `);
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private appendEventInternal(
    conversationId: string,
    type: string,
    payload: Record<string, unknown>,
    createdAt: string,
  ): ChatEventRecord {
    const floor = this.ephemeralSeq.get(conversationId) ?? 0;
    const row = this.db
      .prepare(
        `UPDATE conversations
         SET latest_seq = MAX(latest_seq, ?) + 1, updated_at = ?
         WHERE id = ?
         RETURNING latest_seq`,
      )
      .get(floor, createdAt, conversationId) as
      { latest_seq: number } | undefined;
    if (!row) {
      throw new Error(`Conversation not found: ${conversationId}`);
    }
    const seq = row.latest_seq;
    this.db
      .prepare(
        `INSERT INTO events (conversation_id, seq, type, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(conversationId, seq, type, JSON.stringify(payload), createdAt);
    this.ephemeralSeq.set(conversationId, seq);
    return {
      conversationId,
      seq,
      type,
      payload,
      createdAt,
    };
  }

  allocateEphemeralSeq(conversationId: string): number {
    let current = this.ephemeralSeq.get(conversationId);
    if (current === undefined) {
      current = this.getConversation(conversationId)?.latestSeq ?? 0;
    }
    const next = current + 1;
    this.ephemeralSeq.set(conversationId, next);
    return next;
  }

  getEffectiveLatestSeq(conversationId: string): number {
    const persisted = this.getConversation(conversationId)?.latestSeq ?? 0;
    const ephemeral = this.ephemeralSeq.get(conversationId) ?? 0;
    return Math.max(persisted, ephemeral);
  }

  journalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode').get() as {
      journal_mode: string;
    };
    return row.journal_mode;
  }

  getSettings(defaults?: ChatSettingsDto): ChatSettingsDto {
    const rows = this.db
      .prepare(`SELECT key, value FROM chat_settings`)
      .all() as Array<{ key: string; value: string | null }>;
    const stored = new Map<string, string | null>(
      rows.map((row) => [row.key, row.value]),
    );
    const result: ChatSettingsDto = {};
    for (const key of CHAT_SETTINGS_KEYS) {
      if (stored.has(key)) {
        const value = stored.get(key);
        if (typeof value === 'string' && value.length > 0) {
          result[key] = value;
        }
      } else {
        const fallback = defaults?.[key];
        if (typeof fallback === 'string' && fallback.length > 0) {
          result[key] = fallback;
        }
      }
    }
    return result;
  }

  updateSettings(
    patch: NormalizedChatSettingsPatch,
    defaults?: ChatSettingsDto,
  ): ChatSettingsDto {
    const now = new Date().toISOString();
    this.runInTransaction(() => {
      const stmt = this.db.prepare(
        `INSERT INTO chat_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`,
      );
      for (const key of CHAT_SETTINGS_KEYS) {
        const value = patch[key];
        if (value !== undefined) {
          stmt.run(key, value, now);
        }
      }
    });
    return this.getSettings(defaults);
  }

  createConversation(input: {
    providerId: string;
    title?: string;
  }): ConversationRecord {
    const now = new Date().toISOString();
    const id = randomUUID();
    const title = input.title?.trim() || 'New chat';
    this.db
      .prepare(
        `INSERT INTO conversations (id, provider_id, title, session_state, latest_seq, created_at, updated_at)
         VALUES (?, ?, ?, 'unbound', 0, ?, ?)`,
      )
      .run(id, input.providerId, title, now, now);
    return this.getConversation(id)!;
  }

  listConversations(): ConversationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM conversations ORDER BY updated_at DESC, rowid DESC`,
      )
      .all() as unknown as ConversationRow[];
    return rows.map(mapConversation);
  }

  getConversation(id: string): ConversationRecord | undefined {
    const row = this.db
      .prepare(`SELECT * FROM conversations WHERE id = ?`)
      .get(id) as ConversationRow | undefined;
    return row ? mapConversation(row) : undefined;
  }

  deleteConversation(id: string): boolean {
    this.ephemeralSeq.delete(id);
    const result = this.db
      .prepare(`DELETE FROM conversations WHERE id = ?`)
      .run(id);
    return Number(result.changes) > 0;
  }

  updateConversationTitle(
    id: string,
    title: string,
  ): ConversationRecord | undefined {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?`,
      )
      .run(title, now, id);
    return this.getConversation(id);
  }

  updateConversationProvider(
    conversationId: string,
    providerId: string,
  ): UpdateConversationProviderResult {
    return this.runInTransaction(() => {
      const existing = this.getConversation(conversationId);
      if (!existing) {
        return { kind: 'not_found' } as const;
      }

      const hasMessage = this.db
        .prepare(`SELECT 1 FROM messages WHERE conversation_id = ? LIMIT 1`)
        .get(conversationId);
      const hasTurn = this.db
        .prepare(`SELECT 1 FROM turns WHERE conversation_id = ? LIMIT 1`)
        .get(conversationId);
      if (hasMessage || hasTurn) {
        return { kind: 'not_empty' } as const;
      }

      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE conversations
           SET provider_id = ?,
               session_state = 'unbound',
               tip_turn_id = NULL,
               resume_token = NULL,
               provider_binding_json = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(providerId, now, conversationId);

      const updated = this.getConversation(conversationId)!;
      const event = this.appendEventInternal(
        conversationId,
        'conversation.updated',
        { conversation: updated },
        now,
      );
      return {
        kind: 'updated',
        conversation: this.getConversation(conversationId)!,
        event,
      } as const;
    });
  }

  updateSessionBinding(
    conversationId: string,
    patch: {
      sessionState?: SessionState;
      tipTurnId?: string | null;
      resumeToken?: string | null;
      providerBindingJson?: string | null;
    },
  ): ConversationRecord | undefined {
    const existing = this.getConversation(conversationId);
    if (!existing) return undefined;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE conversations
         SET session_state = ?, tip_turn_id = ?, resume_token = ?, provider_binding_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.sessionState ?? existing.sessionState,
        patch.tipTurnId !== undefined ? patch.tipTurnId : existing.tipTurnId,
        patch.resumeToken !== undefined
          ? patch.resumeToken
          : existing.resumeToken,
        patch.providerBindingJson !== undefined
          ? patch.providerBindingJson
          : existing.providerBindingJson,
        now,
        conversationId,
      );
    return this.getConversation(conversationId);
  }

  appendEvent(
    conversationId: string,
    type: string,
    payload: Record<string, unknown>,
  ): ChatEventRecord {
    return this.runInTransaction(() =>
      this.appendEventInternal(
        conversationId,
        type,
        payload,
        new Date().toISOString(),
      ),
    );
  }

  listEventsAfter(
    conversationId: string,
    afterSeq: number,
    limit: number = DEFAULT_LIST_EVENTS_LIMIT,
  ): ChatEventRecord[] {
    const safeLimit = Math.max(1, Math.floor(limit));
    const rows = this.db
      .prepare(
        `SELECT * FROM events
         WHERE conversation_id = ? AND seq > ?
         ORDER BY seq ASC
         LIMIT ?`,
      )
      .all(conversationId, afterSeq, safeLimit) as unknown as EventRow[];
    return rows.map(mapEvent);
  }

  pruneDeltaEvents(conversationId: string): number {
    const result = this.db
      .prepare(
        `DELETE FROM events WHERE conversation_id = ? AND type = 'turn.delta'`,
      )
      .run(conversationId);
    return Number(result.changes);
  }

  listMessages(conversationId: string): MessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE conversation_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(conversationId) as unknown as MessageRow[];
    return rows.map(mapMessage);
  }

  getTurn(turnId: string): TurnRecord | undefined {
    const row = this.db
      .prepare(`SELECT * FROM turns WHERE id = ?`)
      .get(turnId) as TurnRow | undefined;
    return row ? mapTurn(row) : undefined;
  }

  getActiveTurn(conversationId: string): TurnRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM turns
         WHERE conversation_id = ? AND status IN ('queued', 'running')
         ORDER BY rowid DESC
         LIMIT 1`,
      )
      .get(conversationId) as TurnRow | undefined;
    return row ? mapTurn(row) : undefined;
  }

  admitTurn(input: {
    conversationId: string;
    clientRequestId: string;
    text: string;
  }): AdmitTurnResult {
    return this.runInTransaction(() => {
      const existingTurnRow = this.db
        .prepare(
          `SELECT * FROM turns
           WHERE conversation_id = ? AND client_request_id = ?`,
        )
        .get(input.conversationId, input.clientRequestId) as
        TurnRow | undefined;

      if (existingTurnRow) {
        const userMessageRow = this.db
          .prepare(`SELECT * FROM messages WHERE id = ?`)
          .get(existingTurnRow.user_message_id) as unknown as MessageRow;
        return {
          kind: 'duplicate',
          turn: mapTurn(existingTurnRow),
          userMessage: mapMessage(userMessageRow),
        };
      }

      const activeTurnRow = this.db
        .prepare(
          `SELECT id FROM turns
           WHERE conversation_id = ? AND status IN ('queued', 'running')
           LIMIT 1`,
        )
        .get(input.conversationId) as { id: string } | undefined;

      if (activeTurnRow) {
        return {
          kind: 'conflict',
          activeTurnId: activeTurnRow.id,
        };
      }

      const now = new Date().toISOString();
      const turnId = randomUUID();
      const userMessageId = randomUUID();

      this.db
        .prepare(
          `INSERT INTO messages (id, conversation_id, turn_id, role, text, created_at)
           VALUES (?, ?, ?, 'user', ?, ?)`,
        )
        .run(userMessageId, input.conversationId, turnId, input.text, now);

      this.db
        .prepare(
          `INSERT INTO turns (id, conversation_id, client_request_id, user_message_id, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
        )
        .run(
          turnId,
          input.conversationId,
          input.clientRequestId,
          userMessageId,
          now,
          now,
        );

      const userMessage = mapMessage(
        this.db
          .prepare(`SELECT * FROM messages WHERE id = ?`)
          .get(userMessageId) as unknown as MessageRow,
      );
      const turn = mapTurn(
        this.db
          .prepare(`SELECT * FROM turns WHERE id = ?`)
          .get(turnId) as unknown as TurnRow,
      );

      const messageEvent = this.appendEventInternal(
        input.conversationId,
        'message.created',
        { message: userMessage },
        now,
      );
      const turnEvent = this.appendEventInternal(
        input.conversationId,
        'turn.started',
        { turn },
        now,
      );

      return {
        kind: 'created',
        turn,
        userMessage,
        messageEvent,
        turnEvent,
      };
    });
  }

  markTurnRunning(turnId: string): TurnRecord | undefined {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE turns SET status = 'running', updated_at = ?
         WHERE id = ? AND status = 'queued'`,
      )
      .run(now, turnId);
    return this.getTurn(turnId);
  }

  completeTurn(
    turnId: string,
    outcome: {
      status: 'completed' | 'failed' | 'cancelled' | 'interrupted';
      assistantText?: string;
      failureCode?: string | null;
      failureMessage?: string | null;
    },
  ): {
    turn: TurnRecord;
    assistantMessage?: MessageRecord;
    messageEvent?: ChatEventRecord;
    turnEvent: ChatEventRecord;
  } {
    return this.runInTransaction(() => {
      const existing = this.getTurn(turnId);
      if (!existing) {
        throw new Error(`Turn not found: ${turnId}`);
      }
      const now = new Date().toISOString();
      let assistantMessage: MessageRecord | undefined;
      let assistantMessageId = existing.assistantMessageId;
      let messageEvent: ChatEventRecord | undefined;

      if (
        outcome.assistantText !== undefined &&
        (outcome.status === 'completed' || outcome.assistantText.length > 0)
      ) {
        assistantMessageId = randomUUID();
        this.db
          .prepare(
            `INSERT INTO messages (id, conversation_id, turn_id, role, text, created_at)
             VALUES (?, ?, ?, 'assistant', ?, ?)`,
          )
          .run(
            assistantMessageId,
            existing.conversationId,
            turnId,
            outcome.assistantText,
            now,
          );
        assistantMessage = mapMessage(
          this.db
            .prepare(`SELECT * FROM messages WHERE id = ?`)
            .get(assistantMessageId) as unknown as MessageRow,
        );
        messageEvent = this.appendEventInternal(
          existing.conversationId,
          'message.created',
          { message: assistantMessage },
          now,
        );
      }

      this.db
        .prepare(
          `UPDATE turns
           SET status = ?,
               assistant_message_id = ?,
               failure_code = ?,
               failure_message = ?,
               updated_at = ?,
               completed_at = ?
           WHERE id = ?`,
        )
        .run(
          outcome.status,
          assistantMessageId,
          outcome.failureCode ?? null,
          outcome.failureMessage ?? null,
          now,
          now,
          turnId,
        );

      const turn = this.getTurn(turnId)!;
      const eventType =
        outcome.status === 'completed'
          ? 'turn.completed'
          : outcome.status === 'cancelled'
            ? 'turn.cancelled'
            : outcome.status === 'interrupted'
              ? 'turn.interrupted'
              : 'turn.failed';

      const turnEvent = this.appendEventInternal(
        existing.conversationId,
        eventType,
        {
          turn,
          ...(assistantMessage ? { assistantMessage } : {}),
        },
        now,
      );

      this.db
        .prepare(
          `DELETE FROM events WHERE conversation_id = ? AND type = 'turn.delta'`,
        )
        .run(existing.conversationId);

      return {
        turn,
        assistantMessage,
        messageEvent,
        turnEvent,
      };
    });
  }

  createApproval(input: {
    id?: string;
    requestId: string;
    conversationId: string;
    turnId: string;
    action: string;
    choices: string[];
  }): { approval: ApprovalRecord; event: ChatEventRecord } {
    return this.runInTransaction(() => {
      const id = input.id ?? randomUUID();
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO approvals (id, request_id, conversation_id, turn_id, action, choices_json, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(
          id,
          input.requestId,
          input.conversationId,
          input.turnId,
          input.action,
          JSON.stringify(input.choices),
          now,
        );
      const approval = this.getApproval(id)!;
      const event = this.appendEventInternal(
        input.conversationId,
        'approval.requested',
        { approval },
        now,
      );
      return { approval, event };
    });
  }

  getApproval(id: string): ApprovalRecord | undefined {
    const row = this.db
      .prepare(`SELECT * FROM approvals WHERE id = ?`)
      .get(id) as ApprovalRow | undefined;
    return row ? mapApproval(row) : undefined;
  }

  listPendingApprovals(conversationId: string): ApprovalRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM approvals
         WHERE conversation_id = ? AND status = 'pending'
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(conversationId) as unknown as ApprovalRow[];
    return rows.map(mapApproval);
  }

  decideApproval(id: string, choice: string): DecideApprovalResult {
    return this.runInTransaction(() => {
      const existing = this.getApproval(id);
      if (!existing) return { kind: 'not_found' };
      if (existing.status !== 'pending') {
        return { kind: 'already_resolved', approval: existing };
      }
      if (!existing.choices.includes(choice)) {
        return { kind: 'invalid_option', approval: existing };
      }
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE approvals
           SET status = 'decided', selected_choice = ?, resolved_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(choice, now, id);
      const updated = this.getApproval(id)!;
      const event = this.appendEventInternal(
        updated.conversationId,
        'approval.resolved',
        { approval: updated },
        now,
      );
      return { kind: 'decided', approval: updated, event };
    });
  }

  expirePendingApprovalsForTurn(turnId: string): {
    approval: ApprovalRecord;
    event: ChatEventRecord;
  }[] {
    return this.runInTransaction(() => {
      const rows = this.db
        .prepare(
          `SELECT * FROM approvals WHERE turn_id = ? AND status = 'pending'`,
        )
        .all(turnId) as unknown as ApprovalRow[];
      const now = new Date().toISOString();
      const results: { approval: ApprovalRecord; event: ChatEventRecord }[] =
        [];
      for (const row of rows) {
        this.db
          .prepare(
            `UPDATE approvals SET status = 'expired', resolved_at = ? WHERE id = ?`,
          )
          .run(now, row.id);
        const approval = this.getApproval(row.id)!;
        const event = this.appendEventInternal(
          approval.conversationId,
          'approval.resolved',
          { approval },
          now,
        );
        results.push({ approval, event });
      }
      return results;
    });
  }

  recoverOnStartup(): StartupRecoveryResult {
    return this.runInTransaction(() => {
      const now = new Date().toISOString();
      const pendingApprovals = this.db
        .prepare(`SELECT * FROM approvals WHERE status = 'pending'`)
        .all() as unknown as ApprovalRow[];
      const expiredApprovals: ApprovalRecord[] = [];
      for (const row of pendingApprovals) {
        this.db
          .prepare(
            `UPDATE approvals SET status = 'expired', resolved_at = ? WHERE id = ?`,
          )
          .run(now, row.id);
        const updated = this.getApproval(row.id)!;
        this.appendEventInternal(
          updated.conversationId,
          'approval.resolved',
          { approval: updated },
          now,
        );
        expiredApprovals.push(updated);
      }

      const activeTurns = this.db
        .prepare(`SELECT * FROM turns WHERE status IN ('queued', 'running')`)
        .all() as unknown as TurnRow[];
      const interruptedTurns: TurnRecord[] = [];
      for (const row of activeTurns) {
        this.db
          .prepare(
            `UPDATE turns
             SET status = 'interrupted',
                 failure_code = 'outcome_unknown',
                 failure_message = 'Server restarted while turn was in progress.',
                 updated_at = ?,
                 completed_at = ?
             WHERE id = ?`,
          )
          .run(now, now, row.id);
        const updated = this.getTurn(row.id)!;
        this.appendEventInternal(
          updated.conversationId,
          'turn.interrupted',
          { turn: updated },
          now,
        );
        interruptedTurns.push(updated);
      }

      const interruptedConvIds = new Set(
        interruptedTurns.map((t) => t.conversationId),
      );
      const nonResumableRows = this.db
        .prepare(
          `SELECT id, tip_turn_id FROM conversations
           WHERE session_state != 'session_lost' AND resume_token IS NULL`,
        )
        .all() as unknown as Array<{ id: string; tip_turn_id: string | null }>;
      for (const conv of nonResumableRows) {
        if (conv.tip_turn_id !== null || interruptedConvIds.has(conv.id)) {
          this.db
            .prepare(
              `UPDATE conversations SET session_state = 'session_lost', updated_at = ? WHERE id = ?`,
            )
            .run(now, conv.id);
          this.appendEventInternal(
            conv.id,
            'session.state',
            { sessionState: 'session_lost' },
            now,
          );
        }
      }

      const staleEmptyRows = this.db
        .prepare(
          `SELECT id, session_state FROM conversations
           WHERE tip_turn_id IS NULL
             AND (session_state = 'session_lost' OR resume_token IS NOT NULL)
             AND NOT EXISTS (SELECT 1 FROM turns WHERE turns.conversation_id = conversations.id)`,
        )
        .all() as unknown as Array<{ id: string; session_state: SessionState }>;
      for (const conv of staleEmptyRows) {
        const nextState: SessionState =
          conv.session_state === 'session_lost'
            ? 'unbound'
            : conv.session_state;
        this.db
          .prepare(
            `UPDATE conversations
             SET session_state = ?, resume_token = NULL, provider_binding_json = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(nextState, now, conv.id);
        if (conv.session_state === 'session_lost') {
          this.appendEventInternal(
            conv.id,
            'session.state',
            { sessionState: nextState },
            now,
          );
        }
      }

      return { interruptedTurns, expiredApprovals };
    });
  }

  close(): void {
    this.db.close();
  }
}
