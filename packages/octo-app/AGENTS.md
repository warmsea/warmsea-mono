# `@warmsea/octo-app` guide

- Thin leaf workspace wiring `@warmsea/reef-server` / `@warmsea/reef-web`, `@warmsea/octo-agent-sdk`, `@warmsea/octo-agent-copilot`, `@warmsea/octo-agent-pi`, and `@warmsea/octo-chat`.
- Never add domain logic, UI components, or provider SDKs (such as `@earendil-works/pi-coding-agent`) directly to this package; keep it a thin composition and CLI entrypoint.
- Default plugins `[agentAdapterPlugin, copilotPlugin, piPlugin, chatServerPlugin]` are configured via `<dataDir>/config.json` (top-level `host`, `port`, `allowedOrigins`, `maxBodyBytes`, and `plugins: { 'agent-copilot', 'agent-pi', chat }` with `enabled: false` toggle support).
- Owns full-stack Playwright E2E tests (`e2e/octo.spec.ts`) covering the complete default Octo app and live provider + chat interaction.
- Run `bun run --filter @warmsea/octo-app check:ci` after changes (use the root `README.md` `npm exec` fallback only if pinned Bun/Node are not on `PATH`).
