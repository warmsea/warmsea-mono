import { ref } from 'vue';
import { useArgs } from 'storybook/preview-api';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import AgentTurn from '../agent-turn/AgentTurn.vue';
import ApprovalCard, { type ApprovalChoice } from './ApprovalCard.vue';

const defaultChoices: ApprovalChoice[] = [
  { value: 'allow', label: 'Approve', variant: 'primary' },
  { value: 'allow-session', label: 'Allow for session', variant: 'secondary' },
  { value: 'deny', label: 'Deny', variant: 'subtle' },
];

const meta = {
  title: 'Components/ApprovalCard',
  id: 'warmsea-ai-approval-card',
  component: ApprovalCard,
  args: {
    title: 'Approval required',
    action: 'Run database migration against staging environment',
    choices: defaultChoices,
    status: 'pending',
    disabled: false,
  },
} satisfies Meta<typeof ApprovalCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { AgentTurn, ApprovalCard, Button },
    setup() {
      const status = ref<'pending' | 'approved' | 'rejected'>('pending');
      const decidedChoice = ref<string | undefined>(undefined);
      const disabled = ref(true);
      function onDecide(choice: string) {
        decidedChoice.value = choice;
        status.value = choice === 'deny' ? 'rejected' : 'approved';
      }
      function resetPending() {
        status.value = 'pending';
        decidedChoice.value = undefined;
      }
      return {
        choices: defaultChoices,
        status,
        decidedChoice,
        disabled,
        onDecide,
        resetPending,
      };
    },
    template: `
      <main style="display: grid; gap: 2rem; max-inline-size: 46rem; padding: 1rem;">
        <section aria-label="Pending approval" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Pending</h2>
          <div v-if="status !== 'pending'">
            <Button size="small" variant="outlined" @click="resetPending">Reset to pending</Button>
          </div>
          <AgentTurn>
            <p style="margin: 0;">Before continuing, please confirm the command below.</p>
            <ApprovalCard
              title="Approval required"
              action="Run database migration against staging environment"
              :choices="choices"
              :status="status"
              :decided-choice="decidedChoice"
              @decide="onDecide"
            >
              <code style="font-size: 0.85em;">bun run db:migrate --env=staging</code>
            </ApprovalCard>
          </AgentTurn>
        </section>

        <section aria-label="Resolved states" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Resolved states</h2>
          <ApprovalCard
            title="Command execution"
            action="Run verification suite in packages/ui-ai"
            :choices="choices"
            status="approved"
            decided-choice="allow-session"
          />
          <ApprovalCard
            title="Destructive action"
            action="Force push branch to origin"
            :choices="choices"
            status="rejected"
            decided-choice="deny"
          />
        </section>

        <section aria-label="Disabled state" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Disabled</h2>
          <div>
            <Button size="small" variant="outlined" @click="disabled = !disabled">
              {{ disabled ? 'Enable actions' : 'Disable actions' }}
            </Button>
          </div>
          <ApprovalCard
            title="Submitting decision"
            action="Apply configuration patch to production cluster"
            :choices="['Approve', 'Deny']"
            :disabled="disabled"
          />
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => {
    const [, updateArgs] = useArgs();
    return {
      components: { ApprovalCard },
      setup: () => ({
        args,
        onDecide: (choice: string) =>
          updateArgs({
            decidedChoice: choice,
            status: choice === 'deny' ? 'rejected' : 'approved',
          }),
      }),
      template: `
        <div style="max-inline-size: 46rem; padding: 1rem;">
          <ApprovalCard v-bind="args" @decide="onDecide">
            <code style="font-size: 0.85em;">bun run db:migrate --env=staging</code>
          </ApprovalCard>
        </div>
      `,
    };
  },
};
