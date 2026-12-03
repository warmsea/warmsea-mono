<script setup lang="ts">
export interface IconButtonProps {
  label: string;
  variant?: 'primary' | 'default' | 'outlined' | 'subtle';
  size?: 'medium' | 'small';
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
}

withDefaults(defineProps<IconButtonProps>(), {
  variant: 'subtle',
  size: 'medium',
  disabled: false,
  type: 'button',
});
</script>

<template>
  <button
    class="wui-icon-button"
    :class="[
      `wui-icon-button--${variant}`,
      { 'wui-icon-button--small': size === 'small' },
    ]"
    :aria-label="label"
    :disabled="disabled"
    :type="type"
  >
    <span class="wui-icon-button__icon" aria-hidden="true">
      <slot />
    </span>
  </button>
</template>

<style>
.wui-icon-button {
  box-sizing: border-box;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  inline-size: 2rem;
  block-size: 2rem;
  margin: 0;
  padding: 0;
  border: var(--wui-border-width) solid transparent;
  border-radius: 9999px;
  font-family: var(--wui-font-family);
  line-height: 1;
  cursor: pointer;
}

.wui-icon-button--small {
  inline-size: 1.5rem;
  block-size: 1.5rem;
}

.wui-icon-button__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  inline-size: 1rem;
  block-size: 1rem;
}

.wui-icon-button--small .wui-icon-button__icon {
  inline-size: 0.875rem;
  block-size: 0.875rem;
}

.wui-icon-button__icon > * {
  inline-size: 100%;
  block-size: 100%;
}

.wui-icon-button--primary {
  color: var(--wui-color-on-primary);
  background-color: var(--wui-color-primary);
}

.wui-icon-button--primary:hover:enabled {
  background-color: var(--wui-color-primary-hover);
}

.wui-icon-button--primary:active:enabled {
  background-color: var(--wui-color-primary-active);
}

.wui-icon-button--default {
  color: var(--wui-color-text);
  background-color: var(--wui-color-primary-container);
}

.wui-icon-button--default:hover:enabled {
  background-color: var(--wui-color-primary-container-hover);
}

.wui-icon-button--default:active:enabled {
  background-color: var(--wui-color-primary-container-active);
}

.wui-icon-button--outlined {
  color: var(--wui-color-text);
  background-color: var(--wui-color-surface);
  border-color: var(--wui-color-border);
}

.wui-icon-button--outlined:hover:enabled {
  background-color: var(--wui-color-surface-subtle);
}

.wui-icon-button--outlined:active:enabled {
  background-color: var(--wui-color-surface-subtle-active);
}

.wui-icon-button--subtle {
  color: var(--wui-color-text);
  background-color: transparent;
}

.wui-icon-button--subtle:hover:enabled {
  background-color: var(--wui-color-subtle-hover);
}

.wui-icon-button--subtle:active:enabled {
  background-color: var(--wui-color-subtle-active);
}

.wui-icon-button:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: var(--wui-focus-offset);
}

.wui-icon-button:disabled {
  color: var(--wui-color-disabled-text);
  background-color: var(--wui-color-disabled-surface);
  border-color: transparent;
  cursor: not-allowed;
}

@media (forced-colors: active) {
  .wui-icon-button {
    border-color: ButtonText;
  }

  .wui-icon-button:disabled {
    color: GrayText;
    border-color: GrayText;
  }
}
</style>
