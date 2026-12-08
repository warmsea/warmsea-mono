import { ref } from 'vue';
import { useArgs } from 'storybook/preview-api';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { Bot, Compass, MessageSquare } from '@lucide/vue';
import ModePicker, { type ModePickerOption } from './ModePicker.vue';

const defaultOptions: ModePickerOption[] = [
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
  title: 'Components/ModePicker',
  id: 'warmsea-ai-mode-picker',
  component: ModePicker,
  parameters: {
    layout: 'padded',
  },
  args: {
    modelValue: 'interactive',
    options: defaultOptions,
    disabled: false,
    label: 'Agent mode',
    placeholder: 'Select mode',
    variant: 'subtle',
    size: 'small',
  },
} satisfies Meta<typeof ModePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { Bot, Compass, MessageSquare, ModePicker },
    setup() {
      const defaultMode = ref('interactive');
      const iconMode = ref('autopilot');
      const outlinedMode = ref('plan');
      const unsetMode = ref('');

      return {
        defaultOptions,
        defaultMode,
        iconMode,
        outlinedMode,
        unsetMode,
      };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>ModePicker demos</h1>

        <section aria-label="Default subtle picker" class="wui-story-demo-stack">
          <h2>Default subtle (composer footer)</h2>
          <div class="wui-story-row">
            <ModePicker
              v-model="defaultMode"
              :options="defaultOptions"
              label="Agent mode"
            />
          </div>
        </section>

        <section aria-label="With leading icon" class="wui-story-demo-stack">
          <h2>With leading icon slot</h2>
          <div class="wui-story-row">
            <ModePicker
              v-model="iconMode"
              :options="defaultOptions"
              label="Agent mode"
            >
              <template #icon="{ value }">
                <Compass v-if="value === 'plan'" style="inline-size: 0.875rem; block-size: 0.875rem" aria-hidden="true" />
                <Bot v-else-if="value === 'autopilot'" style="inline-size: 0.875rem; block-size: 0.875rem" aria-hidden="true" />
                <MessageSquare v-else style="inline-size: 0.875rem; block-size: 0.875rem" aria-hidden="true" />
              </template>
            </ModePicker>
          </div>
        </section>

        <section aria-label="Outlined medium" class="wui-story-demo-stack">
          <h2>Outlined medium</h2>
          <div class="wui-story-row">
            <ModePicker
              v-model="outlinedMode"
              :options="defaultOptions"
              variant="outlined"
              size="medium"
              label="Default session mode"
            />
          </div>
        </section>

        <section aria-label="Placeholder and disabled states" class="wui-story-demo-stack">
          <h2>Placeholder, empty, and disabled</h2>
          <div class="wui-story-row">
            <ModePicker
              v-model="unsetMode"
              :options="defaultOptions"
              variant="outlined"
              placeholder="Choose mode"
              label="Mode"
            />
            <ModePicker
              model-value=""
              :options="[]"
              variant="outlined"
              placeholder="No modes available"
              label="Unavailable modes"
            />
            <ModePicker
              model-value="interactive"
              :options="defaultOptions"
              disabled
            />
          </div>
        </section>
      </main>
    `,
  }),
};

export const Playground: Story = {
  render: (args) => {
    const [, updateArgs] = useArgs();
    return {
      components: { ModePicker },
      setup: () => ({
        args,
        onUpdate: (modelValue: string) => updateArgs({ modelValue }),
      }),
      template: `
        <main class="wui-story">
          <ModePicker v-bind="args" @update:model-value="onUpdate" />
        </main>
      `,
    };
  },
};
