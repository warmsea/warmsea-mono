<script setup lang="ts">
import { ref } from 'vue';
import { Button, Heading, Text } from '@warmsea/ui-vue';
import { ChatInput } from '@warmsea/ui-ai';
const draft = ref('');
const submitted = ref<string[]>([]);
const stopped = ref(0);
const disabled = ref(false);
const readonly = ref(false);
const streaming = ref(false);
const attachment = ref(false);
const fieldsetDisabled = ref(false);
const enlarged = ref(false);
const error = ref('');
const rejectEdits = ref(false);
function update(value: string) {
  if (!rejectEdits.value) draft.value = value;
}
function handleStop() {
  stopped.value++;
  streaming.value = false;
}
</script>
<template>
  <main
    class="chat-input-demo"
    :style="
      enlarged
        ? {
            '--wui-font-size-control': '2rem',
            '--wui-line-height-control': '1.5',
          }
        : {}
    "
  >
    <Heading :level="1">ChatInput demos</Heading>
    <div class="chat-input-demo__controls">
      <Button variant="outlined" @click="disabled = !disabled"
        >Toggle disabled</Button
      >
      <Button variant="outlined" @click="readonly = !readonly"
        >Toggle readonly</Button
      >
      <Button variant="outlined" @click="fieldsetDisabled = !fieldsetDisabled"
        >Toggle fieldset</Button
      >
      <Button variant="outlined" @click="attachment = !attachment"
        >Toggle attachment</Button
      >
      <Button variant="outlined" @click="streaming = !streaming"
        >Toggle streaming</Button
      >
      <Button
        variant="outlined"
        @click="
          draft = Array.from({ length: 30 }, (_, i) => `Draft line ${i}`).join(
            '\n',
          )
        "
        >Long draft</Button
      >
      <Button variant="outlined" @click="draft = 'Short draft'"
        >Short draft</Button
      >
      <Button variant="outlined" @click="enlarged = !enlarged"
        >Toggle font</Button
      >
      <Button variant="outlined" @click="rejectEdits = !rejectEdits"
        >Toggle rejected edits</Button
      >
      <Button
        variant="outlined"
        @click="error = error ? '' : 'Attachment is too large.'"
        >Toggle error</Button
      >
    </div>
    <fieldset :disabled="fieldsetDisabled" class="chat-input-demo__fieldset">
      <legend>Local-only prompt</legend>
      <ChatInput
        :model-value="draft"
        label="Message"
        placeholder="Ask anything…"
        submit-label="Send"
        stop-label="Stop generating"
        :streaming="streaming"
        :disabled="disabled"
        :readonly="readonly"
        :can-submit="Boolean(draft.trim()) || attachment"
        :error-text="error"
        help-text="Your draft is controlled by this demo."
        keyboard-hint="Enter to send. Shift+Enter for a new line."
        @submit="submitted.push($event)"
        @stop="handleStop"
        @update:model-value="update"
      >
        <template #attachments="{ disabled: locked }">
          <Button
            v-if="attachment"
            variant="subtle"
            size="small"
            :disabled="locked"
            @click="attachment = false"
            >Remove local attachment</Button
          >
        </template>
      </ChatInput>
    </fieldset>
    <Text role="status">Submitted {{ submitted.length }} times</Text>
    <Text data-testid="stopped">Stopped {{ stopped }} times</Text>
    <pre data-testid="submitted">{{ submitted.at(-1) }}</pre>
  </main>
</template>
<style>
.chat-input-demo {
  display: grid;
  gap: var(--wui-space-3);
  max-inline-size: 48rem;
  padding: var(--wui-space-3);
}
.chat-input-demo__controls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--wui-space-2);
}
.chat-input-demo__fieldset {
  min-inline-size: 0;
  border: 0;
  padding: 0;
  margin: 0;
}
.chat-input-demo pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
