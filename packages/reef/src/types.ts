declare const SLOT_BRAND: unique symbol;
declare const SERVICE_BRAND: unique symbol;

export interface StandardSchemaV1Issue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

export type StandardSchemaV1Result<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardSchemaV1Issue> };

export interface StandardSchemaV1Props<Input = unknown, Output = Input> {
  readonly version: 1;
  readonly vendor: string;
  readonly validate: (
    value: unknown,
  ) => StandardSchemaV1Result<Output> | Promise<StandardSchemaV1Result<Output>>;
  readonly types?: {
    readonly input: Input;
    readonly output: Output;
  };
}

export interface StandardSchemaV1<Output = unknown, Input = unknown> {
  readonly '~standard': StandardSchemaV1Props<Input, Output>;
}

export interface SlotToken<T = unknown> {
  readonly id: string;
  readonly [SLOT_BRAND]?: () => T;
}

export interface SlotEntry<T = unknown> {
  readonly id: string;
  readonly pluginId: string;
  readonly value: T;
}

export interface SlotView<T = unknown> {
  entries(): readonly SlotEntry<T>[];
  subscribe(fn: (entries: readonly SlotEntry<T>[]) => void): () => void;
}

export interface ServiceToken<T = unknown> {
  readonly id: string;
  readonly [SERVICE_BRAND]?: () => T;
}

export interface PluginLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface PluginHealth {
  readonly status: 'healthy' | 'degraded' | 'unhealthy';
  readonly message?: string;
  readonly details?: Record<string, unknown>;
}

export type PluginStatus =
  'loading' | 'active' | 'unloading' | 'unloaded' | 'failed';

export interface PluginSummary {
  readonly id: string;
  readonly name?: string;
  readonly version?: string;
  readonly status: PluginStatus;
  readonly protected: boolean;
  readonly provides: readonly string[];
  readonly requires: readonly string[];
  readonly optional: readonly string[];
}

export interface LoadOptions<TConfig = unknown> {
  readonly config?: TConfig;
  readonly protected?: boolean;
  readonly dataDir?: string;
}

export interface UnloadOptions {
  readonly cascade?: boolean;
}

export interface PluginContext<TConfig = unknown> {
  readonly pluginId: string;
  readonly config: TConfig;
  readonly logger: PluginLogger;
  readonly signal: AbortSignal;
  readonly dataDir?: string;
  inject<T>(slot: SlotToken<T>, value: NoInfer<T>): () => void;
  provide<T>(service: ServiceToken<T>, impl: NoInfer<T>): void;
  require<T>(service: ServiceToken<T>): T;
  optional<T>(service: ServiceToken<T>): T | undefined;
  slot<T>(token: SlotToken<T>): SlotView<T>;
  onDispose(fn: () => void | Promise<void>): void;
}

export interface ReefPlugin<
  TConfig = unknown,
  TProvides extends readonly ServiceToken<unknown>[] =
    readonly ServiceToken<unknown>[],
  TRequires extends readonly ServiceToken<unknown>[] =
    readonly ServiceToken<unknown>[],
  TOptional extends readonly ServiceToken<unknown>[] =
    readonly ServiceToken<unknown>[],
> {
  readonly id: string;
  readonly name?: string;
  readonly version?: string;
  readonly configSchema?: StandardSchemaV1<TConfig>;
  readonly provides?: TProvides;
  readonly requires?: TRequires;
  readonly optional?: TOptional;
  readonly contributesTo?: readonly SlotToken<unknown>[];
  readonly collects?: readonly SlotToken<unknown>[];
  activate(ctx: PluginContext<TConfig>): void | Promise<void>;
  deactivate?(): void | Promise<void>;
  health?(): PluginHealth | Promise<PluginHealth>;
}

export interface ReefPluginLike {
  readonly id: string;
  readonly name?: string;
  readonly version?: string;
  readonly configSchema?: StandardSchemaV1<unknown>;
  readonly provides?: readonly ServiceToken<unknown>[];
  readonly requires?: readonly ServiceToken<unknown>[];
  readonly optional?: readonly ServiceToken<unknown>[];
  readonly contributesTo?: readonly SlotToken<unknown>[];
  readonly collects?: readonly SlotToken<unknown>[];
  activate(ctx: PluginContext<never>): void | Promise<void>;
  deactivate?(): void | Promise<void>;
  health?(): PluginHealth | Promise<PluginHealth>;
}

export interface LoadEntry extends LoadOptions {
  readonly plugin: ReefPluginLike;
}

export interface ReefOptions {
  readonly logger?: PluginLogger;
  readonly healthTimeoutMs?: number;
}

export interface Reef {
  load<TConfig = unknown>(
    plugin: ReefPlugin<TConfig>,
    options?: LoadOptions,
  ): Promise<void>;
  loadAll(entries: readonly (ReefPluginLike | LoadEntry)[]): Promise<void>;
  unload(pluginId: string, options?: UnloadOptions): Promise<void>;
  has(pluginId: string): boolean;
  get(pluginId: string): PluginSummary | undefined;
  list(): readonly PluginSummary[];
  service<T>(token: ServiceToken<T>): T | undefined;
  slot<T>(token: SlotToken<T>): SlotView<T>;
  health(): Promise<Record<string, PluginHealth>>;
  dispose(): Promise<void>;
}
