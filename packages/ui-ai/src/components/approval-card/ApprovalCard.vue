<script setup lang="ts">
import { computed, useSlots } from 'vue';
import { Button } from '@warmsea/ui-vue';
import { hasRenderableSlotContent } from '../../utils/slots';

export type ApprovalChoice =
  | string
  | {
      value: string;
      label: string;
      variant?: 'primary' | 'secondary' | 'subtle';
    };

export interface ApprovalCardProps {
  title?: string;
  action: string;
  choices: readonly ApprovalChoice[];
  status?: 'pending' | 'approved' | 'rejected';
  decidedChoice?: string;
  disabled?: boolean;
}

const props = withDefaults(defineProps<ApprovalCardProps>(), {
  title: 'Approval required',
  status: 'pending',
  decidedChoice: undefined,
  disabled: false,
});

const emit = defineEmits<{
  decide: [choice: string];
}>();

defineSlots<{
  default?(): unknown;
  details?(): unknown;
}>();

const slots = useSlots();

const hasDetails = computed(
  () =>
    hasRenderableSlotContent(slots.default) ||
    hasRenderableSlotContent(slots.details),
);

type ButtonVariant = 'primary' | 'outlined' | 'subtle';

function mapVariant(
  variant: 'primary' | 'secondary' | 'subtle' | undefined,
  index: number,
): ButtonVariant {
  if (variant === 'primary') return 'primary';
  if (variant === 'secondary') return 'outlined';
  if (variant === 'subtle') return 'subtle';
  return index === 0 ? 'primary' : 'outlined';
}

const normalizedChoices = computed(() =>
  props.choices.map((choice, index) => {
    if (typeof choice === 'string') {
      return {
        value: choice,
        label: choice,
        buttonVariant: mapVariant(undefined, index),
      };
    }
    return {
      value: choice.value,
      label: choice.label,
      buttonVariant: mapVariant(choice.variant, index),
    };
  }),
);

const statusLabel = computed(() => {
  if (props.status === 'approved') return 'Approved';
  if (props.status === 'rejected') return 'Rejected';
  return undefined;
});

const resolvedChoiceLabel = computed(() => {
  if (props.status === 'pending' || !props.decidedChoice) return undefined;
  const match = normalizedChoices.value.find(
    (choice) => choice.value === props.decidedChoice,
  );
  return match?.label ?? props.decidedChoice;
});

function handleDecide(choiceValue: string) {
  if (props.disabled || props.status !== 'pending') return;
  emit('decide', choiceValue);
}
</script>

<template>
  <section
    class="wui-approval-card"
    :class="[
      `wui-approval-card--${status}`,
      { 'wui-approval-card--disabled': disabled },
    ]"
    :aria-label="title"
    :data-status="status"
  >
    <header class="wui-approval-card__header">
      <span class="wui-approval-card__title">{{ title }}</span>
      <span
        v-if="statusLabel"
        class="wui-approval-card__badge"
        :class="`wui-approval-card__badge--${status}`"
      >
        {{ statusLabel }}
      </span>
    </header>

    <p class="wui-approval-card__action">{{ action }}</p>

    <div v-if="hasDetails" class="wui-approval-card__details">
      <slot />
      <slot name="details" />
    </div>

    <div
      v-if="status === 'pending' && normalizedChoices.length > 0"
      class="wui-approval-card__actions"
      role="group"
      aria-label="Approval actions"
    >
      <Button
        v-for="choice in normalizedChoices"
        :key="choice.value"
        size="small"
        :variant="choice.buttonVariant"
        :disabled="disabled"
        @click="handleDecide(choice.value)"
      >
        {{ choice.label }}
      </Button>
    </div>

    <p
      v-else-if="status !== 'pending' && resolvedChoiceLabel"
      class="wui-approval-card__resolution"
    >
      {{ resolvedChoiceLabel }}
    </p>
  </section>
</template>

<style>
.wui-approval-card {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-2);
  inline-size: 100%;
  min-inline-size: 0;
  padding-block: var(--wui-space-3);
  padding-inline: var(--wui-space-4);
  border: var(--wui-border-width) solid var(--wui-color-border);
  border-radius: var(--wui-radius-control);
  background-color: var(--wui-color-surface);
  color: var(--wui-color-text);
  font-family: var(--wui-font-family);
  font-size: var(--wui-font-size-control);
  font-weight: var(--wui-font-weight-regular);
  line-height: var(--wui-line-height-control);
}

.wui-approval-card--approved {
  background-color: var(--wui-color-surface-subtle);
}

.wui-approval-card--rejected {
  border-color: var(--wui-color-error);
}

.wui-approval-card__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--wui-space-2);
  min-inline-size: 0;
}

.wui-approval-card__title {
  font-weight: var(--wui-font-weight-semibold);
  color: var(--wui-color-text);
  overflow-wrap: anywhere;
}

.wui-approval-card__badge {
  display: inline-flex;
  align-items: center;
  padding-block: var(--wui-control-padding-block-small);
  padding-inline: var(--wui-space-2);
  border: var(--wui-border-width) solid transparent;
  border-radius: var(--wui-radius-control-small);
  font-size: var(--wui-font-size-control-small);
  font-weight: var(--wui-font-weight-semibold);
  line-height: var(--wui-line-height);
}

.wui-approval-card__badge--approved {
  color: var(--wui-color-focus);
  background-color: var(--wui-color-surface);
  border-color: var(--wui-color-border);
}

.wui-approval-card__badge--rejected {
  color: var(--wui-color-error);
  background-color: var(--wui-color-surface);
  border-color: var(--wui-color-error);
}

.wui-approval-card__action {
  margin: 0;
  color: var(--wui-color-text);
  overflow-wrap: anywhere;
}

.wui-approval-card__details {
  min-inline-size: 0;
  padding-block: var(--wui-space-2);
  padding-inline: var(--wui-space-3);
  border: var(--wui-border-width) solid var(--wui-color-border);
  border-radius: var(--wui-radius-control-small);
  background-color: var(--wui-color-surface-subtle);
  overflow-wrap: anywhere;
}

.wui-approval-card__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--wui-space-2);
  margin-block-start: var(--wui-space-1);
  min-inline-size: 0;
}

.wui-approval-card__resolution {
  margin: 0;
  font-size: var(--wui-font-size-control-small);
  color: var(--wui-color-text-muted);
  overflow-wrap: anywhere;
}

@media (forced-colors: active) {
  .wui-approval-card,
  .wui-approval-card__badge,
  .wui-approval-card__details {
    border-color: CanvasText;
    color: CanvasText;
  }
}
</style>
