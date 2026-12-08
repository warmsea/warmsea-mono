<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { WebShellService } from '@warmsea/reef-web';
import {
  ModelPicker,
  type ModelPickerChange,
  type ModelPickerOption,
} from '@warmsea/ui-ai';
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
  type SessionConfigOptionDto,
} from '../protocol.js';
import { createChatApiClient, type ChatApiClient } from './client.js';

const AUTO_OPTION_VALUE = '__auto__';

const props = defineProps<{
  apiClient?: ChatApiClient;
  pluginId?: string;
  shell?: WebShellService;
}>();

const client: ChatApiClient =
  props.apiClient ?? createChatApiClient({ baseUrl: props.shell?.apiBaseUrl });

const providers = ref<ProviderDescriptorDto[]>([]);
const savedSettings = ref<ChatSettingsDto>({});

const defaultProvider = ref<string>('');
const defaultModel = ref<string>('');
const defaultEffort = ref<string>('');
const defaultContextWindow = ref<string>('');
const defaultCwd = ref<string>('');

const providerConfigOptions = ref<SessionConfigOptionDto[]>([]);
const loadingConfigOptions = ref<boolean>(false);
const configOptionsError = ref<string>('');

const loading = ref<boolean>(true);
const saving = ref<boolean>(false);
const statusMessage = ref<string>('');
const errorMessage = ref<string>('');
const cwdError = ref<string>('');

let isUnmounted = false;
let unsubscribePluginEvents: (() => void) | null = null;
let configAbortController: AbortController | null = null;
let configRequestSeq = 0;
const configOptionsCache = new Map<string, SessionConfigOptionDto[]>();

function makeConfigCacheKey(providerId: string, model?: string): string {
  return `${providerId}\0${model?.trim() ?? ''}`;
}

function cacheProviderConfigOptions(
  providerId: string,
  model: string | undefined,
  options: SessionConfigOptionDto[],
) {
  configOptionsCache.set(makeConfigCacheKey(providerId, model), options);
  if (!model?.trim()) {
    const modelOption = options.find((opt) => opt.category === 'model');
    if (modelOption?.currentValue) {
      configOptionsCache.set(
        makeConfigCacheKey(providerId, modelOption.currentValue),
        options,
      );
    }
  }
}

function resolveDefaultProvider(
  savedProvider: string | undefined,
  list: readonly ProviderDescriptorDto[],
): string {
  const firstAvailable = list.find((p) => p.available)?.id;
  if (savedProvider) {
    if (list.length === 0) return savedProvider;
    const saved = list.find((p) => p.id === savedProvider);
    if (saved?.available) return savedProvider;
    return firstAvailable ?? savedProvider;
  }
  return firstAvailable ?? list[0]?.id ?? '';
}

const selectedProviderDescriptor = computed(() =>
  defaultProvider.value
    ? providers.value.find((p) => p.id === defaultProvider.value)
    : undefined,
);

const isSelectedProviderAvailable = computed(() =>
  Boolean(selectedProviderDescriptor.value?.available),
);

const providerOptions = computed<SelectOption[]>(() => {
  const options: SelectOption[] = providers.value.map((p) => ({
    value: p.id,
    label: p.available ? p.label : `${p.label} (unavailable)`,
    disabled: !p.available,
  }));

  const currentProvider = defaultProvider.value;
  if (
    currentProvider &&
    !options.some((opt) => opt.value === currentProvider)
  ) {
    options.push({
      value: currentProvider,
      label: `${currentProvider} (not loaded)`,
    });
  }

  if (options.length === 0) {
    options.push({
      value: '',
      label: 'No providers available',
      disabled: true,
    });
  }

  return options;
});

const modelConfigOption = computed(() =>
  providerConfigOptions.value.find(
    (opt) => opt.category === 'model' && opt.options.length > 0,
  ),
);

const nativeAutoModelValue = computed(
  () =>
    modelConfigOption.value?.options.find(
      (choice) => choice.value.toLowerCase() === 'auto',
    )?.value ?? null,
);

