import { readFile, stat } from 'node:fs/promises';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  extname,
  isAbsolute,
  normalize,
  relative,
  resolve,
  sep,
} from 'node:path';
import {
  CyclicDependencyError,
  definePlugin,
  DependentPluginsActiveError,
  DuplicateServiceError,
  MissingDependencyError,
  PluginAlreadyLoadedError,
  PluginConfigError,
  PluginNotFoundError,
  PluginProtectedError,
  type PluginContext,
  type PluginHealth,
  type PluginSummary,
  type ReefPlugin,
  type SlotEntry,
} from '@warmsea/reef';
import { z } from 'zod';
import {
  PluginUnloadRequestDto,
  type HealthResponseDto,
  type PluginDescriptorDto,
  type PluginLifecycleEventDto,
  type PluginListResponseDto,
  type PluginWebBundleDto,
} from './protocol.js';
import {
  compileRouteTable,
  matchCompiledRoute,
  type CompiledRoute,
} from './router.js';
import {
  HostHttpError,
  httpRouteSlot,
  InvalidJsonError,
  PayloadTooLargeError,
  RouteValidationError,
  serverInfoService,
  staticAssetSlot,
  webBundleSlot,
  type HttpMethod,
  type HttpRawResponse,
  type HttpRequest,
  type HttpSseEvent,
  type HttpSseWriter,
  type StaticAssetMount,
  type WebBundleRegistration,
} from './contracts.js';

