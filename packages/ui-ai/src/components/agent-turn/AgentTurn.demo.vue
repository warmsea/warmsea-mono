<script setup lang="ts">
import { ref } from 'vue';
import { Button, Heading, Text } from '@warmsea/ui-vue';
import { AgentTurn } from '@warmsea/ui-ai';

const query = new URLSearchParams(location.search);
const streaming = ref(query.has('streaming'));
const rtl = query.has('rtl');
</script>

<template>
  <main class="agent-turn-demo" :dir="rtl ? 'rtl' : undefined">
    <Heading :level="1">AgentTurn example</Heading>
    <div>
      <Button size="small" variant="outlined" @click="streaming = !streaming">
        Toggle streaming
      </Button>
    </div>
    <AgentTurn :streaming="streaming">
      <template #header>
        <Text size="small">{{
          streaming ? 'Assistant · Streaming' : 'Assistant'
        }}</Text>
      </template>
      <div data-block="reasoning">
        Reviewing workspace exports and token contracts.
      </div>
      <div data-block="tool">Read packages/ui-ai/src/index.ts</div>
      <p data-block="prose" class="agent-turn-demo__prose">
        AgentTurn renders heterogeneous blocks in chronological order without a
        bubble.
      </p>
      <template #footer>
        <Button size="small" variant="subtle">Copy</Button>
        <Button size="small" variant="subtle">Retry</Button>
      </template>
    </AgentTurn>
  </main>
</template>

<style scoped>
.agent-turn-demo {
  max-inline-size: 46rem;
  margin-inline: auto;
  padding: 1rem;
  display: grid;
  gap: 1rem;
}
.agent-turn-demo__prose {
  margin: 0;
}
</style>
