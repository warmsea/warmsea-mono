<script setup lang="ts">
import { ref } from 'vue';
import { Button, Heading } from '@warmsea/ui-vue';
import { AgentTurn, ApprovalCard, type ApprovalChoice } from '@warmsea/ui-ai';

const query = new URLSearchParams(location.search);
const rtl = query.has('rtl');
const disabled = ref(query.has('disabled'));
const initialStatus = query.get('status');
const status = ref<'pending' | 'approved' | 'rejected'>(
  initialStatus === 'approved' || initialStatus === 'rejected'
    ? initialStatus
    : 'pending',
);
const decidedChoice = ref<string | undefined>(
  query.get('decided') ??
    (status.value === 'approved'
      ? 'allow'
      : status.value === 'rejected'
        ? 'deny'
        : undefined),
);
const decisions = ref<string[]>([]);

const choices: ApprovalChoice[] = [
  { value: 'allow', label: 'Approve', variant: 'primary' },
  { value: 'allow-session', label: 'Allow for session', variant: 'secondary' },
  { value: 'deny', label: 'Deny', variant: 'subtle' },
];

function handleDecide(choice: string) {
  decisions.value.push(choice);
  decidedChoice.value = choice;
  status.value = choice === 'deny' ? 'rejected' : 'approved';
}

function reset() {
  status.value = 'pending';
  decidedChoice.value = undefined;
}
</script>

<template>
  <main class="approval-card-demo" :dir="rtl ? 'rtl' : undefined">
    <Heading :level="1">ApprovalCard example</Heading>
    <div class="approval-card-demo__controls">
      <Button size="small" variant="outlined" @click="disabled = !disabled">
        Toggle disabled
      </Button>
      <Button size="small" variant="outlined" @click="reset">
        Reset pending
      </Button>
    </div>
    <AgentTurn>
      <p class="approval-card-demo__prose">
        I need your confirmation before running the workspace verification
        command.
      </p>
      <ApprovalCard
        title="Command approval"
        action="Run bun run check in packages/ui-ai"
        :choices="choices"
        :status="status"
        :decided-choice="decidedChoice"
        :disabled="disabled"
        @decide="handleDecide"
      >
        <code class="approval-card-demo__code">bun run check</code>
      </ApprovalCard>
    </AgentTurn>
    <output data-testid="decisions">{{ JSON.stringify(decisions) }}</output>
  </main>
</template>

<style scoped>
.approval-card-demo {
  max-inline-size: 46rem;
  margin-inline: auto;
  padding: 1rem;
  display: grid;
  gap: 1rem;
}
.approval-card-demo__controls {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.approval-card-demo__prose {
  margin: 0;
}
.approval-card-demo__code {
  font-family: var(--wui-font-family-mono);
  font-size: 0.875rem;
}
</style>
