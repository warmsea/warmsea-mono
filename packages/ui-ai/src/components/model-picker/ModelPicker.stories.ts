import { ref } from 'vue';
import { useArgs } from 'storybook/preview-api';
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import ModelPicker, {
  type ModelPickerChange,
  type ModelPickerOption,
} from './ModelPicker.vue';

function createDefaultOptions(): ModelPickerOption[] {
  return [
    {
      id: 'model',
      category: 'model',
      label: 'Model',
      currentValue: 'gemini-4-neon',
      options: [
        {
          value: 'gemini-4-neon',
          label: 'Gemini 4 Neon',
          description: 'Balanced speed and reasoning',
        },
        {
          value: 'gpt-5.3-codex',
          label: 'GPT-5.3 Codex',
          description: 'Deep coding and refactoring',
        },
        {
          value: 'claude-sonnet-4.6',
          label: 'Claude Sonnet 4.6',
          description: 'Concise writing and analysis',
        },
      ],
    },
    {
      id: 'effort',
      category: 'effort',
      label: 'Effort',
      currentValue: 'medium',
      options: [
        { value: 'low', label: 'Low', description: 'Fastest responses' },
        { value: 'medium', label: 'Medium', description: 'Balanced depth' },
        { value: 'high', label: 'High', description: 'Thorough reasoning' },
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
        { value: '1m', label: '1M' },
      ],
    },
  ];
}

function applySelection(
  options: readonly ModelPickerOption[],
  change: ModelPickerChange,
): ModelPickerOption[] {
  return options.map((option) =>
    option.id === change.optionId
      ? { ...option, currentValue: change.value }
      : option,
  );
}

const meta = {
  title: 'Components/ModelPicker',
  id: 'warmsea-ai-model-picker',
  component: ModelPicker,
  parameters: {
    layout: 'padded',
  },
  args: {
    options: createDefaultOptions(),
    disabled: false,
    label: 'Model and session options',
    placeholder: 'Select model',
    variant: 'subtle',
    size: 'small',
  },
} satisfies Meta<typeof ModelPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Demos: Story = {
  parameters: {
    controls: { disable: true },
    actions: { disable: true },
    interactions: { disable: true },
  },
  render: () => ({
    components: { ModelPicker },
    setup() {
      const fullOptions = ref<ModelPickerOption[]>(createDefaultOptions());
      const readOnlyContextOptions = ref<ModelPickerOption[]>([
        ...createDefaultOptions().slice(0, 2),
        {
          id: 'context_window',
          category: 'context_window',
          label: 'Context window',
          currentValue: '200k',
          options: [{ value: '200k', label: '200K' }],
        },
      ]);
      const singleReadOnlyContextOptions = ref<ModelPickerOption[]>([
        {
          id: 'context_window',
          category: 'context_window',
          label: 'Context window',
          currentValue: '200k',
          options: [{ value: '200k', label: '200K' }],
        },
      ]);
      const singleOptions = ref<ModelPickerOption[]>([
        createDefaultOptions()[0]!,
      ]);
      const settingsOptions = ref<ModelPickerOption[]>(createDefaultOptions());
      const unsetOptions = ref<ModelPickerOption[]>([
        { ...createDefaultOptions()[0]!, currentValue: '' },
      ]);

      return {
        fullOptions,
        readOnlyContextOptions,
        singleReadOnlyContextOptions,
        singleOptions,
        settingsOptions,
        unsetOptions,
        onFullSelect(change: ModelPickerChange) {
          fullOptions.value = applySelection(fullOptions.value, change);
        },
        onReadOnlyContextSelect(change: ModelPickerChange) {
          readOnlyContextOptions.value = applySelection(
            readOnlyContextOptions.value,
            change,
          );
        },
        onSingleSelect(change: ModelPickerChange) {
          singleOptions.value = applySelection(singleOptions.value, change);
        },
        onSettingsSelect(change: ModelPickerChange) {
          settingsOptions.value = applySelection(settingsOptions.value, change);
        },
        onUnsetSelect(change: ModelPickerChange) {
          unsetOptions.value = applySelection(unsetOptions.value, change);
        },
      };
    },
    template: `
      <main class="wui-story wui-story-demos">
        <h1>ModelPicker demos</h1>

        <section aria-label="Cascading options" class="wui-story-demo-stack">
          <h2>Multiple options (cascading submenus)</h2>
          <div class="wui-story-row">
            <ModelPicker
              :options="fullOptions"
              @select="onFullSelect"
            />
          </div>
        </section>

        <section aria-label="Read-only single choice" class="wui-story-demo-stack">
          <h2>Single-choice context window (read-only)</h2>
          <div class="wui-story-row">
            <ModelPicker
              :options="readOnlyContextOptions"
              @select="onReadOnlyContextSelect"
            />
            <ModelPicker
              :options="singleReadOnlyContextOptions"
              variant="outlined"
              label="Context window"
            />
          </div>
        </section>

        <section aria-label="Single option" class="wui-story-demo-stack">
          <h2>Single option (flat menu)</h2>
          <div class="wui-story-row">
            <ModelPicker
              :options="singleOptions"
              label="Model"
              @select="onSingleSelect"
            />
          </div>
        </section>

        <section aria-label="Settings form style" class="wui-story-demo-stack">
          <h2>Outlined medium (settings form)</h2>
          <div class="wui-story-row">
            <ModelPicker
              :options="settingsOptions"
              variant="outlined"
              size="medium"
              label="Default chat model"
              @select="onSettingsSelect"
            />
          </div>
        </section>

        <section aria-label="Placeholder and disabled states" class="wui-story-demo-stack">
          <h2>Placeholder, empty, and disabled</h2>
          <div class="wui-story-row">
            <ModelPicker
              :options="unsetOptions"
              variant="outlined"
              placeholder="Choose a model"
              label="Default model"
              @select="onUnsetSelect"
            />
            <ModelPicker
              :options="[]"
              variant="outlined"
              placeholder="No models available"
              label="Unavailable models"
            />
            <ModelPicker
              :options="fullOptions"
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
      components: { ModelPicker },
      setup: () => ({
        args,
        onSelect: (change: ModelPickerChange) => {
          updateArgs({
            options: applySelection(args.options, change),
          });
        },
      }),
      template: `
        <main class="wui-story">
          <ModelPicker v-bind="args" @select="onSelect" />
        </main>
      `,
    };
  },
};
