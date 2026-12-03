import { join } from 'node:path';
import { ProviderError } from '@warmsea/octo-agent-sdk';
import { z } from 'zod';
import type {
  HostPlugin,
  HostSseResponse,
  PluginContext,
  PluginRoute,
} from './host.js';
import { ChatRuntime, type ChatRuntimeOptions } from './runtime.js';
import {
  ChatStorage,
  DEFAULT_LIST_EVENTS_LIMIT,
  type ChatEventRecord,
} from './storage.js';

const createConversationSchema = z.object({
  providerId: z.string().min(1),
  title: z.string().max(120).optional(),
});

const submitTurnSchema = z.object({
  text: z.string().trim().min(1),
  clientRequestId: z.string().min(1),
});

const decideApprovalSchema = z.object({
  choice: z.string().min(1),
});

const setConfigOptionSchema = z.object({
  optionId: z.string().min(1),
  value: z.string().min(1),
});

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

function toSseEvent(event: ChatEventRecord) {
  return {
    ...(event.type === 'turn.delta' ? {} : { id: String(event.seq) }),
    event: event.type,
    data: event,
  };
}

export interface ChatPluginOptions extends ChatRuntimeOptions {
  dbPath?: string;
  heartbeatMs?: number;
  maxReplayEvents?: number;
}

export function createChatPlugin(
  ctx: PluginContext,
  options?: ChatPluginOptions,
): HostPlugin {
  const dbPath = options?.dbPath ?? join(ctx.dataDir, 'chat.db');
  const heartbeatMs = options?.heartbeatMs ?? 15_000;
  const maxReplayEvents = Math.max(
    1,
    Math.floor(options?.maxReplayEvents ?? DEFAULT_LIST_EVENTS_LIMIT),
  );
  const storage = new ChatStorage(dbPath);
  const runtime = new ChatRuntime(storage, ctx.providers, ctx.logger, options);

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
      pattern: '/conversations',
      handle() {
        return {
          status: 200,
          body: { conversations: runtime.listConversations() },
        };
      },
    },
    {
      method: 'POST',
      pattern: '/conversations',
      async handle(req) {
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          return {
            status: 400,
            body: { error: 'invalid_json', message: 'Invalid JSON body.' },
          };
        }
        const parsed = createConversationSchema.safeParse(raw);
        if (!parsed.success) {
          return {
            status: 400,
            body: {
              error: 'invalid_request',
              message: parsed.error.issues[0]?.message ?? 'Invalid request.',
            },
          };
        }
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
            conversation: snapshot?.conversation ?? created,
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
        return { status: 200, body: snapshot };
      },
    },
    {
      method: 'PATCH',
      pattern: '/conversations/:id/config',
      async handle(req) {
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          return {
            status: 400,
            body: { error: 'invalid_json', message: 'Invalid JSON body.' },
          };
        }
        const parsed = setConfigOptionSchema.safeParse(raw);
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
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          return {
            status: 400,
            body: { error: 'invalid_json', message: 'Invalid JSON body.' },
          };
        }
        const parsed = submitTurnSchema.safeParse(raw);
        if (!parsed.success) {
          return {
            status: 400,
            body: {
              error: 'invalid_request',
              message: parsed.error.issues[0]?.message ?? 'Invalid request.',
            },
          };
        }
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
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          return {
            status: 400,
            body: { error: 'invalid_json', message: 'Invalid JSON body.' },
          };
        }
        const parsed = decideApprovalSchema.safeParse(raw);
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

        const sseResponse: HostSseResponse = {
          kind: 'sse',
          stream(writer) {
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
                  payload: { snapshot },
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
    id: 'chat',
    basePath: '/api/chat',
    routes,
    async start() {
      runtime.start();
    },
    async stop() {
      await runtime.stop();
    },
  };
}
