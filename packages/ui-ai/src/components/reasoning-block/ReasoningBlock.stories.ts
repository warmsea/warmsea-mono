import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import AgentTurn from '../agent-turn/AgentTurn.vue';
import ReasoningBlock from './ReasoningBlock.vue';

const meta = {
  title: 'Components/ReasoningBlock',
  id: 'warmsea-ai-reasoning-block',
  component: ReasoningBlock,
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
      <main style="display: grid; gap: 2rem; max-inline-size: 46rem; padding: 1rem;">
        <section aria-label="Default reasoning block" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Default</h2>
          <AgentTurn>
            <ReasoningBlock
              summary="Thought for 9s"
              content="Checked package exports, verified logical CSS properties, and confirmed token contrast."
            />
            <p style="margin: 0;">ReasoningBlock sits quietly above primary agent prose.</p>
          </AgentTurn>
        </section>

        <section aria-label="Thinking state" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Thinking</h2>
          <div style="display: flex; gap: 0.5rem;">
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

        <section aria-label="Static status" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Static status</h2>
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
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <ReasoningBlock v-bind="args" />
      </div>
    `,
  }),
};
