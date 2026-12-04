import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createReef,
  type LoadEntry,
  type LoadOptions,
  type PluginLogger,
  type Reef,
  type ReefPlugin,
  type ReefPluginLike,
  type UnloadOptions,
} from '@warmsea/reef';
import { defaultDataDir, loadCoreConfig } from './config.js';
import {
  minimumServerPlugin,
  type CorePluginLifecycleEvent,
  type CoreRuntimeBridge,
} from './minimum-server.js';
import { serverInfoService, type RouteValidationError } from './server.js';

export interface OctoCoreOptions {
  readonly host?: '127.0.0.1' | 'localhost' | '::1';
  readonly port?: number;
  readonly dataDir?: string;
  readonly allowedOrigins?: readonly string[];
  readonly maxBodyBytes?: number;
  readonly webDir?: string | false;
  readonly plugins?: readonly (ReefPluginLike | LoadEntry)[];
  readonly logger?: PluginLogger;
  readonly healthTimeoutMs?: number;
}

export interface OctoCore {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly dataDir: string;
  readonly reef: Reef;
  load<TConfig = unknown>(
    plugin: ReefPlugin<TConfig>,
    options?: LoadOptions<TConfig>,
  ): Promise<void>;
  unload(id: string, options?: UnloadOptions): Promise<void>;
  close(): Promise<void>;
}

function resolveDefaultWebDir(): string | undefined {
  const sibling = resolve(import.meta.dirname, 'web');
  if (existsSync(join(sibling, 'index.html'))) {
    return sibling;
  }
  const distSibling = resolve(import.meta.dirname, '..', 'dist', 'web');
  if (existsSync(join(distSibling, 'index.html'))) {
    return distSibling;
  }
  return undefined;
}

function isLoadEntry(entry: ReefPluginLike | LoadEntry): entry is LoadEntry {
  return 'plugin' in entry && typeof entry.plugin === 'object';
}

export async function createOctoCore(
  options: OctoCoreOptions = {},
): Promise<OctoCore> {
  const dataDir = options.dataDir ?? defaultDataDir();
  const fileConfig = loadCoreConfig(dataDir);

  const host = options.host ?? fileConfig.host;
  const port = options.port ?? fileConfig.port;
  const allowedOrigins = [
    ...(options.allowedOrigins ?? fileConfig.allowedOrigins),
  ];
  const maxBodyBytes = options.maxBodyBytes ?? fileConfig.maxBodyBytes;

  const reef = createReef({
    logger: options.logger,
    healthTimeoutMs: options.healthTimeoutMs,
  });

  const lifecycleListeners = new Set<
    (event: CorePluginLifecycleEvent) => void
  >();
  let inspectRejectedRoute:
    ((pluginId: string) => RouteValidationError | undefined) | undefined;

  const runtimeBridge: CoreRuntimeBridge = {
    listPlugins: () => reef.list(),
    getHealth: () => reef.health(),
    onPluginChange(listener) {
      lifecycleListeners.add(listener);
      return () => {
        lifecycleListeners.delete(listener);
      };
    },
    setRouteValidator(inspector) {
      inspectRejectedRoute = inspector;
    },
  };

  function emitLifecycle(event: CorePluginLifecycleEvent): void {
    for (const listener of [...lifecycleListeners]) {
      try {
        listener(event);
      } catch {
        // ignore listener errors
      }
    }
  }

  function pluginDataDir(pluginId: string): string {
    return join(dataDir, 'plugins', pluginId);
  }

  const defaultStaticDir =
    options.webDir === false
      ? undefined
      : (options.webDir ?? resolveDefaultWebDir());

  try {
    await reef.load(minimumServerPlugin, {
      protected: true,
      dataDir: pluginDataDir(minimumServerPlugin.id),
      config: {
        host,
        port,
        allowedOrigins,
        maxBodyBytes,
        ...(defaultStaticDir !== undefined ? { defaultStaticDir } : {}),
        runtime: runtimeBridge,
      },
    });

    const callerPlugins = options.plugins ?? [];
    if (callerPlugins.length > 0) {
      const entries: LoadEntry[] = callerPlugins.map((item) => {
        const entry: LoadEntry = isLoadEntry(item) ? item : { plugin: item };
        const id = entry.plugin.id;
        return {
          ...entry,
          config:
            entry.config !== undefined ? entry.config : fileConfig.plugins[id],
          dataDir: entry.dataDir ?? pluginDataDir(id),
        };
      });

      await reef.loadAll(entries);

      for (const entry of entries) {
        const routeError = inspectRejectedRoute?.(entry.plugin.id);
        if (routeError) {
          throw routeError;
        }
      }
    }
  } catch (error) {
    await reef.dispose();
    throw error;
  }

  const serverInfo = reef.service(serverInfoService);
  if (!serverInfo) {
    await reef.dispose();
    throw new Error('minimumServerPlugin did not provide serverInfoService.');
  }

  return {
    url: serverInfo.url,
    host: serverInfo.host,
    port: serverInfo.port,
    dataDir,
    reef,

    async load<TConfig = unknown>(
      plugin: ReefPlugin<TConfig>,
      loadOptions?: LoadOptions<TConfig>,
    ): Promise<void> {
      const resolvedDataDir = loadOptions?.dataDir ?? pluginDataDir(plugin.id);
      const resolvedConfig =
        loadOptions?.config !== undefined
          ? loadOptions.config
          : fileConfig.plugins[plugin.id];

      await reef.load(plugin, {
        ...loadOptions,
        config: resolvedConfig,
        dataDir: resolvedDataDir,
      });

      const routeError = inspectRejectedRoute?.(plugin.id);
      if (routeError) {
        await reef.unload(plugin.id, { cascade: false });
        throw routeError;
      }

      emitLifecycle({ type: 'plugin.loaded', pluginId: plugin.id });
    },

    async unload(id: string, unloadOptions?: UnloadOptions): Promise<void> {
      const beforeIds = reef.list().map((p) => p.id);
      await reef.unload(id, unloadOptions);
      const afterIds = new Set(reef.list().map((p) => p.id));
      for (const prevId of beforeIds) {
        if (!afterIds.has(prevId)) {
          emitLifecycle({ type: 'plugin.unloaded', pluginId: prevId });
        }
      }
    },

    async close(): Promise<void> {
      await reef.dispose();
      lifecycleListeners.clear();
    },
  };
}
