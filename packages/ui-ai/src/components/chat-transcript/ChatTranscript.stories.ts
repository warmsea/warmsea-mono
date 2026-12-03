import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button } from '@warmsea/ui-vue';
import ChatTranscript from './ChatTranscript.vue';

const meta = {
  title: 'Components/ChatTranscript',
  id: 'warmsea-ai-chat-transcript',
  component: ChatTranscript,
  args: {
    label: 'Conversation',
    jumpToLatestLabel: 'Jump to latest',
    empty: false,
    streaming: false,
  },
} satisfies Meta<typeof ChatTranscript>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { Button, ChatTranscript },
    setup() {
      const transcript = ref<InstanceType<typeof ChatTranscript>>();
      const turns = ref(
        Array.from({ length: 12 }, (_, index) => ({
          id: index + 1,
          role: index % 2 === 0 ? 'User' : 'Assistant',
          text:
            index % 2 === 0
              ? `User prompt #${index + 1}: Explain how smart auto-scroll works in a chat transcript.`
              : `Assistant reply #${index + 1}: When you stay near the bottom, incoming content keeps scrolling into view. Scroll up to read earlier messages and use the floating Jump to latest button to return.`,
        })),
      );
      function appendTurn() {
        const next = turns.value.length + 1;
        turns.value.push({
          id: next,
          role: next % 2 === 0 ? 'Assistant' : 'User',
          text: `Streamed update #${next}: New content appended to the conversation transcript.`,
        });
      }
      return { transcript, turns, appendTurn };
    },
    template: `
      <main style="display: grid; gap: 2rem; padding: 1rem;">
        <section aria-label="Conversation" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Conversation</h2>
          <div style="display: flex; gap: 0.5rem;">
            <Button size="small" variant="outlined" @click="appendTurn">Append message</Button>
            <Button size="small" variant="subtle" @click="transcript?.scrollToBottom()">Scroll to bottom</Button>
          </div>
          <ChatTranscript
            ref="transcript"
            label="Conversation"
            jump-to-latest-label="Jump to latest"
            style="block-size: 24rem; border: 1px solid var(--wui-color-border); border-radius: var(--wui-radius-control);"
          >
            <article
              v-for="turn in turns"
              :key="turn.id"
              style="padding: 0.75rem 1rem; border-radius: var(--wui-radius-control); background: var(--wui-color-surface-subtle);"
            >
              <strong>{{ turn.role }}</strong>
              <p style="margin: 0.25rem 0 0;">{{ turn.text }}</p>
            </article>
          </ChatTranscript>
        </section>

        <section aria-label="Empty state" style="display: grid; gap: 0.75rem;">
          <h2 style="margin: 0; font-size: 1.125rem;">Empty state</h2>
          <ChatTranscript
            label="Empty conversation"
            empty
            style="block-size: 20rem; border: 1px solid var(--wui-color-border); border-radius: var(--wui-radius-control);"
          >
            <template #empty>
              <div style="text-align: center; max-inline-size: 24rem;">
                <p style="margin: 0; font-weight: 600;">Start a conversation</p>
                <p style="margin: 0.5rem 0 0;">Ask a question below to begin.</p>
              </div>
            </template>
          </ChatTranscript>
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => ({
    components: { ChatTranscript },
    setup: () => ({ args }),
    template: `
      <ChatTranscript
        v-bind="args"
        style="block-size: 20rem; border: 1px solid var(--wui-color-border); border-radius: var(--wui-radius-control);"
      >
        <template #empty>
          <p style="margin: 0;">No messages yet.</p>
        </template>
        <p style="margin: 0;">First message in the conversation.</p>
        <p style="margin: 0;">Second message with additional details.</p>
      </ChatTranscript>
    `,
  }),
};
