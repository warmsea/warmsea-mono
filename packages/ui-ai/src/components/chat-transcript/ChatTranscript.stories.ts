import { ref } from 'vue';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Button, Heading, Text } from '@warmsea/ui-vue';
import ChatTranscript from './ChatTranscript.vue';

const meta = {
  title: 'Components/ChatTranscript',
  id: 'warmsea-ai-chat-transcript',
  component: ChatTranscript,
  parameters: {
    layout: 'padded',
  },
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
    components: { Button, ChatTranscript, Heading, Text },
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
      <main class="wui-story wui-story-demos">
        <Heading :level="1">ChatTranscript demos</Heading>
        <Text>Scrollable conversation layout with smart auto-scroll and an empty state.</Text>

        <section aria-label="Conversation" class="wui-story-demo-stack">
          <Heading :level="2">Conversation</Heading>
          <div class="wui-story-row">
            <Button size="small" variant="outlined" @click="appendTurn">Append message</Button>
            <Button size="small" variant="subtle" @click="transcript?.scrollToBottom()">Scroll to bottom</Button>
          </div>
          <ChatTranscript
            ref="transcript"
            label="Conversation"
            jump-to-latest-label="Jump to latest"
            style="block-size: 24rem; border: var(--wui-border-width) solid var(--wui-color-border); border-radius: var(--wui-radius-control);"
          >
            <article
              v-for="turn in turns"
              :key="turn.id"
              class="wui-story-demo-panel"
              style="padding: var(--wui-space-3) var(--wui-space-4); border-radius: var(--wui-radius-control); background: var(--wui-color-surface-subtle);"
            >
              <Text weight="semibold">{{ turn.role }}</Text>
              <Text>{{ turn.text }}</Text>
            </article>
          </ChatTranscript>
        </section>

        <section aria-label="Empty state" class="wui-story-demo-stack">
          <Heading :level="2">Empty state</Heading>
          <ChatTranscript
            label="Empty conversation"
            empty
            style="block-size: 20rem; border: var(--wui-border-width) solid var(--wui-color-border); border-radius: var(--wui-radius-control);"
          >
            <template #empty>
              <div class="wui-story-demo-panel" style="text-align: center; max-inline-size: 24rem;">
                <Text weight="semibold">Start a conversation</Text>
                <Text>Ask a question below to begin.</Text>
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
    components: { ChatTranscript, Heading, Text },
    setup: () => ({ args }),
    template: `
      <main class="wui-story">
        <Heading :level="1">ChatTranscript playground</Heading>
        <ChatTranscript
          v-bind="args"
          style="block-size: 20rem; border: var(--wui-border-width) solid var(--wui-color-border); border-radius: var(--wui-radius-control);"
        >
          <template #empty>
            <Text>No messages yet.</Text>
          </template>
          <Text>First message in the conversation.</Text>
          <Text>Second message with additional details.</Text>
        </ChatTranscript>
      </main>
    `,
  }),
};
