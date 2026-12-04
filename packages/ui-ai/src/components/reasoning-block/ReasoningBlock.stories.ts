import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import AgentTurn from '../agent-turn/AgentTurn.vue';
import ReasoningBlock from './ReasoningBlock.vue';

const meta = {
  title: 'Components/ReasoningBlock',
  id: 'warmsea-ai-reasoning-block',
  component: ReasoningBlock,
  parameters: {
    layout: 'padded',
  },
  args: {
    summary: 'Thought for 9s',
    thinking: false,
    content:
      'Checked package exports, verified logical CSS properties, and confirmed token contrast.',
    defaultOpen: false,
  },
} satisfies Meta<typeof ReasoningBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { AgentTurn, Button, ReasoningBlock },
    setup() {
      const thinking = ref(true);
      const open = ref(false);
      return { thinking, open };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>ReasoningBlock demos</h1>
        <section aria-label="Default reasoning block" class="wui-story-demo-stack">
          <h2>Default</h2>
          <AgentTurn>
            <ReasoningBlock
              summary="Thought for 9s"
              content="Checked package exports, verified logical CSS properties, and confirmed token contrast."
            />
            <p style="margin: 0;">ReasoningBlock sits quietly above primary agent prose.</p>
          </AgentTurn>
        </section>

        <section aria-label="Thinking state" class="wui-story-demo-stack">
          <h2>Thinking</h2>
          <div class="wui-story-row">
            <Button size="small" variant="outlined" @click="thinking = !thinking">
              {{ thinking ? 'Finish thinking' : 'Resume thinking' }}
            </Button>
            <Button size="small" variant="outlined" @click="open = !open">
              {{ open ? 'Collapse' : 'Expand' }}
            </Button>
          </div>
          <AgentTurn :streaming="thinking">
            <ReasoningBlock
              v-model:open="open"
              :thinking="thinking"
              :summary="thinking ? undefined : 'Thought for 6s'"
            >
              <p style="margin: 0;">Inspecting package exports and checking disclosure semantics.</p>
              <p style="margin: 0;">Verifying reduced-motion and RTL behavior.</p>
            </ReasoningBlock>
            <p style="margin: 0;">Ready to apply the component changes.</p>
          </AgentTurn>
        </section>

        <section aria-label="Static status" class="wui-story-demo-stack">
          <h2>Static status</h2>
          <ReasoningBlock thinking />
          <ReasoningBlock summary="Thought for 2s" />
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => ({
    components: { ReasoningBlock },
    setup: () => ({ args }),
    template: `
      <main class="wui-story">
        <ReasoningBlock v-bind="args" />
      </main>
    `,
  }),
};
