<script setup lang="ts">
import { ref } from 'vue';
import { Button, Heading } from '@warmsea/ui-vue';
import { AgentTurn, MarkdownContent } from '@warmsea/ui-ai';

const query = new URLSearchParams(location.search);
const rtl = query.has('rtl');
const streamingMode = query.has('streaming');

const fullMarkdown = [
  '## Summary',
  '',
  'Here is **bold**, *italic*, ~~strikethrough~~, and `inlineCode()` inside prose.',
  '',
  '- First item',
  '  - Nested item',
  '- Second item',
  '',
  '1. Run focused checks',
  '2. Verify browser layout',
  '',
  '> Keep `MarkdownContent` strictly XSS-safe without `v-html`.',
  '',
  '---',
  '',
  '```ts',
  'export function computeVeryLongIdentifierForHorizontalScrollVerification(firstParameter: string, secondParameter: string): string {',
  '  return `${firstParameter}:${secondParameter}:<script>alert("escaped")<' +
    '/script>`;',
  '}',
  '```',
  '',
  'Safe links: [Warmsea Docs](https://example.com/docs) and [Contact](mailto:team@example.com).',
  '',
  'Unsafe inputs stay inert: <script>window.__xssTriggered = true;<' +
    '/script> <img src="x" onerror="window.__xssTriggered = true" /> [Blocked JS](javascript:alert(1)) [Blocked Data](data:text/html,<b>bad</b>).',
].join('\n');

const streamingChunks = [
  'Streaming **partial',
  'Streaming **partial** answer with `unclosed',
  'Streaming **partial** answer with `code`.\n\n```ts\nconst step = 1;',
  'Streaming **partial** answer with `code`.\n\n```ts\nconst step = 1;\nconsole.log(step);\n```',
];

const chunkIndex = ref(0);
const content = ref(streamingMode ? (streamingChunks[0] ?? '') : fullMarkdown);

function advanceStream() {
  chunkIndex.value = (chunkIndex.value + 1) % streamingChunks.length;
  content.value = streamingChunks[chunkIndex.value] ?? '';
}
</script>

<template>
  <main class="markdown-content-demo" :dir="rtl ? 'rtl' : undefined">
    <Heading :level="1">MarkdownContent example</Heading>
    <div v-if="streamingMode">
      <Button size="small" variant="outlined" @click="advanceStream">
        Advance stream
      </Button>
    </div>
    <AgentTurn
      :streaming="streamingMode && chunkIndex < streamingChunks.length - 1"
    >
      <MarkdownContent :content="content" />
    </AgentTurn>
  </main>
</template>

<style scoped>
.markdown-content-demo {
  max-inline-size: 46rem;
  margin-inline: auto;
  padding: 1rem;
  display: grid;
  gap: 1rem;
}
</style>
