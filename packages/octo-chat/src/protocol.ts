import {
  schemas as agentSchemas,
  type ProviderCapabilities,
  type SessionConfigCategory,
  type SessionConfigOption,
  type SessionOptionChoice,
  type SetSessionConfigRequest,
} from '@warmsea/octo-agent-sdk';
import { z } from 'zod';

export const providerCapabilitiesDtoSchema = agentSchemas.capabilities;
export type ProviderCapabilitiesDto = ProviderCapabilities;

export const providerDescriptorDtoSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  capabilities: providerCapabilitiesDtoSchema,
  available: z.boolean(),
  unavailableReason: z.string().optional(),
});
export type ProviderDescriptorDto = z.infer<typeof providerDescriptorDtoSchema>;

export const sessionStateSchema = z.enum(['unbound', 'ready', 'session_lost']);
export type SessionState = z.infer<typeof sessionStateSchema>;

export const sessionConfigCategorySchema = agentSchemas.sessionConfigCategory;
export type { SessionConfigCategory };

export const sessionOptionChoiceDtoSchema = agentSchemas.sessionOptionChoice;
export type SessionOptionChoiceDto = SessionOptionChoice;

export const sessionConfigOptionDtoSchema = agentSchemas.sessionConfigOption;
export type SessionConfigOptionDto = SessionConfigOption;

export const conversationDtoSchema = z.object({
  id: z.string(),
  providerId: z.string(),
  title: z.string(),
  sessionState: sessionStateSchema,
  tipTurnId: z.string().nullable(),
  resumeToken: z.string().nullable(),
  latestSeq: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ConversationDto = z.infer<typeof conversationDtoSchema>;

export const messageRoleSchema = z.enum(['user', 'assistant']);
export type MessageRole = z.infer<typeof messageRoleSchema>;

export const messageDtoSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  turnId: z.string().nullable(),
  role: messageRoleSchema,
  text: z.string(),
  createdAt: z.string(),
});
export type MessageDto = z.infer<typeof messageDtoSchema>;

export const turnStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);
export type TurnStatus = z.infer<typeof turnStatusSchema>;

export const turnDtoSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  clientRequestId: z.string(),
  userMessageId: z.string(),
  assistantMessageId: z.string().nullable(),
  status: turnStatusSchema,
  failureCode: z.string().nullable(),
  failureMessage: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable(),
});
export type TurnDto = z.infer<typeof turnDtoSchema>;

export const toolStatusDtoSchema = z.object({
  toolId: z.string(),
  description: z.string(),
});
export type ToolStatusDto = z.infer<typeof toolStatusDtoSchema>;

export const approvalStatusSchema = z.enum(['pending', 'decided', 'expired']);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const approvalDtoSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  conversationId: z.string(),
  turnId: z.string(),
  action: z.string(),
  choices: z.array(z.string()),
  status: approvalStatusSchema,
  selectedChoice: z.string().nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
});
export type ApprovalDto = z.infer<typeof approvalDtoSchema>;

export const conversationSnapshotDtoSchema = z.object({
  conversation: conversationDtoSchema,
  messages: z.array(messageDtoSchema),
  activeTurn: turnDtoSchema.nullable(),
  pendingApprovals: z.array(approvalDtoSchema),
  latestSeq: z.number(),
  streamingText: z.string(),
  toolStatuses: z.array(toolStatusDtoSchema),
  configOptions: z.array(sessionConfigOptionDtoSchema),
});
export type ConversationSnapshotDto = z.infer<
  typeof conversationSnapshotDtoSchema
>;

export const createConversationRequestDtoSchema = z.object({
  providerId: z.string().min(1),
  title: z.string().max(120).optional(),
});
export type CreateConversationRequestDto = z.infer<
  typeof createConversationRequestDtoSchema
>;

export const updateConversationProviderRequestDtoSchema = z.object({
  providerId: z.string().min(1),
});
export type UpdateConversationProviderRequestDto = z.infer<
  typeof updateConversationProviderRequestDtoSchema
>;

export const submitTurnRequestDtoSchema = z.object({
  text: z.string().trim().min(1),
  clientRequestId: z.string().min(1),
});
export type SubmitTurnRequestDto = z.infer<typeof submitTurnRequestDtoSchema>;

