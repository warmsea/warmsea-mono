import { ref } from 'vue';
import { useArgs } from 'storybook/preview-api';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import ChatInput, {
  type ChatInputConfigChange,
  type ChatInputConfigOption,
} from './ChatInput.vue';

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
  parameters: {
    layout: 'padded',
  },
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
  render: () => ({
    components: { Button, ChatInput },
    setup() {
      const defaultDraft = ref('');
      const fullConfigDraft = ref('');
      const partialConfigDraft = ref('');
      const attachmentDraft = ref('');
      const hasAttachment = ref(true);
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
        defaultDraft,
        fullConfigDraft,
        partialConfigDraft,
        attachmentDraft,
        hasAttachment,
        fullOptions,
        partialOptions,
        onFullSelect: (change: ChatInputConfigChange) =>
          applyChange(fullOptions, change),
        onPartialSelect: (change: ChatInputConfigChange) =>
          applyChange(partialOptions, change),
      };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>ChatInput demos</h1>
        <section aria-label="Default" class="wui-story-demo-stack">
          <h2>Default</h2>
          <ChatInput
            v-model="defaultDraft"
            label="Message"
            placeholder="Ask a question..."
            submit-label="Send"
            :can-submit="Boolean(defaultDraft.trim())"
            keyboard-hint="Enter to send. Shift+Enter for a new line."
          />
        </section>

        <section aria-label="Config selector" class="wui-story-demo-stack">
          <h2>Config selector</h2>
          <ChatInput
            v-model="fullConfigDraft"
            label="Message with full options"
            placeholder="Message with model, effort, and context window..."
            submit-label="Send"
            :can-submit="Boolean(fullConfigDraft.trim())"
            :config-options="fullOptions"
            @select-config="onFullSelect"
          >
            <template #actions-start="{ disabled }">
              <Button size="small" variant="subtle" :disabled="disabled">Attach</Button>
            </template>
          </ChatInput>
          <ChatInput
            v-model="partialConfigDraft"
            label="Message with model only"
            placeholder="Message with model selector only..."
            submit-label="Send"
            :can-submit="Boolean(partialConfigDraft.trim())"
            :config-options="partialOptions"
            @select-config="onPartialSelect"
          />
        </section>

        <section aria-label="Attachments and validation" class="wui-story-demo-stack">
          <h2>Attachments and validation</h2>
          <ChatInput
            v-model="attachmentDraft"
            label="Message with attachment"
            placeholder="Add a note about the attachment..."
            submit-label="Send"
            :can-submit="Boolean(attachmentDraft.trim()) || hasAttachment"
            error-text="Attachment exceeds the 10 MB limit."
          >
            <template #attachments="{ disabled }">
              <Button
                v-if="hasAttachment"
                variant="subtle"
                size="small"
                :disabled="disabled"
                @click="hasAttachment = false"
              >
                Remove report.pdf
              </Button>
            </template>
          </ChatInput>
        </section>

        <section aria-label="Disabled and readonly" class="wui-story-demo-stack">
          <h2>Disabled and readonly</h2>
          <ChatInput
            model-value="Draft locked while sending."
            label="Disabled message"
            submit-label="Send"
            :can-submit="false"
            disabled
          />
          <ChatInput
            model-value="Readonly prompt preview."
            label="Readonly message"
            submit-label="Send"
            :can-submit="false"
            readonly
          />
        </section>
      </main>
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
      template:
        '<main class="wui-story"><ChatInput v-bind="args" @update:model-value="update" /></main>',
    };
  },
};
