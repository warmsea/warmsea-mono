# `@warmsea/octo-chat`

Official `chat` capability plugin for Octo. Owns conversation storage (`node:sqlite` in WAL mode), idempotent turn execution, verbatim approval relay, session resume handling, and `/api/chat` HTTP/SSE route definitions.

## Boundary

Depends only on `@warmsea/octo-agent-sdk` and narrow host interfaces (`HostPlugin`, `PluginContext`, `HostProviderRegistry`). Does not import concrete provider adapters or HTTP servers.

## Commands

```bash
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-chat check
```
