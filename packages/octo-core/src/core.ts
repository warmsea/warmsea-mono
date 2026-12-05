import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createReef,
  PluginAlreadyLoadedError,
  PluginNotFoundError,
  PluginProtectedError,
  type LoadEntry,
  type LoadOptions,
  type PluginLogger,
  type PluginSummary,
  type Reef,
  type ReefPlugin,
  type ReefPluginLike,
  type UnloadOptions,
} from '@warmsea/reef';
import {
  defaultDataDir,
  extractPluginConfig,
  loadCoreConfig,
  persistPluginEnabledStates,
} from './config.js';
import {
  serverPlugin,
  type CoreCatalogPluginSummary,
  type CorePluginLifecycleEvent,
  type CoreRuntimeBridge,
} from './server-plugin.js';
import { serverInfoService, type RouteValidationError } from './server.js';

export interface OctoCoreLoadEntry extends LoadEntry {
  readonly enabled?: boolean;
}

export interface OctoCoreOptions {
  readonly host?: '127.0.0.1' | 'localhost' | '::1';
  readonly port?: number;
  readonly dataDir?: string;
  readonly allowedOrigins?: readonly string[];
  readonly maxBodyBytes?: number;
  readonly webDir?: string | false;
  readonly plugins?: readonly (ReefPluginLike | OctoCoreLoadEntry)[];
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
  loadById(id: string): Promise<void>;
  unload(id: string, options?: UnloadOptions): Promise<void>;
  reload(id: string): Promise<void>;
  close(): Promise<void>;
}

