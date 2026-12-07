import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { agentRegistryService } from '@warmsea/octo-agent-sdk/plugin';
import { httpRouteSlot, webBundleSlot } from '@warmsea/reef-server';
import { definePlugin, type ReefPlugin } from '@warmsea/reef';
import { z } from 'zod';
import { chatSettingsDtoSchema, type ChatSettingsDto } from './protocol.js';
import { createChatRoutes } from './routes.js';

export const chatServerConfigSchema = z
  .object({
    cancelGraceMs: z.number().int().positive().optional(),
    dbPath: z.string().min(1).optional(),
    maxReplayEvents: z.number().int().positive().optional(),
    defaultProvider: chatSettingsDtoSchema.shape.defaultProvider,
    defaultModel: chatSettingsDtoSchema.shape.defaultModel,
    defaultEffort: chatSettingsDtoSchema.shape.defaultEffort,
    defaultContextWindow: chatSettingsDtoSchema.shape.defaultContextWindow,
    defaultCwd: chatSettingsDtoSchema.shape.defaultCwd,
  })
  .default({});

export type ChatServerConfig = z.infer<typeof chatServerConfigSchema>;

function extractDefaultSettings(
  config: ChatServerConfig,
): ChatSettingsDto | undefined {
  const defaults: ChatSettingsDto = {};
  if (config.defaultProvider) defaults.defaultProvider = config.defaultProvider;
  if (config.defaultModel) defaults.defaultModel = config.defaultModel;
  if (config.defaultEffort) defaults.defaultEffort = config.defaultEffort;
  if (config.defaultContextWindow) {
    defaults.defaultContextWindow = config.defaultContextWindow;
  }
  if (config.defaultCwd) defaults.defaultCwd = config.defaultCwd;
  return Object.keys(defaults).length > 0 ? defaults : undefined;
}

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

    const chatRoutes = createChatRoutes(
      {
        dataDir: ctx.dataDir ?? resolve(dbPath, '..'),
        providers: agents,
        logger: ctx.logger,
      },
      {
        dbPath,
        cancelGraceMs: ctx.config.cancelGraceMs,
        maxReplayEvents: ctx.config.maxReplayEvents,
        defaultSettings: extractDefaultSettings(ctx.config),
      },
    );

    await chatRoutes.start();
    ctx.onDispose(async () => {
      await chatRoutes.stop();
    });

    ctx.inject(httpRouteSlot, {
      basePath: chatRoutes.basePath,
      routes: chatRoutes.routes,
      capability: 'chat',
    });

    const webBundle = resolveWebBundle();
    if (webBundle) {
      ctx.inject(webBundleSlot, webBundle);
    }
  },
});
