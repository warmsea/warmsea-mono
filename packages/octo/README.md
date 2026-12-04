# `@warmsea/octo`

Thin leaf launcher for Octo. Wires `@warmsea/octo-core` with the default plugin set (`agentAdapterPlugin`, `copilotPlugin`, `piPlugin`, `chatServerPlugin`), reads `<dataDir>/config.json`, and provides the `octo` CLI executable.

## Exports & CLI

- `createOctoApp(options?)` — boots `createOctoCore()` with the enabled default plugins plus any extra `options.plugins`.
- `DEFAULT_OCTO_PLUGINS` — ordered default plugin list (`[agentAdapterPlugin, copilotPlugin, piPlugin, chatServerPlugin]`).
- `defaultDataDir`, `loadCoreConfig` — re-exported from `@warmsea/octo-core`.
- `octo` binary (`./dist/cli.js`) — starts `createOctoApp()` with optional `OCTO_HOST`, `OCTO_PORT`, and `OCTO_DATA_DIR` environment overrides and graceful `SIGINT`/`SIGTERM` shutdown.

## Configuration (`<dataDir>/config.json`)

```json
{
  "plugins": {
    "server": {
      "host": "127.0.0.1",
      "port": 3789
    },
    "agent-copilot": {
      "enabled": true
    },
    "agent-pi": {
      "enabled": false
    },
    "chat": {
      "enabled": true
    }
  }
}
```

Any default plugin entry with `"enabled": false` is skipped on startup. Explicit options passed to `createOctoApp(options)` override `plugins.server` and top-level `config.json` values.

## Verification

Run focused checks from `packages/octo` (prefix with `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 --` if pinned Node/Bun are not on `PATH`):

```sh
bun run check:local tests/app.test.ts
```

Run full-stack Playwright E2E tests (requires Chromium via `bun run ci:setup`):

```sh
bun run test:e2e
```

Run full package CI acceptance from the repository root:

```sh
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo check:ci
```
