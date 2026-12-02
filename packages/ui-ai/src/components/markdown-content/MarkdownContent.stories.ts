import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import AgentTurn from '../agent-turn/AgentTurn.vue';
import MarkdownContent from './MarkdownContent.vue';

const meta = {
  title: 'Components/MarkdownContent',
  id: 'warmsea-ai-markdown-content',
  component: MarkdownContent,
  args: {
    content: [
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
    ].join('\n'),
  },
} satisfies Meta<typeof MarkdownContent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => ({
    components: { AgentTurn, MarkdownContent },
    setup: () => ({ args }),
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <AgentTurn>
          <MarkdownContent v-bind="args" />
        </AgentTurn>
      </div>
    `,
  }),
};

export const CodeAndLists: Story = {
  render: () => ({
    components: { AgentTurn, MarkdownContent },
    setup: () => ({
      content: [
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
      ].join('\n'),
    }),
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <AgentTurn>
          <MarkdownContent :content="content" />
        </AgentTurn>
      </div>
    `,
  }),
};

export const Streaming: Story = {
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
      const next = () => {
        index.value = (index.value + 1) % stages.length;
      };
      return { stages, index, next };
    },
    template: `
      <div style="display: grid; gap: 1rem; max-inline-size: 46rem; padding: 1rem;">
        <div>
          <Button size="small" variant="outlined" @click="next">
            Next streaming chunk ({{ index + 1 }}/{{ stages.length }})
          </Button>
        </div>
        <AgentTurn :streaming="index < stages.length - 1">
          <MarkdownContent :content="stages[index]" />
        </AgentTurn>
      </div>
    `,
  }),
};

export const Security: Story = {
  render: () => ({
    components: { MarkdownContent },
    setup: () => ({
      content: [
        'Raw HTML is escaped as plain text:',
        '',
        '<script>alert("xss")</script>',
        '',
        '<img src="x" onerror="alert(1)" />',
        '',
        'Unsafe links are neutralized: [Blocked](javascript:alert(1)) and [Data](data:text/html,hi).',
      ].join('\n'),
    }),
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <MarkdownContent :content="content" />
      </div>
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
