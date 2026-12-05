<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { Button, Dialog, Heading, Text } from '@warmsea/ui-vue';
import type { PluginDescriptorDto } from '@warmsea/octo-core/protocol';
import type { WebShellService } from '@warmsea/octo-core/web';

const props = defineProps<{
  readonly pluginId: string;
  readonly shell: WebShellService;
}>();

const plugins = ref<PluginDescriptorDto[]>([]);
const loading = ref(true);
const busyPluginIds = ref<Set<string>>(new Set());
const actionError = ref<string | undefined>(undefined);

const cascadeDialogOpen = ref(false);
const cascadeTargetId = ref<string | undefined>(undefined);
const cascadeDependents = ref<string[]>([]);

let eventSource: EventSource | undefined;
let disposed = false;

function apiBase(): string {
  return props.shell.apiBaseUrl.replace(/\/+$/, '');
}

function setBusy(id: string, busy: boolean): void {
  const next = new Set(busyPluginIds.value);
  if (busy) {
    next.add(id);
  } else {
    next.delete(id);
  }
  busyPluginIds.value = next;
}

async function fetchPlugins(): Promise<void> {
  try {
    const res = await fetch(`${apiBase()}/api/plugins`);
    if (!res.ok) {
      throw new Error(`Failed to fetch plugins (${res.status}).`);
    }
    const data = (await res.json()) as { plugins?: PluginDescriptorDto[] };
    if (!disposed && Array.isArray(data.plugins)) {
      plugins.value = data.plugins;
    }
  } catch (error) {
    if (!disposed) {
      actionError.value =
        error instanceof Error ? error.message : 'Failed to load plugins.';
    }
  } finally {
    if (!disposed) {
      loading.value = false;
    }
  }
}

async function readErrorPayload(res: Response): Promise<{
  error?: string;
  message?: string;
  dependents?: string[];
}> {
  try {
    return (await res.json()) as {
      error?: string;
      message?: string;
      dependents?: string[];
    };
  } catch {
    return { message: `Request failed with status ${res.status}.` };
  }
}

async function loadPlugin(id: string): Promise<void> {
  actionError.value = undefined;
  setBusy(id, true);
  try {
    const res = await fetch(
      `${apiBase()}/api/plugins/${encodeURIComponent(id)}/load`,
      { method: 'POST' },
    );
    if (!res.ok) {
      const payload = await readErrorPayload(res);
      actionError.value =
        payload.message ?? `Failed to load plugin "${id}" (${res.status}).`;
    }
    await fetchPlugins();
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : `Failed to load plugin "${id}".`;
  } finally {
    setBusy(id, false);
  }
}

async function reloadPlugin(id: string): Promise<void> {
  actionError.value = undefined;
  setBusy(id, true);
  try {
    const res = await fetch(
      `${apiBase()}/api/plugins/${encodeURIComponent(id)}/reload`,
      { method: 'POST' },
    );
    if (!res.ok) {
      const payload = await readErrorPayload(res);
      actionError.value =
        payload.message ?? `Failed to reload plugin "${id}" (${res.status}).`;
    }
    await fetchPlugins();
  } catch (error) {
    actionError.value =
      error instanceof Error
        ? error.message
        : `Failed to reload plugin "${id}".`;
  } finally {
    setBusy(id, false);
  }
}

async function unloadPlugin(id: string, cascade = false): Promise<void> {
  actionError.value = undefined;
  setBusy(id, true);
  try {
    const res = await fetch(
      `${apiBase()}/api/plugins/${encodeURIComponent(id)}/unload`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cascade }),
      },
    );

    if (res.status === 409) {
      const payload = await readErrorPayload(res);
      if (
        payload.error === 'dependent_plugins_active' &&
        Array.isArray(payload.dependents)
      ) {
        cascadeTargetId.value = id;
        cascadeDependents.value = payload.dependents;
        cascadeDialogOpen.value = true;
        return;
      }
      actionError.value =
        payload.message ?? `Cannot unload plugin "${id}" (${res.status}).`;
      await fetchPlugins();
      return;
    }

    if (!res.ok) {
      const payload = await readErrorPayload(res);
      actionError.value =
        payload.message ?? `Failed to unload plugin "${id}" (${res.status}).`;
    }
    await fetchPlugins();
  } catch (error) {
    actionError.value =
      error instanceof Error
        ? error.message
        : `Failed to unload plugin "${id}".`;
  } finally {
    setBusy(id, false);
  }
}

function cancelCascadeUnload(): void {
  cascadeDialogOpen.value = false;
  cascadeTargetId.value = undefined;
  cascadeDependents.value = [];
}

async function confirmCascadeUnload(): Promise<void> {
  const target = cascadeTargetId.value;
  cascadeDialogOpen.value = false;
  cascadeTargetId.value = undefined;
  cascadeDependents.value = [];
  if (!target) return;
  await unloadPlugin(target, true);
}

