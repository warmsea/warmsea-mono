# `@warmsea/octo-core`

Node Reef host runtime, protected `minimumServerPlugin`, pure `./server` and `./web` slot contracts, and browser-safe `./protocol` Zod DTOs.

## Entrypoints

- `@warmsea/octo-core` (Node runtime): `createOctoCore`, `minimumServerPlugin`, `defaultDataDir`, `loadCoreConfig`, `CoreConfigSchema`.
- `@warmsea/octo-core/server` (pure contract, zero `node:http` runtime): `httpRouteSlot`, `staticAssetSlot`, `webBundleSlot`, `serverInfoService`, HTTP request/response types, and `HostHttpError` / `PayloadTooLargeError` / `InvalidJsonError` / `RouteValidationError`.
- `@warmsea/octo-core/web` (pure browser-safe TS contract): `appBarSlot`, `viewSlot`, `webShellService`, `AppBarSlotItem`, `ViewSlotItem`, `OctoWebPluginProps`.
- `@warmsea/octo-core/protocol` (browser-safe Zod schemas + DTOs): `HealthResponseDto`, `PluginDescriptorDto`, `PluginListResponseDto`, `PluginLifecycleEventDto`.

## Example

See [`examples/basic.ts`](./examples/basic.ts) for a runnable end-to-end example.

## Verification

Run focused checks from `packages/octo-core` (prefix with `npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 --` if pinned Node/Bun are not on `PATH`):

```sh
bun run check:local tests/router.test.ts
```

Run full package CI acceptance from the repository root:

```sh
npm exec --yes --package=node@24.20.0 --package=bun@1.4.3 -- bun run --filter @warmsea/octo-core check:ci
```
