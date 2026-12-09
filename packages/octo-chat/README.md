# `@warmsea/octo-chat`

Official `chat` capability plugin for Octo. Owns conversation storage (`node:sqlite` in WAL mode), idempotent turn execution, verbatim approval relay, session resume handling, session configuration options, and `/api/chat` HTTP/SSE route definitions.

## Routes

- `GET /api/chat/providers` — list available agent providers.
- `GET /api/chat/providers/:providerId/config-options` — list available session config options for a provider (with optional `model` query parameter to preview model-dependent effort/context choices), reusing a matching live session or probing a short-lived session with in-memory caching.
- `GET /api/chat/settings` — fetch persisted chat defaults (`defaultProvider`, `defaultModel`, `defaultEffort`, `defaultContextWindow`, `defaultCwd`).
- `PATCH /api/chat/settings` — update or clear chat defaults (validates `defaultCwd` as an absolute path when non-empty; clears fields on `null` or empty string).
- `GET /api/chat/conversations` — list stored conversations.
- `POST /api/chat/conversations` — create a conversation, eagerly open its provider session, and return `{ conversation, configOptions }`.
- `GET /api/chat/conversations/:id` — eagerly ensure the provider session (when not `session_lost`) and return the conversation snapshot including `configOptions`.
- `PATCH /api/chat/conversations/:id/provider` — switch the provider of an empty (0-message, 0-turn) conversation, evicting any previous provider session and returning `{ conversation, configOptions }`.
- `PATCH /api/chat/conversations/:id/config` — update a provider session config option (`{ optionId, value }`, allowed both idle and mid-turn), returning `{ configOptions }` and persisting/streaming a `session.config` SSE event.
- `DELETE /api/chat/conversations/:id` — cancel any active turn, evict the provider session, and delete the conversation.
- `POST /api/chat/conversations/:id/turns` — admit an idempotent turn.
- `POST /api/chat/conversations/:id/turns/:turnId/cancel` — cancel an active turn.
- `POST /api/chat/approvals/:approvalId/decision` — record a verbatim approval decision.
- `GET /api/chat/conversations/:id/events` — SSE event stream with bounded `Last-Event-ID` / `afterSeq` replay (falling back to `conversation.snapshot` when missed events exceed the replay limit), ephemeral `turn.delta` streaming, and persisted lifecycle events (`session.state`, `session.config`, `conversation.updated`, etc.).

## Exports

- `@warmsea/octo-chat` — root convenience export (`chatServerPlugin`, `chatServerConfigSchema`, `ChatRuntime`, `ChatStorage`, `toConversationDto`, and session config types).
- `@warmsea/octo-chat/server` — Reef server plugin export (`chatServerPlugin`, `chatServerConfigSchema`, `ChatServerConfig`) requiring `agentRegistryService` and injecting `/api/chat/*` into `httpRouteSlot` plus `dist/web/index.js` & `dist/web/style.css` into `webBundleSlot`.
- `@warmsea/octo-chat/web` — runtime browser Reef plugin export (`chatWebPlugin`, default export `chatWebPlugin`, `ChatView`, `ChatIcon`, `ChatSettingsSection`, `createChatApiClient`, `ApiError`) injecting the Chat icon into `appBarSlot`, `ChatView` into `viewSlot`, and `ChatSettingsSection` into `settingsSectionSlot`.
- `@warmsea/octo-chat/web/style.css` — compiled stylesheet for `chatWebPlugin` (bundles `@warmsea/ui-ai/style.css` followed by `octo-chat`'s own styles).
- `@warmsea/octo-chat/protocol` — browser-safe Zod schemas, wire DTO types (`ConversationDto`, `MessageDto`, `TurnDto`, `ApprovalDto`, `ConversationSnapshotDto`, request DTOs), and SSE event contracts (`CHAT_SSE_EVENT_TYPES`, `ChatSseEvent`).

## Boundary

Depends on `@warmsea/reef`, `@warmsea/reef-server`, `@warmsea/reef-web`, `@warmsea/octo-agent-sdk`, and `zod`. Does not import concrete provider adapters or HTTP server implementations. Keep `@warmsea/octo-chat/protocol` and `@warmsea/octo-chat/web` strictly browser-safe (zero `node:*` imports); `dist/web/index.js` externalizes `vue`, `@warmsea/ui-vue`, `@warmsea/reef`, and `@warmsea/reef-web` to match `@warmsea/reef-web`'s import map while bundling `@warmsea/ui-ai` (JS in `dist/web/index.js`, CSS in `dist/web/style.css`).

## Commands

Run from the repository root (use the root [`README.md`](../../README.md#setup) `npm exec` fallback only if pinned Bun/Node are not on `PATH`):

```bash
bun run --filter @warmsea/octo-chat check:ci
```
