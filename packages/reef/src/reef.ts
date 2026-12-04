import {
  CyclicDependencyError,
  DependentPluginsActiveError,
  DuplicateServiceError,
  MissingDependencyError,
  PluginAlreadyLoadedError,
  PluginConfigError,
  PluginNotFoundError,
  PluginProtectedError,
  ReefError,
} from './errors.js';
import type {
  LoadEntry,
  LoadOptions,
  PluginContext,
  PluginHealth,
  PluginLogger,
  PluginStatus,
  PluginSummary,
  Reef,
  ReefOptions,
  ReefPlugin,
  ReefPluginLike,
  ServiceToken,
  SlotEntry,
  SlotToken,
  SlotView,
  UnloadOptions,
} from './types.js';

const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
const DEFAULT_HEALTH_TIMEOUT_MS = 5000;

const NOOP_LOGGER: PluginLogger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};

interface Disposer {
  (): void | Promise<void>;
}

interface SlotBucket {
  entries: SlotEntry<unknown>[];
  subscribers: Set<(entries: readonly SlotEntry<unknown>[]) => void>;
}

interface ServiceRecord {
  readonly pluginId: string;
  readonly impl: unknown;
}

interface PluginRecord {
  readonly plugin: ReefPluginLike;
  readonly protected: boolean;
  readonly controller: AbortController;
  readonly disposers: Disposer[];
  readonly requiredServices: Set<string>;
  readonly providedServices: Set<string>;
  status: PluginStatus;
}

function validatePluginId(id: string): void {
  if (!PLUGIN_ID_RE.test(id)) {
    throw new ReefError(
      `Invalid plugin id "${id}". Must match ${PLUGIN_ID_RE.source}.`,
      'INVALID_PLUGIN_ID',
    );
  }
}

function isLoadEntry(entry: ReefPluginLike | LoadEntry): entry is LoadEntry {
  return 'plugin' in entry && typeof entry.plugin === 'object';
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function findCycle(
  nodes: readonly string[],
  adjacency: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  function dfs(node: string): string[] | undefined {
    state.set(node, 1);
    stack.push(node);
    const neighbors = adjacency.get(node);
    if (neighbors) {
      for (const next of neighbors) {
        const nextState = state.get(next) ?? 0;
        if (nextState === 1) {
          const idx = stack.indexOf(next);
          return [...stack.slice(idx), next];
        }
        if (nextState === 0) {
          const found = dfs(next);
          if (found) return found;
        }
      }
    }
    stack.pop();
    state.set(node, 2);
    return undefined;
  }

  for (const node of nodes) {
    if ((state.get(node) ?? 0) === 0) {
      const found = dfs(node);
      if (found) return found;
    }
  }
  return [...nodes];
}

function topologicalSort(entries: readonly LoadEntry[]): LoadEntry[] {
  const byId = new Map<string, LoadEntry>();
  const serviceProvider = new Map<string, string>();

  for (const entry of entries) {
    const id = entry.plugin.id;
    validatePluginId(id);
    if (byId.has(id)) {
      throw new PluginAlreadyLoadedError(id);
    }
    byId.set(id, entry);

    for (const token of entry.plugin.provides ?? []) {
      const existing = serviceProvider.get(token.id);
      if (existing !== undefined) {
        throw new DuplicateServiceError(token.id, existing, id);
      }
      serviceProvider.set(token.id, id);
    }
  }

  const slotContributors = new Map<string, string[]>();
  for (const entry of entries) {
    for (const slot of entry.plugin.contributesTo ?? []) {
      let list = slotContributors.get(slot.id);
      if (!list) {
        list = [];
        slotContributors.set(slot.id, list);
      }
      list.push(entry.plugin.id);
    }
  }

  const adjacency = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();
  for (const entry of entries) {
    adjacency.set(entry.plugin.id, new Set());
    inDegree.set(entry.plugin.id, 0);
  }

  function addEdge(from: string, to: string): void {
    const edges = adjacency.get(from);
    if (!edges || edges.has(to)) return;
    edges.add(to);
    inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
  }

  for (const entry of entries) {
    const id = entry.plugin.id;

    for (const req of entry.plugin.requires ?? []) {
      const providerId = serviceProvider.get(req.id);
      if (providerId !== undefined) {
        addEdge(providerId, id);
      }
    }

    for (const col of entry.plugin.collects ?? []) {
      const contributors = slotContributors.get(col.id);
      if (!contributors) continue;
      for (const contributorId of contributors) {
        if (contributorId !== id) {
          addEdge(contributorId, id);
        }
      }
    }
  }

  const queue: string[] = [];
  for (const entry of entries) {
    if ((inDegree.get(entry.plugin.id) ?? 0) === 0) {
      queue.push(entry.plugin.id);
    }
  }

  const sorted: LoadEntry[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    sorted.push(byId.get(current)!);
    for (const next of adjacency.get(current) ?? []) {
      const deg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, deg);
      if (deg === 0) {
        queue.push(next);
      }
    }
  }

  if (sorted.length < entries.length) {
    const remaining = entries
      .map((e) => e.plugin.id)
      .filter((id) => (inDegree.get(id) ?? 0) > 0);
    throw new CyclicDependencyError(findCycle(remaining, adjacency));
  }

  return sorted;
}

