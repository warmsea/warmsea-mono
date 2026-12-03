import { computed, ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import AgentTurn from '../agent-turn/AgentTurn.vue';
import MarkdownContent from './MarkdownContent.vue';

const defaultMarkdown = [
  '## Verification summary',
  '',
  'All checks passed with **zero warnings**, *strict typing*, ~~legacy shims~~, and `bun run check`.',
  '',
  '- Updated `MarkdownContent.vue`',
  '  - Added safe AST renderer',
  '  - Added token-based styles',
  '- Verified [documentation](https://example.com/docs)',
  '',
  '> Raw HTML and unsafe protocols are never executed.',
].join('\n');

const codeAndListsMarkdown = [
  '### Implementation steps',
  '',
  '1. Parse block and inline Markdown into a typed AST.',
  '2. Render nodes through Vue `h()` without `v-html`.',
  '3. Style with `@warmsea/ui-tokens`.',
  '',
  '```ts',
  'export interface MarkdownContentProps {',
  '  content: string;',
  '}',
  '```',
  '',
  '---',
  '',
  'Need help? Email [support](mailto:team@example.com).',
].join('\n');

const securityMarkdown = [
  'Raw HTML is escaped as plain text:',
  '',
  '<script>alert("xss")</script>',
  '',
  '<img src="x" onerror="alert(1)" />',
  '',
  'Unsafe links are neutralized: [Blocked](javascript:alert(1)) and [Data](data:text/html,hi).',
].join('\n');

const meta = {
  title: 'Components/MarkdownContent',
  id: 'warmsea-ai-markdown-content',
  component: MarkdownContent,
  args: {
    content: defaultMarkdown,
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
      const stages = [
        'Checking **workspace',
        'Checking **workspace** exports and `packages/ui-ai',
        'Checking **workspace** exports and `packages/ui-ai`.\n\n```ts\nexport { default as MarkdownContent }',
        'Checking **workspace** exports and `packages/ui-ai`.\n\n```ts\nexport { default as MarkdownContent } from "./components/markdown-content/MarkdownContent.vue";\n```',
      ];
      const index = ref(0);
      const currentStage = computed(() => stages[index.value] ?? '');
      const next = () => {
        index.value = (index.value + 1) % stages.length;
      };
      return {
        defaultMarkdown,
        codeAndListsMarkdown,
        securityMarkdown,
        stages,
        index,
        currentStage,
        next,
      };
    },
    template: `
      <main style="display: grid; gap: 2rem; max-inline-size: 46rem; padding: 1rem;">
        <section aria-label="Default markdown" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Default</h2>
          <AgentTurn>
            <MarkdownContent :content="defaultMarkdown" />
          </AgentTurn>
        </section>

        <section aria-label="Code and lists" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Code and lists</h2>
          <AgentTurn>
            <MarkdownContent :content="codeAndListsMarkdown" />
          </AgentTurn>
        </section>

        <section aria-label="Streaming markdown" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Streaming</h2>
          <div>
            <Button size="small" variant="outlined" @click="next">
              Next streaming chunk ({{ index + 1 }}/{{ stages.length }})
            </Button>
          </div>
          <AgentTurn :streaming="index < stages.length - 1">
            <MarkdownContent :content="currentStage" />
          </AgentTurn>
        </section>

        <section aria-label="Security" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Security</h2>
          <MarkdownContent :content="securityMarkdown" />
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
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <MarkdownContent v-bind="args" />
      </div>
    `,
  }),
};
