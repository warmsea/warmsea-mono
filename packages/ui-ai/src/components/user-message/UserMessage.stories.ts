import type { Meta, StoryObj } from '@storybook/vue3-vite';
import UserMessage from './UserMessage.vue';
import Demo from './UserMessage.demo.vue';

const meta = {
  title: 'Components/UserMessage',
  id: 'warmsea-ai-user-message',
  component: UserMessage,
  parameters: {
    layout: 'padded',
  },
  args: {
    content: 'Summarize the changes in this pull request.',
    label: 'User message',
  },
} satisfies Meta<typeof UserMessage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { Demo },
    template: '<div class="wui-story wui-story-demos"><Demo /></div>',
  }),
};

export const Playground: Story = {
  render: (args) => ({
    components: { UserMessage },
    setup: () => ({ args }),
    template: `
      <main class="wui-story">
        <UserMessage v-bind="args" />
      </main>
    `,
  }),
};
