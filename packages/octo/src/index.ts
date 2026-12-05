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
import {
  resolveDefaultPluginEntry,
  serverPluginConfigSchema,
} from './config.js';

export { defaultDataDir, loadCoreConfig };
export type OctoApp = OctoCore;
export type OctoAppOptions = OctoCoreOptions;

export const DEFAULT_OCTO_PLUGINS: readonly ReefPluginLike[] = [
  agentAdapterPlugin,
  copilotPlugin,
  piPlugin,
  chatServerPlugin,
];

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
