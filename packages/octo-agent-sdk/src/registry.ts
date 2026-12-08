import type { AgentProvider } from './agent-provider.js';
import type { AgentSession } from './agent-session.js';
import type { ProviderCapabilities, SessionConfigOption } from './contract.js';

const DEFAULT_NO_PROVIDER_MESSAGE =
  'No agent provider is loaded. Enable or install a provider plugin (such as Copilot or Pi) to start a conversation.';

const FALLBACK_CAPABILITIES: ProviderCapabilities = {
  tools: false,
  approvals: false,
  resume: false,
  fork: 'none',
};

const DEFAULT_CONFIG_CACHE_TTL_MS = 30 * 60_000;

interface CachedProviderConfig {
  provider: AgentProvider;
  options: SessionConfigOption[];
  staleAt: number;
}

interface InFlightProviderConfig {
  provider: AgentProvider;
  promise: Promise<SessionConfigOption[]>;
}

interface ActiveWarmUp {
  provider: AgentProvider;
  promise: Promise<void>;
}

export interface AgentProviderRegistryOptions {
  /**
   * Proactively warm up provider config options in the background when
   * providers are registered or replaced. Defaults to `false`.
   */
  autoWarmUp?: boolean;
  /**
   * Cache freshness TTL in milliseconds for provider config options.
   * Defaults to 30 minutes (`1_800_000`). Expired entries are served
   * immediately (stale-while-revalidate) while refreshing in the background.
   * Set to `0` to disable caching.
   */
  configCacheTtlMs?: number;
}

export interface GetProviderConfigOptions {
  /** Optional model value to resolve model-dependent options (e.g. effort, context_window). */
  model?: string;
  /** Bypass any cached entry and perform a fresh discovery probe. */
  forceRefresh?: boolean;
}

function cloneConfigOptions(
  options: readonly SessionConfigOption[],
): SessionConfigOption[] {
  return options.map((opt) => ({
    ...opt,
    options: opt.options.map((choice) => ({ ...choice })),
  }));
}

