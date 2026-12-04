import { copilotPlugin } from '@warmsea/octo-agent-copilot/plugin';
import { piPlugin } from '@warmsea/octo-agent-pi/plugin';
import { agentAdapterPlugin } from '@warmsea/octo-agent-sdk/plugin';
import { chatServerPlugin } from '@warmsea/octo-chat/server';
import {
  createOctoCore,
  defaultDataDir,
  loadCoreConfig,
  type OctoCore,
  type OctoCoreOptions,
} from '@warmsea/octo-core';
import type { LoadEntry, ReefPluginLike } from '@warmsea/reef';
import { z } from 'zod';

export { defaultDataDir, loadCoreConfig };
export type OctoApp = OctoCore;
export type OctoAppOptions = OctoCoreOptions;

export const DEFAULT_OCTO_PLUGINS: readonly ReefPluginLike[] = [
  agentAdapterPlugin,
  copilotPlugin,
  piPlugin,
  chatServerPlugin,
];

const serverPluginConfigSchema = z
  .object({
    host: z.enum(['127.0.0.1', 'localhost', '::1']).optional(),
    port: z.number().int().min(0).max(65535).optional(),
    allowedOrigins: z.array(z.string().url()).optional(),
    maxBodyBytes: z.number().int().positive().optional(),
  })
  .optional();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveDefaultPluginEntry(
  plugin: ReefPluginLike,
  rawConfig: unknown,
): LoadEntry | undefined {
  if (!isRecord(rawConfig)) {
    return { plugin };
  }
  if (rawConfig.enabled === false) {
    return undefined;
  }
  if ('enabled' in rawConfig) {
    const rest = { ...rawConfig };
    delete rest.enabled;
    return { plugin, config: rest };
  }
  return { plugin, config: rawConfig };
}

export async function createOctoApp(
  options: OctoAppOptions = {},
): Promise<OctoApp> {
  const dataDir = options.dataDir ?? defaultDataDir();
  const fileConfig = loadCoreConfig(dataDir);
  const serverPluginConfig = serverPluginConfigSchema.parse(
    fileConfig.plugins.server,
  );

  const plugins: (ReefPluginLike | LoadEntry)[] = [];
  for (const plugin of DEFAULT_OCTO_PLUGINS) {
    const entry = resolveDefaultPluginEntry(
      plugin,
      fileConfig.plugins[plugin.id],
    );
    if (entry) {
      plugins.push(entry);
    }
  }
  if (options.plugins) {
    plugins.push(...options.plugins);
  }

  return createOctoCore({
    ...options,
    dataDir,
    host: options.host ?? serverPluginConfig?.host,
    port: options.port ?? serverPluginConfig?.port,
    allowedOrigins:
      options.allowedOrigins ?? serverPluginConfig?.allowedOrigins,
    maxBodyBytes: options.maxBodyBytes ?? serverPluginConfig?.maxBodyBytes,
    plugins,
  });
}
