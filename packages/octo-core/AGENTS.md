# `@warmsea/octo-core` ownership

Read `README.md` for public entrypoints, examples, and verification commands.

- Depend only on `@warmsea/reef` and `zod` (zero dependency on `octo-chat`, `octo-agent-sdk`, `copilot`, or `pi`).
- Keep `./protocol` and `./web` strictly browser-safe (zero `node:*` imports) and keep `./server` free of `node:http` runtime imports; `tests/package.test.mjs` enforces these boundaries via `module.registerHooks`.
- `createOctoCore` always loads `minimumServerPlugin` with `{ protected: true }` and isolates caller plugins under `<dataDir>/plugins/<pluginId>`.
- `minimumServerPlugin` enforces loopback binding, `Host` allowlist (`403`), `Sec-Fetch-Site !== 'cross-site'`, mandatory same-origin `Origin` on mutating `/api/*` (`403`), and a default 1 MiB body limit (`413`).
- Run `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-core check:ci` after changes.
