import type { Preview } from '@storybook/vue3-vite';
import '@warmsea/ui-tokens/style.css';
import './preview.css';

const preview: Preview = {
  parameters: {
    docs: {
      // Source already renders its own pre; keep its Copy control outside the patched block.
      components: { pre: 'div' },
    },
    options: {
      storySort: {
        method: 'alphabetical',
        includeNames: true,
        order: [
          'Getting started',
          ['Overview', 'Installation'],
          'Foundations',
          ['Colors', 'Typography', 'Spacing', 'Customization'],
          'Components',
          [
            'AppBar',
            ['Docs', 'Demos', 'Playground'],
            'Button',
            ['Docs', 'Demos', 'Playground'],
            'Dialog',
            ['Docs', 'Demos', 'Playground'],
            'Heading',
            ['Docs', 'Demos', 'Playground'],
            'IconButton',
            ['Docs', 'Demos', 'Playground'],
            'Input',
            ['Docs', 'Demos', 'Playground'],
            'Menu',
            ['Docs', 'Demos', 'Playground'],
            'Select',
            ['Docs', 'Demos', 'Playground'],
            'Text',
            ['Docs', 'Demos', 'Playground'],
            'Textarea',
            ['Docs', 'Demos', 'Playground'],
            'Tooltip',
            ['Docs', 'Demos', 'Playground'],
          ],
        ],
      },
    },
    layout: 'centered',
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
