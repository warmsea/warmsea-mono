<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown } from '@lucide/vue';
import { Button, Menu, type ButtonProps, type MenuItem } from '@warmsea/ui-vue';

export interface ModePickerOption {
  value: string;
  label: string;
  description?: string;
}

export interface ModePickerProps {
  modelValue: string;
  options: readonly ModePickerOption[];
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}

const props = withDefaults(defineProps<ModePickerProps>(), {
  disabled: false,
  label: undefined,
  placeholder: undefined,
  variant: 'subtle',
  size: 'small',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
  select: [value: string];
}>();

defineSlots<{
  icon(props: { value: string; option: ModePickerOption | undefined }): unknown;
}>();

const isDisabled = computed(() =>
  Boolean(props.disabled || props.options.length === 0),
);

const currentOption = computed(() =>
  props.options.find((option) => option.value === props.modelValue),
);

const fallbackText = computed(() => props.placeholder?.trim() || 'Select mode');

const triggerText = computed(
  () => currentOption.value?.label || props.modelValue || fallbackText.value,
);

const menuLabel = computed(() => props.label?.trim() || 'Mode');

const accessibleLabel = computed(() =>
  triggerText.value
    ? `${menuLabel.value}: ${triggerText.value}`
    : menuLabel.value,
);

const menuItems = computed<MenuItem[]>(() =>
  props.options.map((option) => ({
    id: option.value,
    label: option.label,
    description: option.description,
    checked: option.value === props.modelValue,
  })),
);

function onSelect(item: MenuItem) {
  if (isDisabled.value) return;
  emit('update:modelValue', item.id);
  emit('select', item.id);
}
</script>

<template>
  <Menu
    class="wui-mode-picker"
    :label="accessibleLabel"
    :items="menuItems"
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
        <slot name="icon" :value="modelValue" :option="currentOption" />
        <span class="wui-mode-picker__label">{{ triggerText }}</span>
        <ChevronDown class="wui-mode-picker__chevron" aria-hidden="true" />
      </Button>
    </template>
  </Menu>
</template>

<style>
.wui-mode-picker {
  min-inline-size: 0;
}

.wui-mode-picker__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wui-mode-picker__chevron {
  flex: none;
  inline-size: 0.875rem;
  block-size: 0.875rem;
}
</style>
