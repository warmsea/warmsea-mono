import { createReef, type Reef, type ReefPluginLike } from '@warmsea/reef';
import { webPlugin } from './web-plugin.js';

interface RemotePluginWebBundle {
  readonly jsUrl: string;
  readonly cssUrl?: string;
  readonly revision: number;
}

interface RemotePluginDescriptor {
  readonly id: string;
  readonly status: string;
  readonly web?: RemotePluginWebBundle;
}

interface RemotePluginListResponse {
  readonly revision: number;
  readonly plugins: readonly RemotePluginDescriptor[];
}

type RemotePluginLifecycleEvent =
  | {
      readonly type: 'plugin.loaded';
      readonly revision: number;
      readonly plugin: RemotePluginDescriptor;
    }
  | {
      readonly type: 'plugin.unloaded';
      readonly revision: number;
      readonly pluginId: string;
    };

const DEFAULT_APP_NAME = 'Reef';

export interface BootstrapReefWebOptions {
  readonly mountTarget?: string | Element;
  readonly apiBaseUrl?: string;
  readonly importModule?: (url: string) => Promise<{ default?: unknown }>;
}

export interface ReefWebRuntime {
  readonly reef: Reef;
  dispose(): Promise<void>;
}

function isReefPluginLike(value: unknown): value is ReefPluginLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof (value as { id?: unknown }).id === 'string' &&
    'activate' in value &&
    typeof (value as { activate?: unknown }).activate === 'function'
  );
}

function removePluginStylesheet(pluginId: string): void {
  const links = document.head.querySelectorAll('link[data-reef-plugin]');
  for (const link of links) {
    if (link.getAttribute('data-reef-plugin') === pluginId) {
      link.remove();
    }
  }
}

function injectPluginStylesheet(
  pluginId: string,
  href: string,
): Promise<HTMLLinkElement> {
  removePluginStylesheet(pluginId);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.setAttribute('data-reef-plugin', pluginId);
  link.href = href;

  return new Promise((resolveLink) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolveLink(link);
    };
    link.addEventListener('load', finish, { once: true });
    link.addEventListener('error', finish, { once: true });
    document.head.appendChild(link);
    setTimeout(finish, 3_000);
  });
}

