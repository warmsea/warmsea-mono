import { ref } from 'vue';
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

export const Default: Story = {
  render: (args) => ({
    components: { AgentTurn, ApprovalCard },
    setup() {
      const status = ref<'pending' | 'approved' | 'rejected'>(
        args.status ?? 'pending',
      );
      const decidedChoice = ref<string | undefined>(args.decidedChoice);
      function onDecide(choice: string) {
        decidedChoice.value = choice;
        status.value = choice === 'deny' ? 'rejected' : 'approved';
      }
      return { args, status, decidedChoice, onDecide };
    },
    template: `
      <div style="max-inline-size: 46rem; padding: 1rem;">
        <AgentTurn>
          <p style="margin: 0;">Before continuing, please confirm the command below.</p>
          <ApprovalCard
            v-bind="args"
            :status="status"
            :decided-choice="decidedChoice"
            @decide="onDecide"
          >
            <code style="font-size: 0.85em;">bun run db:migrate --env=staging</code>
          </ApprovalCard>
        </AgentTurn>
      </div>
    `,
  }),
};

export const ResolvedStates: Story = {
  render: () => ({
    components: { ApprovalCard },
    setup() {
      return { choices: defaultChoices };
    },
    template: `
      <div style="display: grid; gap: 1rem; max-inline-size: 46rem; padding: 1rem;">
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
      </div>
    `,
  }),
};

export const Disabled: Story = {
  args: {
    title: 'Submitting decision',
    action: 'Apply configuration patch to production cluster',
    choices: ['Approve', 'Deny'],
    disabled: true,
  },
  render: (args) => ({
    components: { ApprovalCard, Button },
    setup() {
      const disabled = ref(args.disabled ?? true);
      return { args, disabled };
    },
    template: `
      <div style="display: grid; gap: 1rem; max-inline-size: 46rem; padding: 1rem;">
        <div>
          <Button size="small" variant="outlined" @click="disabled = !disabled">
            {{ disabled ? 'Enable actions' : 'Disable actions' }}
          </Button>
        </div>
        <ApprovalCard v-bind="args" :disabled="disabled" />
      </div>
    `,
  }),
};
