import {
  Fragment,
  createCommentVNode,
  createTextVNode,
  h,
  type Slot,
} from 'vue';
import { describe, expect, it } from 'vitest';
import { hasRenderableSlotContent } from './slots';

describe('hasRenderableSlotContent', () => {
  it('returns false for undefined, empty, comment-only, whitespace-only, and empty fragment slots', () => {
    expect(hasRenderableSlotContent(undefined)).toBe(false);
    expect(hasRenderableSlotContent((() => []) as Slot)).toBe(false);
    expect(
      hasRenderableSlotContent((() => [createCommentVNode('v-if')]) as Slot),
    ).toBe(false);
    expect(
      hasRenderableSlotContent((() => [createTextVNode(' \n\t ')]) as Slot),
    ).toBe(false);
    expect(
      hasRenderableSlotContent((() => [
        h(Fragment, [createCommentVNode('v-if'), createTextVNode('   ')]),
      ]) as Slot),
    ).toBe(false);
  });

  it('returns true for elements, non-empty text, and nested fragments with renderable children', () => {
    expect(hasRenderableSlotContent((() => [h('span', 'ok')]) as Slot)).toBe(
      true,
    );
    expect(
      hasRenderableSlotContent((() => [createTextVNode('Hello')]) as Slot),
    ).toBe(true);
    expect(
      hasRenderableSlotContent((() => [
        h(Fragment, [createCommentVNode('v-if'), h('code', 'diff')]),
      ]) as Slot),
    ).toBe(true);
  });
});
