# `@warmsea/octo-server`

Self-hosted loopback host kernel for Octo. Serves mounted plugins (starting with `@warmsea/octo-chat` at `/api/chat`), wires configured agent providers (`@warmsea/octo-agent-copilot` and `@warmsea/octo-agent-pi`), enforces loopback `Host` and same-origin protection, and optionally serves static web UI assets asynchronously.

## Commands

```bash
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-server check
```
