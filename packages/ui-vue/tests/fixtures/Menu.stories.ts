import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { computed, ref } from 'vue';
import { Menu, Button, IconButton, Heading, type MenuItem } from '../../src';
import './contract.css';
export default {
  title: 'Contracts/Menu',
  id: 'wui-contract-menu',
  tags: ['!dev', '!autodocs'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export const Interactions: StoryObj = {
  render: () => ({
    components: { Menu, Button, IconButton, Heading },
    setup() {
      const selectedAction = ref('None');
      const selectedSubmenu = ref('None');
      const selectedIconAction = ref('None');
      const selectedModel = ref('sonnet');
      const modelLabels: Record<string, string> = {
        sonnet: 'Sonnet',
        opus: 'Opus',
      };
      const submenuItems = computed<MenuItem[]>(() => [
        {
          id: 'model',
          label: 'Model',
          value: modelLabels[selectedModel.value],
          children: [
            {
              id: 'sonnet',
              label: 'Sonnet',
              description: 'Balanced speed and reasoning',
              checked: selectedModel.value === 'sonnet',
            },
            {
              id: 'opus',
              label: 'Opus',
              description: 'Deep reasoning for complex tasks',
              checked: selectedModel.value === 'opus',
            },
            {
              id: 'legacy',
              label: 'Legacy',
              description: 'Unavailable option',
              checked: false,
              disabled: true,
            },
          ],
        },
        {
          id: 'reset',
          label: 'Reset conversation',
          description: 'Start with a clean message history',
        },
      ]);
      function selectSubmenu(item: MenuItem) {
        if (item.id in modelLabels) selectedModel.value = item.id;
        selectedSubmenu.value = item.id;
      }
      return {
        selectedAction,
        selectedSubmenu,
        selectedIconAction,
        submenuItems,
        selectSubmenu,
      };
    },
    template: `<main class="wui-contract"><h1>Menu contracts</h1>
    <section aria-labelledby="actions-title" data-testid="menu-fixture">
      <Heading id="actions-title" :level="2">Menu</Heading>
      <Button variant="default">Before actions</Button>
      <Menu
        label="Conversation actions"
        :items="[
          { id: 'rename', label: 'Rename' },
          { id: 'disabled', label: 'Unavailable', disabled: true },
          { id: 'archive', label: 'Archive' },
          { id: 'reset', label: 'Reset conversation' },
        ]"
        @select="selectedAction = $event.label"
      >
        <template #trigger="{ triggerProps }">
          <Button
            variant="subtle"
            aria-label="Conversation actions"
            v-bind="triggerProps"
            >Actions</Button
          >
        </template>
      </Menu>
      <Button variant="default">After actions</Button>
      <output aria-live="polite" data-testid="selected-action">{{
        selectedAction
      }}</output>
    </section>

    <section aria-labelledby="submenu-title" data-testid="submenu-fixture" style="padding: 4rem 16rem;">
      <Heading id="submenu-title" :level="2">Submenu</Heading>
      <Menu
        label="Chat settings"
        :items="submenuItems"
        @select="selectSubmenu"
      >
        <template #trigger="{ triggerProps }">
          <Button
            variant="subtle"
            size="small"
            aria-label="Chat settings"
            v-bind="triggerProps"
            >Settings</Button
          >
        </template>
      </Menu>
      <output aria-live="polite" data-testid="selected-submenu">{{
        selectedSubmenu
      }}</output>
    </section>

    <section aria-labelledby="icon-trigger-title" data-testid="icon-trigger-fixture">
      <Heading id="icon-trigger-title" :level="2">IconButton trigger</Heading>
      <Menu
        label="More actions"
        :items="[
          { id: 'duplicate', label: 'Duplicate' },
          { id: 'archive', label: 'Archive' },
        ]"
        @select="selectedIconAction = $event.label"
      >
        <template #trigger="{ triggerProps }">
          <IconButton label="More actions" v-bind="triggerProps">
            <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <circle cx="8" cy="3" r="1.25" />
              <circle cx="8" cy="8" r="1.25" />
              <circle cx="8" cy="13" r="1.25" />
            </svg>
          </IconButton>
        </template>
      </Menu>
      <output aria-live="polite" data-testid="selected-icon-action">{{
        selectedIconAction
      }}</output>
    </section>

    </main>`,
  }),
};
