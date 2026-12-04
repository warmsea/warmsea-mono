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
  parameters: {
    layout: 'padded',
  },
  args: {
    summary: 'Created ToolActivity.vue',
    status: 'completed',
    meta: '+214',
    defaultOpen: false,
  },
} satisfies Meta<typeof ToolActivity>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { AgentTurn, Button, ToolActivity },
    setup() {
      const open = ref(false);
      return { open, items: groupedItems };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>ToolActivity demos</h1>
        <section aria-label="Default tool activity" class="wui-story-demo-stack">
          <h2>Default</h2>
          <AgentTurn>
            <p style="margin: 0;">I added the new disclosure component and verified its styles.</p>
            <ToolActivity summary="Created ToolActivity.vue" status="completed" meta="+214">
              <pre style="margin: 0; font-size: 0.75rem; overflow-x: auto;">+ export { default as ToolActivity } from './components/tool-activity/ToolActivity.vue';</pre>
            </ToolActivity>
          </AgentTurn>
        </section>

        <section aria-label="Grouped items" class="wui-story-demo-stack">
          <h2>Grouped items</h2>
          <AgentTurn>
            <ToolActivity
              summary="Start server and 2 other tool calls"
              status="running"
              meta="3 calls"
              :items="items"
              :default-open="true"
            />
          </AgentTurn>
        </section>

        <section aria-label="Controlled open" class="wui-story-demo-stack">
          <h2>Controlled open</h2>
          <div class="wui-story-row">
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
        </section>

        <section aria-label="Non-expandable" class="wui-story-demo-stack">
          <h2>Non-expandable</h2>
          <ToolActivity
            summary="Read packages/ui-ai/README.md"
            status="completed"
            meta="42ms"
          />
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => ({
    components: { ToolActivity },
    setup: () => ({ args }),
    template: `
      <main class="wui-story">
        <ToolActivity v-bind="args">
          <pre style="margin: 0; font-size: 0.75rem; overflow-x: auto;">+ export { default as ToolActivity } from './components/tool-activity/ToolActivity.vue';</pre>
        </ToolActivity>
      </main>
    `,
  }),
};
