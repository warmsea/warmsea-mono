# `@warmsea/octo-web`

- Preserve CSS import order in `src/main.ts`: `@warmsea/ui-tokens/style.css`, `@warmsea/ui-vue/style.css`, `@warmsea/ui-ai/style.css`, then `./style.css`.
- Clear `ChatInput` draft only after `/api/chat/conversations/:id/turns` succeeds and only when the current draft still matches the submitted text.
- Render approval `choices` verbatim from the server; never invent or rename options.
- Focused check: `bun run --filter @warmsea/octo-web check:code`. Full check: `bun run --filter @warmsea/octo-web check`.
