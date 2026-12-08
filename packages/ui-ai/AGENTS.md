# AI UI package guide

- Read [README.md](README.md) and the colocated component MDX contracts
  ([AgentTurn](src/components/agent-turn/AgentTurn.mdx),
  [ApprovalCard](src/components/approval-card/ApprovalCard.mdx),
  [ChatComposer](src/components/chat-composer/ChatComposer.mdx),
  [ChatInput](src/components/chat-input/ChatInput.mdx),
  [ChatTranscript](src/components/chat-transcript/ChatTranscript.mdx),
  [MarkdownContent](src/components/markdown-content/MarkdownContent.mdx),
  [ModePicker](src/components/mode-picker/ModePicker.mdx),
  [ModelPicker](src/components/model-picker/ModelPicker.mdx),
  [ReasoningBlock](src/components/reasoning-block/ReasoningBlock.mdx),
  [ToolActivity](src/components/tool-activity/ToolActivity.mdx),
  [UserMessage](src/components/user-message/UserMessage.mdx)) before editing.
  This guide is source-only; README's source-hosted links also serve extracted packages.
- Own reusable AI conversation and prompt UI components (`AgentTurn`,
  `ApprovalCard`, `ChatComposer`, `ChatInput`, `ChatTranscript`,
  `MarkdownContent`, `ModePicker`, `ModelPicker`, `ReasoningBlock`,
  `ToolActivity`, `UserMessage`), not chat sessions, models,
  attachments, request admission, retry, or draft persistence. `AgentTurn`
  provides a full-width, unboxed vertical stack (`<article>`, optional
  `header`/`footer` slots, controlled `streaming` / `label` props) for
  interleaving heterogeneous agent blocks without a bubble. `ApprovalCard`
  renders a controlled, bordered inline confirmation region (`<section>` with
  `aria-label`, `title`, `action`, `choices`, `status`, `decidedChoice`,
  `disabled`, `decide` event, and optional `default`/`details` slot) using
  `@warmsea/ui-vue` `Button`.
  `ChatComposer` provides a slot-first parent layout (`#header`, default slot
  for `ChatInput`, `#footer-start`, `#footer-end`) for composing header context
  and standalone pickers (`ModelPicker`, `ModePicker`) around `ChatInput`.
  `ChatInput`
  renders an adaptive single-row pill → expanded card prompt input primitive
  with optional `streaming` / `stop` controls while remaining session- and
  transport-free. `ChatTranscript` owns scrollable conversation layout and
  smart auto-scroll without owning message stores or streaming transports.
  `MarkdownContent` renders controlled `content: string` Markdown through a
  zero-dependency AST-to-Vue (`h()`) renderer without `v-html`, keeping raw HTML
  escaped, allowing only `http:`, `https:`, and `mailto:` links with
  `rel="noopener noreferrer"`, and handling partial streaming Markdown safely.
  `ModePicker` renders a controlled agent/session mode selector built on
  `@warmsea/ui-vue` `Menu` and `Button` (`modelValue`, `options`, `disabled`,
  `label`, `placeholder`, `variant`, `size`, optional `icon` slot).
  `ModelPicker` renders a controlled model and session-option selector built on
  `@warmsea/ui-vue` `Menu` and `Button` (flat menu for one option, cascading
  submenus for multiple options, with optional `variant`, `size`, `disabled`,
  `label`, and `placeholder`) without provider selection or session state.
  `ReasoningBlock` renders a muted, low-emphasis collapsible thinking/reasoning
  summary (`summary`, `thinking`, `content`, controlled `open` / `update:open`
  or uncontrolled `defaultOpen`, default slot) that falls back to a static
  status row when no details are present.
  `ToolActivity` renders a compact, subtle collapsible disclosure row (with
  optional `status`, `meta`, controlled `open`/`update:open` or uncontrolled
  `defaultOpen`, grouped `items`, and default slot content) inside an unboxed
  `AgentTurn`.
  `UserMessage` renders a controlled, right-aligned (inline-end) compact bubble
  with optional `content`, `label`, `attachments`, and `footer` slots.
- Use public ui-vue, ui-tokens, and `@lucide/vue` exports. Vue is a peer and
  all four packages remain external to the JavaScript build. Never import
  backend runtimes or app code.
- ui-vue and ui-tokens must never depend on ui-ai, including transitively or
  through development tools, examples and documentation.
- Keep string models controlled. Never trim, submit to a network, or clear them.
  Consumers own eligibility, attachment processing and conditional clearing.
- Share submission guards across button, form and Enter; preserve IME,
  Shift+Enter, readonly and disabled-fieldset behavior.
- Use embedded Textarea, native Button, IconButton and Menu from `@warmsea/ui-vue`. Preserve their editing/control states,
  description merging and visible focus. Slot owners must honor exposed state.
- Keep public props/types, implementation, unit tests, MDX and stories colocated.
  Use wui-* classes and existing tokens; no new global theme or UI runtime.
- Keep Storybook stories under `title: 'Components/<Name>'` and expose only
  `Demos` (all configurations/states on one page with `controls`, `actions`, and
  `interactions` disabled) and `Playground` (interactive Controls) per component.
- Own configuration and test servers here. Keep reports and caches in .artifacts;
  automated servers own OS-assigned loopback ports and never reuse services.
  Follow README's artifact retention and exact per-run cleanup instructions;
  confirm ownership and stopped servers/writers, never remove foreign runs or locks.
- Follow root [setup](../../README.md#setup) and
  [layered verification](../../README.md#layered-verification) for authoritative
  runtime, gate-selection, preparation/freshness and writer-lock policy.
  Use [README's owner loop and coverage](README.md#development-and-acceptance)
  for commands; [preview](README.md#preview-the-examples) is not acceptance.
  Browser specs run in full on Chromium and run only `@cross-browser` smoke
  checks on Firefox and WebKit for engine-sensitive behavior (IME, native
  form/fieldset/Teleport, ResizeObserver/scroll auto-stick); keep browser
  assertions focused on real layout/scroll/focus/a11y, CSS-var override wiring,
  and behavioral invariants rather than hardcoded default RGB/hex color pins or
  Vitest duplicates.
  Package tests verify built exports, declarations, dependencies and CSS
  without installing consumers.
- Manual screen-reader, touch, zoom and forced-color checks remain separate.
