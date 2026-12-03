import { defineComponent, h, ref } from 'vue';
import { Button } from '@warmsea/ui-vue';
import { ChatTranscript } from '@warmsea/ui-ai';

export const TranscriptExample = defineComponent({
  setup() {
    const query = new URLSearchParams(location.search);
    const empty = ref(query.has('empty'));
    const streaming = ref(query.has('streaming'));
    const rtl = query.has('rtl');
    const customWidth = query.get('maxWidth');
    const transcript = ref<InstanceType<typeof ChatTranscript>>();
    const messages = ref(
      Array.from({ length: 18 }, (_, index) => ({
        id: index + 1,
        text: `Turn ${index + 1}: Conversation message content for scrolling verification.`,
      })),
    );
    const appendMessage = () => {
      empty.value = false;
      const next = messages.value.length + 1;
      messages.value.push({
        id: next,
        text: `Turn ${next}: Newly streamed message content.`,
      });
    };
    const appendBurst = () => {
      for (let i = 0; i < 5; i++) {
        appendMessage();
      }
    };
    return () =>
      h(
        'main',
        {
          dir: rtl ? 'rtl' : 'ltr',
          style: 'display: grid; gap: 1rem; padding: 1rem;',
        },
        [
          h('h1', 'ChatTranscript example'),
          h('div', { style: 'display: flex; gap: 0.5rem; flex-wrap: wrap;' }, [
            h(
              Button,
              { size: 'small', variant: 'outlined', onClick: appendMessage },
              () => 'Append message',
            ),
            h(
              Button,
              { size: 'small', variant: 'outlined', onClick: appendBurst },
              () => 'Append burst',
            ),
            h(
              Button,
              {
                size: 'small',
                variant: 'outlined',
                onClick: () => transcript.value?.scrollToBottom(),
              },
              () => 'Scroll to bottom',
            ),
            h(
              Button,
              {
                size: 'small',
                variant: 'subtle',
                onClick: () => (empty.value = !empty.value),
              },
              () => 'Toggle empty',
            ),
            h(
              Button,
              {
                size: 'small',
                variant: 'subtle',
                onClick: () => (streaming.value = !streaming.value),
              },
              () => 'Toggle streaming',
            ),
          ]),
          h(
            ChatTranscript,
            {
              ref: transcript,
              empty: empty.value,
              streaming: streaming.value,
              label: query.get('label') ?? 'Conversation',
              jumpToLatestLabel: query.get('jumpLabel') ?? 'Jump to latest',
              style: {
                blockSize: '20rem',
                border: '1px solid var(--wui-color-border)',
                borderRadius: 'var(--wui-radius-control)',
                ...(customWidth
                  ? { '--wui-chat-transcript-max-inline-size': customWidth }
                  : {}),
              },
            },
            {
              empty: () =>
                h(
                  'p',
                  { 'data-testid': 'empty-state', style: 'margin: 0;' },
                  'No messages yet',
                ),
              default: () =>
                messages.value.map((message) =>
                  h(
                    'article',
                    {
                      key: message.id,
                      'data-testid': `turn-${message.id}`,
                      style:
                        'padding: 0.75rem 1rem; border-radius: var(--wui-radius-control); background: var(--wui-color-surface-subtle);',
                    },
                    message.text,
                  ),
                ),
            },
          ),
        ],
      );
  },
});
