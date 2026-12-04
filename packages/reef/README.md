# @warmsea/reef

Standalone, zero-dependency, Node + Browser isomorphic plugin engine.

## Public API (`.`)

- **Factories**: `createReef(options?)`, `definePlugin(def)`, `defineSlot<T>(id)`, `defineService<T>(id)`
- **Core types**: `Reef`, `ReefOptions`, `ReefPlugin`, `ReefPluginLike`, `PluginContext`, `SlotToken`, `SlotEntry`, `SlotView`, `ServiceToken`, `PluginLogger`, `PluginHealth`, `PluginStatus`, `PluginSummary`, `LoadOptions`, `LoadEntry`, `UnloadOptions`, `StandardSchemaV1`
- **Errors**: `ReefError`, `PluginAlreadyLoadedError`, `PluginNotFoundError`, `PluginProtectedError`, `MissingDependencyError`, `DuplicateServiceError`, `CyclicDependencyError`, `DependentPluginsActiveError`, `PluginConfigError`

## Example

```ts
import {
  createReef,
  definePlugin,
  defineService,
  defineSlot,
} from '@warmsea/reef';

const greeterService = defineService<{ greet(name: string): string }>(
  'greeter',
);
const commandSlot = defineSlot<{ name: string; run(): string }>('commands');

const reef = createReef();
await reef.loadAll([
  definePlugin({
    id: 'greeter',
    provides: [greeterService],
    activate(ctx) {
      ctx.provide(greeterService, { greet: (name) => `Hello, ${name}!` });
    },
  }),
  definePlugin({
    id: 'hello-command',
    requires: [greeterService],
    contributesTo: [commandSlot],
    activate(ctx) {
      const greeter = ctx.require(greeterService);
      ctx.inject(commandSlot, {
        name: 'hello',
        run: () => greeter.greet('reef'),
      });
    },
  }),
]);

await reef.dispose();
```

## Key Invariants

- Zero runtime dependencies, `"sideEffects": false`, and zero `node:*` imports.
- Plugin IDs must match `/^[a-z][a-z0-9-]{0,31}$/`.
- Every `ctx.inject`, `ctx.provide`, `ctx.slot().subscribe`, and `ctx.onDispose` binds to the plugin scope and tears down in strict LIFO order on `unload()` or activation rollback.
- `loadAll(entries)` topologically sorts plugins over `requires`/`provides` and `contributesTo`/`collects`, rejects cycles with `CyclicDependencyError`, and rolls back already-loaded plugins in reverse order if any plugin fails.
- `unload(id, { cascade = true })` rejects protected plugins with `PluginProtectedError` (only `dispose()` tears down protected plugins), unloads transitive dependents first when `cascade: true` or throws `DependentPluginsActiveError` when `cascade: false`, isolates teardown errors, and emits reactive slot updates immediately.
- `health()` aggregates plugin health hooks concurrently with timeout isolation (`healthTimeoutMs`).

## Development

Follow the root README's pinned Node and Bun setup. From this package:

- `bun run build` builds the public JS and TypeScript declarations.
- `bun run check:local reef.test.ts` runs formatting, lint, typecheck, and focused unit tests.
- `bun run check:ci` runs the complete acceptance suite including `tests/package.test.mjs` (packed tarball consumer check and `module.registerHooks` zero-`node:*` verification).
