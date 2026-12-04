import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { computed, ref } from 'vue';
import Menu, { type MenuItem } from './Menu.vue';
import Button from '../button/Button.vue';
import IconButton from '../icon-button/IconButton.vue';
import Text from '../text/Text.vue';
import Heading from '../heading/Heading.vue';

const meta = {
  title: 'Components/Menu',
  id: 'warmsea-menu',
  component: Menu,
  parameters: { layout: 'padded' },
  args: {
    label: 'Conversation actions',
    disabled: false,
    items: [
      { id: 'rename', label: 'Rename' },
      {
        id: 'model',
        label: 'Model',
        value: 'Sonnet',
        children: [
          {
            id: 'sonnet',
            label: 'Sonnet',
            description: 'Balanced speed and reasoning',
            checked: true,
          },
          {
            id: 'opus',
            label: 'Opus',
            description: 'Deep reasoning for complex tasks',
            checked: false,
          },
        ],
      },
      { id: 'archive', label: 'Archive' },
      { id: 'delete', label: 'Delete', disabled: true },
    ],
  },
} satisfies Meta<typeof Menu>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { Menu, Button, IconButton, Text, Heading },
    setup() {
      const triggersSelectedAction = ref('None');
      const checkedSelectedModel = ref('sonnet');
      const checkedSelectedAction = ref('None');
      const submenuSelectedModel = ref('sonnet');
      const submenuSelectedEffort = ref('medium');
      const submenuSelectedAction = ref('None');
      const basicItems: MenuItem[] = [
        { id: 'rename', label: 'Rename' },
        { id: 'archive', label: 'Archive' },
        { id: 'delete', label: 'Delete', disabled: true },
      ];
      const modelLabels: Record<string, string> = {
        sonnet: 'Sonnet',
        opus: 'Opus',
        haiku: 'Haiku',
      };
      const effortLabels: Record<string, string> = {
        low: 'Low',
        medium: 'Medium',
        high: 'High',
      };
      const buildModelItems = (selected: string): MenuItem[] => [
        {
          id: 'sonnet',
          label: 'Sonnet',
          description: 'Balanced speed and reasoning for everyday work',
          checked: selected === 'sonnet',
        },
        {
          id: 'opus',
          label: 'Opus',
          description: 'Deep reasoning for complex multi-step tasks',
          checked: selected === 'opus',
        },
        {
          id: 'haiku',
          label: 'Haiku',
          description: 'Fast responses for lightweight edits',
          checked: selected === 'haiku',
        },
      ];
      const checkedItems = computed<MenuItem[]>(() =>
        buildModelItems(checkedSelectedModel.value),
      );
      const settingsItems = computed<MenuItem[]>(() => [
        {
          id: 'model',
          label: 'Model',
          value: modelLabels[submenuSelectedModel.value],
          children: buildModelItems(submenuSelectedModel.value),
        },
        {
          id: 'effort',
          label: 'Thinking effort',
          value: effortLabels[submenuSelectedEffort.value],
          children: [
            {
              id: 'low',
              label: 'Low',
              description: 'Quick replies with minimal reasoning',
              checked: submenuSelectedEffort.value === 'low',
            },
            {
              id: 'medium',
              label: 'Medium',
              description: 'Standard reasoning depth',
              checked: submenuSelectedEffort.value === 'medium',
            },
            {
              id: 'high',
              label: 'High',
              description: 'Extended reasoning for harder problems',
              checked: submenuSelectedEffort.value === 'high',
            },
          ],
        },
        {
          id: 'reset',
          label: 'Reset conversation',
          description: 'Clear message history and start fresh',
        },
        { id: 'export', label: 'Export transcript', disabled: true },
      ]);
      function selectSetting(item: MenuItem) {
        if (item.id in modelLabels) submenuSelectedModel.value = item.id;
        else if (item.id in effortLabels) submenuSelectedEffort.value = item.id;
        submenuSelectedAction.value = item.label;
      }
      return {
        basicItems,
        triggersSelectedAction,
        checkedSelectedModel,
        checkedSelectedAction,
        submenuSelectedAction,
        modelLabels,
        checkedItems,
        settingsItems,
        selectSetting,
      };
    },
    template: `<main class="wui-story wui-story-demos">
      <Heading :level="1">Menu demos</Heading>
      <section style="display:flex;flex-direction:column;gap:0.5rem">
        <Heading :level="2">Triggers</Heading>
        <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap">
          <Menu
            label="Subtle button menu"
            :items="basicItems"
            @select="triggersSelectedAction=$event.label"
          >
            <template #trigger="{ triggerProps }">
              <Button variant="subtle" v-bind="triggerProps">Subtle button</Button>
            </template>
          </Menu>
          <Menu
            label="Outlined small button menu"
            :items="basicItems"
            @select="triggersSelectedAction=$event.label"
          >
            <template #trigger="{ triggerProps }">
              <Button variant="outlined" size="small" v-bind="triggerProps">Small outlined</Button>
            </template>
          </Menu>
          <Menu
            label="More conversation actions"
            :items="basicItems"
            @select="triggersSelectedAction=$event.label"
          >
            <template #trigger="{ triggerProps }">
              <IconButton label="More conversation actions" v-bind="triggerProps">
                <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <circle cx="8" cy="3" r="1.25" />
                  <circle cx="8" cy="8" r="1.25" />
                  <circle cx="8" cy="13" r="1.25" />
                </svg>
              </IconButton>
            </template>
          </Menu>
        </div>
        <Text>Selected: {{ triggersSelectedAction }}</Text>
      </section>
      <section style="display:flex;flex-direction:column;gap:0.5rem">
        <Heading :level="2">Checked items and descriptions</Heading>
        <div>
          <Menu
            label="Select model"
            :items="checkedItems"
            @select="checkedSelectedModel=$event.id; checkedSelectedAction=$event.label"
          >
            <template #trigger="{ triggerProps }">
              <Button variant="subtle" v-bind="triggerProps">Model: {{ modelLabels[checkedSelectedModel] }}</Button>
            </template>
          </Menu>
        </div>
        <Text>Selected: {{ checkedSelectedAction }}</Text>
      </section>
      <section style="display:flex;flex-direction:column;gap:0.5rem">
        <Heading :level="2">Submenus with value hints</Heading>
        <div>
          <Menu
            label="Chat settings"
            :items="settingsItems"
            @select="selectSetting"
          >
            <template #trigger="{ triggerProps }">
              <Button variant="subtle" size="small" v-bind="triggerProps">Chat settings</Button>
            </template>
          </Menu>
        </div>
        <Text>Selected: {{ submenuSelectedAction }}</Text>
      </section>
    </main>`,
  }),
};
export const Playground: Story = {
  render: (args) => ({
    components: { Menu, Button },
    setup() {
      return { args };
    },
    template: `<Menu v-bind="args">
      <template #trigger="{ triggerProps }">
        <Button variant="subtle" v-bind="triggerProps">{{ args.label }}</Button>
      </template>
    </Menu>`,
  }),
};
