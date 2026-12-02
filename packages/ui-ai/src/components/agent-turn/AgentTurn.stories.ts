import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button, Text } from '@warmsea/ui-vue';
import AgentTurn from './AgentTurn.vue';

const meta = {
  title: 'Components/AgentTurn',
  id: 'warmsea-ai-agent-turn',
  component: AgentTurn,
  args: {
    streaming: false,
    label: 'Assistant response',
  },
} satisfies Meta<typeof AgentTurn>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => ({
    components: { AgentTurn, Button, Text },
    setup: () => ({ args }),
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <AgentTurn v-bind="args">
          <template #header>
            <Text size="small">Assistant</Text>
          </template>
          <p style="margin: 0;">I checked the package exports and test configuration.</p>
          <div style="padding: 0.5rem 0.75rem; border-inline-start: 2px solid var(--wui-color-border);">
            <Text size="small">Tool · Read packages/ui-ai/src/index.ts</Text>
          </div>
          <p style="margin: 0;">AgentTurn is ready to compose reasoning, prose, tool activity, and approval blocks in order.</p>
          <template #footer>
            <Button size="small" variant="subtle">Copy</Button>
            <Button size="small" variant="subtle">Retry</Button>
          </template>
        </AgentTurn>
      </div>
    `,
  }),
};

export const Streaming: Story = {
  render: () => ({
    components: { AgentTurn, Button, Text },
    setup() {
      const streaming = ref(true);
      return { streaming };
    },
    template: `
      <div style="display: grid; gap: 1rem; max-inline-size: 46rem; padding: 1rem;">
        <div>
          <Button size="small" variant="outlined" @click="streaming = !streaming">
            {{ streaming ? 'Finish streaming' : 'Resume streaming' }}
          </Button>
        </div>
        <AgentTurn :streaming="streaming" label="Streaming assistant response">
          <template #header>
            <Text size="small">{{ streaming ? 'Assistant · Responding…' : 'Assistant · Complete' }}</Text>
          </template>
          <p style="margin: 0;">Inspecting workspace files and running focused verification…</p>
        </AgentTurn>
      </div>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => ({
    components: { AgentTurn },
    setup: () => ({ args }),
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <AgentTurn v-bind="args">
          <p style="margin: 0;">Unboxed full-width turn container for composing heterogeneous blocks.</p>
        </AgentTurn>
      </div>
    `,
  }),
};