export const decideApprovalRequestDtoSchema = z.object({
  choice: z.string().min(1),
});
export type DecideApprovalRequestDto = z.infer<
  typeof decideApprovalRequestDtoSchema
>;

export const updateConfigRequestDtoSchema = agentSchemas.setSessionConfig;
export type UpdateConfigRequestDto = SetSessionConfigRequest;

export function isAbsolutePath(value: string): boolean {
  if (value.includes('\0')) return false;
  return (
    value.startsWith('/') ||
    /^[A-Za-z]:[\\/]/.test(value) ||
    /^\\\\[^\\]+\\[^\\]+/.test(value)
  );
}

const optionalClearableStringSchema = z
  .union([z.string(), z.null()])
  .transform((val) => {
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .optional();

const optionalClearableAbsolutePathSchema = z
  .union([z.string(), z.null()])
  .transform((val) => {
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine(
    (val) => val === null || isAbsolutePath(val),
    'Default working directory must be an absolute path.',
  )
  .optional();

export const chatSettingsDtoSchema = z.object({
  defaultProvider: z.string().min(1).optional(),
  defaultModel: z.string().min(1).optional(),
  defaultEffort: z.string().min(1).optional(),
  defaultContextWindow: z.string().min(1).optional(),
  defaultCwd: z
    .string()
    .min(1)
    .refine(
      isAbsolutePath,
      'Default working directory must be an absolute path.',
    )
    .optional(),
});
export type ChatSettingsDto = z.infer<typeof chatSettingsDtoSchema>;

export const updateChatSettingsRequestDtoSchema = z.object({
  defaultProvider: optionalClearableStringSchema,
  defaultModel: optionalClearableStringSchema,
  defaultEffort: optionalClearableStringSchema,
  defaultContextWindow: optionalClearableStringSchema,
  defaultCwd: optionalClearableAbsolutePathSchema,
});
export type UpdateChatSettingsRequestDto = z.input<
  typeof updateChatSettingsRequestDtoSchema
>;
export type NormalizedChatSettingsPatch = z.output<
  typeof updateChatSettingsRequestDtoSchema
>;

export const CHAT_SSE_EVENT_TYPES = [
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
  'conversation.snapshot',
] as const;

export type ChatSseEventType = (typeof CHAT_SSE_EVENT_TYPES)[number];

const sseEventBase = {
  conversationId: z.string(),
  seq: z.number(),
  createdAt: z.string(),
};

export const chatSseEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...sseEventBase,
    type: z.literal('message.created'),
    payload: z.object({ message: messageDtoSchema }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('turn.started'),
    payload: z.object({ turn: turnDtoSchema }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('turn.delta'),
    payload: z.object({ turnId: z.string(), text: z.string() }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('turn.tool'),
    payload: z.object({
      turnId: z.string(),
      toolId: z.string(),
      description: z.string(),
    }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('turn.completed'),
    payload: z.object({
      turn: turnDtoSchema,
      assistantMessage: messageDtoSchema.optional(),
    }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('turn.failed'),
    payload: z.object({
      turn: turnDtoSchema,
      assistantMessage: messageDtoSchema.optional(),
      message: z.string().optional(),
    }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('turn.cancelled'),
    payload: z.object({
      turn: turnDtoSchema,
      assistantMessage: messageDtoSchema.optional(),
    }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('turn.interrupted'),
    payload: z.object({
      turn: turnDtoSchema,
      assistantMessage: messageDtoSchema.optional(),
      message: z.string().optional(),
    }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('approval.requested'),
    payload: z.object({ approval: approvalDtoSchema }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('approval.resolved'),
    payload: z.object({ approval: approvalDtoSchema }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('session.state'),
    payload: z.object({ sessionState: sessionStateSchema }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('session.config'),
    payload: z.object({ configOptions: z.array(sessionConfigOptionDtoSchema) }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('conversation.updated'),
    payload: z.object({
      conversation: conversationDtoSchema.optional(),
      title: z.string().optional(),
    }),
  }),
  z.object({
    ...sseEventBase,
    type: z.literal('conversation.snapshot'),
    payload: z.object({ snapshot: conversationSnapshotDtoSchema }),
  }),
]);

export type ChatSseEvent = z.infer<typeof chatSseEventSchema>;
