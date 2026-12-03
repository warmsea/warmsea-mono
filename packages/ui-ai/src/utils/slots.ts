import { Comment, Fragment, Text, type Slot, type VNode } from 'vue';

export function hasRenderableVNodes(vnodes: VNode[] | undefined): boolean {
  if (!vnodes) return false;
  return vnodes.some((node) => {
    if (node.type === Comment) return false;
    if (node.type === Text) {
      return String(node.children ?? '').trim().length > 0;
    }
    if (node.type === Fragment) {
      return (
        Array.isArray(node.children) &&
        hasRenderableVNodes(node.children as VNode[])
      );
    }
    return true;
  });
}

export function hasRenderableSlotContent(
  slot: Slot | undefined,
  props?: Record<string, unknown>,
): boolean {
  if (!slot) return false;
  return hasRenderableVNodes(slot(props));
}