const isModelAuto = computed(() => {
  const trimmed = defaultModel.value.trim();
  if (!trimmed) return true;
  return (
    nativeAutoModelValue.value !== null &&
    trimmed === nativeAutoModelValue.value
  );
});

const pickerOptions = computed<ModelPickerOption[]>(() =>
  providerConfigOptions.value
    .filter((opt) => opt.options.length > 0)
    .map((opt) => {
      if (opt.category === 'model') {
        const nativeAuto = opt.options.find(
          (choice) => choice.value.toLowerCase() === 'auto',
        );
        const choices = nativeAuto
          ? opt.options
          : [{ value: AUTO_OPTION_VALUE, label: 'Auto' }, ...opt.options];
        const autoValue = nativeAuto ? nativeAuto.value : AUTO_OPTION_VALUE;
        const currentValue = isModelAuto.value
          ? autoValue
          : choices.some((choice) => choice.value === defaultModel.value)
            ? defaultModel.value
            : autoValue;
        return {
          id: opt.id,
          category: opt.category,
          label: opt.label,
          currentValue,
          options: choices,
        };
      }

      if (
        isModelAuto.value &&
        (opt.category === 'effort' || opt.category === 'context_window')
      ) {
        return {
          id: opt.id,
          category: opt.category,
          label: opt.label,
          currentValue: AUTO_OPTION_VALUE,
          options: [{ value: AUTO_OPTION_VALUE, label: 'Auto' }],
        };
      }

      let currentValue = '';
      if (opt.category === 'effort') {
        currentValue = defaultEffort.value;
      } else if (opt.category === 'context_window') {
        currentValue = defaultContextWindow.value;
      } else {
        currentValue = opt.currentValue;
      }

      const validCurrentValue = opt.options.some(
        (choice) => choice.value === currentValue,
      )
        ? currentValue
        : '';

      return {
        id: opt.id,
        category: opt.category,
        label: opt.label,
        currentValue: validCurrentValue,
        options: opt.options,
      };
    }),
);

const pickerPlaceholder = computed(() => {
  if (!defaultProvider.value) {
    return 'No providers available';
  }
  if (!isSelectedProviderAvailable.value) {
    return 'Provider unavailable';
  }
  if (loadingConfigOptions.value) {
    return 'Loading options…';
  }
  if (configOptionsError.value) {
    return 'Options unavailable';
  }
  if (pickerOptions.value.length === 0) {
    return 'No configurable options';
  }
  return 'Auto';
});

const pickerHint = computed(() => {
  if (!defaultProvider.value) {
    return '';
  }
  if (!isSelectedProviderAvailable.value) {
    return 'Provider unavailable.';
  }
  if (loadingConfigOptions.value) {
    return 'Loading options…';
  }
  if (configOptionsError.value) {
    return configOptionsError.value;
  }
  if (pickerOptions.value.length === 0) {
    return 'No configurable options.';
  }
  return '';
});

const isDirty = computed(() => {
  return (
    defaultProvider.value !== (savedSettings.value.defaultProvider ?? '') ||
    defaultModel.value.trim() !== (savedSettings.value.defaultModel ?? '') ||
    defaultEffort.value.trim() !== (savedSettings.value.defaultEffort ?? '') ||
    defaultContextWindow.value.trim() !==
      (savedSettings.value.defaultContextWindow ?? '') ||
    defaultCwd.value.trim() !== (savedSettings.value.defaultCwd ?? '')
  );
});

function applyFormFromSettings(settings: ChatSettingsDto) {
  defaultProvider.value = resolveDefaultProvider(
    settings.defaultProvider,
    providers.value,
  );
  defaultModel.value = settings.defaultModel ?? '';
  defaultEffort.value = settings.defaultEffort ?? '';
  defaultContextWindow.value = settings.defaultContextWindow ?? '';
  defaultCwd.value = settings.defaultCwd ?? '';
}

function clearModelDefaults() {
  defaultModel.value = '';
  defaultEffort.value = '';
  defaultContextWindow.value = '';
}

