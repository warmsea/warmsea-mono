<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { WebShellService } from '@warmsea/reef-web';
import {
  Button,
  Heading,
  Input,
  Select,
  Text,
  type SelectOption,
} from '@warmsea/ui-vue';
import {
  isAbsolutePath,
  type ChatSettingsDto,
  type ProviderDescriptorDto,
} from '../protocol.js';
import { createChatApiClient, type ChatApiClient } from './client.js';

const AUTO_PROVIDER_VALUE = '__auto__';

const props = defineProps<{
  apiClient?: ChatApiClient;
  pluginId?: string;
  shell?: WebShellService;
}>();

const client: ChatApiClient =
  props.apiClient ?? createChatApiClient({ baseUrl: props.shell?.apiBaseUrl });

const providers = ref<ProviderDescriptorDto[]>([]);
const savedSettings = ref<ChatSettingsDto>({});

const defaultProvider = ref<string>(AUTO_PROVIDER_VALUE);
const defaultModel = ref<string>('');
const defaultEffort = ref<string>('');
const defaultContextWindow = ref<string>('');
const defaultCwd = ref<string>('');

const loading = ref<boolean>(true);
const saving = ref<boolean>(false);
const statusMessage = ref<string>('');
const errorMessage = ref<string>('');
const cwdError = ref<string>('');

let isUnmounted = false;
let unsubscribePluginEvents: (() => void) | null = null;

const providerOptions = computed<SelectOption[]>(() => {
  const options: SelectOption[] = [
    { value: AUTO_PROVIDER_VALUE, label: 'Auto (first available)' },
    ...providers.value.map((p) => ({
      value: p.id,
      label: p.available ? p.label : `${p.label} (unavailable)`,
      disabled: !p.available,
    })),
  ];

  const currentProvider = defaultProvider.value;
  if (
    currentProvider &&
    currentProvider !== AUTO_PROVIDER_VALUE &&
    !options.some((opt) => opt.value === currentProvider)
  ) {
    options.push({
      value: currentProvider,
      label: `${currentProvider} (not loaded)`,
    });
  }
  return options;
});

const isDirty = computed(() => {
  const normalizedProvider =
    defaultProvider.value === AUTO_PROVIDER_VALUE ? '' : defaultProvider.value;
  return (
    normalizedProvider !== (savedSettings.value.defaultProvider ?? '') ||
    defaultModel.value.trim() !== (savedSettings.value.defaultModel ?? '') ||
    defaultEffort.value.trim() !== (savedSettings.value.defaultEffort ?? '') ||
    defaultContextWindow.value.trim() !==
      (savedSettings.value.defaultContextWindow ?? '') ||
    defaultCwd.value.trim() !== (savedSettings.value.defaultCwd ?? '')
  );
});

function applyFormFromSettings(settings: ChatSettingsDto) {
  defaultProvider.value = settings.defaultProvider ?? AUTO_PROVIDER_VALUE;
  defaultModel.value = settings.defaultModel ?? '';
  defaultEffort.value = settings.defaultEffort ?? '';
  defaultContextWindow.value = settings.defaultContextWindow ?? '';
  defaultCwd.value = settings.defaultCwd ?? '';
}

async function refreshProviders() {
  try {
    const list = await client.listProviders();
    if (!isUnmounted) {
      providers.value = list;
    }
  } catch {
    // Keep existing provider list on transient refresh failure
  }
}

async function handleSave() {
  statusMessage.value = '';
  errorMessage.value = '';
  cwdError.value = '';

  const trimmedCwd = defaultCwd.value.trim();
  if (trimmedCwd.length > 0 && !isAbsolutePath(trimmedCwd)) {
    cwdError.value = 'Default working directory must be an absolute path.';
    errorMessage.value = cwdError.value;
    return;
  }

  saving.value = true;
  try {
    const updated = await client.updateSettings({
      defaultProvider:
        defaultProvider.value === AUTO_PROVIDER_VALUE
          ? null
          : defaultProvider.value,
      defaultModel: defaultModel.value.trim() || null,
      defaultEffort: defaultEffort.value.trim() || null,
      defaultContextWindow: defaultContextWindow.value.trim() || null,
      defaultCwd: trimmedCwd || null,
    });
    if (isUnmounted) return;
    savedSettings.value = updated;
    applyFormFromSettings(updated);
    statusMessage.value = 'Chat defaults saved.';
  } catch (err) {
    if (isUnmounted) return;
    const message =
      err instanceof Error ? err.message : 'Failed to save chat defaults.';
    errorMessage.value = message;
    if (message.toLowerCase().includes('working directory')) {
      cwdError.value = message;
    }
  } finally {
    if (!isUnmounted) {
      saving.value = false;
    }
  }
}

function handleReset() {
  statusMessage.value = '';
  errorMessage.value = '';
  cwdError.value = '';
  applyFormFromSettings(savedSettings.value);
}

