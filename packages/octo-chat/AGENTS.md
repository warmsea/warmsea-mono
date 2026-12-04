# `@warmsea/octo-chat` guide

- Owns the `chat` capability plugin (`chatServerPlugin` from `./server` and legacy `createChatPlugin` from `.`) mounted at `/api/chat`.
- Keep `@warmsea/octo-chat/protocol` strictly browser-safe (zero `node:*` imports); `tests/package.test.mjs` enforces this boundary.
- Never import concrete provider adapters (`@warmsea/octo-agent-copilot`, `@warmsea/octo-agent-pi`) or HTTP server implementations here.
- Keep all SQLite mutations transactional and persist events before publishing to SSE subscribers.
- Never silently open a fresh provider session when resuming a stored `resumeToken` fails; mark the conversation `session_lost`.
- Run `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-chat check` after changes.
