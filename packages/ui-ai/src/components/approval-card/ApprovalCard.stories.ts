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
  parameters: {
    layout: 'padded',
  },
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
      const disabledStatus = ref<'pending' | 'approved' | 'rejected'>(
        'pending',
      );
      const disabledDecidedChoice = ref<string | undefined>(undefined);
      function onDecide(choice: string) {
        decidedChoice.value = choice;
        status.value = choice === 'deny' ? 'rejected' : 'approved';
      }
      function resetPending() {
        status.value = 'pending';
        decidedChoice.value = undefined;
      }
      function onDisabledDecide(choice: string) {
        disabledDecidedChoice.value = choice;
        disabledStatus.value =
          choice.toLowerCase() === 'deny' ? 'rejected' : 'approved';
      }
      function resetDisabled() {
        disabledStatus.value = 'pending';
        disabledDecidedChoice.value = undefined;
      }
      return {
        choices: defaultChoices,
        status,
        decidedChoice,
        disabled,
        disabledStatus,
        disabledDecidedChoice,
        onDecide,
        resetPending,
        onDisabledDecide,
        resetDisabled,
      };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>ApprovalCard demos</h1>
        <section aria-label="Pending approval" class="wui-story-demo-stack">
          <h2>Pending</h2>
          <div v-if="status !== 'pending'" class="wui-story-row">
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

        <section aria-label="Resolved states" class="wui-story-demo-stack">
          <h2>Resolved states</h2>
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

        <section aria-label="Disabled state" class="wui-story-demo-stack">
          <h2>Disabled</h2>
          <div class="wui-story-row">
            <Button size="small" variant="outlined" @click="disabled = !disabled">
              {{ disabled ? 'Enable actions' : 'Disable actions' }}
            </Button>
            <Button
              v-if="disabledStatus !== 'pending'"
              size="small"
              variant="outlined"
              @click="resetDisabled"
            >
              Reset to pending
            </Button>
          </div>
          <ApprovalCard
            title="Submitting decision"
            action="Apply configuration patch to production cluster"
            :choices="['Approve', 'Deny']"
            :status="disabledStatus"
            :decided-choice="disabledDecidedChoice"
            :disabled="disabled"
            @decide="onDisabledDecide"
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
        <main class="wui-story">
          <ApprovalCard v-bind="args" @decide="onDecide">
            <code style="font-size: 0.85em;">bun run db:migrate --env=staging</code>
          </ApprovalCard>
        </main>
      `,
    };
  },
};
