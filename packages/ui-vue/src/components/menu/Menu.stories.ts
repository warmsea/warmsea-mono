import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { computed, ref } from 'vue';
import Menu, { type MenuItem } from './Menu.vue';
import Text from '../text/Text.vue';
import Heading from '../heading/Heading.vue';

const meta = {
  title: 'Components/Menu',
  id: 'warmsea-menu',
  component: Menu,
  argTypes: {
    size: {
      control: 'inline-radio',
      options: ['medium', 'small'],
    },
  },
  args: {
    label: 'Conversation actions',
    size: 'medium',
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
export const Playground: Story = {};
export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { Menu, Text, Heading },
    setup() {
      const selectedAction = ref('None');
      const selectedModel = ref('sonnet');
      const selectedEffort = ref('medium');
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
      const checkedItems = computed<MenuItem[]>(() => [
        {
          id: 'sonnet',
          label: 'Sonnet',
          description: 'Balanced speed and reasoning for everyday work',
          checked: selectedModel.value === 'sonnet',
        },
        {
          id: 'opus',
          label: 'Opus',
          description: 'Deep reasoning for complex multi-step tasks',
          checked: selectedModel.value === 'opus',
        },
        {
          id: 'haiku',
          label: 'Haiku',
          description: 'Fast responses for lightweight edits',
          checked: selectedModel.value === 'haiku',
        },
      ]);
      const settingsItems = computed<MenuItem[]>(() => [
        {
          id: 'model',
          label: 'Model',
          value: modelLabels[selectedModel.value],
          children: checkedItems.value,
        },
        {
          id: 'effort',
          label: 'Thinking effort',
          value: effortLabels[selectedEffort.value],
          children: [
            {
              id: 'low',
              label: 'Low',
              description: 'Quick replies with minimal reasoning',
              checked: selectedEffort.value === 'low',
            },
            {
              id: 'medium',
              label: 'Medium',
              description: 'Standard reasoning depth',
              checked: selectedEffort.value === 'medium',
            },
            {
              id: 'high',
              label: 'High',
              description: 'Extended reasoning for harder problems',
              checked: selectedEffort.value === 'high',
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
        if (item.id in modelLabels) selectedModel.value = item.id;
        else if (item.id in effortLabels) selectedEffort.value = item.id;
        selectedAction.value = item.label;
      }
      return {
        selectedAction,
        selectedModel,
        modelLabels,
        checkedItems,
        settingsItems,
        selectSetting,
      };
    },
    template: `<main style="display:flex;flex-direction:column;gap:1.5rem">
      <Heading :level="1">Menu demos</Heading>
      <section style="display:flex;flex-direction:column;gap:0.5rem">
        <Heading :level="2">Trigger sizes</Heading>
        <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap">
          <Menu
            label="Medium menu"
            size="medium"
            :items="[{id:'rename',label:'Rename'},{id:'archive',label:'Archive'},{id:'delete',label:'Delete',disabled:true}]"
            @select="selectedAction=$event.label"
          >Medium trigger</Menu>
          <Menu
            label="Small menu"
            size="small"
            :items="[{id:'rename',label:'Rename'},{id:'archive',label:'Archive'},{id:'delete',label:'Delete',disabled:true}]"
            @select="selectedAction=$event.label"
          >Small trigger</Menu>
        </div>
      </section>
      <section style="display:flex;flex-direction:column;gap:0.5rem">
        <Heading :level="2">Checked items and descriptions</Heading>
        <div>
          <Menu
            label="Select model"
            :items="checkedItems"
            @select="selectedModel=$event.id; selectedAction=$event.label"
          >Model: {{ modelLabels[selectedModel] }}</Menu>
        </div>
      </section>
      <section style="display:flex;flex-direction:column;gap:0.5rem">
        <Heading :level="2">Submenus with value hints</Heading>
        <div>
          <Menu
            label="Chat settings"
            size="small"
            :items="settingsItems"
            @select="selectSetting"
          >Chat settings</Menu>
        </div>
      </section>
      <Text>Selected: {{ selectedAction }}</Text>
    </main>`,
  }),
};
