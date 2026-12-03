import { h } from 'vue';
import { mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import * as library from '../../index';
import Button from '../button/Button.vue';
import IconButton from '../icon-button/IconButton.vue';
import Menu, { type MenuTriggerSlotProps } from './Menu.vue';
const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
});
function buttonTrigger(label = 'Conversation actions') {
  return ({ triggerProps }: MenuTriggerSlotProps) => [
    h(
      Button,
      { variant: 'subtle', 'aria-label': label, ...triggerProps },
      () => label,
    ),
  ];
}
function fixture() {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
    1100,
  );
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(
    900,
  );
  const wrapper = mount(Menu, {
    attachTo: document.body,
    props: {
      label: 'Conversation actions',
      items: [
        { id: 'rename', label: 'Rename' },
        { id: 'disabled', label: 'Unavailable', disabled: true },
        { id: 'archive', label: 'Archive' },
      ],
    },
    slots: {
      trigger: buttonTrigger(),
    },
  });
  wrappers.push(wrapper);
  vi.spyOn(
    wrapper.get('button').element,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(100, 100, 80, 32));
  vi.spyOn(
    wrapper.get('[role="menu"]').element,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(100, 136, 176, 100));
  return wrapper;
}
it('opens by keyboard, skips disabled items, emits selection and restores the invoker', async () => {
  expect(library).toHaveProperty('Menu', Menu);
  const wrapper = fixture();
  const trigger = wrapper.get('button');
  await trigger.trigger('keydown', { key: 'ArrowDown' });
  const targets = wrapper.findAll('[role="menuitem"]');
  expect(document.activeElement).toBe(targets[0].element);
  await targets[0].trigger('keydown', { key: 'ArrowDown' });
  expect(document.activeElement).toBe(targets[2].element);
  await targets[2].trigger('click');
  expect(wrapper.emitted('select')).toEqual([
    [{ id: 'archive', label: 'Archive' }],
  ]);
  expect(trigger.attributes('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger.element);
});
it('Escape closes without selection and outside activation does not steal focus', async () => {
  const wrapper = fixture();
  const trigger = wrapper.get('button');
  await trigger.trigger('click');
  await wrapper.get('[role="menu"]').trigger('keydown', { key: 'Escape' });
  expect(wrapper.emitted('select')).toBeUndefined();
  expect(document.activeElement).toBe(trigger.element);
  await trigger.trigger('click');
  const outside = document.createElement('button');
  document.body.append(outside);
  outside.focus();
  outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  await wrapper.vm.$nextTick();
  expect(trigger.attributes('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(outside);
  outside.remove();
});
it('retains a keyboard escape route for empty and dynamically disabled menus', async () => {
  const wrapper = fixture();
  const trigger = wrapper.get('button');
  await trigger.trigger('click');
  await wrapper.setProps({
    items: [{ id: 'rename', label: 'Rename', disabled: true }],
  });
  expect(document.activeElement).toBe(wrapper.get('[role="menu"]').element);
  await wrapper.get('[role="menuitem"]').trigger('click');
  expect(wrapper.emitted('select')).toBeUndefined();
  await wrapper.get('[role="menu"]').trigger('keydown', { key: 'Escape' });
  expect(document.activeElement).toBe(trigger.element);
  await wrapper.setProps({ items: [] });
  await trigger.trigger('keydown', { key: 'ArrowUp' });
  expect(document.activeElement).toBe(wrapper.get('[role="menu"]').element);
  await wrapper.setProps({ disabled: true });
  expect(trigger.attributes('aria-expanded')).toBe('false');
  await trigger.trigger('keydown', { key: 'ArrowDown' });
  expect(trigger.attributes('aria-expanded')).toBe('false');
});
it('moves focus after removal, supports navigation and closes on external focus', async () => {
  const wrapper = fixture();
  const trigger = wrapper.get('button');
  await trigger.trigger('keydown', { key: 'ArrowUp' });
  const targets = wrapper.findAll('[role="menuitem"]');
  expect(document.activeElement).toBe(targets[2].element);
  await targets[2].trigger('keydown', { key: 'ArrowDown' });
  expect(document.activeElement).toBe(targets[0].element);
  await targets[0].trigger('keydown', { key: 'End' });
  expect(document.activeElement).toBe(targets[2].element);
  await targets[2].trigger('keydown', { key: 'r' });
  expect(document.activeElement).toBe(targets[0].element);
  await wrapper.setProps({ items: [{ id: 'archive', label: 'Archive' }] });
  expect(document.activeElement).toBe(wrapper.get('[role="menuitem"]').element);
  const outside = document.createElement('button');
  document.body.append(outside);
  outside.focus();
  await wrapper.vm.$nextTick();
  expect(trigger.attributes('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(outside);
  outside.remove();
});
it('does not open from a disabled fieldset or finish opening after unmount', async () => {
  const fieldset = document.createElement('fieldset');
  fieldset.disabled = true;
  document.body.append(fieldset);
  const wrapper = mount(Menu, {
    attachTo: fieldset,
    props: { label: 'Actions', items: [] },
    slots: { trigger: buttonTrigger('Actions') },
  });
  await wrapper.get('button').trigger('keydown', { key: 'ArrowDown' });
  expect(wrapper.get('button').attributes('aria-expanded')).toBe('false');
  fieldset.disabled = false;
  const opening = wrapper.get('button').trigger('click');
  wrapper.unmount();
  await opening;
  fieldset.remove();
});

it('keeps an open first-legend menu enabled until its own disabled prop changes', async () => {
  const wrapper = fixture();
  const fieldset = document.createElement('fieldset');
  const legend = document.createElement('legend');
  document.body.append(fieldset);
  fieldset.append(legend);
  legend.append(wrapper.element);
  try {
    const trigger = wrapper.get('button');
    await trigger.trigger('keydown', { key: 'ArrowDown' });
    fieldset.disabled = true;
    window.dispatchEvent(new Event('resize'));
    await wrapper.vm.$nextTick();
    expect(trigger.element.matches(':disabled')).toBe(false);
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(
      wrapper.get('[role="menuitem"]').element,
    );
    await wrapper.get('[role="menu"]').trigger('keydown', { key: 'Escape' });
    expect(document.activeElement).toBe(trigger.element);
    await trigger.trigger('keydown', { key: 'ArrowDown' });
    await wrapper.setProps({ disabled: true });
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(trigger.element);
    expect(wrapper.emitted('select')).toBeUndefined();
  } finally {
    document.body.append(wrapper.element);
    fieldset.remove();
  }
});

it('coalesces geometry updates into single frames while open and ignores stale frames across reopen and unmount', async () => {
  const callbacks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callbacks.set(++id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((frame) => {
    callbacks.delete(frame);
  });
  const wrapper = fixture();
  const trigger = wrapper.get('button');
  const menu = wrapper.get<HTMLDivElement>('[role="menu"]');
  expect(callbacks.size).toBe(0);
  await trigger.trigger('click');
  // Opening does not start a perpetual rAF polling loop
  expect(callbacks.size).toBe(0);
  // Multiple scroll/resize events coalesce into a single rAF
  vi.spyOn(trigger.element, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 200, 80, 32),
  );
  window.dispatchEvent(new Event('scroll'));
  window.dispatchEvent(new Event('resize'));
  expect(callbacks.size).toBe(1);
  const first = callbacks.get(id)!;
  callbacks.delete(id);
  first(0);
  expect(menu.element.style.top).toBe('236px');
  expect(callbacks.size).toBe(0);
  // Queue a frame, then close before it runs -> cancelled & stale callback ignored on reopen
  window.dispatchEvent(new Event('resize'));
  expect(callbacks.size).toBe(1);
  const stale = callbacks.get(id)!;
  await menu.trigger('keydown', { key: 'Escape' });
  expect(callbacks.size).toBe(0);
  await trigger.trigger('click');
  expect(callbacks.size).toBe(0);
  stale(0);
  expect(callbacks.size).toBe(0);
  expect(trigger.attributes('aria-expanded')).toBe('true');
  const fieldset = document.createElement('fieldset');
  document.body.append(fieldset);
  fieldset.append(wrapper.element);
  try {
    fieldset.disabled = true;
    await wrapper.vm.$nextTick();
    expect(callbacks.size).toBe(1);
    const current = callbacks.get(id)!;
    callbacks.delete(id);
    current(0);
    await wrapper.vm.$nextTick();
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(menu.isVisible()).toBe(false);
    expect(document.activeElement).not.toBe(trigger.element);
    expect(callbacks.size).toBe(0);
    fieldset.disabled = false;
    await trigger.trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(
      wrapper.get('[role="menuitem"]').element,
    );
    window.dispatchEvent(new Event('resize'));
    expect(callbacks.size).toBe(1);
    const reopened = callbacks.get(id)!;
    wrappers.splice(wrappers.indexOf(wrapper), 1);
    wrapper.unmount();
    expect(callbacks.size).toBe(0);
    reopened(0);
    expect(callbacks.size).toBe(0);
  } finally {
    fieldset.remove();
  }
});

it('supports IconButton and native button triggers and exposes opened state', async () => {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
    1100,
  );
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(
    900,
  );
  const iconWrapper = mount(Menu, {
    attachTo: document.body,
    props: {
      label: 'More actions',
      items: [{ id: 'rename', label: 'Rename' }],
    },
    slots: {
      trigger: ({ triggerProps }: MenuTriggerSlotProps) => [
        h(IconButton, { label: 'More actions', ...triggerProps }, () => '⋯'),
      ],
    },
  });
  wrappers.push(iconWrapper);
  const iconBtn = iconWrapper.get('button');
  vi.spyOn(iconBtn.element, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 32, 32),
  );
  vi.spyOn(
    iconWrapper.get('[role="menu"]').element,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(100, 136, 176, 60));

  expect(iconBtn.classes()).toContain('wui-icon-button');
  expect(iconBtn.attributes('aria-haspopup')).toBe('menu');
  expect(iconBtn.attributes('aria-expanded')).toBe('false');
  await iconBtn.trigger('click');
  expect(iconBtn.attributes('aria-expanded')).toBe('true');
  await iconWrapper.get('[role="menuitem"]').trigger('click');
  expect(iconWrapper.emitted('select')).toEqual([
    [{ id: 'rename', label: 'Rename' }],
  ]);
  expect(document.activeElement).toBe(iconBtn.element);

  const nativeWrapper = mount(Menu, {
    attachTo: document.body,
    props: {
      label: 'Native actions',
      items: [{ id: 'archive', label: 'Archive' }],
    },
    slots: {
      trigger: ({ triggerProps, opened }: MenuTriggerSlotProps) => [
        h(
          'button',
          { type: 'button', 'data-opened': String(opened), ...triggerProps },
          'Custom',
        ),
      ],
    },
  });
  wrappers.push(nativeWrapper);
  const nativeBtn = nativeWrapper.get('button');
  vi.spyOn(nativeBtn.element, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 80, 32),
  );
  vi.spyOn(
    nativeWrapper.get('[role="menu"]').element,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(100, 136, 176, 60));

  expect(nativeBtn.attributes('data-opened')).toBe('false');
  await nativeBtn.trigger('keydown', { key: 'ArrowDown' });
  expect(nativeBtn.attributes('data-opened')).toBe('true');
  await nativeWrapper
    .get('[role="menu"]')
    .trigger('keydown', { key: 'Escape' });
  expect(nativeBtn.attributes('data-opened')).toBe('false');
  expect(document.activeElement).toBe(nativeBtn.element);

  const ariaDisabledWrapper = mount(Menu, {
    attachTo: document.body,
    props: {
      label: 'Disabled custom',
      items: [{ id: 'archive', label: 'Archive' }],
    },
    slots: {
      trigger: ({ triggerProps }: MenuTriggerSlotProps) => [
        h(
          'button',
          { type: 'button', 'aria-disabled': 'true', ...triggerProps },
          'Disabled',
        ),
      ],
    },
  });
  wrappers.push(ariaDisabledWrapper);
  await ariaDisabledWrapper.get('button').trigger('click');
  expect(ariaDisabledWrapper.get('button').attributes('aria-expanded')).toBe(
    'false',
  );
});

it('renders menuitemradio with aria-checked, reserves a check column per level, and renders descriptions', async () => {
  const flat = fixture();
  await flat.get('button').trigger('click');
  expect(flat.findAll('.wui-menu__check')).toHaveLength(0);

  const wrapper = mount(Menu, {
    attachTo: document.body,
    props: {
      label: 'Select model',
      items: [
        {
          id: 'sonnet',
          label: 'Sonnet',
          description: 'Balanced speed and reasoning',
          checked: true,
        },
        {
          id: 'opus',
          label: 'Opus',
          description: 'Deep reasoning',
          checked: false,
        },
        { id: 'more', label: 'More info' },
      ],
    },
    slots: { trigger: buttonTrigger('Select model') },
  });
  wrappers.push(wrapper);
  vi.spyOn(
    wrapper.get('button').element,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(100, 100, 80, 32));
  vi.spyOn(
    wrapper.get('[role="menu"]').element,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(100, 136, 220, 140));

  await wrapper.get('button').trigger('click');
  const radios = wrapper.findAll('[role="menuitemradio"]');
  expect(radios).toHaveLength(2);
  expect(radios[0].attributes('aria-checked')).toBe('true');
  expect(radios[1].attributes('aria-checked')).toBe('false');
  expect(radios[0].find('.wui-menu__check svg').exists()).toBe(true);
  expect(radios[1].find('.wui-menu__check svg').exists()).toBe(false);
  expect(radios[0].get('.wui-menu__description').text()).toBe(
    'Balanced speed and reasoning',
  );
  // Check column is reserved for non-checked siblings in the same menu.
  const plain = wrapper.get('[role="menuitem"]');
  expect(plain.attributes('aria-checked')).toBeUndefined();
  expect(plain.find('.wui-menu__check').exists()).toBe(true);
  expect(plain.find('.wui-menu__check svg').exists()).toBe(false);
});

it('supports submenu keyboard navigation (LTR and RTL), hover switching, leaf selection, and dynamic repair', async () => {
  const wrapper = mount(Menu, {
    attachTo: document.body,
    props: {
      label: 'Settings',
      items: [
        {
          id: 'model',
          label: 'Model',
          value: 'Sonnet',
          children: [
            { id: 'sonnet', label: 'Sonnet', checked: true },
            { id: 'opus', label: 'Opus', checked: false },
          ],
        },
        {
          id: 'effort',
          label: 'Effort',
          value: 'Medium',
          children: [{ id: 'high', label: 'High', checked: false }],
        },
        {
          id: 'locked',
          label: 'Locked',
          disabled: true,
          children: [{ id: 'hidden', label: 'Hidden' }],
        },
        { id: 'reset', label: 'Reset' },
      ],
    },
    slots: { trigger: buttonTrigger('Settings') },
  });
  wrappers.push(wrapper);
  vi.spyOn(
    wrapper.get('button').element,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(100, 100, 80, 32));
  vi.spyOn(
    wrapper.get('[role="menu"]').element,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(100, 136, 200, 140));

  const trigger = wrapper.get('button');
  await trigger.trigger('keydown', { key: 'ArrowDown' });
  const modelItem = wrapper.get<HTMLButtonElement>(
    '[data-wui-menu-item-id="model"]',
  );
  expect(modelItem.attributes('aria-haspopup')).toBe('menu');
  expect(modelItem.attributes('aria-expanded')).toBe('false');
  expect(modelItem.get('.wui-menu__value').text()).toBe('Sonnet');
  expect(document.activeElement).toBe(modelItem.element);

  // Open via ArrowRight in LTR
  await modelItem.trigger('keydown', { key: 'ArrowRight' });
  await wrapper.vm.$nextTick();
  expect(modelItem.attributes('aria-expanded')).toBe('true');
  const submenu = wrapper.findAll('[role="menu"]')[1];
  expect(submenu).toBeDefined();
  const sonnet = submenu.get('[data-wui-menu-item-id="sonnet"]');
  expect(document.activeElement).toBe(sonnet.element);

  // Close via ArrowLeft returns focus to parent without closing root
  await sonnet.trigger('keydown', { key: 'ArrowLeft' });
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(1);
  expect(document.activeElement).toBe(modelItem.element);
  expect(trigger.attributes('aria-expanded')).toBe('true');

  // Open via click and close via Escape returns focus to parent
  await modelItem.trigger('click');
  await wrapper.vm.$nextTick();
  const submenuAgain = wrapper.findAll('[role="menu"]')[1];
  expect(document.activeElement).toBe(
    submenuAgain.get('[data-wui-menu-item-id="sonnet"]').element,
  );
  await submenuAgain.trigger('keydown', { key: 'Escape' });
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(1);
  expect(document.activeElement).toBe(modelItem.element);
  expect(trigger.attributes('aria-expanded')).toBe('true');

  // Hover opens submenu, hovering another sibling switches/closes it, disabled parent does not open
  await modelItem.trigger('pointerenter', { pointerType: 'mouse' });
  await wrapper.vm.$nextTick();
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(2);
  await wrapper
    .get('[data-wui-menu-item-id="effort"]')
    .trigger('pointerenter', { pointerType: 'mouse' });
  await wrapper.vm.$nextTick();
  expect(
    wrapper.findAll('[role="menu"]')[1].get('[data-wui-menu-item-id="high"]'),
  ).toBeDefined();
  await wrapper
    .get('[data-wui-menu-item-id="reset"]')
    .trigger('pointerenter', { pointerType: 'mouse' });
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(1);
  await wrapper
    .get('[data-wui-menu-item-id="locked"]')
    .trigger('pointerenter', { pointerType: 'mouse' });
  await wrapper.get('[data-wui-menu-item-id="locked"]').trigger('click');
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(1);

  // RTL ArrowLeft opens and ArrowRight closes
  const rootMenu = wrapper.get('[role="menu"]');
  rootMenu.element.setAttribute('style', 'direction: rtl');
  modelItem.element.focus();
  await modelItem.trigger('keydown', { key: 'ArrowLeft' });
  await wrapper.vm.$nextTick();
  const rtlSub = wrapper.findAll('[role="menu"]')[1];
  expect(rtlSub).toBeDefined();
  rtlSub.element.setAttribute('style', 'direction: rtl');
  const rtlSonnet = rtlSub.get('[data-wui-menu-item-id="sonnet"]');
  expect(document.activeElement).toBe(rtlSonnet.element);
  await rtlSonnet.trigger('keydown', { key: 'ArrowRight' });
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(1);
  expect(document.activeElement).toBe(modelItem.element);

  // Leaf selection emits leaf item, closes all menus, restores trigger focus
  await modelItem.trigger('click');
  await wrapper.vm.$nextTick();
  await wrapper
    .findAll('[role="menu"]')[1]
    .get('[data-wui-menu-item-id="opus"]')
    .trigger('click');
  expect(wrapper.emitted('select')).toEqual([
    [{ id: 'opus', label: 'Opus', checked: false }],
  ]);
  expect(trigger.attributes('aria-expanded')).toBe('false');
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(1);
  expect(document.activeElement).toBe(trigger.element);

  // Dynamic removal of open submenu parent closes submenu and repairs focus
  await trigger.trigger('click');
  await wrapper.get('[data-wui-menu-item-id="model"]').trigger('click');
  await wrapper.vm.$nextTick();
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(2);
  await wrapper.setProps({ items: [{ id: 'reset', label: 'Reset' }] });
  expect(wrapper.findAll('[role="menu"]')).toHaveLength(1);
  expect(document.activeElement).toBe(
    wrapper.get('[data-wui-menu-item-id="reset"]').element,
  );
});
