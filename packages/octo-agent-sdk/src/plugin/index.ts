import {
  definePlugin,
  defineService,
  defineSlot,
  type ReefPlugin,
  type ServiceToken,
  type SlotEntry,
  type SlotToken,
} from '@warmsea/reef';
import { z } from 'zod';
import { AgentProviderRegistry, type AgentProviderEntry } from '../registry.js';

export const agentProviderSlot: SlotToken<AgentProviderEntry> =
  defineSlot<AgentProviderEntry>('octo:agent-provider');

export const agentRegistryService: ServiceToken<AgentProviderRegistry> =
  defineService<AgentProviderRegistry>('octo:agent-registry');

export const agentAdapterPluginConfigSchema = z
  .object({
    autoWarmUp: z.boolean().default(true),
    configCacheTtlMs: z.number().int().nonnegative().optional(),
  })
  .prefault({});

export type AgentAdapterPluginConfig = z.infer<
  typeof agentAdapterPluginConfigSchema
>;

export const agentAdapterPlugin: ReefPlugin<
  AgentAdapterPluginConfig,
  readonly [typeof agentRegistryService]
> = definePlugin({
  id: 'agent-sdk',
  configSchema: agentAdapterPluginConfigSchema,
  provides: [agentRegistryService] as const,
  collects: [agentProviderSlot],
  activate(ctx) {
    const registry = new AgentProviderRegistry(undefined, {
      autoWarmUp: ctx.config.autoWarmUp,
      ...(ctx.config.configCacheTtlMs !== undefined
        ? { configCacheTtlMs: ctx.config.configCacheTtlMs }
        : {}),
    });

    const sync = (slotEntries: readonly SlotEntry<AgentProviderEntry>[]) => {
      const seen = new Map<string, string>();
      const uniqueEntries: AgentProviderEntry[] = [];

      for (const slotEntry of slotEntries) {
        const providerId = slotEntry.value.id;
        const existingPluginId = seen.get(providerId);
        if (existingPluginId !== undefined) {
          ctx.logger.warn(
            `Duplicate agent provider id "${providerId}" from plugin "${slotEntry.pluginId}" ignored; already provided by "${existingPluginId}".`,
            {
              providerId,
              existingPluginId,
              duplicatePluginId: slotEntry.pluginId,
            },
          );
          continue;
        }
        seen.set(providerId, slotEntry.pluginId);
        uniqueEntries.push(slotEntry.value);
      }

      registry.replaceAll(uniqueEntries);
    };

    const slotView = ctx.slot(agentProviderSlot);
    sync(slotView.entries());
    slotView.subscribe(sync);

    ctx.provide(agentRegistryService, registry);
    ctx.onDispose(() => registry.dispose());
  },
});
