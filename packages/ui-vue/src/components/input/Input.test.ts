import { mount } from '@vue/test-utils';
import { h, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Input, { type InputProps } from './Input.vue';

const wrappers: { unmount(): void }[] = [];
function render(props: Partial<InputProps> = {}, attrs = {}, slots = {}) {
  const wrapper = mount(Input, {
    attachTo: document.body,
    props: { modelValue: '', ...props },
    attrs,
    slots,
  });
  wrappers.push(wrapper);
  return wrapper;
}
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

describe('Input', () => {
  it('emits strings while restoring rejected updates and forwarding native events', async () => {
    const listener = vi.fn();
    const wrapper = render({ modelValue: 'Ocean' }, { onInput: listener });
    await wrapper.get('input').setValue('Coast');
    expect(wrapper.emitted('update:modelValue')).toEqual([['Coast']]);
    expect(listener).toHaveBeenCalledOnce();
    expect(wrapper.get('input').element.value).toBe('Ocean');
    await wrapper.setProps({ modelValue: 'Coast' });
    expect(wrapper.get('input').element.value).toBe('Coast');
    await wrapper.get('input').trigger('input');
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1);
  });

  it('defers composition updates and avoids a duplicate final input', async () => {
    const wrapper = render();
    const input = wrapper.get('input');
    await input.trigger('compositionstart');
    input.element.value = 'Coast';
    await input.trigger('input', { isComposing: true });
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await input.trigger('compositionend');
    expect(wrapper.emitted('update:modelValue')).toEqual([['Coast']]);
    input.element.value = 'Coast';
    await input.trigger('input');
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1);
    expect(input.element.value).toBe('');
  });

  it.each([
    { helpText: 'Updated guidance' },
    { errorText: 'Destination unavailable' },
    { modelValue: 'Reef' },
  ])('preserves composition through a prop update: %o', async (props) => {
    const wrapper = render({ modelValue: 'Ocean' });
    const input = wrapper.get('input');
    await input.trigger('compositionstart');
    input.element.value = 'Ocean draft';
    await input.trigger('input', { isComposing: true });

    await wrapper.setProps(props);
    expect(input.element.value).toBe('Ocean draft');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();

    await input.trigger('compositionend');
    expect(wrapper.emitted('update:modelValue')).toEqual([['Ocean draft']]);
    expect(input.element.value).toBe(props.modelValue ?? 'Ocean');
  });

  it('routes field attributes to input and scopes class/style on the wrapper', () => {
    const wrapper = render(
      { id: 'destination', name: 'destination', required: true },
      {
        form: 'trip',
        autocomplete: 'off',
        class: 'local',
        style: '--wui-color-error: purple',
        'aria-label': 'Destination',
        role: 'switch',
        value: 'Ignored',
        'aria-invalid': 'false',
      },
    );
    expect(wrapper.classes()).toContain('local');
    expect(wrapper.attributes('style')).toContain('--wui-color-error');
    expect(wrapper.get('input').attributes()).toMatchObject({
      id: 'destination',
      form: 'trip',
      name: 'destination',
      required: '',
      autocomplete: 'off',
      'aria-label': 'Destination',
    });
    expect(wrapper.get('input').attributes('role')).toBeUndefined();
    expect(wrapper.get('input').element.value).toBe('');
    expect(wrapper.attributes('form')).toBeUndefined();
  });

  it('links label and merged descriptions with error taking precedence over help', async () => {
    const wrapper = render(
      { label: 'Destination', helpText: 'Choose a coast' },
      { 'aria-describedby': 'external external' },
    );
    const id = wrapper.get('input').attributes('id');
    expect(wrapper.get('label').attributes('for')).toBe(id);
    expect(wrapper.get('input').attributes('aria-describedby')).toBe(
      `external ${id}-description`,
    );
    await wrapper.setProps({ errorText: 'Not available' });
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('true');
    expect(wrapper.get('.wui-input__description').text()).toBe('Not available');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    await wrapper.setProps({ errorText: '', invalid: true });
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('true');
    await wrapper.setProps({ invalid: false });
    expect(wrapper.get('input').attributes('aria-invalid')).toBeUndefined();
  });

  it.each(['disabled', 'readonly'] as const)(
    'rejects synthetic edits when %s',
    async (state) => {
      const wrapper = render({
        modelValue: 'Ocean',
        [state]: true,
        clearable: true,
      });
      const input = wrapper.get('input');
      input.element.value = 'Coast';
      input.element.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(input.element.value).toBe('Ocean');
      expect(wrapper.find('button').exists()).toBe(false);
    },
  );

  it('clears with a string update and restores input focus without native events', async () => {
    const listener = vi.fn();
    const wrapper = render(
      { modelValue: 'Ocean', clearable: true, clearLabel: 'Erase destination' },
      { onInput: listener },
    );
    const button = wrapper.get('button');
    expect(button.attributes('type')).toBe('button');
    expect(button.attributes('aria-label')).toBe('Erase destination');
    await button.trigger('click');
    expect(wrapper.emitted('update:modelValue')).toEqual([['']]);
    expect(document.activeElement).toBe(wrapper.get('input').element);
    expect(listener).not.toHaveBeenCalled();
    await wrapper.setProps({ modelValue: '' });
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('keeps passwords masked with only a clear button and ignores removed slots', () => {
    const wrapper = render(
      { type: 'password', modelValue: 'Secret', clearable: true },
      {},
      {
        leading: () => h('span', 'Removed leading content'),
        trailing: () =>
          h('button', { type: 'button' }, 'Removed trailing content'),
      },
    );
    expect(wrapper.get('input').attributes('type')).toBe('password');
    expect(wrapper.findAll('button')).toHaveLength(1);
    expect(wrapper.get('button').attributes('aria-label')).toBe('Clear input');
    expect(wrapper.text()).not.toContain('Removed');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('defaults to medium size, toggles small size on wrapper and clear button, and never forwards native size', async () => {
    const wrapper = render({ modelValue: 'Ocean', clearable: true });
    expect(wrapper.classes()).not.toContain('wui-input--small');
    expect(wrapper.get('button').classes()).not.toContain('wui-button--small');
    expect(wrapper.get('input').attributes('size')).toBeUndefined();

    await wrapper.setProps({ size: 'small' });
    expect(wrapper.classes()).toContain('wui-input--small');
    expect(wrapper.get('button').classes()).toContain('wui-button--small');
    expect(wrapper.get('input').attributes('size')).toBeUndefined();

    await wrapper.setProps({ size: 'medium' });
    expect(wrapper.classes()).not.toContain('wui-input--small');
    expect(wrapper.get('button').classes()).not.toContain('wui-button--small');
  });

  it('suppresses outer focus box on pointer focus while keeping keyboard focus', async () => {
    const wrapper = render({ modelValue: 'Ocean', label: 'Destination' });
    const control = wrapper.get('.wui-input__control');
    const input = wrapper.get('input');
    const label = wrapper.get('label');

    // Pointer focus on input
    await input.trigger('pointerdown');
    input.element.focus();
    await nextTick();
    expect(control.classes()).toContain('wui-input__control--pointer-focus');

    // Typing while pointer-focused keeps outer focus box suppressed
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    await nextTick();
    expect(control.classes()).toContain('wui-input__control--pointer-focus');

    // Blur clears pointer-focus modifier
    input.element.blur();
    await nextTick();
    expect(control.classes()).not.toContain(
      'wui-input__control--pointer-focus',
    );

    // Keyboard focus keeps outer focus ring
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    input.element.focus();
    await nextTick();
    expect(control.classes()).not.toContain(
      'wui-input__control--pointer-focus',
    );

    // Clicking an already keyboard-focused input suppresses outer focus box
    await input.trigger('pointerdown');
    await nextTick();
    expect(control.classes()).toContain('wui-input__control--pointer-focus');

    // Pointer click on label focuses with pointer-focus modifier
    input.element.blur();
    await nextTick();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    label.element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    input.element.focus();
    await nextTick();
    expect(control.classes()).toContain('wui-input__control--pointer-focus');
  });

  it('exposes focus() and the underlying native input element', () => {
    const wrapper = render({ modelValue: 'Ocean', label: 'Destination' });
    const input = wrapper.get('input');
    expect(wrapper.vm.element).toBe(input.element);
    wrapper.vm.focus();
    expect(document.activeElement).toBe(input.element);
  });
});
