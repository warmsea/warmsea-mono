# @warmsea/octo-agent-pi

Run an embedded Pi 1.6.0 text session as an `octo.agent` provider. No Pi CLI, subprocess, or network listener is required. The host chooses the authorized absolute working directory, Pi model, and `ModelRuntime`; the adapter does not pick credentials or sign in.

```ts
import { PiAgentProvider } from '@warmsea/octo-agent-pi';

const provider = new PiAgentProvider({ cwd, model, modelRuntime });
const session = await provider.open({ branch: 'main', start: 'fresh' });
try {
  for await (const event of session.prompt({
    turnId: 'hello',
    parentTurnId: null,
    input: 'Hello!',
  })) {
    if (event.type === 'text.delta') process.stdout.write(event.text);
    if (event.type === 'failed') throw Error(event.error.code);
  }
} finally {
  await session.close();
}
```

See [the runnable offline example](examples/chat.ts) for model and runtime construction. The same provider can be passed to `serveProvider` from `@warmsea/octo-agent-sdk/bridge`.

## Context and trust

By default, each fresh `open` owns one in-memory Pi session (`capabilities.resume === false`). To enable session resume, configure a host-owned absolute `sessionDir` on `PiAgentProvider({ cwd, model, modelRuntime, sessionDir })`. When `sessionDir` is configured, `describe()` and opened sessions advertise `resume: true`, each completed turn emits an opaque `resumeToken` (`<sessionId>:<leafId>`) and updates `binding.resumeToken`, and `open({ start: 'resume', branch, tip, resumeToken })` restores the persisted Pi session at that exact completed leaf without leaking later failed or cancelled turns. A failed resume (missing, corrupted, malformed, or cross-`cwd` token) fails with `context_unavailable` and never silently starts fresh; without `sessionDir`, resume fails with `unsupported`. `resumeToken` restores the binding only and is not a path or permission.

Subsequent prompts on a session carry **only new text** and the last completed Octo turn ID as `parentTurnId`. Pi retains prior turns; the adapter never reconstructs them from host history. Fresh branches do not share transcripts. Fork, tools, and approvals are not supported. Slash-prefixed input is ordinary text, not a template or command.

The adapter supplies empty resource discovery and in-memory settings: project instructions, extensions, skills, prompts, themes, and Pi's default tools do not participate. Automatic retries, compaction, and cache warming are disabled. This is **not a sandbox**: the model runtime is host-owned code running in the same process, and its provider determines where prompts go and how requests are authenticated. Do not construct it or choose paths (`cwd`, `sessionDir`) or models from untrusted client input.

Only assistant text deltas are emitted. Thinking is not exposed. A normal stop completes and advances the binding; truncation, errors, or tool calls do not. Cancel acknowledges a request, not the outcome. After an interrupted or failed turn, discard the session; on disconnect or `outcome_unknown`, do not replay automatically. Always close sessions you no longer need.

## Session configuration options

Opened sessions implement `getConfigOptions()`, `setConfigOption()`, and `onConfigOptionsChanged()` from `@warmsea/octo-agent-sdk`:

- **`model`** (`category: 'model'`): Lists models available from the configured `modelRuntime` (`await modelRuntime.getAvailable()`), always including the active session model, keyed by `${provider}/${id}`.
- **`effort`** (`category: 'effort'`): Exposed when the active model supports reasoning/thinking (`supportsThinking()`), using Pi's available thinking levels (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` as supported by the model). Omitted for non-reasoning models and added or removed dynamically when switching models.
- **`context_window`**: Omitted because Pi models have a fixed `contextWindow` rather than selectable tiers.

Changes requested while a turn is active are queued and applied as soon as the turn completes (or before the next prompt), while `getConfigOptions()` and `onConfigOptionsChanged()` reflect the selection immediately. Invalid option IDs, invalid values, or updates on a closed session reject with `ProviderError('invalid_request', ...)`.

## Development and verification

Follow the [root setup and layered verification](../../README.md#layered-verification), using the pinned `npm exec --yes --package=bun@1.4.3 --` prefix if Bun is not on PATH. From this workspace:

- `bun run build` then `bun examples/chat.ts` runs one real Pi turn against the upstream faux model. No credentials or paid requests.
- `bun run check:local provider.test.ts bridge.test.ts` checks real-session isolation, turn history, and bridge disconnect offline.
- `bun run check:integration` includes all package tests and a packed consumer with system `tar` and pinned Node. New public workspaces require the root `bun run check:ci` gate.

Live provider checks are separate from routine acceptance. A host doing a live smoke test must configure its own trusted Pi runtime/model and credentials, authorize sending the chosen prompt, and account for usage; offline checks do not certify a hosted model, credentials, or account.

References: [Pi SDK](https://github.com/earendil-works/pi/tree/v1.6.0/packages/coding-agent/docs/sdk.md), [Pi model runtime and providers](https://github.com/earendil-works/pi/tree/v1.6.0/packages/ai).
