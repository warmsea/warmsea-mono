export interface ProviderCapabilities {
  tools: boolean;
  approvals: boolean;
  resume: boolean;
  fork: 'none' | 'tip' | 'checkpoint' | 'history';
}

export interface ProviderDescriptor {
  id: string;
  label: string;
  capabilities: ProviderCapabilities;
  available: boolean;
  unavailableReason?: string;
}

export type SessionState = 'unbound' | 'ready' | 'session_lost';

export type SessionConfigCategory = 'model' | 'effort' | 'context_window';

export interface SessionOptionChoice {
  value: string;
  label: string;
  description?: string;
}

export interface SessionConfigOption {
  id: string;
  category: SessionConfigCategory;
  label: string;
  currentValue: string;
  options: SessionOptionChoice[];
}

export interface ConversationRecord {
  id: string;
  providerId: string;
  title: string;
  sessionState: SessionState;
  tipTurnId: string | null;
  resumeToken: string | null;
  latestSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  conversationId?: string;
  turnId?: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  createdAt: string;
}

export interface TurnRecord {
  id: string;
  status:
    | 'queued'
    | 'running'
    | 'waiting_approval'
    | 'completed'
    | 'cancelled'
    | 'failed'
    | 'interrupted'
    | 'outcome_unknown';
  failureCode?: string | null;
  failureMessage?: string | null;
}

export interface ToolStatusRecord {
  toolId: string;
  description: string;
}