function handleProviderChange(value: string | null) {
  defaultProvider.value = value ?? AUTO_PROVIDER_VALUE;
  statusMessage.value = '';
}

function handleCwdInput(value: string) {
  defaultCwd.value = value;
  if (cwdError.value) {
    cwdError.value = '';
  }
  statusMessage.value = '';
}

onMounted(async () => {
  if (client.subscribePluginEvents) {
    unsubscribePluginEvents = client.subscribePluginEvents(() => {
      void refreshProviders();
    });
  }

  try {
    const [providerList, settings] = await Promise.all([
      client.listProviders().catch(() => [] as ProviderDescriptorDto[]),
      client.getSettings(),
    ]);
    if (isUnmounted) return;
    providers.value = providerList;
    savedSettings.value = settings;
    applyFormFromSettings(settings);
  } catch (err) {
    if (isUnmounted) return;
    errorMessage.value =
      err instanceof Error ? err.message : 'Failed to load chat defaults.';
  } finally {
    if (!isUnmounted) {
      loading.value = false;
    }
  }
});

onBeforeUnmount(() => {
  isUnmounted = true;
  if (unsubscribePluginEvents) {
    unsubscribePluginEvents();
    unsubscribePluginEvents = null;
  }
});
</script>

<template>
  <div class="octo-chat-settings" data-testid="chat-settings-section">
    <header class="octo-chat-settings-header">
      <Heading :level="4">Chat</Heading>
      <Text class="octo-chat-settings-subtitle">
        Configure default provider, session options, and working directory for
        new conversations.
      </Text>
    </header>

    <div
      v-if="errorMessage"
      class="octo-chat-settings-error"
      role="alert"
      data-testid="chat-settings-error"
    >
      {{ errorMessage }}
    </div>

    <div
      v-if="statusMessage"
      class="octo-chat-settings-status"
      role="status"
      aria-live="polite"
      data-testid="chat-settings-status"
    >
      {{ statusMessage }}
    </div>

    <form
      class="octo-chat-settings-form"
      novalidate
      @submit.prevent="handleSave"
    >
      <div class="octo-chat-settings-field">
        <label
          class="octo-chat-settings-label"
          for="octo-chat-default-provider"
        >
          Default provider
        </label>
        <Select
          id="octo-chat-default-provider"
          :model-value="defaultProvider"
          :options="providerOptions"
          :disabled="loading || saving"
          data-testid="chat-settings-provider"
          @update:model-value="handleProviderChange"
        />
        <span class="octo-chat-settings-help">
          Pre-selected when starting a new conversation. Falls back to the first
          available provider if unset or unavailable.
        </span>
      </div>

      <div class="octo-chat-settings-field">
        <Input
          id="octo-chat-default-model"
          v-model="defaultModel"
          label="Default model"
          placeholder="e.g. gpt-5 or claude-sonnet-4"
          help-text="Applied to new sessions when the selected provider offers this model."
          :disabled="loading || saving"
          data-testid="chat-settings-model"
          @update:model-value="statusMessage = ''"
        />
      </div>

      <div class="octo-chat-settings-field">
        <Input
          id="octo-chat-default-effort"
          v-model="defaultEffort"
          label="Default effort"
          placeholder="e.g. low, medium, high"
          help-text="Applied to new sessions when the provider supports an effort option."
          :disabled="loading || saving"
          data-testid="chat-settings-effort"
          @update:model-value="statusMessage = ''"
        />
      </div>

      <div class="octo-chat-settings-field">
        <Input
          id="octo-chat-default-context-window"
          v-model="defaultContextWindow"
          label="Default context window"
          placeholder="e.g. 200k"
          help-text="Applied to new sessions when the provider supports a context window option."
          :disabled="loading || saving"
          data-testid="chat-settings-context-window"
          @update:model-value="statusMessage = ''"
        />
      </div>

      <div class="octo-chat-settings-field">
        <Input
          id="octo-chat-default-cwd"
          :model-value="defaultCwd"
          label="Default working directory"
          placeholder="/path/to/workspace"
          help-text="Absolute directory path for new sessions. Leave empty to use the provider default."
          :error-text="cwdError || undefined"
          :disabled="loading || saving"
          data-testid="chat-settings-cwd"
          @update:model-value="handleCwdInput"
        />
      </div>

      <div class="octo-chat-settings-actions">
        <Button
          type="submit"
          variant="primary"
          :disabled="loading || saving"
          data-testid="chat-settings-save"
        >
          {{ saving ? 'Saving…' : 'Save' }}
        </Button>
        <Button
          type="button"
          variant="outlined"
          :disabled="loading || saving || !isDirty"
          data-testid="chat-settings-reset"
          @click="handleReset"
        >
          Reset
        </Button>
      </div>
    </form>
  </div>
</template>