onMounted(() => {
  void fetchPlugins();
  if (typeof EventSource !== 'undefined') {
    eventSource = new EventSource(`${apiBase()}/api/plugins/events`);
    const onLifecycle = (): void => {
      void fetchPlugins();
    };
    eventSource.addEventListener('plugin.loaded', onLifecycle);
    eventSource.addEventListener('plugin.unloaded', onLifecycle);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  eventSource?.close();
});
</script>

<template>
  <div class="octo-plugins-section" data-testid="plugins-settings">
    <header class="octo-plugins-header">
      <Heading :level="4">Plugins</Heading>
      <Text class="octo-plugins-subtitle">
        Manage loaded plugins, inspect health and dependencies, and hot reload
        at runtime.
      </Text>
    </header>

    <div
      v-if="actionError"
      class="octo-plugins-error"
      role="alert"
      data-testid="plugins-error"
    >
      <Text>{{ actionError }}</Text>
    </div>

    <div v-if="loading" class="octo-plugins-loading">
      <Text>Loading plugins…</Text>
    </div>

    <ul v-else class="octo-plugins-list" data-testid="plugins-list">
      <li
        v-for="plugin in plugins"
        :key="plugin.id"
        class="octo-plugin-card"
        :data-testid="`plugin-item-${plugin.id}`"
      >
        <div class="octo-plugin-card-main">
          <div class="octo-plugin-card-title-row">
            <Text as="span" weight="semibold">
              {{ plugin.name ?? plugin.id }}
            </Text>
            <code
              v-if="plugin.name && plugin.name !== plugin.id"
              class="octo-plugin-id"
            >
              {{ plugin.id }}
            </code>
            <span v-if="plugin.version" class="octo-plugin-version">
              v{{ plugin.version }}
            </span>
          </div>

          <div class="octo-plugin-badges">
            <span
              class="octo-plugin-badge"
              :class="`octo-plugin-badge--status-${plugin.status}`"
              :data-testid="`plugin-status-${plugin.id}`"
            >
              {{ plugin.status }}
            </span>

            <span
              v-if="plugin.health"
              class="octo-plugin-badge"
              :class="`octo-plugin-badge--health-${plugin.health.status}`"
              :data-testid="`plugin-health-${plugin.id}`"
            >
              {{ plugin.health.status }}
            </span>

            <span
              v-if="plugin.protected"
              class="octo-plugin-badge octo-plugin-badge--protected"
              :data-testid="`plugin-protected-${plugin.id}`"
            >
              protected
            </span>
          </div>

          <div
            v-if="plugin.dependents && plugin.dependents.length > 0"
            class="octo-plugin-meta"
            :data-testid="`plugin-dependents-${plugin.id}`"
          >
            Dependents: {{ plugin.dependents.join(', ') }}
          </div>

          <div
            v-if="plugin.error"
            class="octo-plugin-card-error"
            :data-testid="`plugin-error-${plugin.id}`"
          >
            {{ plugin.error }}
          </div>
        </div>

        <div v-if="!plugin.protected" class="octo-plugin-actions">
          <template v-if="plugin.status === 'active'">
            <Button
              variant="outlined"
              size="small"
              :disabled="busyPluginIds.has(plugin.id)"
              :data-testid="`plugin-reload-${plugin.id}`"
              @click="reloadPlugin(plugin.id)"
            >
              Reload
            </Button>
            <Button
              variant="outlined"
              size="small"
              :disabled="busyPluginIds.has(plugin.id)"
              :data-testid="`plugin-unload-${plugin.id}`"
              @click="unloadPlugin(plugin.id, false)"
            >
              Unload
            </Button>
          </template>
          <template v-else>
            <Button
              variant="primary"
              size="small"
              :disabled="busyPluginIds.has(plugin.id)"
              :data-testid="`plugin-load-${plugin.id}`"
              @click="loadPlugin(plugin.id)"
            >
              Load
            </Button>
          </template>
        </div>
      </li>
    </ul>

    <Dialog
      v-model="cascadeDialogOpen"
      title="Unload dependent plugins?"
      data-testid="cascade-unload-dialog"
    >
      <Text>
        Unloading <strong>{{ cascadeTargetId }}</strong> also requires unloading
        the following active dependent plugins:
      </Text>
      <ul class="octo-plugins-dependents-list" data-testid="cascade-dependents">
        <li v-for="dep in cascadeDependents" :key="dep">{{ dep }}</li>
      </ul>
      <template #footer>
        <Button
          variant="outlined"
          data-testid="cascade-cancel"
          @click="cancelCascadeUnload"
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          data-testid="cascade-confirm"
          @click="confirmCascadeUnload"
        >
          Unload all
        </Button>
      </template>
    </Dialog>
  </div>
</template>
