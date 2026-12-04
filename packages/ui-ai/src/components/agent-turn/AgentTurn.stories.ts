import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button, Text } from '@warmsea/ui-vue';
import AgentTurn from './AgentTurn.vue';

const meta = {
  title: 'Components/AgentTurn',
  id: 'warmsea-ai-agent-turn',
  component: AgentTurn,
  parameters: {
    layout: 'padded',
  },
  args: {
    streaming: false,
    label: 'Assistant response',
  },
} satisfies Meta<typeof AgentTurn>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { AgentTurn, Button, Text },
    setup() {
      const streaming = ref(true);
      return { streaming };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>AgentTurn demos</h1>
        <section aria-label="Default turn" class="wui-story-demo-stack">
          <h2>Default</h2>
          <AgentTurn label="Assistant response">
            <template #header>
              <Text>Assistant</Text>
            </template>
            <p style="margin: 0;">I checked the package exports and test configuration.</p>
            <div style="padding: 0.5rem 0.75rem; border-inline-start: 2px solid var(--wui-color-border);">
              <Text>Tool · Read packages/ui-ai/src/index.ts</Text>
            </div>
            <p style="margin: 0;">AgentTurn is ready to compose reasoning, prose, tool activity, and approval blocks in order.</p>
            <template #footer>
              <Button size="small" variant="subtle">Copy</Button>
              <Button size="small" variant="subtle">Retry</Button>
            </template>
          </AgentTurn>
        </section>

        <section aria-label="Streaming turn" class="wui-story-demo-stack">
          <h2>Streaming</h2>
          <div class="wui-story-row">
            <Button size="small" variant="outlined" @click="streaming = !streaming">
              {{ streaming ? 'Finish streaming' : 'Resume streaming' }}
            </Button>
          </div>
          <AgentTurn :streaming="streaming" label="Streaming assistant response">
            <template #header>
              <Text>{{ streaming ? 'Assistant · Responding…' : 'Assistant · Complete' }}</Text>
            </template>
            <p style="margin: 0;">Inspecting workspace files and running focused verification…</p>
          </AgentTurn>
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => ({
    components: { AgentTurn },
    setup: () => ({ args }),
    template: `
      <main class="wui-story">
        <AgentTurn v-bind="args">
          <p style="margin: 0;">Unboxed full-width turn container for composing heterogeneous blocks.</p>
        </AgentTurn>
      </main>
    `,
  }),
};
