import { copilotPlugin } from '@warmsea/octo-agent-copilot/plugin';
import { piPlugin } from '@warmsea/octo-agent-pi/plugin';
import { agentAdapterPlugin } from '@warmsea/octo-agent-sdk/plugin';
import { chatServerPlugin } from '@warmsea/octo-chat/server';
import type { ReefPluginLike } from '@warmsea/reef';
import {
  createReefServer,
  loadServerConfig,
  type ReefServer,
  type ReefServerLoadEntry,
  type ReefServerOptions,
} from '@warmsea/reef-server';
import { resolveWebDistDir } from '@warmsea/reef-web/host';
import { defaultDataDir, resolveDefaultPluginEntry } from './config.js';

export { defaultDataDir, loadServerConfig };
export type OctoApp = ReefServer;
export interface OctoAppOptions extends Omit<ReefServerOptions, 'dataDir'> {
  readonly dataDir?: string;
}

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
  const fileConfig = loadServerConfig(dataDir);

  const plugins: (ReefPluginLike | ReefServerLoadEntry)[] =
    DEFAULT_OCTO_PLUGINS.map((plugin) =>
      resolveDefaultPluginEntry(plugin, fileConfig.plugins[plugin.id]),
    );
  if (options.plugins) {
    plugins.push(...options.plugins);
  }

  return createReefServer({
    ...options,
    appName: options.appName ?? 'Octo',
    dataDir,
    webDir: options.webDir ?? resolveWebDistDir(),
    plugins,
  });
}
