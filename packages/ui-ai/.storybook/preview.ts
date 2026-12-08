import type { Preview } from '@storybook/vue3-vite';
import '@warmsea/ui-tokens/style.css';
import '@warmsea/ui-vue/style.css';
import './preview.css';

const preview: Preview = {
  parameters: {
    options: {
      storySort: {
        method: 'alphabetical',
        includeNames: true,
        order: [
          'Components',
          [
            'AgentTurn',
            ['Docs', 'Demos', 'Playground'],
            'ApprovalCard',
            ['Docs', 'Demos', 'Playground'],
            'ChatComposer',
            ['Docs', 'Demos', 'Playground'],
            'ChatInput',
            ['Docs', 'Demos', 'Playground'],
            'ChatTranscript',
            ['Docs', 'Demos', 'Playground'],
            'MarkdownContent',
            ['Docs', 'Demos', 'Playground'],
            'ModelPicker',
            ['Docs', 'Demos', 'Playground'],
            'ModePicker',
            ['Docs', 'Demos', 'Playground'],
            'ReasoningBlock',
            ['Docs', 'Demos', 'Playground'],
            'ToolActivity',
            ['Docs', 'Demos', 'Playground'],
            'UserMessage',
            ['Docs', 'Demos', 'Playground'],
          ],
        ],
      },
    },
    controls: { expanded: true },
    backgrounds: {
      options: {
        white: { name: 'White', value: '#ffffff' },
        subtle: { name: 'Subtle', value: '#f3fbfd' },
      },
    },
  },
};

export default preview;
