import { join } from 'node:path';
import {
  AgentProviderNotFoundError,
  AgentProviderUnavailableError,
  NoAgentProviderLoadedError,
  ProviderError,
  type AgentProviderRegistry,
} from '@warmsea/octo-agent-sdk';
import {
  PayloadTooLargeError,
  type HttpJsonResponse,
  type HttpRequest,
  type HttpSseResponse,
  type HttpSseWriter,
  type PluginRoute,
} from '@warmsea/reef-server';
import type { PluginLogger } from '@warmsea/reef';
import {
  createConversationRequestDtoSchema,
  decideApprovalRequestDtoSchema,
  submitTurnRequestDtoSchema,
  updateChatSettingsRequestDtoSchema,
  updateConfigRequestDtoSchema,
  updateConversationProviderRequestDtoSchema,
  type ConversationDto,
  type ConversationSnapshotDto,
} from './protocol.js';
import {
  ChatRuntime,
  type ChatRuntimeOptions,
  type ConversationSnapshot,
} from './runtime.js';
import {
  ChatStorage,
  DEFAULT_LIST_EVENTS_LIMIT,
  type ChatEventRecord,
  type ConversationRecord,
} from './storage.js';

export function toConversationDto(record: ConversationRecord): ConversationDto {
  return {
    id: record.id,
    providerId: record.providerId,
    title: record.title,
    sessionState: record.sessionState,
    tipTurnId: record.tipTurnId,
    resumeToken: record.resumeToken,
    latestSeq: record.latestSeq,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toConversationSnapshotDto(
  snapshot: ConversationSnapshot,
): ConversationSnapshotDto {
  return {
    conversation: toConversationDto(snapshot.conversation),
    messages: snapshot.messages,
    activeTurn: snapshot.activeTurn,
    pendingApprovals: snapshot.pendingApprovals,
    latestSeq: snapshot.latestSeq,
    streamingText: snapshot.streamingText,
    toolStatuses: snapshot.toolStatuses,
    configOptions: snapshot.configOptions,
  };
}

function parseAfterSeq(
  lastEventIdHeader: string | undefined,
  afterSeqQuery: string | null,
): number {
  const raw = lastEventIdHeader ?? afterSeqQuery;
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

function sanitizeSseEvent(event: ChatEventRecord): ChatEventRecord {
  if (
    event.type === 'conversation.updated' &&
    event.payload.conversation &&
    typeof event.payload.conversation === 'object' &&
    'providerBindingJson' in event.payload.conversation
  ) {
    return {
      ...event,
      payload: {
        ...event.payload,
        conversation: toConversationDto(
          event.payload.conversation as ConversationRecord,
        ),
      },
    };
  }
  return event;
}

function toSseEvent(event: ChatEventRecord) {
  const sanitized = sanitizeSseEvent(event);
  return {
    ...(sanitized.type === 'turn.delta' ? {} : { id: String(sanitized.seq) }),
    event: sanitized.type,
    data: sanitized,
  };
}

async function readJsonBody(
  req: HttpRequest,
): Promise<
  { ok: true; value: unknown } | { ok: false; response: HttpJsonResponse }
> {
  try {
    return { ok: true, value: await req.json() };
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      throw error;
    }
    return {
      ok: false,
      response: {
        status: 400,
        body: { error: 'invalid_json', message: 'Invalid JSON body.' },
      },
    };
  }
}

function checkProviderAvailable(
  providers: AgentProviderRegistry,
  providerId: string,
): HttpJsonResponse | undefined {
  try {
    providers.requireProvider(providerId);
  } catch (error) {
    if (error instanceof NoAgentProviderLoadedError) {
      return {
        status: 503,
        body: { error: error.code, message: error.message },
      };
    }
    if (error instanceof AgentProviderNotFoundError) {
      return {
        status: 404,
        body: { error: error.code, message: error.message },
      };
    }
    if (error instanceof AgentProviderUnavailableError) {
      return {
        status: 503,
        body: { error: error.code, message: error.message },
      };
    }
    throw error;
  }
  return undefined;
}

export interface ChatRoutesContext {
  dataDir: string;
  providers: AgentProviderRegistry;
  logger: PluginLogger;
}

export interface ChatRoutesOptions extends ChatRuntimeOptions {
  dbPath?: string;
  heartbeatMs?: number;
  maxReplayEvents?: number;
}

export interface ChatRoutesHandle {
  basePath: string;
  routes: PluginRoute[];
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createChatRoutes(
  ctx: ChatRoutesContext,
  options?: ChatRoutesOptions,
): ChatRoutesHandle {
  const dbPath = options?.dbPath ?? join(ctx.dataDir, 'chat.db');
  const heartbeatMs = options?.heartbeatMs ?? 15_000;
  const maxReplayEvents = Math.max(
    1,
    Math.floor(options?.maxReplayEvents ?? DEFAULT_LIST_EVENTS_LIMIT),
  );
  const storage = new ChatStorage(dbPath);
  const runtime = new ChatRuntime(storage, ctx.providers, ctx.logger, options);
  const activeSseWriters = new Set<HttpSseWriter>();

  const routes: PluginRoute[] = [
    {
      method: 'GET',
      pattern: '/providers',
      async handle() {
        const providers = await ctx.providers.list();
        return { status: 200, body: { providers } };
      },
    },
    {
      method: 'GET',
      pattern: '/providers/:providerId/config-options',
      async handle(req) {
        const providerId = req.params.providerId;
        const providerError = checkProviderAvailable(ctx.providers, providerId);
        if (providerError) return providerError;
        const descriptor = await ctx.providers.getDescriptor(providerId);
        if (!descriptor) {
          return {
            status: 404,
            body: {
              error: 'provider_not_found',
              message: `Unknown provider "${providerId}".`,
            },
          };
        }
        if (!descriptor.available) {
          return {
            status: 503,
            body: {
              error: 'provider_unavailable',
              message:
                descriptor.unavailableReason ??
                `Provider "${providerId}" is unavailable.`,
            },
          };
        }

        const rawModel = req.query.get('model')?.trim();
        const model = rawModel && rawModel.length > 0 ? rawModel : undefined;

        try {
          const configOptions = await runtime.getProviderConfigOptions(
            providerId,
            { model },
          );
          return { status: 200, body: { configOptions } };
        } catch (error) {
          if (error instanceof NoAgentProviderLoadedError) {
            return {
              status: 503,
              body: { error: error.code, message: error.message },
            };
          }
          if (error instanceof AgentProviderNotFoundError) {
            return {
              status: 404,
              body: { error: error.code, message: error.message },
            };
          }
          if (error instanceof AgentProviderUnavailableError) {
            return {
              status: 503,
              body: { error: error.code, message: error.message },
            };
          }
          if (error instanceof ProviderError) {
            if (
              error.code === 'invalid_request' ||
              error.code === 'unsupported'
            ) {
              return {
                status: 400,
                body: { error: error.code, message: error.message },
              };
            }
            if (error.code === 'conflict') {
              return {
                status: 409,
                body: { error: error.code, message: error.message },
              };
            }
            return {
              status: 502,
              body: { error: error.code, message: error.message },
            };
          }
          return {
            status: 502,
            body: {
              error: 'upstream_failure',
              message:
                error instanceof Error
                  ? error.message
                  : 'Failed to load provider configuration options.',
            },
          };
        }
      },
    },
    {
      method: 'GET',
      pattern: '/settings',
      handle() {
        return {
          status: 200,
          body: { settings: runtime.getSettings() },
        };
      },
    },
    {
      method: 'PATCH',
      pattern: '/settings',
      async handle(req) {
        const body = await readJsonBody(req);
        if (!body.ok) return body.response;
        const parsed = updateChatSettingsRequestDtoSchema.safeParse(body.value);
        if (!parsed.success) {
          return {
            status: 400,
            body: {
              error: 'invalid_request',
              message: parsed.error.issues[0]?.message ?? 'Invalid request.',
            },
          };
        }
        const settings = runtime.updateSettings(parsed.data);
        return {
          status: 200,
          body: { settings },
        };
      },
    },
    {
      method: 'GET',
      pattern: '/conversations',
      handle() {
        return {
          status: 200,
          body: {
            conversations: runtime.listConversations().map(toConversationDto),
          },
        };
      },
    },
    {
      method: 'POST',
      pattern: '/conversations',
      async handle(req) {
        const body = await readJsonBody(req);
        if (!body.ok) return body.response;
        const parsed = createConversationRequestDtoSchema.safeParse(body.value);
        if (!parsed.success) {
          return {
            status: 400,
            body: {
              error: 'invalid_request',
              message: parsed.error.issues[0]?.message ?? 'Invalid request.',
            },
          };
        }
        const providerError = checkProviderAvailable(
          ctx.providers,
          parsed.data.providerId,
        );
        if (providerError) return providerError;
        const descriptor = await ctx.providers.getDescriptor(
          parsed.data.providerId,
        );
        if (!descriptor) {
          return {
            status: 404,
            body: {
              error: 'provider_not_found',
              message: `Unknown provider "${parsed.data.providerId}".`,
            },
          };
        }
        if (!descriptor.available) {
          return {
            status: 503,
            body: {
              error: 'provider_unavailable',
              message:
                descriptor.unavailableReason ??
                `Provider "${parsed.data.providerId}" is unavailable.`,
            },
          };
        }
        const created = runtime.createConversation(parsed.data);
        const snapshot = await runtime.ensureConversationSession(created.id);
        return {
          status: 201,
          body: {
            conversation: toConversationDto(snapshot?.conversation ?? created),
            configOptions: snapshot?.configOptions ?? [],
          },
        };
      },
    },
    {
      method: 'GET',
      pattern: '/conversations/:id',
      async handle(req) {
        const snapshot = await runtime.ensureConversationSession(req.params.id);
        if (!snapshot) {
          return {
            status: 404,
            body: { error: 'not_found', message: 'Conversation not found.' },
          };
        }
        return { status: 200, body: toConversationSnapshotDto(snapshot) };
      },
    },
    {
      method: 'PATCH',
      pattern: '/conversations/:id/provider',
      async handle(req) {
        const body = await readJsonBody(req);
        if (!body.ok) return body.response;
        const parsed = updateConversationProviderRequestDtoSchema.safeParse(
          body.value,
        );
        if (!parsed.success) {
          return {
            status: 400,
            body: {
              error: 'invalid_request',
              message: parsed.error.issues[0]?.message ?? 'Invalid request.',
            },
          };
        }
        const providerError = checkProviderAvailable(
          ctx.providers,
          parsed.data.providerId,
        );
        if (providerError) return providerError;
        const descriptor = await ctx.providers.getDescriptor(
          parsed.data.providerId,
        );
        if (!descriptor) {
          return {
            status: 404,
            body: {
              error: 'provider_not_found',
              message: `Unknown provider "${parsed.data.providerId}".`,
            },
          };
        }
        if (!descriptor.available) {
          return {
            status: 503,
            body: {
              error: 'provider_unavailable',
              message:
                descriptor.unavailableReason ??
                `Provider "${parsed.data.providerId}" is unavailable.`,
            },
          };
        }
        const result = await runtime.updateConversationProvider(
          req.params.id,
          parsed.data.providerId,
        );
        if (result.kind === 'not_found') {
          return {
            status: 404,
            body: { error: 'not_found', message: 'Conversation not found.' },
          };
        }
        if (result.kind === 'not_empty') {
          return {
            status: 409,
            body: {
              error: 'conversation_not_empty',
              message:
                'Provider can only be changed before the first message is sent.',
            },
          };
        }
        return {
          status: 200,
          body: {
            conversation: toConversationDto(result.conversation),
            configOptions: result.configOptions,
          },
        };
      },
    },
    {
      method: 'PATCH',
      pattern: '/conversations/:id/config',
      async handle(req) {
        const body = await readJsonBody(req);
        if (!body.ok) return body.response;
        const parsed = updateConfigRequestDtoSchema.safeParse(body.value);
        if (!parsed.success) {
          return {
            status: 400,
            body: {
              error: 'invalid_request',
              message: parsed.error.issues[0]?.message ?? 'Invalid request.',
            },
          };
        }
        try {
          const result = await runtime.setSessionConfigOption(
            req.params.id,
            parsed.data,
          );
          if (result.kind === 'not_found') {
            return {
              status: 404,
              body: { error: 'not_found', message: 'Conversation not found.' },
            };
          }
          if (result.kind === 'session_lost') {
            return {
              status: 409,
              body: {
                error: 'session_lost',
                message:
                  'Provider session context is unavailable. Start a new conversation to continue.',
              },
            };
          }
          return {
            status: 200,
            body: { configOptions: result.configOptions },
          };
        } catch (error) {
          if (error instanceof ProviderError) {
            if (
              error.code === 'invalid_request' ||
              error.code === 'unsupported'
            ) {
              return {
                status: 400,
                body: { error: error.code, message: error.message },
              };
            }
            if (error.code === 'conflict') {
              return {
                status: 409,
                body: { error: error.code, message: error.message },
              };
            }
            return {
              status: 502,
              body: { error: error.code, message: error.message },
            };
          }
          return {
            status: 502,
            body: {
              error: 'upstream_failure',
              message:
                error instanceof Error
                  ? error.message
                  : 'Failed to update session configuration.',
            },
          };
        }
      },
    },
    {
      method: 'DELETE',
      pattern: '/conversations/:id',
      async handle(req) {
        const deleted = await runtime.deleteConversation(req.params.id);
        if (!deleted) {
          return {
            status: 404,
            body: { error: 'not_found', message: 'Conversation not found.' },
          };
        }
        return { status: 204 };
      },
    },
    {
      method: 'POST',
      pattern: '/conversations/:id/turns',
      async handle(req) {
        const body = await readJsonBody(req);
        if (!body.ok) return body.response;
        const parsed = submitTurnRequestDtoSchema.safeParse(body.value);
        if (!parsed.success) {
          return {
            status: 400,
            body: {
              error: 'invalid_request',
              message: parsed.error.issues[0]?.message ?? 'Invalid request.',
            },
          };
        }
        const existingConv = storage.getConversation(req.params.id);
        if (!existingConv) {
          return {
            status: 404,
            body: { error: 'not_found', message: 'Conversation not found.' },
          };
        }
        if (existingConv.sessionState === 'session_lost') {
          return {
            status: 409,
            body: {
              error: 'session_lost',
              message:
                'Provider session context is unavailable. Start a new conversation to continue.',
            },
          };
        }
        const providerError = checkProviderAvailable(
          ctx.providers,
          existingConv.providerId,
        );
        if (providerError) return providerError;
        const result = runtime.submitTurn({
          conversationId: req.params.id,
          clientRequestId: parsed.data.clientRequestId,
          text: parsed.data.text,
        });
        if (result.kind === 'not_found') {
          return {
            status: 404,
            body: { error: 'not_found', message: 'Conversation not found.' },
          };
        }
        if (result.kind === 'session_lost') {
          return {
            status: 409,
            body: {
              error: 'session_lost',
              message:
                'Provider session context is unavailable. Start a new conversation to continue.',
            },
          };
        }
        if (result.kind === 'conflict') {
          return {
            status: 409,
            body: {
              error: 'turn_in_progress',
              activeTurnId: result.activeTurnId,
              message: 'A turn is already in progress for this conversation.',
            },
          };
        }
        if (result.kind === 'duplicate') {
          return {
            status: 200,
            body: {
              turn: result.turn,
              userMessage: result.userMessage,
              duplicate: true,
            },
          };
        }
        return {
          status: 202,
          body: {
            turn: result.turn,
            userMessage: result.userMessage,
            duplicate: false,
          },
        };
      },
    },
    {
      method: 'POST',
      pattern: '/conversations/:id/turns/:turnId/cancel',
      async handle(req) {
        const outcome = await runtime.cancelTurn(
          req.params.id,
          req.params.turnId,
        );
        if (outcome === 'not_found') {
          return {
            status: 404,
            body: { error: 'not_found', message: 'Turn not found.' },
          };
        }
        if (outcome === 'not_active') {
          return {
            status: 409,
            body: {
              error: 'turn_not_active',
              message: 'Turn is no longer active.',
            },
          };
        }
        return { status: 200, body: { ok: true } };
      },
    },
    {
      method: 'POST',
      pattern: '/approvals/:approvalId/decision',
      async handle(req) {
        const body = await readJsonBody(req);
        if (!body.ok) return body.response;
        const parsed = decideApprovalRequestDtoSchema.safeParse(body.value);
        if (!parsed.success) {
          return {
            status: 400,
            body: {
              error: 'invalid_request',
              message: parsed.error.issues[0]?.message ?? 'Invalid request.',
            },
          };
        }
        try {
          const result = await runtime.decideApproval(
            req.params.approvalId,
            parsed.data.choice,
          );
          if (result.kind === 'not_found') {
            return {
              status: 404,
              body: { error: 'not_found', message: 'Approval not found.' },
            };
          }
          if (result.kind === 'invalid_option') {
            return {
              status: 400,
              body: {
                error: 'invalid_choice',
                message: 'Choice is not one of the allowed options.',
              },
            };
          }
          if (result.kind === 'already_resolved') {
            return {
              status: 409,
              body: {
                error: 'already_resolved',
                approval: result.approval,
              },
            };
          }
          return { status: 200, body: { approval: result.approval } };
        } catch (error) {
          if (error instanceof ProviderError) {
            if (
              error.code === 'invalid_request' ||
              error.code === 'unsupported'
            ) {
              return {
                status: 400,
                body: { error: error.code, message: error.message },
              };
            }
            if (error.code === 'conflict') {
              return {
                status: 409,
                body: { error: error.code, message: error.message },
              };
            }
            return {
              status: 502,
              body: { error: error.code, message: error.message },
            };
          }
          return {
            status: 502,
            body: {
              error: 'upstream_failure',
              message:
                error instanceof Error
                  ? error.message
                  : 'Failed to submit approval decision.',
            },
          };
        }
      },
    },
    {
      method: 'GET',
      pattern: '/conversations/:id/events',
      handle(req) {
        const conversationId = req.params.id;
        const conv = storage.getConversation(conversationId);
        if (!conv) {
          return {
            status: 404,
            body: { error: 'not_found', message: 'Conversation not found.' },
          };
        }
        const afterSeq = parseAfterSeq(
          req.headers['last-event-id'],
          req.query.get('afterSeq'),
        );

        const sseResponse: HttpSseResponse = {
          kind: 'sse',
          stream(writer) {
            activeSseWriters.add(writer);
            let lastSentSeq = afterSeq;
            const buffered: ChatEventRecord[] = [];
            let replaying = true;

            const unsub = runtime.subscribe(conversationId, (ev) => {
              if (replaying) {
                buffered.push(ev);
                return;
              }
              if (ev.seq > lastSentSeq) {
                lastSentSeq = ev.seq;
                writer.send(toSseEvent(ev));
              }
            });

            const missed = storage.listEventsAfter(
              conversationId,
              afterSeq,
              maxReplayEvents + 1,
            );
            if (missed.length > maxReplayEvents) {
              const snapshot = runtime.getConversationSnapshot(conversationId);
              if (snapshot) {
                const snapshotEvent: ChatEventRecord = {
                  conversationId,
                  seq: snapshot.latestSeq,
                  type: 'conversation.snapshot',
                  payload: { snapshot: toConversationSnapshotDto(snapshot) },
                  createdAt: new Date().toISOString(),
                };
                lastSentSeq = snapshot.latestSeq;
                writer.send(toSseEvent(snapshotEvent));
              }
            } else {
              for (const ev of missed) {
                if (ev.seq > lastSentSeq) {
                  lastSentSeq = ev.seq;
                  writer.send(toSseEvent(ev));
                }
              }
            }
            replaying = false;
            for (const ev of buffered) {
              if (ev.seq > lastSentSeq) {
                lastSentSeq = ev.seq;
                writer.send(toSseEvent(ev));
              }
            }

            const timer = setInterval(() => {
              writer.comment('keepalive');
            }, heartbeatMs);
            timer.unref?.();

            writer.onClose(() => {
              activeSseWriters.delete(writer);
              clearInterval(timer);
              unsub();
            });
          },
        };
        return sseResponse;
      },
    },
  ];

  return {
    basePath: '/api/chat',
    routes,
    async start() {
      runtime.start();
    },
    async stop() {
      for (const writer of [...activeSseWriters]) {
        try {
          writer.close();
        } catch {
          // ignore writer close errors
        }
      }
      activeSseWriters.clear();
      await runtime.stop();
    },
  };
}