export async function bootstrapReefWeb(
  options: BootstrapReefWebOptions = {},
): Promise<ReefWebRuntime> {
  const apiBaseUrl = (options.apiBaseUrl ?? '').replace(/\/+$/, '');
  const importModule =
    options.importModule ??
    ((url: string) =>
      import(/* @vite-ignore */ url) as Promise<{ default?: unknown }>);

  let resolveInitialSync!: () => void;
  const initialSyncPromise = new Promise<void>((resolve) => {
    resolveInitialSync = resolve;
  });

  const browserReef = createReef();
  await browserReef.load(webPlugin, {
    protected: true,
    config: {
      mountTarget: options.mountTarget,
      apiBaseUrl: apiBaseUrl || window.location.origin,
      initialSyncPromise,
    },
  });

  const loadedRevisions = new Map<string, number>();
  let queue: Promise<void> = Promise.resolve();
  let disposed = false;

  function enqueue(task: () => Promise<void>): void {
    queue = queue
      .then(async () => {
        if (disposed) return;
        await task();
      })
      .catch((error: unknown) => {
        console.error('[reef-web] plugin sync error:', error);
      });
  }

  async function unloadRemotePlugin(pluginId: string): Promise<void> {
    loadedRevisions.delete(pluginId);
    if (browserReef.has(pluginId)) {
      await browserReef.unload(pluginId);
    }
    removePluginStylesheet(pluginId);
  }

  async function loadRemotePlugin(
    descriptor: RemotePluginDescriptor,
  ): Promise<void> {
    if (descriptor.status !== 'active' || !descriptor.web) {
      return;
    }
    const { id, web } = descriptor;
    const currentRev = loadedRevisions.get(id);
    if (currentRev === web.revision && browserReef.has(id)) {
      return;
    }
    if (currentRev !== undefined || browserReef.has(id)) {
      await unloadRemotePlugin(id);
    }

    const cssHref = web.cssUrl
      ? `${apiBaseUrl}${web.cssUrl}?v=${web.revision}`
      : undefined;
    const jsHref = `${apiBaseUrl}${web.jsUrl}?v=${web.revision}`;

    try {
      if (cssHref) {
        await injectPluginStylesheet(id, cssHref);
      }
      const mod = await importModule(jsHref);
      const plugin = mod.default;
      if (!isReefPluginLike(plugin)) {
        throw new Error(
          `Web bundle "${jsHref}" did not export a default Reef plugin.`,
        );
      }
      if (disposed) {
        removePluginStylesheet(id);
        return;
      }
      await browserReef.load(plugin);
      loadedRevisions.set(id, web.revision);
    } catch (error) {
      removePluginStylesheet(id);
      throw error;
    }
  }

  async function syncAppNameFromServer(): Promise<void> {
    let appName = DEFAULT_APP_NAME;
    try {
      const res = await fetch(`${apiBaseUrl}/api/health`);
      if (res.ok) {
        const payload = (await res.json()) as { appName?: unknown };
        if (
          typeof payload?.appName === 'string' &&
          payload.appName.trim().length > 0
        ) {
          appName = payload.appName.trim();
        }
      }
    } catch {
      // Fall back to default app name when /api/health is unreachable.
    }
    if (!disposed) {
      document.title = appName;
    }
  }

  async function syncPluginsFromServer(): Promise<void> {
    const res = await fetch(`${apiBaseUrl}/api/plugins`);
    if (!res.ok) {
      throw new Error(`Failed to fetch /api/plugins (${res.status}).`);
    }
    const payload = (await res.json()) as RemotePluginListResponse;
    const activeWebIds = new Set<string>();

    for (const plugin of payload.plugins) {
      if (disposed) return;
      if (plugin.status === 'active' && plugin.web) {
        activeWebIds.add(plugin.id);
        try {
          await loadRemotePlugin(plugin);
        } catch (error) {
          console.error(
            `[reef-web] failed to load plugin "${plugin.id}":`,
            error,
          );
        }
      }
    }

    for (const loadedId of [...loadedRevisions.keys()]) {
      if (disposed) return;
      if (!activeWebIds.has(loadedId)) {
        try {
          await unloadRemotePlugin(loadedId);
        } catch (error) {
          console.error(
            `[reef-web] failed to unload plugin "${loadedId}":`,
            error,
          );
        }
      }
    }
  }

  let eventSource: EventSource | undefined;
  if (typeof EventSource !== 'undefined') {
    eventSource = new EventSource(`${apiBaseUrl}/api/plugins/events`);
    let needsReconnectSync = false;
    eventSource.addEventListener('error', () => {
      needsReconnectSync = true;
    });
    eventSource.addEventListener('open', () => {
      if (!needsReconnectSync) return;
      needsReconnectSync = false;
      enqueue(() => syncPluginsFromServer());
    });
    eventSource.addEventListener('plugin.loaded', (ev: Event) => {
      const msg = ev as MessageEvent<string>;
      try {
        const parsed = JSON.parse(msg.data) as RemotePluginLifecycleEvent;
        if (parsed.type === 'plugin.loaded') {
          enqueue(() => loadRemotePlugin(parsed.plugin));
        }
      } catch (error) {
        console.error('[reef-web] failed to parse plugin.loaded event:', error);
      }
    });
    eventSource.addEventListener('plugin.unloaded', (ev: Event) => {
      const msg = ev as MessageEvent<string>;
      try {
        const parsed = JSON.parse(msg.data) as RemotePluginLifecycleEvent;
        if (parsed.type === 'plugin.unloaded') {
          enqueue(() => unloadRemotePlugin(parsed.pluginId));
        }
      } catch (error) {
        console.error(
          '[reef-web] failed to parse plugin.unloaded event:',
          error,
        );
      }
    });
  }

  enqueue(async () => {
    try {
      await Promise.all([syncAppNameFromServer(), syncPluginsFromServer()]);
    } finally {
      resolveInitialSync();
    }
  });

  await queue;

  return {
    reef: browserReef,
    async dispose() {
      disposed = true;
      resolveInitialSync();
      eventSource?.close();
      await queue;
      for (const pluginId of [...loadedRevisions.keys()]) {
        removePluginStylesheet(pluginId);
      }
      loadedRevisions.clear();
      await browserReef.dispose();
    },
  };
}