const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
const ALLOWED_METHODS = new Set<HttpMethod>([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const BASELINE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};

function getStaticCacheControl(root: string, target: string): string {
  if (extname(target).toLowerCase() === '.html') {
    return 'no-cache';
  }
  const relPath = relative(root, target).replace(/\\/g, '/');
  if (relPath.startsWith('assets/') && !relPath.startsWith('assets/shared/')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'no-cache';
}

export interface ServerCatalogPluginSummary extends PluginSummary {
  readonly dependents: readonly string[];
  readonly error?: string;
}

export interface ServerPluginLifecycleEvent {
  readonly type: 'plugin.loaded' | 'plugin.unloaded';
  readonly pluginId: string;
}

export interface ServerRuntimeBridge {
  listPlugins(): readonly ServerCatalogPluginSummary[];
  getHealth(): Promise<Record<string, PluginHealth>>;
  loadPlugin?(id: string): Promise<void>;
  unloadPlugin?(
    id: string,
    options?: { readonly cascade?: boolean },
  ): Promise<readonly string[]>;
  reloadPlugin?(id: string): Promise<void>;
  onPluginChange(
    listener: (event: ServerPluginLifecycleEvent) => void,
  ): () => void;
  setRouteValidator?(
    inspector: (pluginId: string) => RouteValidationError | undefined,
  ): void;
}

export const ServerConfigSchema = z.object({
  host: z.enum(['127.0.0.1', 'localhost', '::1']).default('127.0.0.1'),
  port: z.number().int().min(0).max(65535).default(3789),
  appName: z.string().trim().min(1).default('Reef'),
  allowedOrigins: z.array(z.string().url()).default([]),
  maxBodyBytes: z
    .number()
    .int()
    .positive()
    .default(1024 * 1024),
  defaultStaticDir: z.string().optional(),
  runtime: z
    .custom<ServerRuntimeBridge>(
      (value) => typeof value === 'object' && value !== null,
    )
    .optional(),
});

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers?: Readonly<Record<string, string>>,
  method = 'GET',
): void {
  const outHeaders: Record<string, string> = {
    ...BASELINE_SECURITY_HEADERS,
    'cache-control': 'no-store',
    ...(headers ?? {}),
  };
  if (status === 204 || body === undefined) {
    res.writeHead(status, outHeaders);
    res.end();
    return;
  }
  const payload = JSON.stringify(body);
  outHeaders['content-type'] = 'application/json; charset=utf-8';
  outHeaders['content-length'] = String(Buffer.byteLength(payload));
  res.writeHead(status, outHeaders);
  res.end(method === 'HEAD' ? undefined : payload);
}

async function sendRaw(
  res: ServerResponse,
  result: HttpRawResponse,
  method: string,
): Promise<void> {
  const outHeaders: Record<string, string> = {
    ...BASELINE_SECURITY_HEADERS,
    'cache-control': 'no-store',
    'content-type': result.contentType,
    ...(result.headers ?? {}),
  };

  if (typeof result.body === 'string') {
    const buf = Buffer.from(result.body, 'utf8');
    if (!outHeaders['content-length']) {
      outHeaders['content-length'] = String(buf.byteLength);
    }
    res.writeHead(result.status, outHeaders);
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  if (result.body instanceof Uint8Array) {
    if (!outHeaders['content-length']) {
      outHeaders['content-length'] = String(result.body.byteLength);
    }
    res.writeHead(result.status, outHeaders);
    res.end(method === 'HEAD' ? undefined : result.body);
    return;
  }

  res.writeHead(result.status, outHeaders);
  if (method === 'HEAD') {
    await result.body.cancel().catch(() => {});
    res.end();
    return;
  }

  const reader = result.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.writableEnded || res.destroyed) {
        await reader.cancel().catch(() => {});
        return;
      }
      if (value && value.byteLength > 0) {
        await new Promise<void>((resolveWrite, rejectWrite) => {
          res.write(value, (err) => {
            if (err) rejectWrite(err);
            else resolveWrite();
          });
        });
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (!res.writableEnded) {
    res.end();
  }
}

function isHostAllowed(
  req: IncomingMessage,
  allowedHosts: ReadonlySet<string>,
): boolean {
  const hostHeader = req.headers.host;
  if (typeof hostHeader !== 'string') {
    return false;
  }
  return allowedHosts.has(hostHeader.trim().toLowerCase());
}

function isOriginAllowed(
  req: IncomingMessage,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  const method = (req.method ?? 'GET').toUpperCase();
  const origin = req.headers.origin;
  const secFetchSite = req.headers['sec-fetch-site'];

  if (secFetchSite === 'cross-site') {
    return false;
  }

  const isMutating =
    method === 'POST' ||
    method === 'PUT' ||
    method === 'PATCH' ||
    method === 'DELETE';

  if (isMutating) {
    return typeof origin === 'string' && allowedOrigins.has(origin);
  }

  if (typeof origin === 'string' && !allowedOrigins.has(origin)) {
    return false;
  }
  return true;
}

function hasPathTraversalRaw(rawPath: string): boolean {
  const lower = rawPath.toLowerCase();
  if (
    lower.includes('\\') ||
    lower.includes('%5c') ||
    lower.includes('\0') ||
    lower.includes('%00') ||
    lower.includes('%2e%2e')
  ) {
    return true;
  }
  const segments = rawPath.split('/');
  return segments.some((seg) => seg === '..');
}

function isSafeRegisteredBundlePath(filePath: string): boolean {
  if (!filePath || filePath.includes('\0') || !isAbsolute(filePath)) {
    return false;
  }
  const segments = filePath.split(/[\\/]/);
  return !segments.includes('..');
}

async function serveStaticFromMount(
  mount: StaticAssetMount,
  pathname: string,
  method: string,
  res: ServerResponse,
): Promise<boolean> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.includes('\\') || decoded.includes('\0')) {
    return false;
  }
  const root = resolve(mount.dir);
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const candidate = resolve(root, normalize(rel));
  const relCheck = relative(root, candidate);
  if (
    isAbsolute(relCheck) ||
    relCheck === '..' ||
    relCheck.startsWith(`..${sep}`)
  ) {
    return false;
  }

  let target: string | undefined;
  try {
    const info = await stat(candidate);
    if (info.isFile()) {
      target = candidate;
    }
  } catch {
    // fall through to optional SPA index.html fallback
  }

  if (!target && mount.spaFallback !== false) {
    const fallback = resolve(root, 'index.html');
    try {
      const fallbackInfo = await stat(fallback);
      if (fallbackInfo.isFile()) {
        target = fallback;
      }
    } catch {
      return false;
    }
  }

  if (!target) {
    return false;
  }

  let data: Buffer;
  try {
    data = await readFile(target);
  } catch {
    return false;
  }
  if (res.writableEnded || res.destroyed) {
    return true;
  }
  const mime =
    MIME_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    ...BASELINE_SECURITY_HEADERS,
    'content-type': mime,
    'content-length': String(data.length),
    'cache-control': getStaticCacheControl(root, target),
  });
  res.end(method === 'HEAD' ? undefined : data);
  return true;
}

