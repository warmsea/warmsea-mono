<script setup lang="ts">
import { ref } from 'vue';
import { Button, Heading } from '@warmsea/ui-vue';
import {
  ModelPicker,
  type ModelPickerChange,
  type ModelPickerOption,
} from '@warmsea/ui-ai';

const query = new URLSearchParams(location.search);
const rtl = query.has('rtl');
const single = query.has('single');
const readonlyContext = query.has('readonly-context');
const singleReadonly = query.has('single-readonly');
const disabled = ref(query.has('disabled'));
const selections = ref<ModelPickerChange[]>([]);

const singleContextOption: ModelPickerOption = {
  id: 'context_window',
  category: 'context_window',
  label: 'Context window',
  currentValue: '200k',
  options: [{ value: '200k', label: '200K' }],
};

const baseOptions: ModelPickerOption[] = [
  {
    id: 'model',
    category: 'model',
    label: 'Model',
    currentValue: 'gemini-4-neon',
    options: [
      {
        value: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        description: 'Balanced speed and reasoning',
      },
      {
        value: 'gpt-5.3-codex',
        label: 'GPT-5.3 Codex',
        description: 'Deep coding and refactoring',
      },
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
  readonlyContext
    ? singleContextOption
    : {
        id: 'context_window',
        category: 'context_window',
        label: 'Context window',
        currentValue: '200k',
        options: [
          { value: '128k', label: '128K' },
          { value: '200k', label: '200K' },
        ],
      },
];

const options = ref<ModelPickerOption[]>(
  singleReadonly
    ? [singleContextOption]
    : single
      ? [baseOptions[0]!]
      : baseOptions,
);

function handleSelect(change: ModelPickerChange) {
  selections.value.push(change);
  options.value = options.value.map((option) =>
    option.id === change.optionId
      ? { ...option, currentValue: change.value }
      : option,
  );
}
</script>

<template>
  <main class="model-picker-demo" :dir="rtl ? 'rtl' : undefined">
    <Heading :level="1">ModelPicker example</Heading>
    <div class="model-picker-demo__controls">
      <Button size="small" variant="outlined" @click="disabled = !disabled">
        Toggle disabled
      </Button>
    </div>
    <div class="model-picker-demo__row">
      <ModelPicker
        :options="options"
        :disabled="disabled"
        :variant="query.has('outlined') ? 'outlined' : 'subtle'"
        :size="query.has('medium') ? 'medium' : 'small'"
        @select="handleSelect"
      />
    </div>
    <output data-testid="selections">{{ JSON.stringify(selections) }}</output>
  </main>
</template>

<style scoped>
.model-picker-demo {
  max-inline-size: 46rem;
  margin-inline: auto;
  padding: 1rem;
  display: grid;
  gap: 1rem;
}
.model-picker-demo__controls,
.model-picker-demo__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
</style>
