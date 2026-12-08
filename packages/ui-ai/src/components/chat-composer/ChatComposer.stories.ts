import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Mic, Plus } from '@lucide/vue';
import { Button, IconButton, Text } from '@warmsea/ui-vue';
import ChatInput from '../chat-input/ChatInput.vue';
import ModePicker, {
  type ModePickerOption,
} from '../mode-picker/ModePicker.vue';
import ModelPicker, {
  type ModelPickerChange,
  type ModelPickerOption,
} from '../model-picker/ModelPicker.vue';
import ChatComposer from './ChatComposer.vue';

const sampleModelOptions: ModelPickerOption[] = [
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
];

const sampleModeOptions: ModePickerOption[] = [
  {
    value: 'interactive',
    label: 'Interactive',
    description: 'Ask before running edits or commands',
  },
  {
    value: 'plan',
    label: 'Plan',
    description: 'Outline steps for review before changing files',
  },
  {
    value: 'autopilot',
    label: 'Autopilot',
    description: 'Execute end-to-end with minimal supervision',
  },
];

const meta = {
  title: 'Components/ChatComposer',
  id: 'warmsea-ai-chat-composer',
  component: ChatComposer,
  parameters: {
    layout: 'padded',
  },
} satisfies Meta<typeof ChatComposer>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: {
      Button,
      ChatComposer,
      ChatInput,
      IconButton,
      Mic,
      ModePicker,
      ModelPicker,
      Plus,
      Text,
    },
    setup() {
      const compactDraft = ref('');
      const fullDraft = ref(
        'Review the composer layout and ensure header banners, attachments, and footer pickers align cleanly.',
      );
      const attachments = ref(['ChatComposer.vue', 'ChatInput.vue']);
      const mode = ref('autopilot');
      const modelOptions = ref<ModelPickerOption[]>(
        sampleModelOptions.map((option) => ({ ...option })),
      );
      function onModelSelect(change: ModelPickerChange) {
        modelOptions.value = modelOptions.value.map((option) =>
          option.id === change.optionId
            ? { ...option, currentValue: change.value }
            : option,
        );
      }
      function removeAttachment(name: string) {
        attachments.value = attachments.value.filter((item) => item !== name);
      }
      return {
        compactDraft,
        fullDraft,
        attachments,
        mode,
        modeOptions: sampleModeOptions,
        modelOptions,
        onModelSelect,
        removeAttachment,
      };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>ChatComposer demos</h1>

        <section aria-label="Copilot-style composer" class="wui-story-demo-stack">
          <h2>Compact pill with footer pickers</h2>
          <ChatComposer>
            <ChatInput
              v-model="compactDraft"
              label="Message"
              placeholder="Ask anything…"
              submit-label="Send"
              :can-submit="Boolean(compactDraft.trim())"
              keyboard-hint="Enter to send. Shift+Enter for a new line."
            >
              <template #actions-start="{ disabled }">
                <IconButton variant="subtle" size="small" label="Add attachment" :disabled="disabled">
                  <Plus />
                </IconButton>
              </template>
              <template #actions-end="{ disabled }">
                <IconButton variant="subtle" size="small" label="Voice input" :disabled="disabled">
                  <Mic />
                </IconButton>
              </template>
            </ChatInput>

            <template #footer-end>
              <ModelPicker
                :options="modelOptions"
                @select="onModelSelect"
              />
              <ModePicker
                v-model="mode"
                :options="modeOptions"
                label="Agent mode"
              />
            </template>
          </ChatComposer>
        </section>

        <section aria-label="Full composer with header and footer status" class="wui-story-demo-stack">
          <h2>Header context, expanded input, and split footer</h2>
          <ChatComposer>
            <template #header>
              <Text size="small" muted>Queued follow-up · 1 item waiting</Text>
            </template>

            <ChatInput
              v-model="fullDraft"
              label="Expanded composer message"
              placeholder="Add context or write multiple lines…"
              submit-label="Send"
              :can-submit="Boolean(fullDraft.trim()) || attachments.length > 0"
            >
              <template #attachments="{ disabled }">
                <Button
                  v-for="file in attachments"
                  :key="file"
                  variant="subtle"
                  size="small"
                  :disabled="disabled"
                  @click="removeAttachment(file)"
                >
                  {{ file }} ×
                </Button>
              </template>
              <template #actions-start="{ disabled }">
                <IconButton variant="subtle" size="small" label="Add attachment" :disabled="disabled">
                  <Plus />
                </IconButton>
              </template>
              <template #actions-end="{ disabled }">
                <IconButton variant="subtle" size="small" label="Voice input" :disabled="disabled">
                  <Mic />
                </IconButton>
              </template>
            </ChatInput>

            <template #footer-start>
              <Text size="small" muted>Context: 2 files</Text>
            </template>
            <template #footer-end>
              <ModelPicker
                :options="modelOptions"
                @select="onModelSelect"
              />
              <ModePicker
                v-model="mode"
                :options="modeOptions"
                label="Agent mode"
              />
            </template>
          </ChatComposer>
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: () => ({
    components: { ChatComposer, ChatInput, ModePicker, ModelPicker, Text },
    setup() {
      const draft = ref('');
      const mode = ref('interactive');
      const modelOptions = ref<ModelPickerOption[]>(
        sampleModelOptions.map((option) => ({ ...option })),
      );
      function onModelSelect(change: ModelPickerChange) {
        modelOptions.value = modelOptions.value.map((option) =>
          option.id === change.optionId
            ? { ...option, currentValue: change.value }
            : option,
        );
      }
      return {
        draft,
        mode,
        modeOptions: sampleModeOptions,
        modelOptions,
        onModelSelect,
      };
    },
    template: `
      <main class="wui-story">
        <ChatComposer>
          <ChatInput
            v-model="draft"
            label="Playground message"
            placeholder="Ask anything…"
            submit-label="Send"
            :can-submit="Boolean(draft.trim())"
          />
          <template #footer-start>
            <Text size="small" muted>Ready</Text>
          </template>
          <template #footer-end>
            <ModelPicker :options="modelOptions" @select="onModelSelect" />
            <ModePicker v-model="mode" :options="modeOptions" label="Agent mode" />
          </template>
        </ChatComposer>
      </main>
    `,
  }),
};