export interface ApprovalRecord {
  id: string;
  requestId: string;
  conversationId: string;
  turnId: string;
  action: string;
  choices: string[];
  status: 'pending' | 'decided' | 'cancelled' | 'expired';
  selectedChoice: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ConversationSnapshot {
  conversation: ConversationRecord;
  messages: MessageRecord[];
  activeTurn: TurnRecord | null;
  pendingApprovals: ApprovalRecord[];
  latestSeq: number;
  streamingText?: string;
  toolStatuses?: ToolStatusRecord[];
  configOptions?: SessionConfigOption[];
}

export interface CreateConversationResponse {
  conversation: ConversationRecord;
  configOptions: SessionConfigOption[];
}

export interface SubmitTurnResponse {
  turn: TurnRecord;
  userMessage: MessageRecord;
  duplicate: boolean;
}

export interface ChatEventEnvelope {
  conversationId: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ChatApiClient {
  listProviders(): Promise<ProviderDescriptor[]>;
  listConversations(): Promise<ConversationRecord[]>;
  createConversation(
    providerId: string,
    title?: string,
  ): Promise<CreateConversationResponse>;
  getConversation(
    id: string,
    options?: { signal?: AbortSignal },
  ): Promise<ConversationSnapshot>;
  deleteConversation(id: string): Promise<void>;
  updateConfigOption(
    conversationId: string,
    optionId: string,
    value: string,
  ): Promise<{ configOptions: SessionConfigOption[] }>;
  submitTurn(
    conversationId: string,
    text: string,
    clientRequestId: string,
  ): Promise<SubmitTurnResponse>;
  cancelTurn(conversationId: string, turnId: string): Promise<void>;
  decideApproval(approvalId: string, choice: string): Promise<ApprovalRecord>;
  subscribeEvents(
    conversationId: string,
    afterSeq: number,
    onEvent: (event: ChatEventEnvelope) => void,
    onError?: () => void,
    onOpen?: () => void,
  ): () => void;
}

export interface ChatApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  eventSourceFactory?: (url: string) => EventSource;
}

const KNOWN_EVENTS = [
  'message.created',
  'turn.started',
  'turn.delta',
  'turn.tool',
  'turn.completed',
  'turn.failed',
  'turn.cancelled',
  'turn.interrupted',
  'approval.requested',
  'approval.resolved',
  'session.state',
  'session.config',
  'conversation.updated',
] as const;

export function createChatApiClient(
  options: ChatApiClientOptions = {},
): ChatApiClient {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const makeEventSource =
    options.eventSourceFactory ?? ((url: string) => new EventSource(url));

  async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetchFn(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { 'content-type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      let code: string | undefined;
      let message = `Request failed (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string; message?: string };
        code = body.error;
        message = body.message ?? body.error ?? message;
      } catch {
        // Non-JSON error response
      }
      throw new ApiError(res.status, message, code);
    }
    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  }

  return {
    async listProviders() {
      const data = await requestJson<{ providers: ProviderDescriptor[] }>(
        '/api/chat/providers',
      );
      return data.providers;
    },

    async listConversations() {
      const data = await requestJson<{ conversations: ConversationRecord[] }>(
        '/api/chat/conversations',
      );
      return data.conversations;
    },

    async createConversation(providerId: string, title?: string) {
      const data = await requestJson<{
        conversation: ConversationRecord;
        configOptions?: SessionConfigOption[];
      }>('/api/chat/conversations', {
        method: 'POST',
        body: JSON.stringify({ providerId, title }),
      });
      return {
        conversation: data.conversation,
        configOptions: data.configOptions ?? [],
      };
    },

    async getConversation(id: string, options?: { signal?: AbortSignal }) {
      return requestJson<ConversationSnapshot>(
        `/api/chat/conversations/${encodeURIComponent(id)}`,
        options?.signal ? { signal: options.signal } : undefined,
      );
    },

    async deleteConversation(id: string) {
      await requestJson<void>(
        `/api/chat/conversations/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );
    },

    async updateConfigOption(
      conversationId: string,
      optionId: string,
      value: string,
    ) {
      return requestJson<{ configOptions: SessionConfigOption[] }>(
        `/api/chat/conversations/${encodeURIComponent(conversationId)}/config`,
        {
          method: 'PATCH',
          body: JSON.stringify({ optionId, value }),
        },
      );
    },

    async submitTurn(
      conversationId: string,
      text: string,
      clientRequestId: string,
    ) {
      return requestJson<SubmitTurnResponse>(
        `/api/chat/conversations/${encodeURIComponent(conversationId)}/turns`,
        {
          method: 'POST',
          body: JSON.stringify({ text, clientRequestId }),
        },
      );
    },

    async cancelTurn(conversationId: string, turnId: string) {
      await requestJson<{ ok: boolean }>(
        `/api/chat/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/cancel`,
        { method: 'POST' },
      );
    },

    async decideApproval(approvalId: string, choice: string) {
      const data = await requestJson<{ approval: ApprovalRecord }>(
        `/api/chat/approvals/${encodeURIComponent(approvalId)}/decision`,
        {
          method: 'POST',
          body: JSON.stringify({ choice }),
        },
      );
      return data.approval;
    },

    subscribeEvents(conversationId, afterSeq, onEvent, onError, onOpen) {
      const url = `${baseUrl}/api/chat/conversations/${encodeURIComponent(conversationId)}/events?afterSeq=${encodeURIComponent(String(afterSeq))}`;
      const es = makeEventSource(url);
      const handleMessage = (raw: Event) => {
        const msg = raw as MessageEvent<string>;
        if (!msg.data) return;
        try {
          const parsed = JSON.parse(msg.data) as ChatEventEnvelope;
          onEvent(parsed);
        } catch {
          // Ignore malformed event payloads
        }
      };

      for (const eventName of KNOWN_EVENTS) {
        es.addEventListener(eventName, handleMessage);
      }
      if (onError) {
        es.onerror = () => {
          onError();
        };
      }
      if (onOpen) {
        es.onopen = () => {
          onOpen();
        };
      }

      return () => {
        for (const eventName of KNOWN_EVENTS) {
          es.removeEventListener(eventName, handleMessage);
        }
        es.onerror = null;
        es.onopen = null;
        es.close();
      };
    },
  };
}
