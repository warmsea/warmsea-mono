# @warmsea/octo-agent-sdk

Implement one `AgentProvider` per configured integration and one `AgentSession` per writable conversation branch. Import the ESM classes, payload types, Zod `schemas`, `parse`, `parseTurnEvent`, `ProviderError`, and transport-free provider registry primitives (`AgentProviderRegistry`, `AgentProviderDescriptor`, `AgentProviderEntry`, `NoAgentProviderLoadedError`, `AgentProviderNotFoundError`, `AgentProviderUnavailableError`) from the package root. The root does not import transport code, `@warmsea/reef`, or `node:*` modules. The public JSON Schema 2020-12 document at `@warmsea/octo-agent-sdk/schemas/octo.agent.json` describes payloads by `$defs` name. The bridge negotiates the protocol ID `octo.agent`, independent of the npm package version.

`describe()` advertises configuration capabilities; `open` returns a session with its actual capabilities and accepts an optional per-session `cwd` override on `fresh` and `resume` requests (falling back to the provider's default working directory when omitted). Fresh sessions start at an empty root. A failed `resume` must never silently start fresh. `session.prompt({ turnId, parentTurnId, input })` streams zero or more updates and one terminal event. `cancel` acknowledges a request, not a result. `decide` routes an advertised choice to a particular pending request. Sessions may optionally implement `getConfigOptions()`, `setConfigOption({ optionId, value })`, and `onConfigOptionsChanged(listener)` for `model`, `effort`, and `context_window` options (`SessionConfigCategory`, `SessionOptionChoice`, `SessionConfigOption`, `SetSessionConfigRequest` and their `schemas` entries). Host policy, conversation-wide admission, durable approvals, replay and idempotency are not implemented by the SDK.

Forking creates **independent** context from a historical prefix. History-based implementations ask `host.forBranch(branch).readThrough(parentTurnId)` and append the new input once. Stateful providers may fork only at supported positions; never feed a sibling's later turns to the model. `resumeToken` restores the current binding; `checkpoint` names a historical fork point. Neither is a permission. Agents may have changed external state; rewind does not undo it. The host must scope bindings and persisted tokens to the selected provider configuration. If a turn outcome is unknown, retain the transcript and reconcile or reconstruct before continuing; do not automatically resubmit.

## Optional bridge

```ts
import { serveProvider, connectProvider } from '@warmsea/octo-agent-sdk/bridge';

// Adapter endpoint. Supply a provider directly when it needs no history.
const server = serveProvider((host) => new MyProvider(host), adapterChannel);
// Host endpoint.
const remote = await connectProvider(hostChannel, hostServices);
const session = await remote.open({ start: 'fresh', branch: 'main' });
// Use session exactly as a direct adapter, then release it.
await session.close();
remote.disconnect();
server.close();
```

Supply an ordered duplex `MessageChannel`: `send(string)` resolves when accepted, `subscribe(receive)` returns an unsubscribe function, `signal` aborts on either endpoint closing, and `close()` closes the connection. The protocol exchanges JSON-RPC 2.0 text frames (no batches): `initialize`, `describe`, `open`, `fork`, `prompt`, `decide`, `cancel`, `close`, `session.setConfigOption`, reverse `history.read`, nonterminal `turn.event` notifications, and `session.configOptions` notifications. The prompt response carries the terminal event. A session handle exists only on its own connection. Approvals and cancellation can proceed while the prompt awaits its result. Connection loss yields uncertain execution, not cancellation. A connection to a native adapter is not a sandbox.

## Reef plugin

```ts
import { createReef, definePlugin } from '@warmsea/reef';
import {
  agentAdapterPlugin,
  agentProviderSlot,
  agentRegistryService,
} from '@warmsea/octo-agent-sdk/plugin';

const reef = createReef();
await reef.loadAll([
  agentAdapterPlugin,
  definePlugin({
    id: 'my-provider',
    contributesTo: [agentProviderSlot],
    activate(ctx) {
      ctx.inject(agentProviderSlot, {
        id: 'my-provider',
        label: 'My Provider',
        provider: myProvider,
      });
    },
  }),
]);

const registry = reef.service(agentRegistryService);
const provider = registry?.requireProvider('my-provider');
```

`@warmsea/octo-agent-sdk/plugin` exports `agentProviderSlot` (`defineSlot('octo:agent-provider')`), `agentRegistryService` (`defineService('octo:agent-registry')`), `agentAdapterPlugin` (`id: 'agent-sdk'`), and `agentAdapterPluginConfigSchema`. The plugin subscribes reactively to `agentProviderSlot`, handles duplicate provider IDs deterministically (first-registered wins), proactively warms and caches each registered provider's `SessionConfigOption[]` in the background with stale-while-revalidate refreshes (including model-dependent options, configurable via `autoWarmUp` and `configCacheTtlMs`), invalidates caches on provider reload/unload, and supports live provider plugin load/unload without restarting consumers. `AgentProviderRegistry` exposes `getProviderConfigOptions()`, `getCachedProviderConfigOptions()`, `setCachedProviderConfigOptions()`, `warmUpProvider()`, `warmUpAll()`, `invalidateProviderConfigOptions()`, and `dispose()`.

## Development

The adapter-side bridge uses Node's `AsyncLocalStorage` (also available in the pinned Bun runtime) to bind reverse history reads to the calling turn. A `history.read` frame names an active session handle, turn ID and parent; the host resolves the branch, never the adapter. This is routing isolation within a trusted connection, not process sandboxing. The optional second `prompt` argument is a connection-loss `AbortSignal`: an adapter awaiting approval must use it to release local waiters. It is **not** a decision to approve, an upstream cancellation, or proof of termination.

Follow the root README's pinned Node and Bun setup. From this package, `bun run build` builds the public JS, declarations, and schema; then `bun examples/text-provider.ts` runs an offline echo session. With Bun not on PATH, prefix commands with `npm exec --yes --package=bun@1.4.3 --` (use the documented Node override if needed).

`bun run check:local contract.test.ts provider.test.ts bridge.test.ts` is the focused edit loop. `bun run check:integration` also exercises a packed consumer using the system `tar` executable and pinned Node. No provider credentials, child-process transports, or network services are required. A public contract change requires the root L3 `bun run check:ci`.
