# `@warmsea/octo-core` ownership

Read `README.md` for public entrypoints, examples, and verification commands.

- Keep runtime `dependencies` limited to `@warmsea/reef` and `zod` (zero dependency on `octo-chat`, `octo-agent-sdk`, `copilot`, or `pi`); `vue`, `@warmsea/ui-tokens`, `@warmsea/ui-vue`, and `@warmsea/ui-ai` are build/test devDependencies bundled into `dist/web/`.
- Keep `./protocol` and `./web` strictly browser-safe (zero `node:*` imports) and keep `./server` free of `node:http` runtime imports; `tests/package.test.mjs` enforces these boundaries via `module.registerHooks`.
- `createOctoCore` always loads `serverPlugin` with `{ protected: true }`, isolates caller plugins under `<dataDir>/plugins/<pluginId>`, tracks known plugins in a catalog with atomic `plugins.<id>.enabled` persistence in `<dataDir>/config.json`, and registers `dist/web` into `staticAssetSlot` by default (`webDir: false` disables it).
- `serverPlugin` enforces loopback binding, `Host` allowlist (`403`), `Sec-Fetch-Site !== 'cross-site'`, mandatory same-origin `Origin` on mutating `/api/*` (`403`), and a default 1 MiB body limit (`413`), and serves `GET /api/plugins`, `GET /api/plugins/events`, and `POST /api/plugins/:id/{load,unload,reload}`.
- `webPlugin` (`id: 'web'`) is loaded with `{ protected: true }` in the browser Reef, collects `appBarSlot`, `viewSlot`, and `settingsSectionSlot`, provides the built-in Settings shell (`/settings/<sectionId>`) and Plugins management section, preserves strict CSS import order (`ui-tokens` -> `ui-vue` -> `ui-ai` -> shell CSS), and never overrides `.wui-*` CSS rules.
- `vite.web.config.ts` builds `dist/web/` with one `<script type="importmap">` before any `<script type="module">` mapping `vue`, `@warmsea/ui-vue`, `@warmsea/ui-ai`, `@warmsea/reef`, and `@warmsea/octo-core/web` to `/assets/shared/*.js`.
- Run `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-core check:ci` after changes.