function reconcileModelDefaults(
  options: readonly SessionConfigOptionDto[],
  opts?: { applyModelDefaults?: boolean },
) {
  const findOption = (category: string) =>
    options.find((opt) => opt.category === category);

  const isChoiceValid = (
    option: SessionConfigOptionDto | undefined,
    value: string,
  ): boolean =>
    Boolean(option?.options.some((choice) => choice.value === value));

  const modelOption = findOption('model');
  if (defaultModel.value && !isChoiceValid(modelOption, defaultModel.value)) {
    defaultModel.value = '';
  }

  const shouldFillDefaults =
    Boolean(opts?.applyModelDefaults) && defaultModel.value.trim().length > 0;

  const reconcileDependent = (
    category: 'effort' | 'context_window',
    current: string,
  ): string => {
    const option = findOption(category);
    if (current && isChoiceValid(option, current)) {
      return current;
    }
    if (
      shouldFillDefaults &&
      option &&
      isChoiceValid(option, option.currentValue)
    ) {
      return option.currentValue;
    }
    return '';
  };

  defaultEffort.value = reconcileDependent('effort', defaultEffort.value);
  defaultContextWindow.value = reconcileDependent(
    'context_window',
    defaultContextWindow.value,
  );
}

function abortConfigLoad() {
  if (configAbortController) {
    configAbortController.abort();
    configAbortController = null;
  }
}

async function loadProviderConfigOptions(
  providerId: string,
  model?: string,
  opts?: { reconcile?: boolean; applyModelDefaults?: boolean },
) {
  abortConfigLoad();
  const reqSeq = ++configRequestSeq;

  const descriptor = providers.value.find((p) => p.id === providerId);
  if (!providerId || !descriptor?.available) {
    providerConfigOptions.value = [];
    loadingConfigOptions.value = false;
    configOptionsError.value = '';
    if (opts?.reconcile) {
      clearModelDefaults();
    }
    return;
  }

  const cached = configOptionsCache.get(makeConfigCacheKey(providerId, model));
  if (cached) {
    providerConfigOptions.value = cached;
    loadingConfigOptions.value = false;
    configOptionsError.value = '';
    if (opts?.reconcile) {
      reconcileModelDefaults(cached, {
        applyModelDefaults: opts.applyModelDefaults,
      });
    }
    return;
  }

  const controller = new AbortController();
  configAbortController = controller;
  loadingConfigOptions.value = true;
  configOptionsError.value = '';

  try {
    const fetched = await client.getProviderConfigOptions(providerId, {
      model: model || undefined,
      signal: controller.signal,
    });
    if (isUnmounted || reqSeq !== configRequestSeq) return;
    cacheProviderConfigOptions(providerId, model, fetched);
    providerConfigOptions.value = fetched;
    if (opts?.reconcile) {
      reconcileModelDefaults(fetched, {
        applyModelDefaults: opts.applyModelDefaults,
      });
    }
  } catch (err) {
    if (isUnmounted || reqSeq !== configRequestSeq) return;
    if (err instanceof Error && err.name === 'AbortError') return;
    providerConfigOptions.value = [];
    configOptionsError.value =
      err instanceof Error
        ? err.message
        : 'Failed to load provider configuration options.';
    if (opts?.reconcile) {
      clearModelDefaults();
    }
  } finally {
    if (!isUnmounted && reqSeq === configRequestSeq) {
      loadingConfigOptions.value = false;
      if (configAbortController === controller) {
        configAbortController = null;
      }
    }
  }
}

