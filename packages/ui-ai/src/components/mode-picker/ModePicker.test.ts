import { mount } from '@vue/test-utils';
import { h, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as library from '../../index';
import ModePicker, {
  type ModePickerOption,
  type ModePickerProps,
} from './ModePicker.vue';

const wrappers: { unmount(): void }[] = [];

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  vi.restoreAllMocks();
});

const defaultOptions: ModePickerOption[] = [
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

function render(
  props: ModePickerProps,
  slots: Record<string, (props: Record<string, unknown>) => unknown> = {},
) {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
    1100,
  );
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(
    900,
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 120, 24),
  );
  const wrapper = mount(ModePicker, {
    props,
    slots,
    attachTo: document.body,
  });
  wrappers.push(wrapper);
  return wrapper;
}

function triggerOf(wrapper: ReturnType<typeof mount>) {
  return wrapper.get('.wui-mode-picker > button');
}

describe('ModePicker', () => {
  it('exports ModePicker and renders current mode label with accessible name', () => {
    expect(library).toHaveProperty('ModePicker', ModePicker);
    const wrapper = render({
      modelValue: 'plan',
      options: defaultOptions,
      label: 'Agent mode',
    });
    const trigger = triggerOf(wrapper);
    expect(trigger.classes()).toContain('wui-button--subtle');
    expect(trigger.classes()).toContain('wui-button--small');
    expect(trigger.text()).toBe('Plan');
    expect(trigger.attributes('aria-label')).toBe('Agent mode: Plan');
  });

  it('opens radio menu, emits update:modelValue and select, closes popover, and restores focus', async () => {
    const wrapper = render({
      modelValue: 'interactive',
      options: defaultOptions,
    });
    const trigger = triggerOf(wrapper);
    await trigger.trigger('click');
    await nextTick();

    const choices = wrapper.findAll('[role="menuitemradio"]');
    expect(choices).toHaveLength(3);
    expect(choices[0]!.attributes('aria-checked')).toBe('true');
    expect(choices[1]!.attributes('aria-checked')).toBe('false');
    expect(choices[1]!.text()).toContain('Plan');
    expect(choices[1]!.text()).toContain('Outline steps before changing files');

    await choices[2]!.trigger('click');
    await nextTick();

    expect(wrapper.emitted('update:modelValue')).toEqual([['autopilot']]);
    expect(wrapper.emitted('select')).toEqual([['autopilot']]);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger.element);
  });

  it('renders placeholder when unset and disables trigger when empty or disabled', async () => {
    const unset = render({
      modelValue: '',
      options: defaultOptions,
      placeholder: 'Choose mode',
    });
    expect(triggerOf(unset).text()).toBe('Choose mode');
    expect(triggerOf(unset).attributes('disabled')).toBeUndefined();

    const empty = render({
      modelValue: '',
      options: [],
      placeholder: 'No modes',
    });
    expect(triggerOf(empty).text()).toBe('No modes');
    expect(triggerOf(empty).attributes('disabled')).toBeDefined();

    const disabled = render({
      modelValue: 'interactive',
      options: defaultOptions,
      disabled: true,
    });
    expect(triggerOf(disabled).attributes('disabled')).toBeDefined();
    await triggerOf(disabled).trigger('click');
    await nextTick();
    expect(triggerOf(disabled).attributes('aria-expanded')).toBe('false');
  });

  it('supports variant, size, and optional icon slot', () => {
    const wrapper = render(
      {
        modelValue: 'autopilot',
        options: defaultOptions,
        variant: 'outlined',
        size: 'medium',
      },
      {
        icon: (slotProps) =>
          h('span', { class: 'custom-icon' }, String(slotProps.value)),
      },
    );
    const trigger = triggerOf(wrapper);
    expect(trigger.classes()).toContain('wui-button--outlined');
    expect(trigger.classes()).not.toContain('wui-button--small');
    expect(trigger.get('.custom-icon').text()).toBe('autopilot');
  });
});
