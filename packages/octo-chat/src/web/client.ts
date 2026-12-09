import {
  CHAT_SSE_EVENT_TYPES,
  type ApprovalDto,
  type ApprovalStatus,
  type ChatSettingsDto,
  type ChatSseEvent,
  type ConversationDto,
  type ConversationSnapshotDto,
  type CreateConversationRequestDto,
  type DecideApprovalRequestDto,
  type MessageDto,
  type ProviderCapabilitiesDto,
  type ProviderDescriptorDto,
  type SessionConfigCategory,
  type SessionConfigOptionDto,
  type SessionOptionChoiceDto,
  type SessionState,
  type SubmitTurnRequestDto,
  type ToolStatusDto,
  type TurnDto,
  type TurnStatus,
  type UpdateChatSettingsRequestDto,
  type UpdateConfigRequestDto,
  type UpdateConversationProviderRequestDto,
} from '../protocol.js';

export type {
  ApprovalDto,
  ApprovalStatus,
  ChatSettingsDto,
  ChatSseEvent,
  ConversationDto,
  ConversationSnapshotDto,
  CreateConversationRequestDto,
  DecideApprovalRequestDto,
  MessageDto,
  ProviderCapabilitiesDto,
  ProviderDescriptorDto,
  SessionConfigCategory,
  SessionConfigOptionDto,
  SessionOptionChoiceDto,
  SessionState,
  SubmitTurnRequestDto,
  ToolStatusDto,
  TurnDto,
  TurnStatus,
  UpdateChatSettingsRequestDto,
  UpdateConfigRequestDto,
};

export interface CreateConversationResponse {
  conversation: ConversationDto;
  configOptions: SessionConfigOptionDto[];
}

export interface SubmitTurnResponse {
  turn: TurnDto;
  userMessage: MessageDto;
  duplicate: boolean;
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
  listProviders(): Promise<ProviderDescriptorDto[]>;
  getProviderConfigOptions(
    providerId: string,
    options?: { model?: string; signal?: AbortSignal },
  ): Promise<SessionConfigOptionDto[]>;
  getSettings(): Promise<ChatSettingsDto>;
  updateSettings(patch: UpdateChatSettingsRequestDto): Promise<ChatSettingsDto>;
  listConversations(): Promise<ConversationDto[]>;
  createConversation(
    providerId: string,
    title?: string,
  ): Promise<CreateConversationResponse>;
  updateConversationProvider(
    conversationId: string,
    providerId: string,
  ): Promise<CreateConversationResponse>;
  getConversation(
    id: string,
    options?: { signal?: AbortSignal },
  ): Promise<ConversationSnapshotDto>;
  deleteConversation(id: string): Promise<void>;
  updateConfigOption(
    conversationId: string,
    optionId: string,
    value: string,
  ): Promise<{ configOptions: SessionConfigOptionDto[] }>;
  submitTurn(
    conversationId: string,
    text: string,
    clientRequestId: string,
  ): Promise<SubmitTurnResponse>;
  cancelTurn(conversationId: string, turnId: string): Promise<void>;
  decideApproval(approvalId: string, choice: string): Promise<ApprovalDto>;
  subscribeEvents(
    conversationId: string,
    afterSeq: number,
    onEvent: (event: ChatSseEvent) => void,
    onError?: () => void,
    onOpen?: () => void,
  ): () => void;
  subscribePluginEvents?(onChange: () => void): () => void;
}

export interface ChatApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  eventSourceFactory?: (url: string) => EventSource;
}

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
      const data = await requestJson<{ providers: ProviderDescriptorDto[] }>(
        '/api/chat/providers',
      );
      return data.providers;
    },

    async getProviderConfigOptions(
      providerId: string,
      options?: { model?: string; signal?: AbortSignal },
    ) {
      const query = options?.model
        ? `?model=${encodeURIComponent(options.model)}`
        : '';
      const data = await requestJson<{
        configOptions: SessionConfigOptionDto[];
      }>(
        `/api/chat/providers/${encodeURIComponent(providerId)}/config-options${query}`,
        options?.signal ? { signal: options.signal } : undefined,
      );
      return data.configOptions;
    },

    async getSettings() {
      const data = await requestJson<{ settings: ChatSettingsDto }>(
        '/api/chat/settings',
      );
      return data.settings;
    },

    async updateSettings(patch: UpdateChatSettingsRequestDto) {
      const data = await requestJson<{ settings: ChatSettingsDto }>(
        '/api/chat/settings',
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      );
      return data.settings;
    },

    async listConversations() {
      const data = await requestJson<{ conversations: ConversationDto[] }>(
        '/api/chat/conversations',
      );
      return data.conversations;
    },

    async createConversation(providerId: string, title?: string) {
      const body: CreateConversationRequestDto = { providerId, title };
      const data = await requestJson<{
        conversation: ConversationDto;
        configOptions?: SessionConfigOptionDto[];
      }>('/api/chat/conversations', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return {
        conversation: data.conversation,
        configOptions: data.configOptions ?? [],
      };
    },

    async updateConversationProvider(
      conversationId: string,
      providerId: string,
    ) {
      const body: UpdateConversationProviderRequestDto = { providerId };
      const data = await requestJson<{
        conversation: ConversationDto;
        configOptions?: SessionConfigOptionDto[];
      }>(
        `/api/chat/conversations/${encodeURIComponent(conversationId)}/provider`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
      return {
        conversation: data.conversation,
        configOptions: data.configOptions ?? [],
      };
    },

    async getConversation(id: string, options?: { signal?: AbortSignal }) {
      return requestJson<ConversationSnapshotDto>(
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
      const body: UpdateConfigRequestDto = { optionId, value };
      return requestJson<{ configOptions: SessionConfigOptionDto[] }>(
        `/api/chat/conversations/${encodeURIComponent(conversationId)}/config`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    async submitTurn(
      conversationId: string,
      text: string,
      clientRequestId: string,
    ) {
      const body: SubmitTurnRequestDto = { text, clientRequestId };
      return requestJson<SubmitTurnResponse>(
        `/api/chat/conversations/${encodeURIComponent(conversationId)}/turns`,
        {
          method: 'POST',
          body: JSON.stringify(body),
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
      const body: DecideApprovalRequestDto = { choice };
      const data = await requestJson<{ approval: ApprovalDto }>(
        `/api/chat/approvals/${encodeURIComponent(approvalId)}/decision`,
        {
          method: 'POST',
          body: JSON.stringify(body),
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
          const parsed = JSON.parse(msg.data) as ChatSseEvent;
          onEvent(parsed);
        } catch {
          // Ignore malformed event payloads
        }
      };

      for (const eventName of CHAT_SSE_EVENT_TYPES) {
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
        for (const eventName of CHAT_SSE_EVENT_TYPES) {
          es.removeEventListener(eventName, handleMessage);
        }
        es.onerror = null;
        es.onopen = null;
        es.close();
      };
    },

    subscribePluginEvents(onChange) {
      if (!options.eventSourceFactory && typeof EventSource === 'undefined') {
        return () => {};
      }
      const es = makeEventSource(`${baseUrl}/api/plugins/events`);
      const handleLifecycle = () => {
        onChange();
      };
      es.addEventListener('plugin.loaded', handleLifecycle);
      es.addEventListener('plugin.unloaded', handleLifecycle);
      return () => {
        es.removeEventListener('plugin.loaded', handleLifecycle);
        es.removeEventListener('plugin.unloaded', handleLifecycle);
        es.close();
      };
    },
  };
}