function createCappedBodyStream(
  req: IncomingMessage,
  maxBodyBytes: number,
): ReadableStream<Uint8Array> {
  let total = 0;
  let iterator: AsyncIterator<unknown> | undefined;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const contentLengthHeader = req.headers['content-length'];
      if (typeof contentLengthHeader === 'string') {
        const declared = Number(contentLengthHeader);
        if (Number.isFinite(declared) && declared > maxBodyBytes) {
          controller.error(new PayloadTooLargeError(maxBodyBytes));
          return;
        }
      }
      iterator = req[Symbol.asyncIterator]();
    },
    async pull(controller) {
      if (!iterator) {
        controller.close();
        return;
      }
      try {
        const next = await iterator.next();
        if (next.done) {
          controller.close();
          return;
        }
        const chunk = Buffer.isBuffer(next.value)
          ? next.value
          : Buffer.from(next.value as Uint8Array);
        total += chunk.byteLength;
        if (total > maxBodyBytes) {
          req.resume();
          controller.error(new PayloadTooLargeError(maxBodyBytes));
          return;
        }
        controller.enqueue(
          new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
        );
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator?.return?.();
    },
  });
}

async function readAllBytes(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function writeSseEvent(res: ServerResponse, ev: HttpSseEvent): void {
  if (ev.id !== undefined) res.write(`id: ${ev.id}\n`);
  if (ev.event !== undefined) res.write(`event: ${ev.event}\n`);
  if (ev.retry !== undefined) res.write(`retry: ${ev.retry}\n`);
  res.write(`data: ${JSON.stringify(ev.data)}\n\n`);
}

interface WebBundleRecord {
  readonly entryFile: string;
  readonly cssFile?: string;
  readonly revision: number;
}

export const serverPlugin: ReefPlugin<ServerConfig> = definePlugin({
  id: 'server',
  name: 'Server',
  version: '0.1.0',
  configSchema: ServerConfigSchema,
  provides: [serverInfoService],
  collects: [httpRouteSlot, staticAssetSlot, webBundleSlot],
  contributesTo: [staticAssetSlot],

  async activate(ctx: PluginContext<ServerConfig>) {
    const {
      host,
      port,
      maxBodyBytes: defaultMaxBodyBytes,
      defaultStaticDir,
      runtime,
    } = ctx.config;
    const allowedOrigins = new Set<string>(ctx.config.allowedOrigins);
    const allowedHosts = new Set<string>();

    const openSseClosers = new Set<() => void>();
    const pluginSseClosers = new Map<string, Set<() => void>>();
    const lifecycleSubscribers = new Set<
      (event: PluginLifecycleEventDto) => void
    >();

    let revision = 0;
    let webBundleSeq = 0;
    let compiledRoutes: readonly CompiledRoute[] = [];
    let rejectedRoutes: ReadonlyMap<string, RouteValidationError> = new Map();
    let pluginBasePaths: ReadonlyMap<string, readonly string[]> = new Map();
    const webBundles = new Map<string, WebBundleRecord>();

    function closePluginSse(pluginId: string): void {
      const closers = pluginSseClosers.get(pluginId);
      if (!closers) return;
      pluginSseClosers.delete(pluginId);
      for (const close of [...closers]) {
        close();
      }
    }

    function rebuildRoutes(entries: readonly SlotEntry<never>[]): void {
      const previousPlugins = new Set(pluginBasePaths.keys());
      const result = compileRouteTable(entries);
      compiledRoutes = result.routes;
      rejectedRoutes = result.rejected;
      pluginBasePaths = result.pluginBasePaths;

      for (const [pluginId, err] of result.rejected) {
        ctx.logger.warn(`Rejected HTTP route mount for plugin "${pluginId}".`, {
          pluginId,
          error: err.message,
        });
      }

      for (const prevPluginId of previousPlugins) {
        if (!pluginBasePaths.has(prevPluginId)) {
          closePluginSse(prevPluginId);
        }
      }
    }

    function rebuildWebBundles(
      entries: readonly SlotEntry<WebBundleRegistration>[],
    ): void {
      const nextMap = new Map<string, WebBundleRegistration>();
      for (const entry of entries) {
        nextMap.set(entry.pluginId, entry.value);
      }

      let changed = false;
      for (const existingId of [...webBundles.keys()]) {
        if (!nextMap.has(existingId)) {
          webBundles.delete(existingId);
          changed = true;
        }
      }

      for (const [pluginId, reg] of nextMap) {
        const prev = webBundles.get(pluginId);
        if (
          !prev ||
          prev.entryFile !== reg.entryFile ||
          prev.cssFile !== reg.cssFile
        ) {
          webBundleSeq += 1;
          webBundles.set(pluginId, {
            entryFile: reg.entryFile,
            cssFile: reg.cssFile,
            revision: webBundleSeq,
          });
          changed = true;
        }
      }

      if (changed) {
        revision += 1;
      }
    }

    function toPluginDescriptor(
      summary: ServerCatalogPluginSummary,
      healthMap?: Readonly<Record<string, PluginHealth>>,
    ): PluginDescriptorDto {
      const bundle =
        summary.status === 'active' ? webBundles.get(summary.id) : undefined;
      const web: PluginWebBundleDto | undefined = bundle
        ? {
            jsUrl: `/api/plugins/${summary.id}/web.js`,
            ...(bundle.cssFile
              ? { cssUrl: `/api/plugins/${summary.id}/web.css` }
              : {}),
            revision: bundle.revision,
          }
        : undefined;
      const health =
        summary.status === 'active' ? healthMap?.[summary.id] : undefined;

      return {
        id: summary.id,
        ...(summary.name !== undefined ? { name: summary.name } : {}),
        ...(summary.version !== undefined ? { version: summary.version } : {}),
        status: summary.status,
        protected: summary.protected,
        provides: [...summary.provides],
        requires: [...summary.requires],
        optional: [...summary.optional],
        dependents: [...summary.dependents],
        basePaths:
          summary.status === 'active'
            ? [...(pluginBasePaths.get(summary.id) ?? [])]
            : [],
        ...(web ? { web } : {}),
        ...(health ? { health } : {}),
        ...(summary.error !== undefined ? { error: summary.error } : {}),
      };
    }

    async function listPluginDescriptors(): Promise<PluginDescriptorDto[]> {
      const summaries: readonly ServerCatalogPluginSummary[] =
        runtime?.listPlugins() ?? [
          {
            id: 'server',
            name: 'Server',
            version: '0.1.0',
            status: 'active' as const,
            protected: true,
            provides: [serverInfoService.id],
            requires: [],
            optional: [],
            dependents: [],
          },
        ];
      const healthMap = runtime
        ? await runtime.getHealth().catch(() => ({}))
        : { server: { status: 'healthy' as const } };
      return summaries.map((summary) => toPluginDescriptor(summary, healthMap));
    }

    function broadcastLifecycle(event: PluginLifecycleEventDto): void {
      for (const subscriber of [...lifecycleSubscribers]) {
        try {
          subscriber(event);
        } catch {
          // ignore subscriber errors
        }
      }
    }

    const routeSlotView = ctx.slot(httpRouteSlot);
    rebuildRoutes(routeSlotView.entries() as readonly SlotEntry<never>[]);
    routeSlotView.subscribe((entries) => {
      rebuildRoutes(entries as readonly SlotEntry<never>[]);
    });

    const webSlotView = ctx.slot(webBundleSlot);
    rebuildWebBundles(webSlotView.entries());
    webSlotView.subscribe((entries) => {
      rebuildWebBundles(entries);
    });

    const staticSlotView = ctx.slot(staticAssetSlot);
    if (defaultStaticDir) {
      ctx.inject(staticAssetSlot, {
        dir: defaultStaticDir,
        spaFallback: true,
      });
    }

    if (runtime) {
      runtime.setRouteValidator?.((pluginId) => rejectedRoutes.get(pluginId));
      const unsubscribeLifecycle = runtime.onPluginChange((ev) => {
        if (ev.type === 'plugin.unloaded') {
          closePluginSse(ev.pluginId);
          revision += 1;
          broadcastLifecycle({
            type: 'plugin.unloaded',
            revision,
            pluginId: ev.pluginId,
          });
          return;
        }
        const summary = runtime.listPlugins().find((p) => p.id === ev.pluginId);
        if (!summary) return;
        revision += 1;
        broadcastLifecycle({
          type: 'plugin.loaded',
          revision,
          plugin: toPluginDescriptor(summary),
        });
      });
      ctx.onDispose(unsubscribeLifecycle);
    }

    async function handleWebBundleRequest(
      pluginId: string,
      asset: 'js' | 'css',
      method: string,
      res: ServerResponse,
    ): Promise<void> {
      if (!PLUGIN_ID_RE.test(pluginId)) {
        sendJson(
          res,
          400,
          { error: 'invalid_plugin_id', message: 'Invalid plugin ID.' },
          undefined,
          method,
        );
        return;
      }
      const bundle = webBundles.get(pluginId);
      if (!bundle) {
        sendJson(
          res,
          404,
          { error: 'not_found', message: 'Web bundle not found.' },
          undefined,
          method,
        );
        return;
      }
      const targetPath = asset === 'js' ? bundle.entryFile : bundle.cssFile;
      if (!targetPath) {
        sendJson(
          res,
          404,
          { error: 'not_found', message: 'Web bundle asset not found.' },
          undefined,
          method,
        );
        return;
      }
      if (!isSafeRegisteredBundlePath(targetPath)) {
        sendJson(
          res,
          400,
          {
            error: 'invalid_path',
            message: 'Registered web bundle path is invalid.',
          },
          undefined,
          method,
        );
        return;
      }

      const resolvedPath = resolve(targetPath);
      try {
        const info = await stat(resolvedPath);
        if (!info.isFile()) {
          sendJson(
            res,
            404,
            { error: 'not_found', message: 'Web bundle asset not found.' },
            undefined,
            method,
          );
          return;
        }
        const data = await readFile(resolvedPath);
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(200, {
          ...BASELINE_SECURITY_HEADERS,
          'content-type':
            asset === 'js'
              ? 'text/javascript; charset=utf-8'
              : 'text/css; charset=utf-8',
          'content-length': String(data.byteLength),
          'cache-control': 'no-store',
        });
        res.end(method === 'HEAD' ? undefined : data);
      } catch {
        sendJson(
          res,
          404,
          { error: 'not_found', message: 'Web bundle asset not found.' },
          undefined,
          method,
        );
      }
    }

    async function handleRequest(
      req: IncomingMessage,
      res: ServerResponse,
    ): Promise<void> {
      try {
        if (!isHostAllowed(req, allowedHosts)) {
          sendJson(res, 403, {
            error: 'forbidden_host',
            message: 'Invalid or disallowed Host header.',
          });
          return;
        }

        const rawMethod = (req.method ?? 'GET').toUpperCase();
        const urlHost = host === '::1' ? '[::1]' : host;
        const rawUrl = req.url ?? '/';
        const rawPath = rawUrl.split('?', 1)[0] ?? '/';
        let url: URL;
        try {
          url = new URL(rawUrl, `http://${urlHost}`);
        } catch (error) {
          throw new HostHttpError(
            400,
            'bad_request',
            'Malformed request URL.',
            { cause: error },
          );
        }
        const pathname = url.pathname;

        if (pathname.startsWith('/api/') || rawPath.startsWith('/api/')) {
          if (!isOriginAllowed(req, allowedOrigins)) {
            sendJson(res, 403, {
              error: 'forbidden_origin',
              message: 'Cross-origin or missing-origin request rejected.',
            });
            return;
          }

          if (
            rawPath.startsWith('/api/plugins/') &&
            hasPathTraversalRaw(rawPath)
          ) {
            sendJson(res, 400, {
              error: 'invalid_path',
              message: 'Path traversal is not allowed.',
            });
            return;
          }

          if (
            (rawMethod === 'GET' || rawMethod === 'HEAD') &&
            pathname === '/api/health'
          ) {
            const pluginsHealth = runtime
              ? await runtime.getHealth()
              : { server: { status: 'healthy' as const } };
            let overall: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
            for (const h of Object.values(pluginsHealth)) {
              if (h.status === 'unhealthy') {
                overall = 'unhealthy';
                break;
              }
              if (h.status === 'degraded') {
                overall = 'degraded';
              }
            }
            const payload: HealthResponseDto = {
              ok: overall !== 'unhealthy',
              status: overall,
              appName: ctx.config.appName,
              plugins: pluginsHealth,
            };
            sendJson(res, 200, payload, undefined, rawMethod);
            return;
          }

          if (
            (rawMethod === 'GET' || rawMethod === 'HEAD') &&
            pathname === '/api/plugins'
          ) {
            const payload: PluginListResponseDto = {
              revision,
              plugins: await listPluginDescriptors(),
            };
            sendJson(res, 200, payload, undefined, rawMethod);
            return;
          }

          if (rawMethod === 'POST') {
            const manageMatch =
              /^\/api\/plugins\/([^/]+)\/(load|unload|reload)$/.exec(pathname);
            if (manageMatch) {
              let pluginId: string;
              try {
                pluginId = decodeURIComponent(manageMatch[1]!);
              } catch (error) {
                throw new HostHttpError(
                  400,
                  'bad_request',
                  'Malformed request URL.',
                  { cause: error },
                );
              }
              if (!PLUGIN_ID_RE.test(pluginId)) {
                sendJson(res, 400, {
                  error: 'invalid_plugin_id',
                  message: 'Invalid plugin ID.',
                });
                return;
              }
              const action = manageMatch[2] as 'load' | 'unload' | 'reload';

              try {
                if (action === 'load') {
                  if (!runtime?.loadPlugin) {
                    sendJson(res, 501, {
                      error: 'not_implemented',
                      message: 'Plugin loading is not available.',
                    });
                    return;
                  }
                  await runtime.loadPlugin(pluginId);
                  const descriptors = await listPluginDescriptors();
                  const updated = descriptors.find((d) => d.id === pluginId);
                  sendJson(res, 200, updated ?? { id: pluginId });
                  return;
                }

                if (action === 'unload') {
                  if (!runtime?.unloadPlugin) {
                    sendJson(res, 501, {
                      error: 'not_implemented',
                      message: 'Plugin unloading is not available.',
                    });
                    return;
                  }
                  const rawBytes = await readAllBytes(
                    createCappedBodyStream(req, defaultMaxBodyBytes),
                  );
                  const rawText = new TextDecoder().decode(rawBytes).trim();
                  let cascade = false;
                  if (rawText.length > 0) {
                    let parsedJson: unknown;
                    try {
                      parsedJson = JSON.parse(rawText);
                    } catch (error) {
                      throw new InvalidJsonError(
                        'Malformed JSON request body.',
                        { cause: error },
                      );
                    }
                    const parsed = PluginUnloadRequestDto.safeParse(parsedJson);
                    if (!parsed.success) {
                      sendJson(res, 400, {
                        error: 'invalid_request',
                        message: 'Invalid unload request body.',
                      });
                      return;
                    }
                    cascade = parsed.data.cascade === true;
                  }

                  const unloaded = await runtime.unloadPlugin(pluginId, {
                    cascade,
                  });
                  sendJson(res, 200, { unloaded: [...unloaded] });
                  return;
                }

                if (!runtime?.reloadPlugin) {
                  sendJson(res, 501, {
                    error: 'not_implemented',
                    message: 'Plugin reloading is not available.',
                  });
                  return;
                }
                await runtime.reloadPlugin(pluginId);
                const descriptors = await listPluginDescriptors();
                const updated = descriptors.find((d) => d.id === pluginId);
                sendJson(res, 200, updated ?? { id: pluginId });
                return;
              } catch (error) {
                if (error instanceof HostHttpError) {
                  throw error;
                }
                if (error instanceof PluginNotFoundError) {
                  sendJson(res, 404, {
                    error: 'not_found',
                    message: error.message,
                  });
                  return;
                }
                if (error instanceof PluginProtectedError) {
                  sendJson(res, 403, {
                    error: 'plugin_protected',
                    message: error.message,
                  });
                  return;
                }
                if (error instanceof DependentPluginsActiveError) {
                  sendJson(res, 409, {
                    error: 'dependent_plugins_active',
                    message: error.message,
                    dependents: [...error.dependents],
                  });
                  return;
                }
                if (error instanceof PluginAlreadyLoadedError) {
                  sendJson(res, 409, {
                    error: 'plugin_already_loaded',
                    message: error.message,
                  });
                  return;
                }
                if (error instanceof MissingDependencyError) {
                  sendJson(res, 409, {
                    error: 'missing_dependency',
                    message: error.message,
                  });
                  return;
                }
                if (
                  error instanceof DuplicateServiceError ||
                  error instanceof CyclicDependencyError
                ) {
                  sendJson(res, 409, {
                    error: 'plugin_conflict',
                    message: error.message,
                  });
                  return;
                }
                if (
                  error instanceof PluginConfigError ||
                  error instanceof RouteValidationError
                ) {
                  sendJson(res, 400, {
                    error: 'invalid_config',
                    message: error.message,
                  });
                  return;
                }
                sendJson(res, 500, {
                  error: 'plugin_operation_failed',
                  message:
                    error instanceof Error
                      ? error.message
                      : 'Plugin operation failed.',
                });
                return;
              }
            }
          }

          if (rawMethod === 'GET' && pathname === '/api/plugins/events') {
            res.writeHead(200, {
              ...BASELINE_SECURITY_HEADERS,
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              connection: 'keep-alive',
            });
            res.flushHeaders?.();
            res.write(': connected\n\n');

            let closed = false;
            const onEvent = (ev: PluginLifecycleEventDto): void => {
              if (closed || res.writableEnded) return;
              writeSseEvent(res, {
                id: String(ev.revision),
                event: ev.type,
                data: ev,
              });
            };
            const cleanup = (): void => {
              if (closed) return;
              closed = true;
              openSseClosers.delete(cleanup);
              lifecycleSubscribers.delete(onEvent);
              if (!res.writableEnded) {
                res.end();
              }
            };
            openSseClosers.add(cleanup);
            lifecycleSubscribers.add(onEvent);
            res.on('close', cleanup);
            if (res.destroyed || res.closed) {
              cleanup();
            }
            return;
          }

          if (rawMethod === 'GET' || rawMethod === 'HEAD') {
            const webBundleMatch =
              /^\/api\/plugins\/([^/]+)\/web\.(js|css)$/.exec(pathname);
            if (webBundleMatch) {
              let pluginId: string;
              try {
                pluginId = decodeURIComponent(webBundleMatch[1]!);
              } catch (error) {
                throw new HostHttpError(
                  400,
                  'bad_request',
                  'Malformed request URL.',
                  { cause: error },
                );
              }
              const asset = webBundleMatch[2] as 'js' | 'css';
              await handleWebBundleRequest(pluginId, asset, rawMethod, res);
              return;
            }
          }

          if (!ALLOWED_METHODS.has(rawMethod as HttpMethod)) {
            sendJson(res, 405, {
              error: 'method_not_allowed',
              message: `Method "${rawMethod}" is not allowed.`,
            });
            return;
          }

          const method = rawMethod as HttpMethod;
          let matched: ReturnType<typeof matchCompiledRoute>;
          try {
            matched = matchCompiledRoute(compiledRoutes, method, pathname);
          } catch (error) {
            if (error instanceof URIError) {
              throw new HostHttpError(
                400,
                'bad_request',
                'Malformed request URL.',
                { cause: error },
              );
            }
            throw error;
          }
          if (!matched) {
            sendJson(
              res,
              404,
              { error: 'not_found', message: 'Route not found.' },
              undefined,
              method,
            );
            return;
          }

          const maxBodyBytes =
            matched.route.maxBodyBytes ?? defaultMaxBodyBytes;
          const contentLengthHeader = req.headers['content-length'];
          if (typeof contentLengthHeader === 'string') {
            const declared = Number(contentLengthHeader);
            if (Number.isFinite(declared) && declared > maxBodyBytes) {
              throw new PayloadTooLargeError(maxBodyBytes);
            }
          }

          const abortController = new AbortController();
          res.on('close', () => {
            if (!res.writableEnded) {
              abortController.abort();
            }
          });

          const headers: Record<string, string | undefined> = {};
          for (const [k, v] of Object.entries(req.headers)) {
            headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
          }

          const bodyStream = createCappedBodyStream(req, maxBodyBytes);
          let cachedBytes: Promise<Uint8Array> | undefined;

          const hostReq: HttpRequest = {
            method,
            url,
            pathname,
            params: matched.params,
            query: url.searchParams,
            headers,
            signal: abortController.signal,
            body: bodyStream,
            bytes() {
              cachedBytes ??= readAllBytes(bodyStream);
              return cachedBytes;
            },
            async text() {
              const raw = await hostReq.bytes();
              return new TextDecoder().decode(raw);
            },
            async json<T = unknown>() {
              const text = await hostReq.text();
              try {
                return JSON.parse(text) as T;
              } catch (error) {
                throw new InvalidJsonError('Malformed JSON request body.', {
                  cause: error,
                });
              }
            },
          };

          const result = await matched.route.handle(hostReq);

          if (result.kind === 'sse') {
            res.writeHead(200, {
              ...BASELINE_SECURITY_HEADERS,
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              connection: 'keep-alive',
              ...(result.headers ?? {}),
            });
            res.flushHeaders?.();

            const closeCallbacks: (() => void)[] = [];
            let closed = false;
            let pluginSet = pluginSseClosers.get(matched.pluginId);
            if (!pluginSet) {
              pluginSet = new Set();
              pluginSseClosers.set(matched.pluginId, pluginSet);
            }

            const cleanup = (): void => {
              if (closed) return;
              closed = true;
              openSseClosers.delete(cleanup);
              pluginSseClosers.get(matched.pluginId)?.delete(cleanup);
              if (!abortController.signal.aborted) {
                abortController.abort();
              }
              for (const cb of closeCallbacks) {
                try {
                  cb();
                } catch {
                  // ignore cleanup errors
                }
              }
              if (!res.writableEnded) {
                res.end();
              }
            };

            openSseClosers.add(cleanup);
            pluginSet.add(cleanup);
            res.on('close', () => {
              if (!res.writableEnded) {
                cleanup();
              }
            });
            if (res.destroyed || res.closed) {
              cleanup();
              return;
            }

            const writer: HttpSseWriter = {
              send(ev) {
                if (closed || res.writableEnded) return;
                writeSseEvent(res, ev);
              },
              comment(text) {
                if (closed || res.writableEnded) return;
                res.write(`: ${text}\n\n`);
              },
              close() {
                cleanup();
              },
              onClose(cb) {
                closeCallbacks.push(cb);
              },
            };

            await result.stream(writer);
            return;
          }

          if (result.kind === 'raw') {
            await sendRaw(res, result, method);
            return;
          }

          sendJson(res, result.status, result.body, result.headers, method);
          return;
        }

        if (rawMethod === 'GET' || rawMethod === 'HEAD') {
          const mounts = staticSlotView.entries();
          for (let i = mounts.length - 1; i >= 0; i -= 1) {
            if (
              await serveStaticFromMount(
                mounts[i]!.value,
                pathname,
                rawMethod,
                res,
              )
            ) {
              return;
            }
          }
        }

        sendJson(
          res,
          404,
          { error: 'not_found', message: 'Not found.' },
          undefined,
          rawMethod,
        );
      } catch (error) {
        if (res.headersSent) {
          if (!res.writableEnded) res.end();
          return;
        }
        if (error instanceof HostHttpError) {
          sendJson(res, error.statusCode, {
            error: error.code,
            message: error.message,
          });
          return;
        }
        ctx.logger.error('Request error', {
          url: req.url,
          error: error instanceof Error ? error.message : String(error),
        });
        sendJson(res, 500, {
          error: 'internal_error',
          message: 'Internal server error.',
        });
      }
    }

    const httpServer: Server = createHttpServer((req, res) => {
      void handleRequest(req, res);
    });

    await new Promise<void>((resolveListen, rejectListen) => {
      httpServer.once('error', rejectListen);
      httpServer.listen(port, host, () => {
        httpServer.off('error', rejectListen);
        resolveListen();
      });
    });

    const addr = httpServer.address() as AddressInfo;
    const boundPort = addr.port;
    allowedOrigins.add(`http://127.0.0.1:${boundPort}`);
    allowedOrigins.add(`http://localhost:${boundPort}`);
    allowedHosts.add(`127.0.0.1:${boundPort}`);
    allowedHosts.add(`localhost:${boundPort}`);
    if (boundPort === 80) {
      allowedHosts.add('127.0.0.1');
      allowedHosts.add('localhost');
    }
    if (host === '::1' || addr.address === '::1') {
      allowedOrigins.add(`http://[::1]:${boundPort}`);
      allowedHosts.add(`[::1]:${boundPort}`);
      if (boundPort === 80) {
        allowedHosts.add('[::1]');
      }
    }

    const serverUrl = `http://${host === '::1' ? '[::1]' : host}:${boundPort}`;

    ctx.provide(serverInfoService, {
      host,
      port: boundPort,
      url: serverUrl,
    });

    ctx.onDispose(async () => {
      for (const close of [...openSseClosers]) {
        close();
      }
      pluginSseClosers.clear();
      lifecycleSubscribers.clear();
      await new Promise<void>((resolveClose) => {
        httpServer.close(() => resolveClose());
        httpServer.closeAllConnections?.();
      });
    });
  },

  health(): PluginHealth {
    return { status: 'healthy' };
  },
});
