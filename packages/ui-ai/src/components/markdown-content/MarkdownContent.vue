<script setup lang="ts">
import {
  computed,
  defineComponent,
  h,
  type PropType,
  type VNodeChild,
} from 'vue';
import {
  parseMarkdown,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from './markdownParser';

export interface MarkdownContentProps {
  content: string;
}

const props = defineProps<MarkdownContentProps>();

const blocks = computed(() => parseMarkdown(props.content));

function renderInline(nodes: MarkdownInlineNode[]): VNodeChild[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return node.value;
      case 'strong':
        return h(
          'strong',
          { key: index, class: 'wui-markdown-content__strong' },
          renderInline(node.children),
        );
      case 'emphasis':
        return h(
          'em',
          { key: index, class: 'wui-markdown-content__em' },
          renderInline(node.children),
        );
      case 'strikethrough':
        return h(
          'del',
          { key: index, class: 'wui-markdown-content__del' },
          renderInline(node.children),
        );
      case 'code':
        return h(
          'code',
          { key: index, class: 'wui-markdown-content__inline-code' },
          node.value,
        );
      case 'link': {
        const isMailto = node.href.startsWith('mailto:');
        return h(
          'a',
          {
            key: index,
            class: 'wui-markdown-content__link',
            href: node.href,
            target: isMailto ? undefined : '_blank',
            rel: 'noopener noreferrer',
          },
          renderInline(node.children),
        );
      }
      case 'line-break':
        return h('br', { key: index });
    }
  });
}

function renderBlocks(nodes: MarkdownBlockNode[]): VNodeChild[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'heading': {
        const tag = `h${node.level}` as const;
        return h(
          tag,
          {
            key: index,
            class: [
              'wui-markdown-content__heading',
              `wui-markdown-content__heading--${node.level}`,
            ],
          },
          renderInline(node.children),
        );
      }
      case 'paragraph':
        return h(
          'p',
          { key: index, class: 'wui-markdown-content__paragraph' },
          renderInline(node.children),
        );
      case 'code-block':
        return h(
          'div',
          { key: index, class: 'wui-markdown-content__code-block' },
          [
            node.language
              ? h('div', { class: 'wui-markdown-content__code-header' }, [
                  h(
                    'span',
                    { class: 'wui-markdown-content__code-language' },
                    node.language,
                  ),
                ])
              : null,
            h('pre', { class: 'wui-markdown-content__pre', tabindex: 0 }, [
              h(
                'code',
                {
                  class: 'wui-markdown-content__code',
                  'data-language': node.language || undefined,
                },
                node.code,
              ),
            ]),
          ],
        );
      case 'blockquote':
        return h(
          'blockquote',
          { key: index, class: 'wui-markdown-content__blockquote' },
          renderBlocks(node.children),
        );
      case 'list': {
        const tag = node.ordered ? 'ol' : 'ul';
        return h(
          tag,
          {
            key: index,
            class: [
              'wui-markdown-content__list',
              node.ordered
                ? 'wui-markdown-content__list--ordered'
                : 'wui-markdown-content__list--unordered',
            ],
            start: node.ordered && node.start !== 1 ? node.start : undefined,
          },
          node.items.map((item, itemIndex) =>
            h(
              'li',
              { key: itemIndex, class: 'wui-markdown-content__list-item' },
              renderBlocks(item.children),
            ),
          ),
        );
      }
      case 'thematic-break':
        return h('hr', { key: index, class: 'wui-markdown-content__hr' });
    }
  });
}

const MarkdownTree = defineComponent({
  name: 'MarkdownTree',
  props: {
    blocks: {
      type: Array as PropType<MarkdownBlockNode[]>,
      required: true,
    },
  },
  setup(treeProps) {
    return () => renderBlocks(treeProps.blocks);
  },
});
</script>

<template>
  <div class="wui-markdown-content">
    <MarkdownTree :blocks="blocks" />
  </div>
</template>

<style>
.wui-markdown-content {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-3);
  inline-size: 100%;
  min-inline-size: 0;
  color: var(--wui-color-text);
  font-family: var(--wui-font-family);
  font-size: var(--wui-font-size);
  font-weight: var(--wui-font-weight-regular);
  line-height: var(--wui-line-height);
  overflow-wrap: anywhere;
}

.wui-markdown-content__paragraph {
  margin: 0;
}

.wui-markdown-content__heading {
  margin: 0;
  font-weight: var(--wui-font-weight-semibold);
  line-height: var(--wui-line-height-heading);
}

