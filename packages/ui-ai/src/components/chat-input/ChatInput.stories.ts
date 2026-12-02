import { ref } from 'vue';
import { useArgs } from 'storybook/preview-api';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import ChatInput, {
  type ChatInputConfigChange,
  type ChatInputConfigOption,
} from './ChatInput.vue';
import Demo from './ChatInput.demo.vue';

const sampleConfigOptions: ChatInputConfigOption[] = [
  {
    id: 'model',
    category: 'model',
    label: 'Model',
    currentValue: 'gemini-4-neon',
    options: [
      {
        value: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        description: 'Balanced reasoning and speed',
      },
      {
        value: 'gpt-5.3-codex',
        label: 'GPT-5.3 Codex',
        description: 'Optimized for coding tasks',
      },
    ],
  },
  {
    id: 'effort',
    category: 'effort',
    label: 'Effort',
    currentValue: 'medium',
    options: [
      { value: 'low', label: 'Low', description: 'Faster responses' },
      { value: 'medium', label: 'Medium', description: 'Default depth' },
      { value: 'high', label: 'High', description: 'Deeper reasoning' },
    ],
  },
  {
    id: 'context_window',
    category: 'context_window',
    label: 'Context window',
    currentValue: '200k',
    options: [
      { value: '128k', label: '128K' },
      { value: '200k', label: '200K' },
      { value: '1m', label: '1M', description: 'Extended context' },
    ],
  },
];

const meta = {
  title: 'Components/ChatInput',
  id: 'warmsea-ai-chat-input',
  component: ChatInput,
  args: {
    modelValue: '',
    label: 'Message',
    submitLabel: 'Send',
    canSubmit: true,
    keyboardHint: 'Enter to send. Shift+Enter for a new line.',
  },
} satisfies Meta<typeof ChatInput>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({ components: { Demo }, template: '<Demo />' }),
};
export const WithConfigSelector: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { Button, ChatInput },
    setup() {
      const draft = ref('');
      const fullOptions = ref<ChatInputConfigOption[]>(
        sampleConfigOptions.map((option) => ({ ...option })),
      );
      const partialOptions = ref<ChatInputConfigOption[]>([
        { ...sampleConfigOptions[0]! },
      ]);
      function applyChange(
        list: typeof fullOptions,
        change: ChatInputConfigChange,
      ) {
        list.value = list.value.map((option) =>
          option.id === change.optionId
            ? { ...option, currentValue: change.value }
            : option,
        );
      }
      return {
        draft,
        fullOptions,
        partialOptions,
        onFullSelect: (change: ChatInputConfigChange) =>
          applyChange(fullOptions, change),
        onPartialSelect: (change: ChatInputConfigChange) =>
          applyChange(partialOptions, change),
      };
    },
    template: `
      <div style="display: grid; gap: 1.5rem; max-inline-size: 42rem; padding: 1rem;">
        <ChatInput
          v-model="draft"
          label="Message with full options"
          submit-label="Send"
          :can-submit="Boolean(draft.trim())"
          :config-options="fullOptions"
          @select-config="onFullSelect"
        >
          <template #actions-start="{ disabled }">
            <Button size="small" variant="subtle" :disabled="disabled">Attach</Button>
          </template>
        </ChatInput>
        <ChatInput
          v-model="draft"
          label="Message with model only"
          submit-label="Send"
          :can-submit="Boolean(draft.trim())"
          :config-options="partialOptions"
          @select-config="onPartialSelect"
        />
      </div>
    `,
  }),
};
export const Playground: Story = {
  render: (args) => {
    const [, updateArgs] = useArgs();
    return {
      components: { ChatInput },
      setup: () => ({
        args,
        update: (modelValue: string) => updateArgs({ modelValue }),
      }),
      template: '<ChatInput v-bind="args" @update:model-value="update" />',
    };
  },
};
