# `@warmsea/reef-web` ownership

Read `README.md` for public entrypoints and verification commands.

- Keep `@warmsea/reef-web` (`.`) 100% browser-safe with zero `node:*` imports; `tests/package.test.mjs` enforces this boundary via `module.registerHooks`.
- Keep Node-only asset resolution (`resolveWebDistDir`) strictly under `@warmsea/reef-web/host`.
- `@warmsea/reef-server` is a devDependency (type-only `./protocol` imports and Playwright E2E tests), not a runtime dependency.
- `vue`, `@warmsea/ui-tokens`, and `@warmsea/ui-vue` are build/test devDependencies bundled into `dist/web/` and shared via `/assets/shared/*.js`.
- `webPlugin` (`id: 'web'`) is loaded with `{ protected: true }` in the browser Reef, collects `appBarSlot` (`reef:web:app-bar`), `viewSlot` (`reef:web:views`), and `settingsSectionSlot` (`reef:web:settings-sections`), provides the built-in Settings shell (`/settings/<sectionId>`) and Plugins management section, preserves strict CSS import order (`ui-tokens` -> `ui-vue` -> shell CSS), and never overrides `.wui-*` CSS rules.
- `vite.web.config.ts` builds `dist/web/` with one `<script type="importmap">` before any `<script type="module">` mapping `vue`, `@warmsea/ui-vue`, `@warmsea/reef`, and `@warmsea/reef-web` to `/assets/shared/*.js`.
- Run `bun run --filter @warmsea/reef-web check:ci` after changes (use the root `README.md` `npm exec` fallback only if pinned Bun/Node are not on `PATH`).
