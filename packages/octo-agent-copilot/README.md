# @warmsea/octo-agent-copilot

Use the installed GitHub Copilot CLI as an `octo.agent` provider. `new CopilotAgentProvider({ cwd, executable? })` requires an authorized absolute default working directory; `executable` is an optional trusted absolute native executable path. `open()` may optionally override `cwd` with another authorized absolute working directory for that session, falling back to `options.cwd` when omitted. Construction and `describe()` do not invoke the CLI. Each fresh `open` starts one `copilot --acp --stdio` process. No network listener, CLI installation, hosted model API, or application-owned credentials.

```ts
import { CopilotAgentProvider } from '@warmsea/octo-agent-copilot';
const provider = new CopilotAgentProvider({ cwd: process.cwd() });
// Use directly as an AgentProvider, or pass it to serveProvider(provider, channel).
const session = await provider.open({ branch: 'local', start: 'fresh' });
```

## Reef plugin (`./plugin`)

Import `copilotPlugin` and `copilotPluginConfigSchema` from `@warmsea/octo-agent-copilot/plugin` to register configured Copilot provider instances into `@warmsea/octo-agent-sdk/plugin`'s `agentProviderSlot` inside a `@warmsea/reef` container. The root `.` export remains Reef-free.

- `copilotPlugin` (`id: 'agent-copilot'`): injects each configured instance (defaulting to `[{ id: 'copilot', label: 'GitHub Copilot' }]`) into `agentProviderSlot`, logs a warning and injects an unavailable entry if per-instance construction fails, and disposes and removes all injected providers (tearing down active sessions and subprocesses) on unload.
- `copilotPluginConfigSchema`: Zod schema for `{ cwd?: string; instances?: Array<{ id: string; label?: string; cwd?: string; executable?: string }> }` requiring unique safe instance IDs and non-empty string fields.

## Identity and trust

Run the Octo server as the OS user who signed in to Copilot CLI, with access to that user's profile and credential store. The child inherits the host environment. The CLI resolves its credentials normally: existing Copilot login, supported environment tokens or `gh` fallback. An environment token or configured alternative model provider can change the effective identity/service; this adapter does not enforce a particular account. Never accept the executable, cwd, environment, or CLI arguments directly from a web client. This is trusted native execution, not a sandbox. Do not launch it from an untrusted `PATH`.

If the host receives `auth_required`, run `copilot login` **on the server as its service user**, then retry. The adapter does not search for, copy, log, or refresh tokens, run `gh auth token`, or start an interactive sign-in. The Octo bridge sanitizes error messages, so a host UI should render that instruction for the error code. Missing executable, ACP incompatibility, policy/permission refusal, and uncertain execution are not reasons to automatically sign in or retry.

## Supported behavior

Text prompts and assistant text chunks, tool activity descriptions, approval choices and cancellation. The ACP session owns context; subsequent turns send only new input. Choices include the exact ACP option kind (e.g. `[allow_once]`); pass the entire advertised choice back to `decide`. Ambiguous choices are not authorized. Do not translate them back into upstream IDs in the host. The CLI executes tools; this adapter offers no ACP filesystem or terminal service and supplies no MCP servers. An agent's own configuration may still permit native actions.

Only `end_turn` is a successful completion. Cancellation, truncation, refusal, unsupported assistant content, and transport loss are not success. Tool status is descriptive; thoughts, plans, usage, slash-command discovery, session metadata and other non-text UI updates are not added to the transcript. When the connected CLI returns ACP `configOptions` on `session/new`, `session/resume`, or `session/load` (or pushes `config_option_update` notifications), select options for model, reasoning effort (`thought_level`), and context window (`model_config` / context-window ids) are exposed via `getConfigOptions()`, `setConfigOption()`, and `onConfigOptionsChanged()`. `setConfigOption()` sends ACP `session/set_config_option` (allowed while idle or mid-turn) and refreshes cached options from the response. Unrelated categories and non-select options are ignored. When the connected CLI advertises ACP `sessionCapabilities.resume` or `loadSession`, the session advertises `resume: true`, sets `binding.resumeToken` once resumed or after a turn completes (not before the first turn on a fresh session, since Copilot CLI persists resumable state only after turn activity), and emits `resumeToken` on `completed`. Passing that token to `open({ start: 'resume', branch, tip, resumeToken })` resumes via `session/resume` (preferred) or `session/load` (ignoring replayed history notifications); a failed resume closes the child and fails with `context_unavailable`, `unsupported`, or `auth_required` rather than starting fresh. `resumeToken` restores the binding only and is not a permission. Forking is not supported. Close an idle session to release its process; interrupted or failed turns invalidate the session. On `outcome_unknown`, do not replay the prompt. Process termination is not proof that external side effects were undone.

## Verification and examples

Follow the root README setup (including the pinned npm exec prefix if Bun is not on PATH). From this workspace, `bun run check:local cli-connection.test.ts session.test.ts bridge.test.ts` uses a real local scripted child over stdin/stdout, never a Copilot account. `bun run check:integration` adds a packed consumer using system `tar`. New public workspaces require root `bun run check:ci`. No API keys or paid provider requests are needed.

After `bun run build`, `bun examples/chat.ts` displays capabilities offline. **Optional live smoke:** from a trusted working directory, invoke the example by absolute path with two quoted prompt arguments. This starts the real CLI, may use quota, and cancels rather than approving tool requests. The target is the stable ACP v1 entry point of `@agentclientprotocol/sdk` 2.8.0; check the installed CLI at runtime via initialization. On Windows the default lookup requires `copilot.exe`; a `.cmd` or `.ps1` wrapper is not executed. On Linux/macOS use an executable `copilot` on an absolute PATH entry. Offline acceptance does not certify a particular installed CLI or credential store.

References: [Copilot ACP server](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server), [CLI authentication](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli).

Verification scope: On Windows, Copilot CLI 1.0.116 completed one live text prompt through the adapter and returned the expected reply without tool activity or an interactive sign-in. This did not establish which credential the CLI used. Linux and macOS execution have not been verified.

Treat approval details as sensitive tool input and show them only to the authorized decision maker. Requests without target details or with oversized details are cancelled rather than presenting an incomplete approval.
