<script setup lang="ts">
import { ref } from 'vue';
import { Mic, Plus } from '@lucide/vue';
import { Button, Heading, IconButton, Text } from '@warmsea/ui-vue';
import {
  ChatComposer,
  ChatInput,
  ModePicker,
  ModelPicker,
  type ModePickerOption,
  type ModelPickerChange,
  type ModelPickerOption,
} from '@warmsea/ui-ai';

const draft = ref('');
const submitted = ref<string[]>([]);
const showBanner = ref(false);
const showFooterStart = ref(true);
const showFooterEnd = ref(true);
const disabled = ref(false);
const mode = ref('autopilot');
const modeOptions: ModePickerOption[] = [
  {
    value: 'interactive',
    label: 'Interactive',
    description: 'Ask before running edits or commands',
  },
  {
    value: 'plan',
    label: 'Plan',
    description: 'Outline steps before changing files',
  },
  {
    value: 'autopilot',
    label: 'Autopilot',
    description: 'Execute end-to-end autonomously',
  },
];
const modelOptions = ref<ModelPickerOption[]>([
  {
    id: 'model',
    category: 'model',
    label: 'Model',
    currentValue: 'gemini-4-neon',
    options: [
      { value: 'gemini-4-neon', label: 'Gemini 4 Neon' },
      { value: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
    ],
  },
  {
    id: 'effort',
    category: 'effort',
    label: 'Effort',
    currentValue: 'medium',
    options: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
  },
]);

function selectModel(change: ModelPickerChange) {
  modelOptions.value = modelOptions.value.map((option) =>
    option.id === change.optionId
      ? { ...option, currentValue: change.value }
      : option,
  );
}
</script>
<template>
  <main class="chat-composer-demo">
    <Heading :level="1">ChatComposer demos</Heading>
    <div class="chat-composer-demo__controls">
      <Button variant="outlined" @click="showBanner = !showBanner"
        >Toggle header</Button
      >
      <Button variant="outlined" @click="showFooterStart = !showFooterStart"
        >Toggle footer start</Button
      >
      <Button variant="outlined" @click="showFooterEnd = !showFooterEnd"
        >Toggle footer end</Button
      >
      <Button variant="outlined" @click="disabled = !disabled"
        >Toggle disabled</Button
      >
    </div>

    <ChatComposer>
      <template #header>
        <Text v-if="showBanner" role="status" data-testid="composer-banner"
          >Replying to previous turn</Text
        >
      </template>

      <ChatInput
        v-model="draft"
        label="Composer message"
        placeholder="Ask Copilot anything…"
        submit-label="Send"
        :disabled="disabled"
        :can-submit="Boolean(draft.trim())"
        keyboard-hint="Enter to send. Shift+Enter for a new line."
        @submit="submitted.push($event)"
      >
        <template #actions-start="{ disabled: locked }">
          <IconButton
            variant="subtle"
            size="small"
            label="Add attachment"
            :disabled="locked"
          >
            <Plus />
          </IconButton>
        </template>
        <template #actions-end="{ disabled: locked }">
          <IconButton
            variant="subtle"
            size="small"
            label="Voice input"
            :disabled="locked"
          >
            <Mic />
          </IconButton>
        </template>
      </ChatInput>

      <template #footer-start>
        <Text v-if="showFooterStart" size="small" muted>Local workspace</Text>
      </template>

      <template #footer-end>
        <template v-if="showFooterEnd">
          <ModelPicker
            :options="modelOptions"
            :disabled="disabled"
            @select="selectModel"
          />
          <ModePicker
            v-model="mode"
            :options="modeOptions"
            :disabled="disabled"
            label="Agent mode"
          />
        </template>
      </template>
    </ChatComposer>

    <Text role="status" data-testid="submitted-count"
      >Submitted {{ submitted.length }} times</Text
    >
  </main>
</template>
<style>
.chat-composer-demo {
  max-inline-size: 46rem;
  margin-inline: auto;
  padding: var(--wui-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-3);
}
.chat-composer-demo__controls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--wui-space-2);
}
</style>
