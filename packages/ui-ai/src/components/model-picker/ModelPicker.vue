<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown } from '@lucide/vue';
import { Button, Menu, type ButtonProps, type MenuItem } from '@warmsea/ui-vue';

export type ModelPickerOptionCategory =
  'model' | 'effort' | 'context_window' | (string & {});

export interface ModelPickerOptionChoice {
  value: string;
  label: string;
  description?: string;
}

export interface ModelPickerOption {
  id: string;
  category: ModelPickerOptionCategory;
  label: string;
  currentValue: string;
  options: readonly ModelPickerOptionChoice[];
}

export interface ModelPickerChange {
  optionId: string;
  value: string;
}

export interface ModelPickerProps {
  options: readonly ModelPickerOption[];
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}

const props = withDefaults(defineProps<ModelPickerProps>(), {
  disabled: false,
  label: undefined,
  placeholder: undefined,
  variant: 'subtle',
  size: 'small',
});

const emit = defineEmits<{
  select: [change: ModelPickerChange];
}>();

const availableOptions = computed<readonly ModelPickerOption[]>(() =>
  props.options.filter((option) => option.options.length > 0),
);

const isSingleReadOnly = computed(
  () =>
    availableOptions.value.length === 1 &&
    availableOptions.value[0]!.options.length === 1,
);

const isDisabled = computed(() =>
  Boolean(
    props.disabled ||
    availableOptions.value.length === 0 ||
    isSingleReadOnly.value,
  ),
);

function currentChoiceLabel(option: ModelPickerOption): string {
  const match = option.options.find(
    (choice) => choice.value === option.currentValue,
  );
  if (match) return match.label;
  if (option.currentValue) return option.currentValue;
  return option.options.length === 1 ? option.options[0]!.label : '';
}

const fallbackText = computed(
  () => props.placeholder?.trim() || 'Select model',
);

const triggerText = computed(() => {
  const options = availableOptions.value;
  if (!options.length) return fallbackText.value;
  const model = options.find((option) => option.category === 'model');
  const effort = options.find((option) => option.category === 'effort');
  const contextWindow = options.find(
    (option) => option.category === 'context_window',
  );
  if (model) {
    const modelLabel = currentChoiceLabel(model);
    if (!modelLabel) return fallbackText.value;
    const parts = [modelLabel];
    const seen = new Set([modelLabel.toLowerCase()]);
    for (const extra of [effort, contextWindow]) {
      const label = extra ? currentChoiceLabel(extra) : '';
      if (label && !seen.has(label.toLowerCase())) {
        parts.push(label);
        seen.add(label.toLowerCase());
      }
    }
    return parts.join(' · ');
  }
  return currentChoiceLabel(options[0]!) || fallbackText.value;
});

const menuLabel = computed(
  () => props.label?.trim() || 'Model and session options',
);

const accessibleLabel = computed(() =>
  triggerText.value
    ? `${menuLabel.value}: ${triggerText.value}`
    : menuLabel.value,
);

function choiceItemId(optionId: string, value: string): string {
  return `${encodeURIComponent(optionId)}:${encodeURIComponent(value)}`;
}

const menuData = computed(() => {
  const options = availableOptions.value;
  const lookup = new Map<string, ModelPickerChange>();
  if (options.length === 1) {
    const option = options[0]!;
    const readOnly = option.options.length === 1;
    const items: MenuItem[] = option.options.map((choice) => {
      const itemId = choiceItemId(option.id, choice.value);
      if (!readOnly) {
        lookup.set(itemId, { optionId: option.id, value: choice.value });
      }
      return {
        id: itemId,
        label: choice.label,
        description: choice.description,
        checked: choice.value === option.currentValue,
        disabled: readOnly || undefined,
      };
    });
    return { items, lookup };
  }
  const items: MenuItem[] = options.map((option) => {
    const readOnly = option.options.length === 1;
    if (readOnly) {
      return {
        id: option.id,
        label: option.label,
        value: currentChoiceLabel(option) || undefined,
        disabled: true,
      };
    }
    return {
      id: option.id,
      label: option.label,
      value: currentChoiceLabel(option) || undefined,
      children: option.options.map((choice) => {
        const itemId = choiceItemId(option.id, choice.value);
        lookup.set(itemId, { optionId: option.id, value: choice.value });
        return {
          id: itemId,
          label: choice.label,
          description: choice.description,
          checked: choice.value === option.currentValue,
        };
      }),
    };
  });
  return { items, lookup };
});

function onSelect(item: MenuItem) {
  if (isDisabled.value) return;
  const change = menuData.value.lookup.get(item.id);
  if (change) emit('select', change);
}
</script>

<template>
  <Menu
    class="wui-model-picker"
    :label="accessibleLabel"
    :items="menuData.items"
    :disabled="isDisabled"
    @select="onSelect"
  >
    <template #trigger="{ triggerProps }">
      <Button
        :variant="variant"
        :size="size"
        :aria-label="accessibleLabel"
        v-bind="triggerProps"
      >
        <span class="wui-model-picker__label">{{ triggerText }}</span>
        <ChevronDown class="wui-model-picker__chevron" aria-hidden="true" />
      </Button>
    </template>
  </Menu>
</template>

<style>
.wui-model-picker {
  min-inline-size: 0;
}

.wui-model-picker__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wui-model-picker__chevron {
  flex: none;
  inline-size: 0.875rem;
  block-size: 0.875rem;
}
</style>
