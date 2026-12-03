<script setup lang="ts">
import { ref } from 'vue';
import { Button, Heading } from '@warmsea/ui-vue';
import { AgentTurn, ToolActivity, type ToolActivityItem } from '@warmsea/ui-ai';

const query = new URLSearchParams(location.search);
const rtl = query.has('rtl');
const controlledOpen = ref(query.has('open'));

const groupedItems: ToolActivityItem[] = [
  { id: '1', summary: 'Read packages/ui-ai/src/index.ts', status: 'completed' },
  {
    id: '2',
    summary: 'Created ToolActivity.vue',
    status: 'completed',
    meta: '+214',
  },
  {
    id: '3',
    summary: 'Run focused verification suite',
    status: 'running',
    meta: '1.2s',
  },
  {
    id: '4',
    summary: 'Check lint rule boundary',
    status: 'error',
    meta: '1 warning',
  },
];
</script>

<template>
  <main class="tool-activity-demo" :dir="rtl ? 'rtl' : undefined">
    <Heading :level="1">ToolActivity example</Heading>
    <div>
      <Button
        size="small"
        variant="outlined"
        @click="controlledOpen = !controlledOpen"
      >
        Toggle controlled activity
      </Button>
    </div>
    <AgentTurn>
      <ToolActivity
        data-testid="grouped-activity"
        summary="Start server and 3 other tool calls with a very long summary that should truncate cleanly on narrow viewports"
        status="running"
        meta="4 calls"
        :items="groupedItems"
      />
      <ToolActivity
        v-model:open="controlledOpen"
        data-testid="controlled-activity"
        summary="Created ToolActivity.vue"
        status="completed"
        meta="+214"
      >
        <pre class="tool-activity-demo__code">
export { default as ToolActivity } from './components/tool-activity/ToolActivity.vue';</pre>
      </ToolActivity>
      <ToolActivity
        data-testid="static-activity"
        summary="Read packages/ui-ai/README.md"
        status="error"
        meta="42ms"
      />
      <ToolActivity
        data-testid="empty-slot-activity"
        summary="Conditional empty slot activity"
        status="completed"
      >
        <span v-if="false">Hidden detail</span>
      </ToolActivity>
    </AgentTurn>
  </main>
</template>

<style scoped>
.tool-activity-demo {
  max-inline-size: 46rem;
  margin-inline: auto;
  padding: 1rem;
  display: grid;
  gap: 1rem;
}
.tool-activity-demo__code {
  margin: 0;
  font-size: var(--wui-font-size-control-small);
  overflow-x: auto;
}
</style>