function normalizeModel(model?: string): string | undefined {
  const trimmed = model?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function makeConfigCacheKey(providerId: string, model?: string): string {
  return `${providerId}\0${model ?? ''}`;
}

export class NoAgentProviderLoadedError extends Error {
  readonly code = 'no_provider_loaded' as const;

  constructor(message = DEFAULT_NO_PROVIDER_MESSAGE) {
    super(message);
    this.name = 'NoAgentProviderLoadedError';
  }
}

export class AgentProviderNotFoundError extends Error {
  readonly code = 'provider_not_found' as const;
  readonly providerId: string;

  constructor(
    providerId: string,
    message = `Agent provider "${providerId}" was not found.`,
  ) {
    super(message);
    this.name = 'AgentProviderNotFoundError';
    this.providerId = providerId;
  }
}

export class AgentProviderUnavailableError extends Error {
  readonly code = 'provider_unavailable' as const;
  readonly providerId: string;
  readonly reason?: string;

  constructor(providerId: string, reason?: string, message?: string) {
    super(
      message ??
        (reason
          ? `Agent provider "${providerId}" is unavailable: ${reason}`
          : `Agent provider "${providerId}" is unavailable.`),
    );
    this.name = 'AgentProviderUnavailableError';
    this.providerId = providerId;
    this.reason = reason;
  }
}

export interface AgentProviderDescriptor {
  id: string;
  label: string;
  capabilities: ProviderCapabilities;
  available: boolean;
  unavailableReason?: string;
}

export interface AgentProviderEntry {
  id: string;
  label: string;
  provider?: AgentProvider;
  unavailableReason?: string;
}

async function describeEntry(
  entry: AgentProviderEntry,
): Promise<AgentProviderDescriptor> {
  if (!entry.provider) {
    return {
      id: entry.id,
      label: entry.label,
      capabilities: { ...FALLBACK_CAPABILITIES },
      available: false,
      unavailableReason: entry.unavailableReason ?? 'Provider unavailable.',
    };
  }
  try {
    const capabilities = await entry.provider.describe();
    return {
      id: entry.id,
      label: entry.label,
      capabilities,
      available: true,
    };
  } catch (error) {
    return {
      id: entry.id,
      label: entry.label,
      capabilities: { ...FALLBACK_CAPABILITIES },
      available: false,
      unavailableReason:
        error instanceof Error ? error.message : 'Provider description failed.',
    };
  }
}

export class AgentProviderRegistry {
  private readonly entries = new Map<string, AgentProviderEntry>();
  private readonly autoWarmUp: boolean;
  private readonly configCacheTtlMs: number;
  private readonly configCache = new Map<string, CachedProviderConfig>();
  private readonly inFlightConfig = new Map<string, InFlightProviderConfig>();
  private readonly activeWarmUps = new Map<string, ActiveWarmUp>();
  private readonly providerAbortControllers = new Map<
    string,
    AbortController
  >();
  private readonly activeProbeSessions = new Map<string, Set<AgentSession>>();
  private probeSeq = 0;

  constructor(
    initialEntries?: Iterable<AgentProviderEntry>,
    options?: AgentProviderRegistryOptions,
  ) {
    this.autoWarmUp = options?.autoWarmUp ?? false;
    this.configCacheTtlMs = Math.max(
      0,
      options?.configCacheTtlMs ?? DEFAULT_CONFIG_CACHE_TTL_MS,
    );
    if (initialEntries) {
      this.replaceAll(initialEntries);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  register(entry: AgentProviderEntry): void {
    const prev = this.entries.get(entry.id);
    const providerChanged = prev?.provider !== entry.provider;
    this.entries.set(entry.id, entry);

    if (providerChanged) {
      this.invalidateProviderConfigOptions(entry.id);
      if (entry.provider) {
        this.providerAbortControllers.set(entry.id, new AbortController());
        if (this.autoWarmUp) {
          void this.warmUpProvider(entry.id);
        }
      }
    }
  }

  unregister(id: string): boolean {
    const deleted = this.entries.delete(id);
    if (deleted) {
      this.invalidateProviderConfigOptions(id);
    }
    return deleted;
  }

  replaceAll(entries: Iterable<AgentProviderEntry>): void {
    const nextMap = new Map<string, AgentProviderEntry>();
    for (const entry of entries) {
      nextMap.set(entry.id, entry);
    }

    const removedOrChanged = new Set<string>();
    for (const [id, prev] of this.entries.entries()) {
      const next = nextMap.get(id);
      if (!next || next.provider !== prev.provider) {
        removedOrChanged.add(id);
      }
    }

    const addedOrChanged = new Set<string>();
    for (const [id, next] of nextMap.entries()) {
      const prev = this.entries.get(id);
      if (!prev || prev.provider !== next.provider) {
        addedOrChanged.add(id);
      }
    }

    for (const id of removedOrChanged) {
      this.invalidateProviderConfigOptions(id);
    }

    this.entries.clear();
    for (const [id, entry] of nextMap.entries()) {
      this.entries.set(id, entry);
    }

    for (const id of addedOrChanged) {
      const entry = this.entries.get(id);
      if (entry?.provider) {
        this.providerAbortControllers.set(id, new AbortController());
        if (this.autoWarmUp) {
          void this.warmUpProvider(id);
        }
      }
    }
  }

  async list(): Promise<AgentProviderDescriptor[]> {
    const descriptors: AgentProviderDescriptor[] = [];
    for (const entry of this.entries.values()) {
      descriptors.push(await describeEntry(entry));
    }
    return descriptors;
  }

  get(id: string): AgentProvider | undefined {
    return this.entries.get(id)?.provider;
  }

  async getDescriptor(
    id: string,
  ): Promise<AgentProviderDescriptor | undefined> {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    return describeEntry(entry);
  }

  requireProvider(id: string): AgentProvider {
    if (this.entries.size === 0) {
      throw new NoAgentProviderLoadedError();
    }
    const entry = this.entries.get(id);
    if (!entry) {
      throw new AgentProviderNotFoundError(id);
    }
    if (!entry.provider) {
      throw new AgentProviderUnavailableError(id, entry.unavailableReason);
    }
    return entry.provider;
  }

  private getCachedEntry(
    providerId: string,
    model?: string,
  ): { options: SessionConfigOption[]; stale: boolean } | undefined {
    const provider = this.entries.get(providerId)?.provider;
    if (!provider) return undefined;

    const requestedModel = normalizeModel(model);
    const cacheKey = makeConfigCacheKey(providerId, requestedModel);
    const cached = this.configCache.get(cacheKey);
    if (!cached || cached.provider !== provider) {
      return undefined;
    }
    return {
      options: cached.options,
      stale: cached.staleAt <= Date.now(),
    };
  }

  private hasAllModelsFreshCached(providerId: string): boolean {
    const defaultEntry = this.getCachedEntry(providerId, undefined);
    if (!defaultEntry || defaultEntry.stale) {
      return false;
    }
    const modelOption = defaultEntry.options.find(
      (opt) => opt.category === 'model',
    );
    if (!modelOption) {
      return true;
    }
    for (const choice of modelOption.options) {
      const entry = this.getCachedEntry(providerId, choice.value);
      if (!entry || entry.stale) {
        return false;
      }
    }
    return true;
  }

  getCachedProviderConfigOptions(
    providerId: string,
    options?: { model?: string },
  ): SessionConfigOption[] | undefined {
    const cached = this.getCachedEntry(providerId, options?.model);
    if (!cached) return undefined;
    return cloneConfigOptions(cached.options);
  }

  setCachedProviderConfigOptions(
    providerId: string,
    provider: AgentProvider,
    options: readonly SessionConfigOption[],
    model?: string,
  ): void {
    if (this.configCacheTtlMs <= 0) return;
    if (this.entries.get(providerId)?.provider !== provider) return;

    const normalizedModel = normalizeModel(model);
    const cloned = cloneConfigOptions(options);
    const staleAt = Date.now() + this.configCacheTtlMs;

    this.configCache.set(makeConfigCacheKey(providerId, normalizedModel), {
      provider,
      options: cloned,
      staleAt,
    });

    if (!normalizedModel) {
      const modelOption = cloned.find((opt) => opt.category === 'model');
      if (modelOption?.currentValue) {
        this.configCache.set(
          makeConfigCacheKey(providerId, modelOption.currentValue),
          {
            provider,
            options: cloneConfigOptions(cloned),
            staleAt,
          },
        );
      }
    }
  }

  invalidateProviderConfigOptions(providerId?: string): void {
    if (providerId === undefined) {
      for (const id of [...this.providerAbortControllers.keys()]) {
        this.invalidateProviderConfigOptions(id);
      }
      this.configCache.clear();
      this.inFlightConfig.clear();
      this.activeWarmUps.clear();
      return;
    }

    const controller = this.providerAbortControllers.get(providerId);
    if (controller) {
      controller.abort();
      this.providerAbortControllers.delete(providerId);
    }

    const sessions = this.activeProbeSessions.get(providerId);
    if (sessions) {
      this.activeProbeSessions.delete(providerId);
      for (const session of sessions) {
        void session.close().catch(() => {});
      }
    }

    const prefix = `${providerId}\0`;
    for (const key of this.configCache.keys()) {
      if (key.startsWith(prefix)) {
        this.configCache.delete(key);
      }
    }
    for (const key of this.inFlightConfig.keys()) {
      if (key.startsWith(prefix)) {
        this.inFlightConfig.delete(key);
      }
    }
    this.activeWarmUps.delete(providerId);
  }

  warmUpProvider(
    providerId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<void> {
    const provider = this.entries.get(providerId)?.provider;
    if (!provider) return Promise.resolve();

    const existing = this.activeWarmUps.get(providerId);
    if (existing && existing.provider === provider) {
      return existing.promise;
    }

    if (!options?.forceRefresh && this.hasAllModelsFreshCached(providerId)) {
      return Promise.resolve();
    }

    const signal = this.ensureAbortController(providerId).signal;
    const defaultKey = makeConfigCacheKey(providerId, undefined);

    let resolveDefault!: (options: SessionConfigOption[]) => void;
    let rejectDefault!: (error: unknown) => void;
    let defaultSettled = false;

    const defaultPromise = new Promise<SessionConfigOption[]>(
      (resolve, reject) => {
        resolveDefault = (opts) => {
          if (defaultSettled) return;
          defaultSettled = true;
          resolve(opts);
        };
        rejectDefault = (err) => {
          if (defaultSettled) return;
          defaultSettled = true;
          reject(err);
        };
      },
    );
    // Prevent unhandled rejections when background warmup fails with no active waiter.
    void defaultPromise.catch(() => {});

    const existingDefaultInFlight = this.inFlightConfig.get(defaultKey);
    const ownsDefaultInFlight =
      !existingDefaultInFlight || existingDefaultInFlight.provider !== provider;
    const defaultInFlightEntry: InFlightProviderConfig = {
      provider,
      promise: defaultPromise,
    };
    if (ownsDefaultInFlight) {
      this.inFlightConfig.set(defaultKey, defaultInFlightEntry);
    }

    const warmUpTask = (async () => {
      let session: AgentSession | undefined;
      try {
        if (
          signal.aborted ||
          this.entries.get(providerId)?.provider !== provider
        ) {
          resolveDefault([]);
          return;
        }

        session = await provider.open({
          start: 'fresh',
          branch: `probe:${providerId}:${++this.probeSeq}`,
        });

        if (
          signal.aborted ||
          this.entries.get(providerId)?.provider !== provider
        ) {
          resolveDefault([]);
          return;
        }

        this.trackProbeSession(providerId, session);

        const initialOptions = cloneConfigOptions(
          session.getConfigOptions?.() ?? [],
        );
        this.setCachedProviderConfigOptions(
          providerId,
          provider,
          initialOptions,
        );
        resolveDefault(initialOptions);
        if (
          ownsDefaultInFlight &&
          this.inFlightConfig.get(defaultKey) === defaultInFlightEntry
        ) {
          this.inFlightConfig.delete(defaultKey);
        }

        if (session.setConfigOption) {
          const modelOption = initialOptions.find(
            (opt) => opt.category === 'model',
          );
          if (modelOption) {
            for (const choice of modelOption.options) {
              if (
                signal.aborted ||
                this.entries.get(providerId)?.provider !== provider
              ) {
                break;
              }
              if (choice.value === modelOption.currentValue) continue;
              const existingModel = this.getCachedEntry(
                providerId,
                choice.value,
              );
              if (
                !options?.forceRefresh &&
                existingModel &&
                !existingModel.stale
              ) {
                continue;
              }
              try {
                const updated = await session.setConfigOption({
                  optionId: modelOption.id,
                  value: choice.value,
                });
                if (
                  !signal.aborted &&
                  this.entries.get(providerId)?.provider === provider
                ) {
                  this.setCachedProviderConfigOptions(
                    providerId,
                    provider,
                    updated,
                    choice.value,
                  );
                }
              } catch {
                // Ignore per-model warmup errors; on-demand queries will surface errors if needed.
              }
            }
          }
        }
      } catch (error) {
        rejectDefault(error);
      } finally {
        if (
          ownsDefaultInFlight &&
          this.inFlightConfig.get(defaultKey) === defaultInFlightEntry
        ) {
          this.inFlightConfig.delete(defaultKey);
        }
        if (session) {
          this.untrackProbeSession(providerId, session);
          await session.close().catch(() => {});
        }
        if (this.activeWarmUps.get(providerId)?.provider === provider) {
          this.activeWarmUps.delete(providerId);
        }
      }
    })();

    this.activeWarmUps.set(providerId, { provider, promise: warmUpTask });
    return warmUpTask;
  }

  async warmUpAll(): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const [id, entry] of this.entries.entries()) {
      if (entry.provider) {
        tasks.push(this.warmUpProvider(id));
      }
    }
    await Promise.allSettled(tasks);
  }

  async getProviderConfigOptions(
    providerId: string,
    options?: GetProviderConfigOptions,
  ): Promise<SessionConfigOption[]> {
    let provider: AgentProvider;
    try {
      provider = this.requireProvider(providerId);
    } catch (error) {
      this.invalidateProviderConfigOptions(providerId);
      throw error;
    }

    const requestedModel = normalizeModel(options?.model);
    const cacheKey = makeConfigCacheKey(providerId, requestedModel);

    if (!options?.forceRefresh) {
      const cached = this.getCachedEntry(providerId, requestedModel);
      if (cached) {
        if (cached.stale && this.configCacheTtlMs > 0) {
          void this.warmUpProvider(providerId, { forceRefresh: true });
        }
        return cloneConfigOptions(cached.options);
      }

      const inflight = this.inFlightConfig.get(cacheKey);
      if (inflight && inflight.provider === provider) {
        return cloneConfigOptions(await inflight.promise);
      }

      const activeWarmUp = this.activeWarmUps.get(providerId);
      if (activeWarmUp && activeWarmUp.provider === provider) {
        await activeWarmUp.promise;
        const warmed = this.getCachedEntry(providerId, requestedModel);
        if (warmed) {
          return cloneConfigOptions(warmed.options);
        }
      }
    }

    const signal = this.ensureAbortController(providerId).signal;
    const probePromise = this.probeProviderConfigOptions(
      providerId,
      provider,
      requestedModel,
      signal,
    );
    const entry: InFlightProviderConfig = { provider, promise: probePromise };
    this.inFlightConfig.set(cacheKey, entry);

    try {
      const resolved = await probePromise;
      if (
        !signal.aborted &&
        this.entries.get(providerId)?.provider === provider
      ) {
        this.setCachedProviderConfigOptions(
          providerId,
          provider,
          resolved,
          requestedModel,
        );
        if (
          this.autoWarmUp &&
          this.configCacheTtlMs > 0 &&
          !this.hasAllModelsFreshCached(providerId)
        ) {
          void this.warmUpProvider(providerId);
        }
      }
      return cloneConfigOptions(resolved);
    } finally {
      if (this.inFlightConfig.get(cacheKey) === entry) {
        this.inFlightConfig.delete(cacheKey);
      }
    }
  }

  async dispose(): Promise<void> {
    const ids = new Set<string>([
      ...this.entries.keys(),
      ...this.providerAbortControllers.keys(),
      ...this.activeProbeSessions.keys(),
    ]);
    const closePromises: Promise<void>[] = [];
    for (const sessions of this.activeProbeSessions.values()) {
      for (const session of sessions) {
        closePromises.push(session.close().catch(() => {}));
      }
    }
    this.activeProbeSessions.clear();
    this.entries.clear();
    for (const id of ids) {
      this.invalidateProviderConfigOptions(id);
    }
    this.configCache.clear();
    this.inFlightConfig.clear();
    this.activeWarmUps.clear();
    await Promise.allSettled(closePromises);
  }

  private ensureAbortController(providerId: string): AbortController {
    let controller = this.providerAbortControllers.get(providerId);
    if (!controller || controller.signal.aborted) {
      controller = new AbortController();
      this.providerAbortControllers.set(providerId, controller);
    }
    return controller;
  }

  private trackProbeSession(providerId: string, session: AgentSession): void {
    let set = this.activeProbeSessions.get(providerId);
    if (!set) {
      set = new Set();
      this.activeProbeSessions.set(providerId, set);
    }
    set.add(session);
  }

  private untrackProbeSession(providerId: string, session: AgentSession): void {
    const set = this.activeProbeSessions.get(providerId);
    if (!set) return;
    set.delete(session);
    if (set.size === 0) {
      this.activeProbeSessions.delete(providerId);
    }
  }

  private async probeProviderConfigOptions(
    providerId: string,
    provider: AgentProvider,
    requestedModel: string | undefined,
    signal: AbortSignal,
  ): Promise<SessionConfigOption[]> {
    let session: AgentSession | undefined;
    try {
      session = await provider.open({
        start: 'fresh',
        branch: `probe:${providerId}:${++this.probeSeq}`,
      });
      if (signal.aborted) {
        return [];
      }
      this.trackProbeSession(providerId, session);
      let configOptions = session.getConfigOptions?.() ?? [];
      if (requestedModel && session.setConfigOption) {
        const modelOption = configOptions.find(
          (opt) => opt.category === 'model',
        );
        if (
          modelOption &&
          modelOption.currentValue !== requestedModel &&
          modelOption.options.some((choice) => choice.value === requestedModel)
        ) {
          configOptions = await session.setConfigOption({
            optionId: modelOption.id,
            value: requestedModel,
          });
        }
      }
      return cloneConfigOptions(configOptions);
    } finally {
      if (session) {
        this.untrackProbeSession(providerId, session);
        await session.close().catch(() => {});
      }
    }
  }
}
