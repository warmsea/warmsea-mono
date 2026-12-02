# `@warmsea/octo-web`

Vue 3 web client for Octo. Uses `@warmsea/ui-vue`'s `AppBar` as the top-level navigation shell with a **Chat** item hosting `ChatView`, which connects to `@warmsea/octo-server` over `/api/chat/*` (HTTP + SSE) and renders conversations with `@warmsea/ui-ai`'s `ChatTranscript`, `UserMessage`, `AgentTurn`, `ToolActivity`, `ApprovalCard`, `MarkdownContent`, and `ChatInput`.

## Development

```bash
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-web dev
```

Vite proxies `/api` to `http://127.0.0.1:3789` (loopback `@warmsea/octo-server`).

## Verification

- Code checks (format, lint, `vue-tsc`, Vitest): `bun run --filter @warmsea/octo-web check:code`
- Full checks (adds Playwright E2E against real `@warmsea/octo-server`): `bun run --filter @warmsea/octo-web check`