interface CatalogRecord {
  readonly plugin: ReefPluginLike;
  readonly defaultConfig?: unknown;
  readonly protected: boolean;
  readonly dataDir: string;
  lastError?: string;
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

function isLoadEntry(
  entry: ReefPluginLike | OctoCoreLoadEntry,
): entry is OctoCoreLoadEntry {
  return 'plugin' in entry && typeof entry.plugin === 'object';
}

function computeActiveDependents(
  activeSummaries: readonly PluginSummary[],
): Map<string, string[]> {
  const serviceProviders = new Map<string, string>();
  for (const summary of activeSummaries) {
    for (const serviceId of summary.provides) {
      serviceProviders.set(serviceId, summary.id);
    }
  }

  const dependentsMap = new Map<string, Set<string>>();
  for (const summary of activeSummaries) {
    for (const reqServiceId of summary.requires) {
      const providerId = serviceProviders.get(reqServiceId);
      if (providerId && providerId !== summary.id) {
        let deps = dependentsMap.get(providerId);
        if (!deps) {
          deps = new Set();
          dependentsMap.set(providerId, deps);
        }
        deps.add(summary.id);
      }
    }
  }

  const result = new Map<string, string[]>();
  for (const [providerId, deps] of dependentsMap) {
    result.set(providerId, [...deps].sort());
  }
  return result;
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

  const catalog = new Map<string, CatalogRecord>();
  const lifecycleListeners = new Set<
    (event: CorePluginLifecycleEvent) => void
  >();
  let inspectRejectedRoute:
    ((pluginId: string) => RouteValidationError | undefined) | undefined;
  let persistQueue: Promise<void> = Promise.resolve();

  function enqueuePersist(
    updates: Readonly<Record<string, boolean>>,
  ): Promise<void> {
    const next = persistQueue.then(() =>
      persistPluginEnabledStates(dataDir, updates),
    );
    persistQueue = next.catch(() => {});
    return next;
  }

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

  function listCatalogPlugins(): CoreCatalogPluginSummary[] {
    const activeSummaries = reef.list();
    const activeById = new Map<string, PluginSummary>(
      activeSummaries.map((s) => [s.id, s]),
    );
    const dependentsMap = computeActiveDependents(activeSummaries);
    const orderedIds: string[] = [];
    const seen = new Set<string>();

    const addId = (id: string): void => {
      if (!seen.has(id)) {
        seen.add(id);
        orderedIds.push(id);
      }
    };

    if (activeById.has(serverPlugin.id)) {
      addId(serverPlugin.id);
    }
    for (const id of catalog.keys()) {
      addId(id);
    }
    for (const summary of activeSummaries) {
      addId(summary.id);
    }

    const result: CoreCatalogPluginSummary[] = [];
    for (const id of orderedIds) {
      const active = activeById.get(id);
      if (active) {
        result.push({
          ...active,
          dependents: dependentsMap.get(id) ?? [],
        });
        continue;
      }
      const record = catalog.get(id);
      if (!record) continue;
      result.push({
        id: record.plugin.id,
        ...(record.plugin.name !== undefined
          ? { name: record.plugin.name }
          : {}),
        ...(record.plugin.version !== undefined
          ? { version: record.plugin.version }
          : {}),
        status: record.lastError ? 'failed' : 'unloaded',
        protected: record.protected,
        provides: (record.plugin.provides ?? []).map((t) => t.id),
        requires: (record.plugin.requires ?? []).map((t) => t.id),
        optional: (record.plugin.optional ?? []).map((t) => t.id),
        dependents: [],
        ...(record.lastError ? { error: record.lastError } : {}),
      });
    }
    return result;
  }

  async function loadById(id: string): Promise<void> {
    const record = catalog.get(id);
    if (!record) {
      throw new PluginNotFoundError(id);
    }

    const latestConfig = loadCoreConfig(dataDir);
    const { config: filePluginConfig } = extractPluginConfig(
      latestConfig.plugins[id],
    );
    const resolvedConfig =
      filePluginConfig !== undefined ? filePluginConfig : record.defaultConfig;

    try {
      await reef.load(record.plugin as ReefPlugin<unknown>, {
        config: resolvedConfig,
        protected: record.protected,
        dataDir: record.dataDir,
      });

      const routeError = inspectRejectedRoute?.(id);
      if (routeError) {
        await reef.unload(id, { cascade: false });
        throw routeError;
      }
    } catch (error) {
      if (!(error instanceof PluginAlreadyLoadedError)) {
        record.lastError =
          error instanceof Error ? error.message : String(error);
      }
      throw error;
    }

    record.lastError = undefined;
    await enqueuePersist({ [id]: true });
    emitLifecycle({ type: 'plugin.loaded', pluginId: id });
  }

  async function unloadInternal(
    id: string,
    unloadOptions?: UnloadOptions,
  ): Promise<readonly string[]> {
    const beforeIds = reef.list().map((p) => p.id);
    await reef.unload(id, unloadOptions);
    const afterIds = new Set(reef.list().map((p) => p.id));
    const unloaded = beforeIds.filter((prevId) => !afterIds.has(prevId));

    const updates: Record<string, boolean> = {};
    for (const unloadedId of unloaded) {
      const record = catalog.get(unloadedId);
      if (record) {
        record.lastError = undefined;
      }
      updates[unloadedId] = false;
    }

    await enqueuePersist(updates);
    for (const unloadedId of unloaded) {
      emitLifecycle({ type: 'plugin.unloaded', pluginId: unloadedId });
    }
    return unloaded;
  }

  async function reloadById(id: string): Promise<void> {
    if (reef.get(id)?.protected) {
      throw new PluginProtectedError(id);
    }
    const record = catalog.get(id);
    if (!record) {
      throw new PluginNotFoundError(id);
    }
    if (record.protected) {
      throw new PluginProtectedError(id);
    }
    if (!reef.has(id)) {
      await loadById(id);
      return;
    }

    const beforeIds = reef.list().map((p) => p.id);
    await reef.unload(id, { cascade: true });
    const afterIds = new Set(reef.list().map((p) => p.id));
    const unloaded = beforeIds.filter((prevId) => !afterIds.has(prevId));

    for (const unloadedId of unloaded) {
      emitLifecycle({ type: 'plugin.unloaded', pluginId: unloadedId });
    }

    const latestConfig = loadCoreConfig(dataDir);
    const entriesToReload: LoadEntry[] = [];
    for (const pluginId of unloaded) {
      const entryRecord = catalog.get(pluginId);
      if (!entryRecord) continue;
      const { config: filePluginConfig } = extractPluginConfig(
        latestConfig.plugins[pluginId],
      );
      const resolvedConfig =
        filePluginConfig !== undefined
          ? filePluginConfig
          : entryRecord.defaultConfig;
      entriesToReload.push({
        plugin: entryRecord.plugin,
        config: resolvedConfig,
        protected: entryRecord.protected,
        dataDir: entryRecord.dataDir,
      });
    }

    try {
      await reef.loadAll(entriesToReload);
      for (const entry of entriesToReload) {
        const routeError = inspectRejectedRoute?.(entry.plugin.id);
        if (routeError) {
          throw routeError;
        }
      }
    } catch (error) {
      record.lastError = error instanceof Error ? error.message : String(error);
      for (const entry of entriesToReload) {
        if (reef.has(entry.plugin.id)) {
          await reef.unload(entry.plugin.id, { cascade: true }).catch(() => {});
        }
      }
      throw error;
    }

    const updates: Record<string, boolean> = {};
    for (const entry of entriesToReload) {
      const entryRecord = catalog.get(entry.plugin.id);
      if (entryRecord) {
        entryRecord.lastError = undefined;
      }
      updates[entry.plugin.id] = true;
    }

    await enqueuePersist(updates);
    for (const entry of entriesToReload) {
      emitLifecycle({ type: 'plugin.loaded', pluginId: entry.plugin.id });
    }
  }

  const runtimeBridge: CoreRuntimeBridge = {
    listPlugins: () => listCatalogPlugins(),
    getHealth: () => reef.health(),
    loadPlugin: (id) => loadById(id),
    unloadPlugin: (id, unloadOptions) => unloadInternal(id, unloadOptions),
    reloadPlugin: (id) => reloadById(id),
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

  const defaultStaticDir =
    options.webDir === false
      ? undefined
      : (options.webDir ?? resolveDefaultWebDir());

  try {
    await reef.load(serverPlugin, {
      protected: true,
      dataDir: pluginDataDir(serverPlugin.id),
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
      const entriesToLoad: LoadEntry[] = [];
      for (const item of callerPlugins) {
        const entry: OctoCoreLoadEntry = isLoadEntry(item)
          ? item
          : { plugin: item };
        const id = entry.plugin.id;
        const resolvedDataDir = entry.dataDir ?? pluginDataDir(id);
        const { enabled: fileEnabled, config: filePluginConfig } =
          extractPluginConfig(fileConfig.plugins[id]);

        catalog.set(id, {
          plugin: entry.plugin,
          defaultConfig: entry.config,
          protected: entry.protected ?? false,
          dataDir: resolvedDataDir,
        });

        const shouldLoad =
          fileEnabled !== undefined ? fileEnabled : (entry.enabled ?? true);
        if (!shouldLoad) {
          continue;
        }

        entriesToLoad.push({
          ...entry,
          config: entry.config !== undefined ? entry.config : filePluginConfig,
          dataDir: resolvedDataDir,
        });
      }

      if (entriesToLoad.length > 0) {
        await reef.loadAll(entriesToLoad);

        for (const entry of entriesToLoad) {
          const routeError = inspectRejectedRoute?.(entry.plugin.id);
          if (routeError) {
            throw routeError;
          }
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
    throw new Error('serverPlugin did not provide serverInfoService.');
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
      const latestConfig = loadCoreConfig(dataDir);
      const { config: filePluginConfig } = extractPluginConfig(
        latestConfig.plugins[plugin.id],
      );
      const resolvedConfig =
        loadOptions?.config !== undefined
          ? loadOptions.config
          : filePluginConfig;

      const record: CatalogRecord = {
        plugin: plugin as ReefPluginLike,
        defaultConfig: loadOptions?.config,
        protected: loadOptions?.protected ?? false,
        dataDir: resolvedDataDir,
      };
      catalog.set(plugin.id, record);

      try {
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
      } catch (error) {
        if (!(error instanceof PluginAlreadyLoadedError)) {
          record.lastError =
            error instanceof Error ? error.message : String(error);
        }
        throw error;
      }

      record.lastError = undefined;
      await enqueuePersist({ [plugin.id]: true });
      emitLifecycle({ type: 'plugin.loaded', pluginId: plugin.id });
    },

    loadById,

    async unload(id: string, unloadOptions?: UnloadOptions): Promise<void> {
      await unloadInternal(id, unloadOptions);
    },

    reload: reloadById,

    async close(): Promise<void> {
      await persistQueue;
      await reef.dispose();
      lifecycleListeners.clear();
    },
  };
}