export function createReef(options?: ReefOptions): Reef {
  const logger = options?.logger ?? NOOP_LOGGER;
  const healthTimeoutMs = options?.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;

  const plugins = new Map<string, PluginRecord>();
  const services = new Map<string, ServiceRecord>();
  const slots = new Map<string, SlotBucket>();
  let slotEntrySeq = 0;

  function getBucket(slotId: string): SlotBucket {
    let bucket = slots.get(slotId);
    if (!bucket) {
      bucket = { entries: [], subscribers: new Set() };
      slots.set(slotId, bucket);
    }
    return bucket;
  }

  function emitSlot(slotId: string): void {
    const bucket = slots.get(slotId);
    if (!bucket || bucket.subscribers.size === 0) return;
    const snapshot = Object.freeze([...bucket.entries]);
    for (const subscriber of [...bucket.subscribers]) {
      try {
        subscriber(snapshot);
      } catch (error) {
        logger.error(`Slot "${slotId}" subscriber threw an error.`, {
          slotId,
          error: formatError(error),
        });
      }
    }
  }

  function createSlotView<T>(
    token: SlotToken<T>,
    scope?: Disposer[],
  ): SlotView<T> {
    return {
      entries(): readonly SlotEntry<T>[] {
        const bucket = slots.get(token.id);
        return bucket
          ? Object.freeze([...(bucket.entries as SlotEntry<T>[])])
          : Object.freeze([]);
      },
      subscribe(fn: (entries: readonly SlotEntry<T>[]) => void): () => void {
        const bucket = getBucket(token.id);
        const listener = fn as (entries: readonly SlotEntry<unknown>[]) => void;
        bucket.subscribers.add(listener);
        let active = true;
        const unsubscribe = (): void => {
          if (!active) return;
          active = false;
          bucket.subscribers.delete(listener);
        };
        if (scope) {
          scope.push(unsubscribe);
        }
        return unsubscribe;
      },
    };
  }

  async function runDisposers(
    pluginId: string,
    disposers: Disposer[],
  ): Promise<void> {
    while (disposers.length > 0) {
      const fn = disposers.pop()!;
      try {
        await fn();
      } catch (error) {
        logger.error(`Error disposing resource for plugin "${pluginId}".`, {
          pluginId,
          error: formatError(error),
        });
      }
    }
  }

  async function teardownPlugin(record: PluginRecord): Promise<void> {
    const pluginId = record.plugin.id;
    record.status = 'unloading';
    plugins.delete(pluginId);
    record.controller.abort();

    if (record.plugin.deactivate) {
      try {
        await record.plugin.deactivate();
      } catch (error) {
        logger.error(`Error in deactivate() for plugin "${pluginId}".`, {
          pluginId,
          error: formatError(error),
        });
      }
    }

    await runDisposers(pluginId, record.disposers);
    record.status = 'unloaded';
  }

  function getDirectDependents(pluginId: string): string[] {
    const record = plugins.get(pluginId);
    if (!record || record.providedServices.size === 0) return [];
    const dependents: string[] = [];
    for (const [candidateId, candidate] of plugins) {
      if (candidateId === pluginId) continue;
      for (const svcId of record.providedServices) {
        if (candidate.requiredServices.has(svcId)) {
          dependents.push(candidateId);
          break;
        }
      }
    }
    return dependents;
  }

  function collectUnloadOrder(rootId: string): string[] {
    const visited = new Set<string>();
    const order: string[] = [];

    function visit(id: string): void {
      if (visited.has(id)) return;
      visited.add(id);
      for (const depId of getDirectDependents(id)) {
        visit(depId);
      }
      order.push(id);
    }

    visit(rootId);
    return order;
  }

  function summarize(record: PluginRecord): PluginSummary {
    return Object.freeze({
      id: record.plugin.id,
      name: record.plugin.name,
      version: record.plugin.version,
      status: record.status,
      protected: record.protected,
      provides: Object.freeze(
        (record.plugin.provides ?? []).map((token) => token.id),
      ),
      requires: Object.freeze(
        (record.plugin.requires ?? []).map((token) => token.id),
      ),
      optional: Object.freeze(
        (record.plugin.optional ?? []).map((token) => token.id),
      ),
    });
  }

  async function loadPlugin(
    plugin: ReefPluginLike,
    loadOptions?: LoadOptions,
  ): Promise<void> {
    validatePluginId(plugin.id);

    if (plugins.has(plugin.id)) {
      throw new PluginAlreadyLoadedError(plugin.id);
    }

    let resolvedConfig: unknown = loadOptions?.config;
    if (plugin.configSchema) {
      const result = await plugin.configSchema['~standard'].validate(
        loadOptions?.config,
      );
      if (result.issues && result.issues.length > 0) {
        throw new PluginConfigError(plugin.id, result.issues);
      }
      if ('value' in result) {
        resolvedConfig = result.value;
      }
    }

    for (const token of plugin.requires ?? []) {
      if (!services.has(token.id)) {
        throw new MissingDependencyError(plugin.id, token.id);
      }
    }

    for (const token of plugin.provides ?? []) {
      const existing = services.get(token.id);
      if (existing) {
        throw new DuplicateServiceError(token.id, existing.pluginId, plugin.id);
      }
    }

    const controller = new AbortController();
    const disposers: Disposer[] = [];
    const requiredServices = new Set<string>(
      (plugin.requires ?? []).map((token) => token.id),
    );
    const providedServices = new Set<string>();

    const record: PluginRecord = {
      plugin,
      protected: loadOptions?.protected ?? false,
      controller,
      disposers,
      requiredServices,
      providedServices,
      status: 'loading',
    };

    const ctx: PluginContext<unknown> = {
      pluginId: plugin.id,
      config: resolvedConfig,
      logger,
      signal: controller.signal,
      dataDir: loadOptions?.dataDir,
      inject<T>(slot: SlotToken<T>, value: NoInfer<T>): () => void {
        const bucket = getBucket(slot.id);
        const entryId = `${plugin.id}:${++slotEntrySeq}`;
        const entry: SlotEntry<T> = Object.freeze({
          id: entryId,
          pluginId: plugin.id,
          value,
        });
        bucket.entries.push(entry);
        emitSlot(slot.id);

        let removed = false;
        const remove = (): void => {
          if (removed) return;
          removed = true;
          const idx = bucket.entries.findIndex((e) => e.id === entryId);
          if (idx !== -1) {
            bucket.entries.splice(idx, 1);
            emitSlot(slot.id);
          }
        };
        disposers.push(remove);
        return remove;
      },
      provide<T>(service: ServiceToken<T>, impl: NoInfer<T>): void {
        const existing = services.get(service.id);
        if (existing) {
          throw new DuplicateServiceError(
            service.id,
            existing.pluginId,
            plugin.id,
          );
        }
        services.set(service.id, { pluginId: plugin.id, impl });
        providedServices.add(service.id);
        let removed = false;
        disposers.push(() => {
          if (removed) return;
          removed = true;
          const current = services.get(service.id);
          if (current?.pluginId === plugin.id) {
            services.delete(service.id);
          }
          providedServices.delete(service.id);
        });
      },
      require<T>(service: ServiceToken<T>): T {
        const current = services.get(service.id);
        if (!current) {
          throw new MissingDependencyError(plugin.id, service.id);
        }
        requiredServices.add(service.id);
        return current.impl as T;
      },
      optional<T>(service: ServiceToken<T>): T | undefined {
        const current = services.get(service.id);
        return current ? (current.impl as T) : undefined;
      },
      slot<T>(token: SlotToken<T>): SlotView<T> {
        return createSlotView(token, disposers);
      },
      onDispose(fn: () => void | Promise<void>): void {
        disposers.push(fn);
      },
    };

    try {
      await plugin.activate(ctx as PluginContext<never>);
      record.status = 'active';
      plugins.set(plugin.id, record);
    } catch (error) {
      record.status = 'failed';
      controller.abort();
      await runDisposers(plugin.id, disposers);
      throw error;
    }
  }

  async function checkPluginHealth(
    record: PluginRecord,
  ): Promise<PluginHealth> {
    const hook = record.plugin.health;
    if (!hook) {
      return { status: 'healthy' };
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<PluginHealth>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            status: 'unhealthy',
            message: `Health check timed out after ${healthTimeoutMs}ms.`,
          });
        }, healthTimeoutMs);
      });

      const hookPromise = Promise.resolve()
        .then(() => hook())
        .catch((error: unknown): PluginHealth => ({
          status: 'unhealthy',
          message: formatError(error),
        }));

      return await Promise.race([hookPromise, timeoutPromise]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  return {
    async load<TConfig = unknown>(
      plugin: ReefPlugin<TConfig>,
      loadOptions?: LoadOptions,
    ): Promise<void> {
      await loadPlugin(plugin as unknown as ReefPluginLike, loadOptions);
    },

    async loadAll(
      entries: readonly (ReefPluginLike | LoadEntry)[],
    ): Promise<void> {
      const normalized: LoadEntry[] = entries.map((entry) =>
        isLoadEntry(entry) ? entry : { plugin: entry },
      );

      for (const entry of normalized) {
        if (plugins.has(entry.plugin.id)) {
          throw new PluginAlreadyLoadedError(entry.plugin.id);
        }
      }

      const sorted = topologicalSort(normalized);
      const loadedRecords: PluginRecord[] = [];

      try {
        for (const entry of sorted) {
          await loadPlugin(entry.plugin, {
            config: entry.config,
            protected: entry.protected,
            dataDir: entry.dataDir,
          });
          const loaded = plugins.get(entry.plugin.id);
          if (loaded) {
            loadedRecords.push(loaded);
          }
        }
      } catch (error) {
        for (let i = loadedRecords.length - 1; i >= 0; i -= 1) {
          await teardownPlugin(loadedRecords[i]!);
        }
        throw error;
      }
    },

    async unload(
      pluginId: string,
      unloadOptions?: UnloadOptions,
    ): Promise<void> {
      const target = plugins.get(pluginId);
      if (!target) {
        throw new PluginNotFoundError(pluginId);
      }
      if (target.protected) {
        throw new PluginProtectedError(pluginId);
      }

      const cascade = unloadOptions?.cascade ?? true;
      const directDependents = getDirectDependents(pluginId);
      if (directDependents.length > 0 && !cascade) {
        throw new DependentPluginsActiveError(pluginId, directDependents);
      }

      const order = cascade ? collectUnloadOrder(pluginId) : [pluginId];
      for (const id of order) {
        const rec = plugins.get(id);
        if (rec?.protected) {
          throw new PluginProtectedError(id);
        }
      }

      for (const id of order) {
        const rec = plugins.get(id);
        if (rec) {
          await teardownPlugin(rec);
        }
      }
    },

    has(pluginId: string): boolean {
      return plugins.has(pluginId);
    },

    get(pluginId: string): PluginSummary | undefined {
      const record = plugins.get(pluginId);
      return record ? summarize(record) : undefined;
    },

    list(): readonly PluginSummary[] {
      return Object.freeze([...plugins.values()].map(summarize));
    },

    service<T>(token: ServiceToken<T>): T | undefined {
      const current = services.get(token.id);
      return current ? (current.impl as T) : undefined;
    },

    slot<T>(token: SlotToken<T>): SlotView<T> {
      return createSlotView(token);
    },

    async health(): Promise<Record<string, PluginHealth>> {
      const active = [...plugins.values()];
      const results = await Promise.all(
        active.map(
          async (record) =>
            [record.plugin.id, await checkPluginHealth(record)] as const,
        ),
      );
      return Object.fromEntries(results);
    },

    async dispose(): Promise<void> {
      const records = [...plugins.values()].reverse();
      for (const record of records) {
        await teardownPlugin(record);
      }
      for (const bucket of slots.values()) {
        bucket.subscribers.clear();
      }
    },
  };
}
