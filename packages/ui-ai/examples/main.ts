import {
  createApp,
  defineComponent,
  h,
  ref,
  Teleport,
  withModifiers,
} from 'vue';
import { Button } from '@warmsea/ui-vue';
import {
  ChatInput,
  type ChatInputConfigChange,
  type ChatInputConfigOption,
  type ChatInputSlotState,
} from '@warmsea/ui-ai';
import '@warmsea/ui-tokens/style.css';
import '@warmsea/ui-vue/style.css';
import '@warmsea/ui-ai/style.css';
import AgentTurnDemo from '../src/components/agent-turn/AgentTurn.demo.vue';
import ApprovalCardDemo from '../src/components/approval-card/ApprovalCard.demo.vue';
import Demo from '../src/components/chat-input/ChatInput.demo.vue';
import MarkdownContentDemo from '../src/components/markdown-content/MarkdownContent.demo.vue';
import ModelPickerDemo from '../src/components/model-picker/ModelPicker.demo.vue';
import ReasoningBlockDemo from '../src/components/reasoning-block/ReasoningBlock.demo.vue';
import ToolActivityDemo from '../src/components/tool-activity/ToolActivity.demo.vue';
import UserMessageDemo from '../src/components/user-message/UserMessage.demo.vue';
import { TranscriptExample } from './TranscriptExample';
const NativeExample = defineComponent({
  setup() {
    const query = new URLSearchParams(location.search);
    const draft = ref(query.has('required') ? '' : '  Controlled draft  ');
    const disabled = ref(query.has('fieldset'));
    const destination = ref('disabled');
    const enabledFieldsetDisabled = ref(false);
    const disabledFieldsetDisabled = ref(true);
    const submitted = ref<string[]>([]);
    const resets = ref(0);
    const cancelled = ref(false);
    const configOptions = ref<ChatInputConfigOption[]>(
      query.has('config')
        ? [
            {
              id: 'model',
              category: 'model',
              label: 'Model',
              currentValue: 'gemini-4-neon',
              options: [
                { value: 'gemini-4-neon', label: 'Gemini 4 Neon' },
                { value: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
              ],
            },
            {
              id: 'effort',
              category: 'effort',
              label: 'Effort',
              currentValue: 'medium',
              options: [
                { value: 'low', label: 'Low' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High' },
              ],
            },
          ]
        : [],
    );
    const renderChatInput = () =>
      h(
        ChatInput,
        {
          modelValue: draft.value,
          label: 'Native message',
          submitLabel: 'Native send',
          canSubmit: true,
          disabled: disabled.value,
          required: query.has('required'),
          form: 'external',
          configOptions: configOptions.value,
          'onUpdate:modelValue': (value: string) => (draft.value = value),
          onSubmit: (value: string) => submitted.value.push(value),
          onSelectConfig: (change: ChatInputConfigChange) => {
            configOptions.value = configOptions.value.map((option) =>
              option.id === change.optionId
                ? { ...option, currentValue: change.value }
                : option,
            );
          },
          onReset: withModifiers(
            (event: Event) => {
              resets.value++;
              cancelled.value = event.defaultPrevented;
              if (query.has('clear')) draft.value = '';
            },
            ['prevent'],
          ),
        },
        {
          'actions-end': ({ disabled, canSubmit }: ChatInputSlotState) => [
            h(
              Button,
              { type: 'reset', size: 'small', variant: 'outlined', disabled },
              () => 'Reset draft',
            ),
            h(
              'output',
              { 'data-testid': 'slot-state' },
              `${disabled}/${canSubmit}`,
            ),
          ],
        },
      );
    return () =>
      h('main', [
        h('h1', 'Native controlled prompt example'),
        h('form', { id: 'external' }),
        h(
          'button',
          { onClick: () => (disabled.value = !disabled.value) },
          'Toggle local disabled',
        ),
        ...(query.has('teleport')
          ? [
              ...['enabled', 'disabled', 'first legend'].map((name) =>
                h(
                  'button',
                  {
                    onClick: () =>
                      (destination.value =
                        name === 'first legend' ? 'legend' : name),
                  },
                  `Move to ${name}`,
                ),
              ),
              h(
                'button',
                {
                  onClick: () => {
                    if (destination.value === 'enabled')
                      enabledFieldsetDisabled.value =
                        !enabledFieldsetDisabled.value;
                    else
                      disabledFieldsetDisabled.value =
                        !disabledFieldsetDisabled.value;
                  },
                },
                'Toggle destination fieldset',
              ),
              h('fieldset', { disabled: enabledFieldsetDisabled.value }, [
                h('legend', 'Enabled destination'),
                h('div', { id: 'native-destination-enabled' }),
              ]),
              h('fieldset', { disabled: disabledFieldsetDisabled.value }, [
                h('legend', [
                  'Disabled destination',
                  h('div', { id: 'native-destination-legend' }),
                ]),
                h('div', { id: 'native-destination-disabled' }),
              ]),
              h(
                Teleport,
                { to: `#native-destination-${destination.value}`, defer: true },
                [renderChatInput()],
              ),
            ]
          : [
              h('fieldset', { disabled: query.has('fieldset') }, [
                h(
                  'legend',
                  query.has('legend') ? [renderChatInput()] : 'Prompt',
                ),
                ...(query.has('legend') ? [] : [renderChatInput()]),
              ]),
            ]),
        h(
          'output',
          { 'data-testid': 'resets' },
          `${resets.value}/${cancelled.value}`,
        ),
        h(
          'output',
          { 'data-testid': 'submissions' },
          JSON.stringify(submitted.value),
        ),
      ]);
  },
});
const params = new URLSearchParams(location.search);
createApp(
  params.has('agent-turn')
    ? AgentTurnDemo
    : params.has('approval-card')
      ? ApprovalCardDemo
      : params.has('markdown-content')
        ? MarkdownContentDemo
        : params.has('model-picker')
          ? ModelPickerDemo
          : params.has('reasoning-block')
            ? ReasoningBlockDemo
            : params.has('tool-activity')
              ? ToolActivityDemo
              : params.has('transcript')
                ? TranscriptExample
                : params.has('native')
                  ? NativeExample
                  : params.has('user-message')
                    ? UserMessageDemo
                    : Demo,
).mount('#app');
