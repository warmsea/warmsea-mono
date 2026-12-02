import { onMounted, onUnmounted, ref, type Ref } from 'vue';

interface DocumentModality {
  count: number;
  lastPointer: boolean;
  onPointer: () => void;
  onKey: () => void;
}

const modalities = new WeakMap<Document, DocumentModality>();

function acquireModality(doc: Document): DocumentModality {
  let state = modalities.get(doc);
  if (!state) {
    const entry: DocumentModality = {
      count: 0,
      lastPointer: false,
      onPointer: () => {
        entry.lastPointer = true;
      },
      onKey: () => {
        entry.lastPointer = false;
      },
    };
    doc.addEventListener('pointerdown', entry.onPointer, true);
    doc.addEventListener('mousedown', entry.onPointer, true);
    doc.addEventListener('keydown', entry.onKey, true);
    modalities.set(doc, entry);
    state = entry;
  }
  state.count += 1;
  return state;
}

function releaseModality(doc: Document) {
  const state = modalities.get(doc);
  if (!state) return;
  state.count -= 1;
  if (state.count <= 0) {
    doc.removeEventListener('pointerdown', state.onPointer, true);
    doc.removeEventListener('mousedown', state.onPointer, true);
    doc.removeEventListener('keydown', state.onKey, true);
    modalities.delete(doc);
  }
}

export function usePointerFocus(target: Ref<HTMLElement | undefined>) {
  const pointerFocused = ref(false);
  let doc: Document | undefined;
  let state: DocumentModality | undefined;

  onMounted(() => {
    doc = target.value?.ownerDocument;
    if (doc) state = acquireModality(doc);
  });

  onUnmounted(() => {
    if (doc) releaseModality(doc);
    doc = undefined;
    state = undefined;
  });

  function onPointerDown() {
    if (state) state.lastPointer = true;
    if (target.value && doc?.activeElement === target.value) {
      pointerFocused.value = true;
    }
  }

  function onFocus() {
    pointerFocused.value = Boolean(state?.lastPointer);
  }

  function onBlur() {
    pointerFocused.value = false;
  }

  return { pointerFocused, onPointerDown, onFocus, onBlur };
}
