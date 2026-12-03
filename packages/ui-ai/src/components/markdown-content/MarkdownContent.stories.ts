import { computed, ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import AgentTurn from '../agent-turn/AgentTurn.vue';
import MarkdownContent from './MarkdownContent.vue';

const richProseMarkdown = [
  '## Weekend in Shanghai',
  '',
  'Plan **two relaxed days** around *early morning* neighborhood walks, skipping ~~rush-hour taxis~~ in favor of the Maglev and Metro from `PVG`.',
  '',
  '- Saturday highlights:',
  '  - Stroll the tree-lined streets of the Former French Concession for morning coffee',
  '  - Visit Yu Garden in the afternoon and watch the skyline light up along the Bund',
  '- Check the [Shanghai Metro map](https://example.com/shanghai-transit) for last-train times',
  '',
  '> Set up a transit QR code before landing—subway gates and most cafes are cashless.',
].join('\n');

const codeAndListsMarkdown = [
  '### Adding request retries',
  '',
  '1. Wrap transient `5xx` responses in a bounded retry loop.',
  '2. Pass an `AbortSignal` so callers can cancel in-flight requests.',
  '3. Increase the delay between attempts to avoid overwhelming upstream APIs.',
  '',
  '```ts',
  'export async function fetchWithRetry(url: string, attempts = 3): Promise<Response> {',
  '  for (let i = 0; i < attempts; i += 1) {',
  '    const response = await fetch(url);',
  '    if (response.ok || response.status < 500) return response;',
  '  }',
  '  throw new Error(`Request failed after ${attempts} attempts`);',
  '}',
  '```',
  '',
  '---',
  '',
  'Questions about rate limits? Contact [API support](mailto:api-support@example.com).',
].join('\n');

const streamingStages = [
  {
    label: 'Unclosed bold delimiter',
    content: 'Investigating **database timeout',
  },
  {
    label: 'Unclosed inline code',
    content: 'Investigating **database timeout** in `pool.query',
  },
  {
    label: 'Open fenced code block',
    content:
      'Investigating **database timeout** in `pool.query`.\n\n```sql\nSELECT pid, now() - query_start AS duration',
  },
  {
    label: 'Complete response',
    content:
      "Investigating **database timeout** in `pool.query`.\n\n```sql\nSELECT pid, now() - query_start AS duration\nFROM pg_stat_activity\nWHERE state = 'active';\n```",
  },
] as const;

const securityMarkdown = [
  'Here is the untrusted snippet returned by the external webhook:',
  '',
  '<script>alert("xss")</script>',
  '',
  '<img src="x" onerror="alert(1)" />',
  '',
  'Suspicious links from the payload: [Open invoice](javascript:alert(1)) and [Preview](data:text/html,hi).',
].join('\n');

const meta = {
  title: 'Components/MarkdownContent',
  id: 'warmsea-ai-markdown-content',
  component: MarkdownContent,
  parameters: {
    layout: 'padded',
  },
  args: {
    content: richProseMarkdown,
  },
} satisfies Meta<typeof MarkdownContent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { AgentTurn, Button, MarkdownContent },
    setup() {
      const stageIndex = ref(0);
      const activeStage = computed(
        () => streamingStages[stageIndex.value] ?? streamingStages[0],
      );
      const isStreaming = computed(
        () => stageIndex.value < streamingStages.length - 1,
      );
      const nextStage = () => {
        stageIndex.value = (stageIndex.value + 1) % streamingStages.length;
      };
      const resetStage = () => {
        stageIndex.value = 0;
      };
      return {
        richProseMarkdown,
        codeAndListsMarkdown,
        securityMarkdown,
        stageCount: streamingStages.length,
        stageIndex,
        activeStage,
        isStreaming,
        nextStage,
        resetStage,
      };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>MarkdownContent demos</h1>
        <p>Compare supported Markdown constructs, incremental streaming, and XSS sanitization on one page. These examples stay fixed; use the separate Playground to experiment with Controls.</p>

        <section id="markdown-rich-prose" aria-label="Rich prose">
          <h2>Rich prose</h2>
          <p>Renders headings, bold, italic, strikethrough, inline code, nested bullet lists, safe external links, and blockquotes inside an AgentTurn.</p>
          <div class="wui-story-demo-frame">
            <AgentTurn>
              <MarkdownContent :content="richProseMarkdown" />
            </AgentTurn>
          </div>
        </section>

        <section id="markdown-code-and-lists" aria-label="Code blocks and lists">
          <h2>Code blocks and lists</h2>
          <p>Renders ordered lists, fenced code blocks with a language header, thematic breaks, and mailto links.</p>
          <div class="wui-story-demo-frame">
            <AgentTurn>
              <MarkdownContent :content="codeAndListsMarkdown" />
            </AgentTurn>
          </div>
        </section>

        <section id="markdown-streaming" aria-label="Streaming markdown">
          <h2>Streaming markdown</h2>
          <p>Step through partial chunks to verify that unclosed inline formatting and open code fences render safely while content streams in.</p>
          <div class="wui-story-demo-stack">
            <div class="wui-story-row">
              <Button size="small" variant="outlined" @click="nextStage">
                Next chunk
              </Button>
              <Button
                size="small"
                variant="subtle"
                :disabled="stageIndex === 0"
                @click="resetStage"
              >
                Reset
              </Button>
              <span class="wui-story-demo-status" aria-live="polite">
                Stage {{ stageIndex + 1 }} of {{ stageCount }} — {{ activeStage.label }}
              </span>
            </div>

            <div class="wui-story-demo-panel">
              <p class="wui-story-demo-label">Streamed input</p>
              <pre class="wui-story-demo-source" tabindex="0"><code>{{ activeStage.content }}</code></pre>
            </div>

            <div class="wui-story-demo-panel">
              <p class="wui-story-demo-label">Rendered output</p>
              <div class="wui-story-demo-frame">
                <AgentTurn :streaming="isStreaming">
                  <MarkdownContent :content="activeStage.content" />
                </AgentTurn>
              </div>
            </div>
          </div>
        </section>

        <section id="markdown-security" aria-label="Sanitization and security">
          <h2>Sanitization and security</h2>
          <p>Raw HTML tags render as escaped text and disallowed URL schemes such as javascript: and data: are neutralized without creating links.</p>
          <div class="wui-story-demo-stack">
            <div class="wui-story-demo-panel">
              <p class="wui-story-demo-label">Untrusted Markdown input</p>
              <pre class="wui-story-demo-source" tabindex="0"><code>{{ securityMarkdown }}</code></pre>
            </div>

            <div class="wui-story-demo-panel">
              <p class="wui-story-demo-label">Rendered output</p>
              <div class="wui-story-demo-frame">
                <MarkdownContent :content="securityMarkdown" />
              </div>
            </div>
          </div>
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => ({
    components: { MarkdownContent },
    setup: () => ({ args }),
    template: `
      <main class="wui-story">
        <h1>MarkdownContent playground</h1>
        <p>Edit the Markdown content prop in Controls to inspect live AST rendering and sanitization.</p>
        <section aria-label="Interactive MarkdownContent">
          <div class="wui-story-demo-frame">
            <MarkdownContent :content="args.content" />
          </div>
        </section>
      </main>
    `,
  }),
};
