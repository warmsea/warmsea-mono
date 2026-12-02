import type {
  AgentProvider,
  ProviderCapabilities,
} from '@warmsea/octo-agent-sdk';

export interface HostLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface ProviderDescriptor {
  id: string;
  label: string;
  capabilities: ProviderCapabilities;
  available: boolean;
  unavailableReason?: string;
}

export interface HostProviderRegistry {
  list(): Promise<ProviderDescriptor[]>;
  get(id: string): AgentProvider | undefined;
  getDescriptor(id: string): Promise<ProviderDescriptor | undefined>;
}

export interface PluginContext {
  dataDir: string;
  providers: HostProviderRegistry;
  logger: HostLogger;
}

export interface HostHttpRequest {
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: Record<string, string | undefined>;
  json<T = unknown>(): Promise<T>;
  signal: AbortSignal;
}

export interface HostJsonResponse {
  kind?: 'json';
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface HostSseEvent {
  id?: string;
  event?: string;
  data: unknown;
}

export interface HostSseWriter {
  send(event: HostSseEvent): void;
  comment(text: string): void;
  close(): void;
  onClose(cb: () => void): void;
}

export interface HostSseResponse {
  kind: 'sse';
  headers?: Record<string, string>;
  stream(writer: HostSseWriter): void | Promise<void>;
}

export type HostHttpResponse = HostJsonResponse | HostSseResponse;

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface PluginRoute {
  method: HttpMethod;
  pattern: string;
  handle(req: HostHttpRequest): Promise<HostHttpResponse> | HostHttpResponse;
}

export interface HostPlugin {
  id: string;
  basePath: string;
  routes: PluginRoute[];
  start?(): Promise<void>;
  stop?(): Promise<void>;
}
