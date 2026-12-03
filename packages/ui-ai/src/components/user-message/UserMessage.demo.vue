<script setup lang="ts">
import { ref } from 'vue';
import { Button, Heading } from '@warmsea/ui-vue';
import { UserMessage } from '@warmsea/ui-ai';

const copied = ref(false);
const longUrl =
  'Can you inspect https://example.com/very/long/unbroken/path/segment/with/many/characters/abcdefghijklmnopqrstuvwxyz0123456789/report.json and summarize the findings?';
</script>

<template>
  <main class="user-message-demo">
    <Heading :level="1">UserMessage demos</Heading>

    <section class="user-message-demo__section" aria-label="Basic messages">
      <UserMessage data-testid="short-message" content="Hi!" />
      <UserMessage
        data-testid="empty-slots-message"
        content="No empty wrappers"
      >
        <template #attachments>
          <span v-if="false">hidden attachment</span>
        </template>
        <template #footer>
          <span v-if="false">hidden footer</span>
        </template>
      </UserMessage>
      <UserMessage
        data-testid="multiline-message"
        :content="'First line of the prompt.\nSecond line with details.'"
      />
      <UserMessage data-testid="long-url-message" :content="longUrl" />
    </section>

    <section
      class="user-message-demo__section"
      aria-label="Attachments and footer slots"
    >
      <UserMessage
        data-testid="slotted-message"
        label="Message with attachments"
        content="Here are the latest logs and screenshots."
      >
        <template #attachments>
          <span class="user-message-demo__chip">error.log</span>
          <span class="user-message-demo__chip">screenshot.png</span>
        </template>
        <template #footer>
          <time datetime="2026-12-02T10:30:00Z">10:30</time>
          <Button size="small" variant="subtle" @click="copied = !copied">
            {{ copied ? 'Copied' : 'Copy' }}
          </Button>
        </template>
      </UserMessage>
    </section>

    <section
      class="user-message-demo__section"
      aria-label="Custom default slot"
    >
      <UserMessage data-testid="custom-slot-message" label="Formatted message">
        Please check <code>packages/ui-ai/src/index.ts</code> before merging.
      </UserMessage>
    </section>

    <section
      class="user-message-demo__section"
      dir="rtl"
      aria-label="RTL message"
    >
      <UserMessage
        data-testid="rtl-message"
        label="رسالة المستخدم"
        content="مرحبا، هل يمكنك مراجعة هذا التغيير؟"
      />
    </section>

    <section
      class="user-message-demo__section user-message-demo__themed"
      aria-label="Nested token override"
    >
      <UserMessage
        data-testid="themed-message"
        content="Message with nested token override."
      />
    </section>
  </main>
</template>

<style>
.user-message-demo {
  display: grid;
  gap: var(--wui-space-4);
  max-inline-size: 48rem;
  padding: var(--wui-space-3);
}

.user-message-demo__section {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-3);
  min-inline-size: 0;
}

.user-message-demo__chip {
  padding-block: var(--wui-space-1);
  padding-inline: var(--wui-space-2);
  border: var(--wui-border-width) solid var(--wui-color-border);
  border-radius: var(--wui-radius-control-small);
  background: var(--wui-color-surface);
  font-size: var(--wui-font-size-control-small);
  line-height: var(--wui-line-height-control);
}

.user-message-demo__themed {
  --wui-color-surface-active: var(--wui-color-primary-container);
}
</style>
