# `@warmsea/octo-app`

Thin leaf launcher for Octo. Wires `@warmsea/reef-server` and `@warmsea/reef-web` with the default plugin set (`agentAdapterPlugin`, `copilotPlugin`, `piPlugin`, `chatServerPlugin`), reads `<dataDir>/config.json`, and provides the `octo` CLI executable.

## Exports & CLI

- `createOctoApp(options?)` — boots `createReefServer()` (with `appName: options.appName ?? 'Octo'` and `webDir: resolveWebDistDir()`) with all `DEFAULT_OCTO_PLUGINS` registered in the runtime plugin catalog (respecting each plugin's `enabled` state from `config.json`) plus any extra `options.plugins`.
- `DEFAULT_OCTO_PLUGINS` — ordered default plugin list (`[agentAdapterPlugin, copilotPlugin, piPlugin, chatServerPlugin]`).
- `defaultDataDir`, `loadCoreConfig` — re-exported from `@warmsea/reef-server` and `@warmsea/reef-web`.
- `octo` binary (`./dist/cli.js`) — starts `createOctoApp()` with CLI flag and environment overrides, friendly startup error formatting, and graceful `SIGINT`/`SIGTERM` shutdown.

### CLI usage

```sh
octo [options]
octo doctor [--data-dir <path>]
```

Options (CLI flags override environment variables and `config.json`):

| Flag                | Environment variable | Description                                             |
| ------------------- | -------------------- | ------------------------------------------------------- |
| `--host <host>`     | `OCTO_HOST`          | Loopback host to bind (`127.0.0.1`, `localhost`, `::1`) |
| `--port <port>`     | `OCTO_PORT`          | Port to listen on (`0`–`65535`)                         |
| `--data-dir <path>` | `OCTO_DATA_DIR`      | Data directory containing `config.json`                 |
| `-h`, `--help`      | —                    | Show CLI usage                                          |
| `-v`, `--version`   | —                    | Print `@warmsea/octo-app` version                       |

### `octo doctor`

Runs read-only diagnostics without modifying user state or making network/paid calls:

- Node and Bun runtime versions
- `<dataDir>/config.json` existence, JSON syntax, and schema validity
- Enabled/disabled default plugins
- Local agent provider readiness (Copilot CLI executable discovery on `PATH` and local Pi config/credential availability)

Exits `0` when all checks pass (including warnings) and `1` when a blocking error such as invalid `config.json` is detected.

## Local development

From `packages/octo-app` (prefix with `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 --` if pinned Node/Bun are not on `PATH`):

```sh
bun run dev
bun run dev -- --port 4000 --data-dir ./.local-octo
bun run dev -- doctor
```

`bun run dev` rebuilds workspace dependencies and `@warmsea/octo-app`, then launches `./dist/cli.js` with any forwarded CLI flags or subcommands.

## Configuration (`<dataDir>/config.json`)

```json
{
  "host": "127.0.0.1",
  "port": 3789,
  "plugins": {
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

Any default plugin entry with `"enabled": false` is registered in the runtime plugin catalog as `'unloaded'` on startup and can be hot-loaded later via Settings → Plugins or `POST /api/plugins/:id/load` (which persists `enabled: true` back to `config.json`). Active default plugins can also be hot-unloaded or reloaded at runtime. Explicit options passed to `createOctoApp(options)` override top-level `config.json` values (`host`, `port`, `allowedOrigins`, `maxBodyBytes`).

## Verification

Run focused checks from `packages/octo-app` (prefix with `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 --` if pinned Node/Bun are not on `PATH`):

```sh
bun run check:local tests/app.test.ts
```

Run full-stack Playwright E2E tests (requires Chromium via `bun run ci:setup`):

```sh
bun run test:e2e
```

Run full package CI acceptance from the repository root:

```sh
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-app check:ci
```
