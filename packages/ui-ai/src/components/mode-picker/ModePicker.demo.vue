<script setup lang="ts">
import { ref } from 'vue';
import { Heading, Text } from '@warmsea/ui-vue';
import { ModePicker, type ModePickerOption } from '@warmsea/ui-ai';

const params = new URLSearchParams(location.search);
const isDisabled = params.has('disabled');
const isOutlined = params.has('outlined');
const isMedium = params.has('medium');
const isRtl = params.has('rtl');

const selections = ref<string[]>([]);
const mode = ref('interactive');

const options: ModePickerOption[] = [
  {
    value: 'interactive',
    label: 'Interactive',
    description: 'Ask before running edits or commands',
  },
  {
    value: 'plan',
    label: 'Plan',
    description: 'Outline steps for review before changing files',
  },
  {
    value: 'autopilot',
    label: 'Autopilot',
    description: 'Execute end-to-end with minimal supervision',
  },
];

function handleSelect(value: string) {
  selections.value = [...selections.value, value];
  mode.value = value;
}
</script>

<template>
  <main class="mode-picker-demo" :dir="isRtl ? 'rtl' : undefined">
    <Heading :level="1">ModePicker example</Heading>
    <div class="mode-picker-demo__row">
      <ModePicker
        :model-value="mode"
        :options="options"
        :disabled="isDisabled"
        :variant="isOutlined ? 'outlined' : 'subtle'"
        :size="isMedium ? 'medium' : 'small'"
        @select="handleSelect"
      />
    </div>
    <Text data-testid="selections">{{ JSON.stringify(selections) }}</Text>
  </main>
</template>

<style>
.mode-picker-demo {
  display: grid;
  gap: var(--wui-space-3);
  max-inline-size: 48rem;
  padding: var(--wui-space-3);
}

.mode-picker-demo__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--wui-space-2);
  align-items: center;
}
</style>
