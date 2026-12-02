import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import AgentTurn from '../agent-turn/AgentTurn.vue';
import ToolActivity, { type ToolActivityItem } from './ToolActivity.vue';

const groupedItems: ToolActivityItem[] = [
  { id: '1', summary: 'Read packages/ui-ai/package.json', status: 'completed' },
  {
    id: '2',
    summary: 'Created ToolActivity.vue',
    status: 'completed',
    meta: '+214',
  },
  {
    id: '3',
    summary: 'Run focused unit tests',
    status: 'running',
    meta: '1.4s',
  },
];

const meta = {
  title: 'Components/ToolActivity',
  id: 'warmsea-ai-tool-activity',
  component: ToolActivity,
  args: {
    summary: 'Created ToolActivity.vue',
    status: 'completed',
    meta: '+214',
    defaultOpen: false,
  },
} satisfies Meta<typeof ToolActivity>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => ({
    components: { AgentTurn, ToolActivity },
    setup: () => ({ args }),
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <AgentTurn>
          <p style="margin: 0;">I added the new disclosure component and verified its styles.</p>
          <ToolActivity v-bind="args">
            <pre style="margin: 0; font-size: 0.75rem; overflow-x: auto;">+ export { default as ToolActivity } from './components/tool-activity/ToolActivity.vue';</pre>
          </ToolActivity>
        </AgentTurn>
      </div>
    `,
  }),
};

export const GroupedItems: Story = {
  render: () => ({
    components: { AgentTurn, ToolActivity },
    setup: () => ({ items: groupedItems }),
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <AgentTurn>
          <ToolActivity
            summary="Start server and 2 other tool calls"
            status="running"
            meta="3 calls"
            :items="items"
            :default-open="true"
          />
        </AgentTurn>
      </div>
    `,
  }),
};

export const ControlledOpen: Story = {
  render: () => ({
    components: { Button, ToolActivity },
    setup() {
      const open = ref(false);
      return { open, items: groupedItems };
    },
    template: `
      <div style="display: grid; gap: 0.75rem; max-inline-size: 46rem; padding: 1rem;">
        <div>
          <Button size="small" variant="outlined" @click="open = !open">
            {{ open ? 'Collapse activity' : 'Expand activity' }}
          </Button>
        </div>
        <ToolActivity
          v-model:open="open"
          summary="Run package verification"
          status="error"
          meta="1 failure"
          :items="items"
        >
          <p style="margin: 0;">Exit code 1: missing export in dist/index.d.ts.</p>
        </ToolActivity>
      </div>
    `,
  }),
};

export const NonExpandable: Story = {
  render: () => ({
    components: { ToolActivity },
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <ToolActivity
          summary="Read packages/ui-ai/README.md"
          status="completed"
          meta="42ms"
        />
      </div>
    `,
  }),
};
