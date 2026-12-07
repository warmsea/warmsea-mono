# `@warmsea/reef-server` ownership

Read `README.md` for public entrypoints, examples, and verification commands.

- Keep runtime `dependencies` limited to `@warmsea/reef` and `zod` with zero UI, Vue, Vite, Playwright, or application-specific dependencies.
- Keep `./protocol` strictly browser-safe (zero `node:*` imports); `tests/package.test.mjs` enforces this boundary via `module.registerHooks`.
- Never hardcode application-specific paths or environment variables (such as `OCTO_DATA_DIR` or `~/.octo`); callers must supply `dataDir` explicitly.
- `createReefServer` always loads `serverPlugin` with `{ protected: true }`, isolates caller plugins under `<dataDir>/plugins/<pluginId>`, tracks known plugins in a catalog with atomic `plugins.<id>.enabled` persistence in `<dataDir>/config.json`, and serves static web assets only when `webDir` is provided or a plugin injects into `staticAssetSlot`.
- `serverPlugin` enforces loopback binding, `Host` allowlist (`403`), `Sec-Fetch-Site !== 'cross-site'`, mandatory same-origin `Origin` on mutating `/api/*` (`403`), and a default 1 MiB body limit (`413`), and serves `GET /api/health`, `GET /api/plugins`, `GET /api/plugins/events`, `GET /api/plugins/:id/web.{js,css}`, and `POST /api/plugins/:id/{load,unload,reload}`.
- Run `bun run --filter @warmsea/reef-server check:ci` after changes (use the root `README.md` `npm exec` fallback only if pinned Bun/Node are not on `PATH`).
