import { ref } from 'vue';
import { useArgs } from 'storybook/preview-api';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Mic, Plus } from '@lucide/vue';
import { Button, IconButton } from '@warmsea/ui-vue';
import ChatInput from './ChatInput.vue';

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
    placeholder: 'Ask Copilot anything…',
    submitLabel: 'Send',
    stopLabel: 'Stop generating',
    canSubmit: true,
    streaming: false,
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
    components: {
      Button,
      ChatInput,
      IconButton,
      Mic,
      Plus,
    },
    setup() {
      const compactDraft = ref('');
      const expandedDraft = ref(
        'Compare the compact single-line layout with the expanded multi-line card.\nUse ChatComposer to pair ChatInput with standalone ModelPicker and ModePicker controls.',
      );
      const streamingDraft = ref('');
      const isStreaming = ref(true);
      const attachmentDraft = ref('');
      const attachments = ref(['ChatInput.vue', 'screenshot.png']);
      function removeAttachment(name: string) {
        attachments.value = attachments.value.filter((item) => item !== name);
      }
      function restoreAttachments() {
        attachments.value = ['ChatInput.vue', 'screenshot.png'];
      }
      return {
        compactDraft,
        expandedDraft,
        streamingDraft,
        isStreaming,
        attachmentDraft,
        attachments,
        removeAttachment,
        restoreAttachments,
      };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>ChatInput demos</h1>

        <section aria-label="Compact single-line layout" class="wui-story-demo-stack">
          <h2>Compact single-line layout</h2>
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
        </section>

        <section aria-label="Expanded multi-line and attachments" class="wui-story-demo-stack">
          <h2>Expanded card (multi-line or attachments)</h2>
          <ChatInput
            v-model="expandedDraft"
            label="Expanded message"
            placeholder="Add context or write multiple lines…"
            submit-label="Send"
            :can-submit="Boolean(expandedDraft.trim()) || attachments.length > 0"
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
              <Button
                v-if="attachments.length === 0"
                size="small"
                variant="subtle"
                :disabled="disabled"
                @click="restoreAttachments"
              >
                Restore attachments
              </Button>
            </template>
            <template #actions-end="{ disabled }">
              <IconButton variant="subtle" size="small" label="Voice input" :disabled="disabled">
                <Mic />
              </IconButton>
            </template>
          </ChatInput>
        </section>

        <section aria-label="Streaming and stop" class="wui-story-demo-stack">
          <h2>Streaming &amp; stop state</h2>
          <ChatInput
            v-model="streamingDraft"
            label="Streaming message"
            placeholder="Response is streaming — click Stop or toggle below…"
            submit-label="Send"
            stop-label="Stop generating"
            :streaming="isStreaming"
            :can-submit="Boolean(streamingDraft.trim())"
            :help-text="isStreaming ? 'Streaming active: submit button swaps to Stop.' : 'Idle: ready to send.'"
            @submit="isStreaming = true"
            @stop="isStreaming = false"
          >
            <template #actions-start="{ disabled }">
              <Button
                size="small"
                variant="subtle"
                :disabled="disabled"
                @click="isStreaming = !isStreaming"
              >
                {{ isStreaming ? 'Switch to idle' : 'Simulate streaming' }}
              </Button>
            </template>
          </ChatInput>
        </section>

        <section aria-label="Validation error" class="wui-story-demo-stack">
          <h2>Validation error</h2>
          <ChatInput
            v-model="attachmentDraft"
            label="Message with error"
            placeholder="Message with validation error…"
            submit-label="Send"
            :can-submit="Boolean(attachmentDraft.trim())"
            error-text="Attachment exceeds the 10 MB limit."
          />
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