async function refreshProviders() {
  try {
    const list = await client.listProviders();
    if (isUnmounted) return;
    configOptionsCache.clear();
    providers.value = list;
    if (!defaultProvider.value) {
      const resolved = resolveDefaultProvider(
        savedSettings.value.defaultProvider,
        list,
      );
      if (resolved) {
        defaultProvider.value = resolved;
      }
    }
    if (defaultProvider.value) {
      await loadProviderConfigOptions(
        defaultProvider.value,
        defaultModel.value || undefined,
        { reconcile: false },
      );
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
    const modelIsAuto = isModelAuto.value;
    const updated = await client.updateSettings({
      defaultProvider: defaultProvider.value || null,
      defaultModel: modelIsAuto ? null : defaultModel.value.trim() || null,
      defaultEffort: modelIsAuto ? null : defaultEffort.value.trim() || null,
      defaultContextWindow: modelIsAuto
        ? null
        : defaultContextWindow.value.trim() || null,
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
  void loadProviderConfigOptions(
    defaultProvider.value,
    defaultModel.value || undefined,
    { reconcile: false },
  );
}

function handleProviderChange(value: string | null) {
  const nextProvider = value ?? '';
  defaultProvider.value = nextProvider;
  statusMessage.value = '';
  if (!nextProvider) {
    clearModelDefaults();
    abortConfigLoad();
    configRequestSeq++;
    providerConfigOptions.value = [];
    loadingConfigOptions.value = false;
    configOptionsError.value = '';
    return;
  }
  void loadProviderConfigOptions(
    nextProvider,
    defaultModel.value || undefined,
    { reconcile: true },
  );
}

function handlePickerSelect(change: ModelPickerChange) {
  statusMessage.value = '';
  const option = providerConfigOptions.value.find(
    (opt) => opt.id === change.optionId,
  );
  if (!option) return;

  if (option.category === 'model') {
    if (
      change.value === AUTO_OPTION_VALUE ||
      (nativeAutoModelValue.value !== null &&
        change.value === nativeAutoModelValue.value)
    ) {
      clearModelDefaults();
      return;
    }
    defaultModel.value = change.value;
    if (option.currentValue === change.value) {
      reconcileModelDefaults(providerConfigOptions.value, {
        applyModelDefaults: true,
      });
      return;
    }
    void loadProviderConfigOptions(defaultProvider.value, change.value, {
      reconcile: true,
      applyModelDefaults: true,
    });
    return;
  }
  if (isModelAuto.value) return;
  if (option.category === 'effort') {
    defaultEffort.value = change.value;
    return;
  }
  if (option.category === 'context_window') {
    defaultContextWindow.value = change.value;
  }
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
    if (!settings.defaultProvider && defaultProvider.value) {
      try {
        const persisted = await client.updateSettings({
          defaultProvider: defaultProvider.value,
        });
        if (!isUnmounted) {
          savedSettings.value = persisted;
        }
      } catch {
        // Keep selected first available provider in form even if background seed fails
      }
    }
    if (defaultProvider.value) {
      await loadProviderConfigOptions(
        defaultProvider.value,
        defaultModel.value || undefined,
        { reconcile: false },
      );
    }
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
  abortConfigLoad();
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
        Defaults for new conversations.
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
          Provider
        </label>
        <Select
          id="octo-chat-default-provider"
          :model-value="defaultProvider"
          :options="providerOptions"
          :disabled="
            loading || saving || (providers.length === 0 && !defaultProvider)
          "
          data-testid="chat-settings-provider"
          @update:model-value="handleProviderChange"
        />
        <span
          v-if="!loading && providers.length === 0 && !defaultProvider"
          class="octo-chat-settings-help"
        >
          No providers available.
        </span>
      </div>

      <div class="octo-chat-settings-field">
        <span class="octo-chat-settings-label">
          Model &amp; session options
        </span>
        <div
          class="octo-chat-settings-picker-row"
          data-testid="chat-settings-model-picker"
        >
          <ModelPicker
            :options="pickerOptions"
            :disabled="
              loading ||
              saving ||
              loadingConfigOptions ||
              !defaultProvider ||
              !isSelectedProviderAvailable
            "
            variant="outlined"
            size="medium"
            label="Default model and session options"
            :placeholder="pickerPlaceholder"
            @select="handlePickerSelect"
          />
        </div>
        <span
          v-if="pickerHint"
          class="octo-chat-settings-help"
          :class="{
            'octo-chat-settings-help-error': Boolean(configOptionsError),
          }"
          data-testid="chat-settings-model-hint"
        >
          {{ pickerHint }}
        </span>
      </div>

      <div class="octo-chat-settings-field">
        <Input
          id="octo-chat-default-cwd"
          :model-value="defaultCwd"
          label="Working directory"
          placeholder="/path/to/workspace"
          help-text="Absolute path. Leave empty to use the default."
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
