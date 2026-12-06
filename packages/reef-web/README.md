# `@warmsea/reef-web`

Generic Reef Vue + `@warmsea/ui-vue` browser shell (`webPlugin`, `bootstrapReefWeb`), 100% browser-safe web slot contracts, Vite shared import-map build (`dist/web/`), and Node host asset helpers (`@warmsea/reef-web/host`).

## Entrypoints

- `@warmsea/reef-web` (100% browser-safe contracts, zero `node:*` imports):
  - `appBarSlot` (`reef:web:app-bar`), `viewSlot` (`reef:web:views`), `settingsSectionSlot` (`reef:web:settings-sections`), `webShellService` (`reef:web:shell`), `AppBarSlotItem`, `ViewSlotItem`, `SettingsSectionSlotItem`, `WebShellService`, `ReefWebPluginProps`.
- `@warmsea/reef-web/host` (Node-only host helper):
  - `resolveWebDistDir(): string` — resolves the built `dist/web` directory for `createReefServer({ webDir: resolveWebDistDir(), ... })`.
  - `webAssetsPlugin` — a Reef plugin that injects `{ dir: resolveWebDistDir(), spaFallback: true }` into `staticAssetSlot` from `@warmsea/reef-server`.

## Built-in Web Shell & Import Map

`vite.web.config.ts` builds `dist/web/` containing the protected `webPlugin` (`id: 'web'`) shell and shared ESM shims (`/assets/shared/{vue,ui-vue,ui-ai,reef,reef-web}.js`) mapped in a single `<script type="importmap">` before any module script.

`webPlugin` provides a bottom `AppBar` Settings item, a two-pane Settings view synced to `/settings/<sectionId>` extensible via `settingsSectionSlot`, and a built-in **Plugins** management section. Dynamic plugin stylesheets are tracked via `<link data-reef-plugin="<pluginId>">`.

## Verification

Run focused checks from `packages/reef-web` (prefix with `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 --` if pinned Node/Bun are not on `PATH`):

```sh
bun run check:local tests/web-plugin.test.ts
```

Run Playwright web plugin loader E2E tests (requires Chromium via `bun run ci:setup`):

```sh
bun run test:e2e
```

Run full package CI acceptance from the repository root:

```sh
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/reef-web check:ci
```