.wui-markdown-content__heading--1 {
  font-size: var(--wui-font-size-heading-1);
}

.wui-markdown-content__heading--2 {
  font-size: var(--wui-font-size-heading-2);
}

.wui-markdown-content__heading--3 {
  font-size: var(--wui-font-size-heading-3);
}

.wui-markdown-content__heading--4 {
  font-size: var(--wui-font-size-heading-4);
}

.wui-markdown-content__heading--5 {
  font-size: var(--wui-font-size-heading-5);
}

.wui-markdown-content__heading--6 {
  font-size: var(--wui-font-size-heading-6);
}

.wui-markdown-content__strong {
  font-weight: var(--wui-font-weight-semibold);
}

.wui-markdown-content__em {
  font-style: italic;
}

.wui-markdown-content__del {
  text-decoration: line-through;
}

.wui-markdown-content__inline-code {
  padding-block: 0.1em;
  padding-inline: var(--wui-space-1);
  border-radius: var(--wui-radius-control-small);
  background: var(--wui-color-surface-active);
  color: var(--wui-color-text);
  font-family:
    ui-monospace, 'Cascadia Mono', 'Segoe UI Mono', Menlo, Consolas, monospace;
  font-size: var(--wui-font-size-control);
  overflow-wrap: break-word;
}

.wui-markdown-content__code-block {
  box-sizing: border-box;
  inline-size: 100%;
  min-inline-size: 0;
  border: var(--wui-border-width) solid var(--wui-color-border);
  border-radius: var(--wui-radius-control);
  background: var(--wui-color-surface-subtle);
  overflow: hidden;
}

.wui-markdown-content__code-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-block: var(--wui-space-1);
  padding-inline: var(--wui-space-3);
  border-block-end: var(--wui-border-width) solid var(--wui-color-border);
  background: var(--wui-color-surface-active);
}

.wui-markdown-content__code-language {
  color: var(--wui-color-text);
  font-family:
    ui-monospace, 'Cascadia Mono', 'Segoe UI Mono', Menlo, Consolas, monospace;
  font-size: var(--wui-font-size-control-small);
  font-weight: var(--wui-font-weight-semibold);
  line-height: var(--wui-line-height-control);
}

.wui-markdown-content__pre {
  box-sizing: border-box;
  margin: 0;
  padding-block: var(--wui-space-3);
  padding-inline: var(--wui-space-3);
  inline-size: 100%;
  max-inline-size: 100%;
  overflow-x: auto;
  color: var(--wui-color-text);
  font-family:
    ui-monospace, 'Cascadia Mono', 'Segoe UI Mono', Menlo, Consolas, monospace;
  font-size: var(--wui-font-size-control);
  line-height: var(--wui-line-height-control);
  overflow-wrap: normal;
  word-break: normal;
}

.wui-markdown-content__pre:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: calc(var(--wui-focus-width) * -1);
}

.wui-markdown-content__code {
  font-family: inherit;
  white-space: pre;
}

.wui-markdown-content__list {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-1);
  margin: 0;
  padding-inline-start: var(--wui-space-5);
}

.wui-markdown-content__list--unordered {
  list-style-type: disc;
}

.wui-markdown-content__list--ordered {
  list-style-type: decimal;
}

.wui-markdown-content__list-item {
  display: list-item;
  min-inline-size: 0;
}

.wui-markdown-content__list-item > .wui-markdown-content__list {
  margin-block-start: var(--wui-space-1);
}

.wui-markdown-content__blockquote {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-2);
  margin: 0;
  padding-block: var(--wui-space-1);
  padding-inline-start: var(--wui-space-3);
  border-inline-start: calc(var(--wui-border-width) * 3) solid
    var(--wui-color-border);
  color: var(--wui-color-text);
}

.wui-markdown-content__hr {
  inline-size: 100%;
  block-size: 0;
  margin: 0;
  border: 0;
  border-block-start: var(--wui-border-width) solid var(--wui-color-border);
}

.wui-markdown-content__link {
  color: var(--wui-color-primary);
  text-decoration: underline;
  text-underline-offset: 0.15em;
  border-radius: var(--wui-radius-control-small);
}

.wui-markdown-content__link:hover {
  color: var(--wui-color-primary-hover);
}

.wui-markdown-content__link:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: var(--wui-focus-offset);
}

@media (forced-colors: active) {
  .wui-markdown-content__inline-code,
  .wui-markdown-content__code-block {
    border: var(--wui-border-width) solid CanvasText;
  }
}
</style>
