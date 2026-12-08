import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as library from '../../index';
import ModelPicker, {
  type ModelPickerOption,
  type ModelPickerProps,
} from './ModelPicker.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  vi.restoreAllMocks();
});

const modelOption: ModelPickerOption = {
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
};

const effortOption: ModelPickerOption = {
  id: 'effort',
  category: 'effort',
  label: 'Effort',
  currentValue: 'medium',
  options: [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
  ],
};

const contextOption: ModelPickerOption = {
  id: 'context_window',
  category: 'context_window',
  label: 'Context window',
  currentValue: '200k',
  options: [
    { value: '128k', label: '128K' },
    { value: '200k', label: '200K' },
  ],
};

function render(props: ModelPickerProps, attrs: Record<string, unknown> = {}) {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
    1100,
  );
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(
    900,
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 120, 24),
  );
  const wrapper = mount(ModelPicker, {
    props,
    attrs,
    attachTo: document.body,
  });
  wrappers.push(wrapper);
  return wrapper;
}

function getTrigger(wrapper: ReturnType<typeof mount>) {
  return wrapper.get('.wui-model-picker > button');
}

describe('ModelPicker', () => {
  it('is exported from the package entry and defaults to subtle small button trigger', () => {
    expect(library).toHaveProperty('ModelPicker', ModelPicker);
    const wrapper = render({
      options: [modelOption, effortOption, contextOption],
    });
    const trigger = getTrigger(wrapper);
    expect(trigger.classes()).toContain('wui-button--subtle');
    expect(trigger.classes()).toContain('wui-button--small');
    expect(trigger.text()).toBe('Gemini 4 Neon · Medium · 200K');
    expect(trigger.attributes('aria-label')).toBe(
      'Model and session options: Gemini 4 Neon · Medium · 200K',
    );
  });

  it('supports custom variant, size, label, placeholder, and future option categories', async () => {
    const customCategoryOption: ModelPickerOption = {
      id: 'verbosity',
      category: 'verbosity',
      label: 'Verbosity',
      currentValue: 'concise',
      options: [
        { value: 'concise', label: 'Concise' },
        { value: 'detailed', label: 'Detailed' },
      ],
    };
    const wrapper = render({
      options: [customCategoryOption],
      variant: 'outlined',
      size: 'medium',
      label: 'Default response style',
    });
    const trigger = getTrigger(wrapper);
    expect(trigger.classes()).toContain('wui-button--outlined');
    expect(trigger.classes()).not.toContain('wui-button--small');
    expect(trigger.text()).toBe('Concise');
    expect(trigger.attributes('aria-label')).toBe(
      'Default response style: Concise',
    );

    await trigger.trigger('click');
    await nextTick();
    const choices = wrapper.findAll('[role="menuitemradio"]');
    expect(choices).toHaveLength(2);
    await choices[1]!.trigger('click');
    await nextTick();
    expect(wrapper.emitted('select')).toEqual([
      [{ optionId: 'verbosity', value: 'detailed' }],
    ]);
  });

  it('renders disabled placeholder trigger when options are empty or unpopulated', async () => {
    const empty = render({
      options: [],
      placeholder: 'No models configured',
      label: 'Default model',
    });
    const trigger = getTrigger(empty);
    expect(trigger.attributes('disabled')).toBeDefined();
    expect(trigger.text()).toBe('No models configured');
    expect(trigger.attributes('aria-label')).toBe(
      'Default model: No models configured',
    );
    await trigger.trigger('click');
    await nextTick();
    expect(trigger.attributes('aria-expanded')).toBe('false');

    const unpopulated = render({
      options: [{ ...modelOption, options: [] }],
    });
    expect(getTrigger(unpopulated).attributes('disabled')).toBeDefined();
    expect(getTrigger(unpopulated).text()).toBe('Select model');
  });

  it('falls back to placeholder when currentValue is empty and to raw value when unmatched', () => {
    const unset = render({
      options: [{ ...modelOption, currentValue: '' }],
      placeholder: 'Choose a model',
    });
    expect(getTrigger(unset).text()).toBe('Choose a model');
    expect(getTrigger(unset).attributes('disabled')).toBeUndefined();

    const unmatched = render({
      options: [{ ...modelOption, currentValue: 'custom-model-id' }],
    });
    expect(getTrigger(unmatched).text()).toBe('custom-model-id');
  });

  it('renders a flat root menu when only one option has choices and emits select', async () => {
    const wrapper = render({
      options: [modelOption, { ...effortOption, options: [] }],
    });
    const trigger = getTrigger(wrapper);
    await trigger.trigger('click');
    await nextTick();

    expect(wrapper.findAll('[role="menuitem"]')).toHaveLength(0);
    const choices = wrapper.findAll('[role="menuitemradio"]');
    expect(choices).toHaveLength(2);
    expect(choices[0]!.attributes('aria-checked')).toBe('true');
    expect(choices[0]!.text()).toContain('Balanced speed and reasoning');
    expect(choices[1]!.attributes('aria-checked')).toBe('false');

    await choices[1]!.trigger('click');
    await nextTick();

    expect(wrapper.emitted('select')).toEqual([
      [{ optionId: 'model', value: 'gpt-5.3-codex' }],
    ]);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger.element);
  });

  it('renders cascading submenus when multiple options are populated and emits select', async () => {
    const wrapper = render({
      options: [modelOption, effortOption, contextOption],
    });
    const trigger = getTrigger(wrapper);
    await trigger.trigger('click');
    await nextTick();

    const rows = wrapper.findAll('[role="menuitem"]');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.text()).toContain('Model');
    expect(rows[0]!.text()).toContain('Gemini 4 Neon');
    expect(rows[1]!.text()).toContain('Effort');
    expect(rows[1]!.text()).toContain('Medium');
    expect(rows[2]!.text()).toContain('Context window');
    expect(rows[2]!.text()).toContain('200K');

    await wrapper.get('[data-wui-menu-item-id="effort"]').trigger('click');
    await nextTick();

    const choices = wrapper.findAll('[role="menuitemradio"]');
    expect(choices).toHaveLength(3);
    expect(choices[1]!.attributes('aria-checked')).toBe('true');

    await choices[2]!.trigger('click');
    await nextTick();

    expect(wrapper.emitted('select')).toEqual([
      [{ optionId: 'effort', value: 'high' }],
    ]);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger.element);
  });

  it('respects disabled prop and forwards consumer classes onto the root Menu element', async () => {
    const wrapper = render(
      {
        options: [modelOption],
        disabled: true,
      },
      { class: 'custom-picker', 'data-testid': 'settings-model-picker' },
    );
    const root = wrapper.get('.wui-model-picker');
    expect(root.classes()).toContain('custom-picker');
    expect(root.attributes('data-testid')).toBe('settings-model-picker');

    const trigger = getTrigger(wrapper);
    expect(trigger.attributes('disabled')).toBeDefined();
    await trigger.trigger('click');
    await nextTick();
    expect(trigger.attributes('aria-expanded')).toBe('false');
  });

  it('renders single-choice options as read-only disabled rows without submenus in multi-option menus', async () => {
    const singleContextOption: ModelPickerOption = {
      id: 'context_window',
      category: 'context_window',
      label: 'Context window',
      currentValue: '200k',
      options: [{ value: '200k', label: '200K' }],
    };
    const wrapper = render({
      options: [modelOption, effortOption, singleContextOption],
    });
    const trigger = getTrigger(wrapper);
    expect(trigger.attributes('disabled')).toBeUndefined();

    await trigger.trigger('click');
    await nextTick();

    const rows = wrapper.findAll('[role="menuitem"]');
    expect(rows).toHaveLength(3);

    const contextRow = wrapper.get('[data-wui-menu-item-id="context_window"]');
    expect(contextRow.text()).toContain('Context window');
    expect(contextRow.text()).toContain('200K');
    expect(contextRow.attributes('disabled')).toBeDefined();
    expect(contextRow.attributes('aria-haspopup')).toBeUndefined();
    expect(contextRow.find('.wui-menu__chevron').exists()).toBe(false);

    await contextRow.trigger('click');
    await nextTick();
    expect(wrapper.findAll('[role="menuitemradio"]')).toHaveLength(0);
    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('displays the only choice label on a single-choice row even when currentValue is empty', async () => {
    const unsetSingleContext: ModelPickerOption = {
      id: 'context_window',
      category: 'context_window',
      label: 'Context window',
      currentValue: '',
      options: [{ value: '128k', label: '128K' }],
    };
    const wrapper = render({
      options: [modelOption, unsetSingleContext],
    });
    await getTrigger(wrapper).trigger('click');
    await nextTick();

    const contextRow = wrapper.get('[data-wui-menu-item-id="context_window"]');
    expect(contextRow.text()).toContain('128K');
    expect(contextRow.attributes('disabled')).toBeDefined();
  });

  it('avoids repeating identical model, effort, and context window labels in the trigger summary', () => {
    const wrapper = render({
      options: [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'auto',
          options: [
            { value: 'auto', label: 'Auto' },
            { value: 'gpt-5', label: 'GPT-5' },
          ],
        },
        {
          id: 'effort',
          category: 'effort',
          label: 'Effort',
          currentValue: 'auto',
          options: [{ value: 'auto', label: 'Auto' }],
        },
        {
          id: 'context_window',
          category: 'context_window',
          label: 'Context window',
          currentValue: 'auto',
          options: [{ value: 'auto', label: 'Auto' }],
        },
      ],
    });
    expect(getTrigger(wrapper).text()).toBe('Auto');
  });

  it('includes single-choice context window in the trigger summary alongside model', () => {
    const wrapper = render({
      options: [
        modelOption,
        {
          id: 'context_window',
          category: 'context_window',
          label: 'Context window',
          currentValue: '1m',
          options: [{ value: '1m', label: '1M' }],
        },
      ],
    });
    expect(getTrigger(wrapper).text()).toBe('Gemini 4 Neon · 1M');
  });

  it('disables the trigger as read-only when the sole category has only one choice', async () => {
    const singleContextOption: ModelPickerOption = {
      id: 'context_window',
      category: 'context_window',
      label: 'Context window',
      currentValue: '200k',
      options: [{ value: '200k', label: '200K' }],
    };
    const wrapper = render({
      options: [singleContextOption],
      label: 'Context window',
    });
    const trigger = getTrigger(wrapper);
    expect(trigger.text()).toBe('200K');
    expect(trigger.attributes('aria-label')).toBe('Context window: 200K');
    expect(trigger.attributes('disabled')).toBeDefined();

    await trigger.trigger('click');
    await nextTick();
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('keeps the trigger openable to inspect read-only rows when multiple categories each have one choice', async () => {
    const singleModel: ModelPickerOption = {
      id: 'model',
      category: 'model',
      label: 'Model',
      currentValue: 'gemini-4-neon',
      options: [{ value: 'gemini-4-neon', label: 'Gemini 4 Neon' }],
    };
    const singleContext: ModelPickerOption = {
      id: 'context_window',
      category: 'context_window',
      label: 'Context window',
      currentValue: '200k',
      options: [{ value: '200k', label: '200K' }],
    };
    const wrapper = render({
      options: [singleModel, singleContext],
    });
    const trigger = getTrigger(wrapper);
    expect(trigger.text()).toBe('Gemini 4 Neon · 200K');
    expect(trigger.attributes('disabled')).toBeUndefined();

    await trigger.trigger('click');
    await nextTick();

    const rows = wrapper.findAll('[role="menuitem"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.attributes('disabled')).toBeDefined();
    expect(rows[0]!.attributes('aria-haspopup')).toBeUndefined();
    expect(rows[1]!.attributes('disabled')).toBeDefined();
    expect(rows[1]!.text()).toContain('200K');
    expect(rows[1]!.attributes('aria-haspopup')).toBeUndefined();
  });
});
