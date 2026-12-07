# `@warmsea/octo-chat` guide

- Owns the full-stack `chat` capability plugin (`chatServerPlugin` from `./server`, `chatWebPlugin` from `./web`, and wire DTOs/schemas from `./protocol`) mounted at `/api/chat`.
- Keep `@warmsea/octo-chat/protocol` and `@warmsea/octo-chat/web` strictly browser-safe (zero `node:*` / `node:sqlite` imports); `tests/package.test.mjs` enforces this boundary via `module.registerHooks`.
- Never import concrete provider adapters (`@warmsea/octo-agent-copilot`, `@warmsea/octo-agent-pi`) or HTTP server implementations here.
- Keep all SQLite mutations transactional and persist events before publishing to SSE subscribers.
- Never silently open a fresh provider session when resuming a stored `resumeToken` fails; mark the conversation `session_lost`.
- In `src/web/ChatView.vue`:
  - Clear `ChatInput` draft only after `/api/chat/conversations/:id/turns` succeeds and only when the current draft still matches the submitted text.
  - Render approval `choices` verbatim from the server; never invent or rename options.
  - Use `onDeactivated`/`onActivated` to pause idle SSE streams on tab switch and reconnect via `afterSeq` on reactivation.
  - Never override `.wui-*` styles from `@warmsea/ui-vue` or `@warmsea/ui-ai`.
- Run `bun run --filter @warmsea/octo-chat check:ci` after changes (use the root `README.md` `npm exec` fallback only if pinned Bun/Node are not on `PATH`).
