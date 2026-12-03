# `@warmsea/octo-server` guide

- Binds loopback (`127.0.0.1`) by default, validates `Host` headers against the bound loopback host and port (`403` on mismatch), and rejects cross-origin or missing-origin mutating requests to `/api/*` with `403`.
- Uses local sign-in on the server machine for both Copilot and Pi (no raw API keys in `config.json`).
- Configures Pi providers with host-owned `sessionDir` under `<dataDir>/pi-sessions/<providerId>` so session resume persists across server restarts.
- Run `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-server check` after changes.
