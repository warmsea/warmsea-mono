import {
  defineService,
  defineSlot,
  type ServiceToken,
  type SlotToken,
} from '@warmsea/reef';

export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpRequest {
  readonly method: HttpMethod;
  readonly url: URL;
  readonly pathname: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly signal: AbortSignal;
  readonly body: ReadableStream<Uint8Array>;
  json<T = unknown>(): Promise<T>;
  text(): Promise<string>;
  bytes(): Promise<Uint8Array>;
}

export interface HttpJsonResponse {
  readonly kind?: 'json';
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface HttpSseEvent {
  readonly id?: string;
  readonly event?: string;
  readonly data: unknown;
  readonly retry?: number;
}

export interface HttpSseWriter {
  send(event: HttpSseEvent): void;
  comment(text: string): void;
  close(): void;
  onClose(callback: () => void): void;
}

export interface HttpSseResponse {
  readonly kind: 'sse';
  readonly headers?: Readonly<Record<string, string>>;
  stream(writer: HttpSseWriter): void | Promise<void>;
}

export interface HttpRawResponse {
  readonly kind: 'raw';
  readonly status: number;
  readonly contentType: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: Uint8Array | string | ReadableStream<Uint8Array>;
}

export type HttpResponse = HttpJsonResponse | HttpSseResponse | HttpRawResponse;

export interface PluginRoute {
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly maxBodyBytes?: number;
  handle(req: HttpRequest): HttpResponse | Promise<HttpResponse>;
}

export interface HttpRouteMount {
  readonly basePath: string;
  readonly routes: readonly PluginRoute[];
  readonly capability?: string;
}

export interface StaticAssetMount {
  readonly dir: string;
  readonly spaFallback?: boolean;
}

export interface WebBundleRegistration {
  readonly entryFile: string;
  readonly cssFile?: string;
}

export interface ServerInfo {
  readonly host: string;
  readonly port: number;
  readonly url: string;
}

export const httpRouteSlot: SlotToken<HttpRouteMount> =
  defineSlot<HttpRouteMount>('reef:server:http-routes');

export const staticAssetSlot: SlotToken<StaticAssetMount> =
  defineSlot<StaticAssetMount>('reef:server:static-assets');

export const webBundleSlot: SlotToken<WebBundleRegistration> =
  defineSlot<WebBundleRegistration>('reef:server:web-bundles');

export const serverInfoService: ServiceToken<ServerInfo> =
  defineService<ServerInfo>('reef:server:info');

export class HostHttpError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class PayloadTooLargeError extends HostHttpError {
  readonly limitBytes: number;

  constructor(limitBytes: number, message?: string) {
    super(
      413,
      'payload_too_large',
      message ?? `Request body exceeds limit of ${limitBytes} bytes.`,
    );
    this.limitBytes = limitBytes;
  }
}

export class InvalidJsonError extends HostHttpError {
  constructor(
    message = 'Malformed JSON request body.',
    options?: ErrorOptions,
  ) {
    super(400, 'invalid_json', message, options);
  }
}

export class RouteValidationError extends Error {
  readonly pluginId: string;

  constructor(pluginId: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.pluginId = pluginId;
  }
}
