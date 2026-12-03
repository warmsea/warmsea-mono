import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import IconButton from './IconButton.vue';

const sendIcon =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5m0 0-6 6m6-6 6 6" /></svg>';

describe('IconButton', () => {
  it('renders a native subtle button with aria-label, decorative icon wrapper, and safe type', () => {
    const wrapper = mount(IconButton, {
      props: { label: 'Send message' },
      slots: { default: sendIcon },
    });
    expect(wrapper.element.tagName).toBe('BUTTON');
    expect(wrapper.attributes('type')).toBe('button');
    expect(wrapper.attributes('aria-label')).toBe('Send message');
    expect(wrapper.classes()).toContain('wui-icon-button');
    expect(wrapper.classes()).toContain('wui-icon-button--subtle');
    expect(wrapper.classes()).not.toContain('wui-icon-button--small');

    const icon = wrapper.find('.wui-icon-button__icon');
    expect(icon.exists()).toBe(true);
    expect(icon.attributes('aria-hidden')).toBe('true');
    expect(icon.find('svg').exists()).toBe(true);
  });

  it.each(['primary', 'default', 'outlined', 'subtle'] as const)(
    'supports %s variant',
    (variant) => {
      const wrapper = mount(IconButton, {
        props: { label: 'Send message', variant },
      });
      expect(wrapper.classes()).toContain(`wui-icon-button--${variant}`);
    },
  );

  it('defaults to medium size and toggles small size class reactively', async () => {
    const wrapper = mount(IconButton, {
      props: { label: 'Send message' },
    });
    expect(wrapper.classes()).not.toContain('wui-icon-button--small');
    await wrapper.setProps({ size: 'small' });
    expect(wrapper.classes()).toContain('wui-icon-button--small');
    await wrapper.setProps({ size: 'medium' });
    expect(wrapper.classes()).not.toContain('wui-icon-button--small');
  });

  it.each(['button', 'submit', 'reset'] as const)(
    'preserves native %s type',
    (type) => {
      expect(
        mount(IconButton, {
          props: { label: 'Send message', type },
        }).attributes('type'),
      ).toBe(type);
    },
  );

  it('forwards attributes, classes, styles and listeners to the native root', async () => {
    const onClick = vi.fn();
    const wrapper = mount(IconButton, {
      props: { label: 'Send message' },
      attrs: {
        id: 'send-btn',
        name: 'action',
        value: 'send',
        'aria-describedby': 'help',
        'data-purpose': 'test',
        class: 'consumer',
        style: { color: 'red' },
        onClick,
      },
    });
    expect(wrapper.attributes()).toMatchObject({
      id: 'send-btn',
      name: 'action',
      value: 'send',
      'aria-label': 'Send message',
      'aria-describedby': 'help',
      'data-purpose': 'test',
    });
    expect(wrapper.classes()).toContain('consumer');
    expect(wrapper.element.style.color).toBe('red');
    await wrapper.trigger('click');
    expect(onClick).toHaveBeenCalledOnce();
    expect(onClick.mock.calls[0]?.[0]).toBeInstanceOf(MouseEvent);
  });

  it.each(['primary', 'default', 'outlined', 'subtle'] as const)(
    'uses native disabled behavior with %s and updates reactively',
    async (variant) => {
      const onClick = vi.fn();
      const wrapper = mount(IconButton, {
        props: { label: 'Send message', disabled: true, variant },
        attrs: { onClick },
      });
      expect(wrapper.element.disabled).toBe(true);
      wrapper.element.click();
      expect(onClick).not.toHaveBeenCalled();
      await wrapper.setProps({ disabled: false, variant: 'primary' });
      wrapper.element.click();
      expect(onClick).toHaveBeenCalledOnce();
      expect(wrapper.classes()).toContain('wui-icon-button--primary');
    },
  );
});
