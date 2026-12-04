import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { agentRegistryService } from '@warmsea/octo-agent-sdk/plugin';
import {
  httpRouteSlot,
  webBundleSlot,
  type HttpRequest,
  type HttpResponse,
  type PluginRoute,
} from '@warmsea/octo-core/server';
import { definePlugin, type ReefPlugin } from '@warmsea/reef';
import { z } from 'zod';
import { createChatPlugin } from './routes.js';

export const chatServerConfigSchema = z
  .object({
    cancelGraceMs: z.number().int().positive().optional(),
    dbPath: z.string().min(1).optional(),
    maxReplayEvents: z.number().int().positive().optional(),
  })
  .default({});

export type ChatServerConfig = z.infer<typeof chatServerConfigSchema>;

function resolveWebBundle():
  { entryFile: string; cssFile?: string } | undefined {
  const webDir = resolve(import.meta.dirname, '..', 'dist', 'web');
  const entryFile = resolve(webDir, 'index.js');
  if (!existsSync(entryFile)) {
    return undefined;
  }
  const cssFile = resolve(webDir, 'style.css');
  return {
    entryFile,
    ...(existsSync(cssFile) ? { cssFile } : {}),
  };
}

export const chatServerPlugin: ReefPlugin<
  ChatServerConfig,
  readonly [],
  readonly [typeof agentRegistryService]
> = definePlugin({
  id: 'chat',
  name: 'Chat',
  configSchema: chatServerConfigSchema,
  requires: [agentRegistryService] as const,
  contributesTo: [httpRouteSlot, webBundleSlot],
  async activate(ctx) {
    const agents = ctx.require(agentRegistryService);
    const dbPath =
      ctx.config.dbPath ??
      (ctx.dataDir ? join(ctx.dataDir, 'chat.db') : undefined);
    if (!dbPath) {
      throw new Error(
        'chatServerPlugin requires ctx.dataDir or config.dbPath.',
      );
    }

    const chatPlugin = createChatPlugin(
      {
        dataDir: ctx.dataDir ?? resolve(dbPath, '..'),
        providers: agents,
        logger: ctx.logger,
      },
      {
        dbPath,
        cancelGraceMs: ctx.config.cancelGraceMs,
        maxReplayEvents: ctx.config.maxReplayEvents,
      },
    );

    await chatPlugin.start?.();
    ctx.onDispose(async () => {
      await chatPlugin.stop?.();
    });

    const coreRoutes: PluginRoute[] = chatPlugin.routes.map((route) => ({
      method: route.method,
      pattern: route.pattern,
      handle(req: HttpRequest): Promise<HttpResponse> | HttpResponse {
        return route.handle({
          method: req.method,
          path: req.pathname,
          params: { ...req.params },
          query: req.query,
          headers: { ...req.headers },
          json: <T = unknown>() => req.json<T>(),
          signal: req.signal,
        });
      },
    }));

    ctx.inject(httpRouteSlot, {
      basePath: chatPlugin.basePath,
      routes: coreRoutes,
      capability: 'chat',
    });

    const webBundle = resolveWebBundle();
    if (webBundle) {
      ctx.inject(webBundleSlot, webBundle);
    }
  },
});
