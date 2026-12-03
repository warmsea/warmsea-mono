import { flushPromises, mount } from '@vue/test-utils';
import { h, nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import Textarea from './Textarea.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));
describe('Textarea', () => {
  it('opts into embedded appearance without leaking the prop to the native field', async () => {
    const wrapper = mount(Textarea, {
      props: { modelValue: 'Draft' },
      attrs: { 'aria-label': 'Message', 'aria-describedby': 'hint' },
    });
    wrappers.push(wrapper);
    expect(wrapper.classes()).not.toContain('wui-textarea--embedded');
    await wrapper.setProps({ appearance: 'embedded', errorText: 'Required' });
    expect(wrapper.classes()).toContain('wui-textarea--embedded');
    const control = wrapper.get('textarea');
    expect(control.attributes('appearance')).toBeUndefined();
    expect(control.attributes('aria-label')).toBe('Message');
    expect(control.attributes('aria-invalid')).toBe('true');
    expect(control.attributes('aria-describedby')).toContain('hint');
    expect(wrapper.get('.wui-textarea__description').text()).toBe('Required');
    await wrapper.setProps({ errorText: undefined, invalid: true });
    expect(wrapper.classes()).toContain('wui-textarea--embedded');
    expect(control.attributes('aria-invalid')).toBe('true');
    await control.setValue('Edited');
    expect(wrapper.emitted('update:modelValue')).toEqual([['Edited']]);
    await wrapper.setProps({ disabled: true });
    control.element.value = 'Ignored';
    control.element.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1);
    expect(control.element.value).toBe('Draft');
  });
  it('is controlled, preserves composition, and emits the final string once', async () => {
    const wrapper = mount(Textarea, { props: { modelValue: 'Old' } });
    wrappers.push(wrapper);
    const control = wrapper.get('textarea');
    await control.trigger('compositionstart');
    control.element.value = 'Draft';
    await control.trigger('input', { isComposing: true });
    await wrapper.setProps({ helpText: 'Changed' });
    expect(control.element.value).toBe('Draft');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await control.trigger('compositionend');
    expect(wrapper.emitted('update:modelValue')).toEqual([['Draft']]);
    control.element.value = 'Draft';
    await control.trigger('input');
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1);
    expect(control.element.value).toBe('Old');
    await wrapper.setProps({ modelValue: 'Accepted' });
    expect(control.element.value).toBe('Accepted');
  });
  it('links descriptions, preserves form attributes, and keeps wrapper styling separate', () => {
    const wrapper = mount(Textarea, {
      props: {
        modelValue: '',
        label: 'Notes',
        helpText: 'Help',
        errorText: 'Required',
      },
      attrs: {
        class: 'local',
        name: 'notes',
        form: 'editor',
        required: true,
        maxlength: 30,
        'aria-describedby': 'external external',
        role: 'switch',
        value: 'Ignored',
      },
    });
    wrappers.push(wrapper);
    const control = wrapper.get('textarea');
    expect(wrapper.classes()).toContain('local');
    expect(control.classes()).not.toContain('local');
    expect(control.attributes()).toMatchObject({
      name: 'notes',
      form: 'editor',
      required: '',
      maxlength: '30',
      'aria-invalid': 'true',
    });
    expect(control.attributes('role')).toBeUndefined();
    expect(control.element.value).toBe('');
    expect(wrapper.get('label').attributes('for')).toBe(
      control.attributes('id'),
    );
    expect(control.attributes('aria-describedby')).toBe(
      `external ${control.attributes('id')}-description`,
    );
    expect(wrapper.get('.wui-textarea__description').text()).toBe('Required');
  });
  it.each(['disabled', 'readonly', 'fieldset'] as const)(
    'rejects synthetic edits when %s',
    async (state) => {
      const wrapper = mount(
        () =>
          h('fieldset', { disabled: state === 'fieldset' }, [
            h(Textarea, {
              modelValue: 'Stored',
              disabled: state === 'disabled',
              readonly: state === 'readonly',
            }),
          ]),
        { attachTo: document.body },
      );
      wrappers.push(wrapper);
      const control = wrapper.get('textarea');
      control.element.value = 'Ignored';
      control.element.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect(
        wrapper.findComponent(Textarea).emitted('update:modelValue'),
      ).toBeUndefined();
      expect(control.element.value).toBe('Stored');
    },
  );
  it('suppresses outer focus box on pointer focus while keeping keyboard focus', async () => {
    const wrapper = mount(Textarea, {
      attachTo: document.body,
      props: { modelValue: '', label: 'Notes' },
    });
    wrappers.push(wrapper);
    const control = wrapper.get('textarea');
    const label = wrapper.get('label');

    // Pointer focus on control
    await control.trigger('pointerdown');
    control.element.focus();
    await nextTick();
    expect(control.classes()).toContain('wui-textarea__native--pointer-focus');

    // Typing while pointer-focused keeps outer focus box suppressed
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    await nextTick();
    expect(control.classes()).toContain('wui-textarea__native--pointer-focus');

    // Blur clears pointer-focus modifier
    control.element.blur();
    await nextTick();
    expect(control.classes()).not.toContain(
      'wui-textarea__native--pointer-focus',
    );

    // Keyboard focus does not set pointer-focus modifier
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    control.element.focus();
    await nextTick();
    expect(control.classes()).not.toContain(
      'wui-textarea__native--pointer-focus',
    );

    // Clicking an already keyboard-focused control suppresses the outer focus box
    await control.trigger('pointerdown');
    await nextTick();
    expect(control.classes()).toContain('wui-textarea__native--pointer-focus');

    // Pointer click on label focuses with pointer-focus modifier
    control.element.blur();
    await nextTick();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    label.element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    control.element.focus();
    await nextTick();
    expect(control.classes()).toContain('wui-textarea__native--pointer-focus');
  });

  it('applies errorRole only when errorText is present and exposes the native element', async () => {
    const wrapper = mount(Textarea, {
      props: {
        modelValue: '',
        helpText: 'Helpful hint',
        errorRole: 'alert',
      },
    });
    wrappers.push(wrapper);
    const control = wrapper.get('textarea');
    expect(wrapper.vm.element).toBe(control.element);
    expect(
      wrapper.get('.wui-textarea__description').attributes('role'),
    ).toBeUndefined();

    await wrapper.setProps({ errorText: 'Required' });
    const description = wrapper.get('.wui-textarea__description');
    expect(description.attributes('role')).toBe('alert');
    expect(description.text()).toBe('Required');
  });

  it('auto-resizes when enabled, preserves height on rejected edits, and resets height when disabled', async () => {
    const wrapper = mount(Textarea, {
      props: { modelValue: '', autoResize: true },
    });
    wrappers.push(wrapper);
    expect(wrapper.classes()).toContain('wui-textarea--auto-resize');
    const control = wrapper.get('textarea');
    Object.defineProperty(control.element, 'scrollHeight', {
      configurable: true,
      get: () => (control.element.value.length > 20 ? 120 : 40),
    });

    await wrapper.setProps({ modelValue: 'A'.repeat(30) });
    await flushPromises();
    expect(control.element.style.height).toBe('120px');

    // Rejected edit restores both value and measured height
    await control.setValue('');
    await flushPromises();
    expect(control.element.value).toBe('A'.repeat(30));
    expect(control.element.style.height).toBe('120px');

    // Disabling autoResize clears inline height
    await wrapper.setProps({ autoResize: false });
    expect(wrapper.classes()).not.toContain('wui-textarea--auto-resize');
    expect(control.element.style.height).toBe('');
  });
});
