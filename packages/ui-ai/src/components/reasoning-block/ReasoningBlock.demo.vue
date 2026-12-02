<script setup lang="ts">
import { ref } from 'vue';
import { Button, Heading } from '@warmsea/ui-vue';
import { AgentTurn, ReasoningBlock } from '@warmsea/ui-ai';

const query = new URLSearchParams(location.search);
const thinking = ref(query.has('thinking'));
const rtl = query.has('rtl');
const isStatic = query.has('static');
const controlledOpen = ref(query.has('open'));
</script>

<template>
  <main class="reasoning-block-demo" :dir="rtl ? 'rtl' : undefined">
    <Heading :level="1">ReasoningBlock example</Heading>
    <div class="reasoning-block-demo__controls">
      <Button size="small" variant="outlined" @click="thinking = !thinking">
        Toggle thinking
      </Button>
      <Button
        v-if="!isStatic"
        size="small"
        variant="outlined"
        @click="controlledOpen = !controlledOpen"
      >
        Toggle controlled open
      </Button>
    </div>
    <AgentTurn :streaming="thinking">
      <ReasoningBlock
        v-if="isStatic"
        :thinking="thinking"
        :summary="thinking ? undefined : 'Thought for 2s'"
      />
      <template v-else>
        <ReasoningBlock
          data-testid="uncontrolled-reasoning"
          :thinking="thinking"
          :summary="thinking ? undefined : 'Thought for 9s'"
          content="Inspected package exports, token contrast, and keyboard disclosure semantics."
        />
        <ReasoningBlock
          v-model:open="controlledOpen"
          data-testid="controlled-reasoning"
          summary="Controlled reasoning"
        >
          <p class="reasoning-block-demo__paragraph">
            Expanded reasoning rendered via the default slot.
          </p>
        </ReasoningBlock>
      </template>
      <p class="reasoning-block-demo__paragraph">
        Primary agent response prose follows the reasoning block.
      </p>
    </AgentTurn>
  </main>
</template>

<style scoped>
.reasoning-block-demo {
  max-inline-size: 46rem;
  margin-inline: auto;
  padding: 1rem;
  display: grid;
  gap: 1rem;
}
.reasoning-block-demo__controls {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.reasoning-block-demo__paragraph {
  margin: 0;
}
</style>
