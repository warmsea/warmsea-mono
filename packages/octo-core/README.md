# `@warmsea/octo-core`

Node Reef host runtime, protected `serverPlugin`, built-in import-map `webPlugin` shell (`dist/web/`), pure `./server` and `./web` slot contracts, and browser-safe `./protocol` Zod DTOs.

## Entrypoints

- `@warmsea/octo-core` (Node runtime): `createOctoCore` (with plugin catalog, `load`, `loadById`, `unload`, `reload`, and `enabled` persistence), `serverPlugin`, `defaultDataDir`, `loadCoreConfig`, `extractPluginConfig`, `persistPluginEnabledStates`, `CoreConfigSchema`.
- `@warmsea/octo-core/server` (pure contract, zero `node:http` runtime): `httpRouteSlot`, `staticAssetSlot`, `webBundleSlot`, `serverInfoService`, HTTP request/response types, and `HostHttpError` / `PayloadTooLargeError` / `InvalidJsonError` / `RouteValidationError`.
- `@warmsea/octo-core/web` (pure browser-safe TS contract): `appBarSlot`, `viewSlot`, `settingsSectionSlot`, `webShellService`, `AppBarSlotItem`, `ViewSlotItem`, `SettingsSectionSlotItem`, `OctoWebPluginProps`.
- `@warmsea/octo-core/protocol` (browser-safe Zod schemas + DTOs): `HealthResponseDto`, `PluginDescriptorDto`, `PluginListResponseDto`, `PluginLifecycleEventDto`, `PluginUnloadRequestDto`, `PluginUnloadResponseDto`, `PluginDependentConflictDto`.

## Plugin Management & Built-in Web Shell

`createOctoCore()` maintains a runtime catalog of known plugins and persists `plugins.<id>.enabled` atomically to `<dataDir>/config.json` on hot load/unload (stripping the reserved `enabled` key before passing plugin config to `reef.load()`). `serverPlugin` exposes `GET /api/plugins`, `GET /api/plugins/events` (SSE), and same-origin `POST /api/plugins/:id/{load,unload,reload}` management endpoints (returning `409 dependent_plugins_active` when unloading a plugin with active dependents unless `{ cascade: true }`).

`vite.web.config.ts` builds `dist/web/` containing the protected `webPlugin` (`id: 'web'`) shell and shared ESM shims (`/assets/shared/{vue,ui-vue,ui-ai,reef,octo-core-web}.js`) mapped in a single `<script type="importmap">` before any module script. `webPlugin` provides a bottom `AppBar` Settings item, a two-pane Settings view synced to `/settings/<sectionId>` extensible via `settingsSectionSlot`, and a built-in **Plugins** management section. `createOctoCore()` registers `dist/web` into `staticAssetSlot` by default (pass `webDir: false` to disable or `webDir: '<path>'` to override).

## Example

See [`examples/basic.ts`](./examples/basic.ts) for a runnable end-to-end example.

## Verification

Run focused checks from `packages/octo-core` (prefix with `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 --` if pinned Node/Bun are not on `PATH`):

```sh
bun run check:local tests/web-plugin.test.ts
```

Run Playwright web plugin loader E2E tests (requires Chromium via `bun run ci:setup`):

```sh
bun run test:e2e
```

Run full package CI acceptance from the repository root:

```sh
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-core check:ci
```
