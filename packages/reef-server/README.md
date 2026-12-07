# `@warmsea/reef-server`

Generic Node Reef HTTP/SSE host runtime, protected `serverPlugin`, HTTP/SSE router, plugin catalog with atomic `config.json` persistence, web-bundle serving, and browser-safe `./protocol` Zod DTOs.

## Entrypoints

- `@warmsea/reef-server` (Node runtime & server contracts):
  - Runtime: `createReefServer`, `serverPlugin`, `ServerConfigSchema`, `ServerHostConfigSchema`, `loadServerConfig`, `extractPluginConfig`, `persistPluginEnabledStates`.
  - Contracts: `httpRouteSlot` (`reef:server:http-routes`), `staticAssetSlot` (`reef:server:static-assets`), `webBundleSlot` (`reef:server:web-bundles`), `serverInfoService` (`reef:server:info`), HTTP request/response types, and `HostHttpError` / `PayloadTooLargeError` / `InvalidJsonError` / `RouteValidationError`.
- `@warmsea/reef-server/protocol` (browser-safe Zod schemas + DTOs):
  - `HealthResponseDto` (`HealthResponseDtoSchema`), `PluginDescriptorDto` (`PluginDescriptorDtoSchema`), `PluginListResponseDto` (`PluginListResponseDtoSchema`), `PluginLifecycleEventDto` (`PluginLifecycleEventDtoSchema`), `PluginUnloadRequestDto` (`PluginUnloadRequestDtoSchema`), `PluginUnloadResponseDto` (`PluginUnloadResponseDtoSchema`), `PluginDependentConflictDto` (`PluginDependentConflictDtoSchema`).

## Runtime Behavior

`createReefServer({ dataDir, ... })` requires an explicit `dataDir`, accepts optional `appName` (defaulting to `'Reef'`, exposed in `GET /api/health`), loads `<dataDir>/config.json`, starts the protected `serverPlugin` (`id: 'server'`), and manages a runtime plugin catalog with `load`, `loadById`, `unload`, `reload`, and atomic `plugins.<id>.enabled` persistence (stripping the reserved `enabled` key before passing plugin config to `reef.load()`).

Static web assets are not served by default unless a caller passes `webDir: '<path>'` or a plugin injects into `staticAssetSlot`.

`serverPlugin` exposes `GET /api/health`, `GET /api/plugins`, `GET /api/plugins/events` (SSE), `GET /api/plugins/:id/web.{js,css}`, and same-origin `POST /api/plugins/:id/{load,unload,reload}` management endpoints (returning `409 dependent_plugins_active` when unloading a plugin with active dependents unless `{ cascade: true }`).

## Example

See [`examples/basic.ts`](./examples/basic.ts) for a runnable end-to-end example.

## Verification

Run focused checks from `packages/reef-server` (prefix with `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 --` if pinned Node/Bun are not on `PATH`):

```sh
bun run check:local tests/router.test.ts
```

Run full package CI acceptance from the repository root:

```sh
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/reef-server check:ci
```
