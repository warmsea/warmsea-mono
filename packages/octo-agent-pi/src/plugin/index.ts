import { isAbsolute, join, resolve } from 'node:path';
import { agentProviderSlot } from '@warmsea/octo-agent-sdk/plugin';
import { definePlugin, type ReefPlugin } from '@warmsea/reef';
import { z } from 'zod';
import {
  createLocalPiProvider,
  type PiModelRuntimeFactory,
} from '../local-provider.js';

const safeInstanceIdPattern = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

export const piPluginInstanceSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(
      safeInstanceIdPattern,
      'Instance id must start and end with an alphanumeric character and contain only letters, digits, ".", "_", or "-"',
    ),
  label: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  modelProvider: z.string().min(1).optional(),
  modelId: z.string().min(1).optional(),
});

export type PiPluginInstanceConfig = z.infer<typeof piPluginInstanceSchema>;

const DEFAULT_INSTANCES: readonly PiPluginInstanceConfig[] = [
  { id: 'pi', label: 'Pi' },
];

export const piPluginConfigSchema = z
  .object({
    cwd: z.string().min(1).optional(),
    instances: z
      .array(piPluginInstanceSchema)
      .refine(
        (instances) =>
          new Set(instances.map((item) => item.id)).size === instances.length,
        'Instance ids must be unique',
      )
      .default(() => DEFAULT_INSTANCES.map((item) => ({ ...item }))),
  })
  .default(() => ({
    instances: DEFAULT_INSTANCES.map((item) => ({ ...item })),
  }));

export type PiPluginConfig = z.infer<typeof piPluginConfigSchema>;

export interface PiPluginOptions {
  createModelRuntime?: PiModelRuntimeFactory;
}

function resolvePath(configured: string | undefined, fallback: string): string {
  if (!configured) return fallback;
  return isAbsolute(configured) ? configured : resolve(fallback, configured);
}

export function createPiPlugin(
  options: PiPluginOptions = {},
): ReefPlugin<PiPluginConfig> {
  return definePlugin({
    id: 'agent-pi',
    name: 'Pi Agent Provider',
    configSchema: piPluginConfigSchema,
    contributesTo: [agentProviderSlot],
    async activate(ctx) {
      const defaultCwd = resolvePath(ctx.config.cwd, process.cwd());
      const baseDataDir = ctx.dataDir
        ? resolvePath(ctx.dataDir, process.cwd())
        : undefined;

      for (const instance of ctx.config.instances) {
        if (ctx.signal.aborted) break;
        const cwd = resolvePath(instance.cwd, defaultCwd);
        const sessionDir = baseDataDir
          ? join(baseDataDir, instance.id)
          : undefined;
        const label = instance.label ?? instance.id;

        const built = await createLocalPiProvider({
          cwd,
          ...(sessionDir ? { sessionDir } : {}),
          ...(instance.modelProvider
            ? { modelProvider: instance.modelProvider }
            : {}),
          ...(instance.modelId ? { modelId: instance.modelId } : {}),
          signal: ctx.signal,
          ...(options.createModelRuntime
            ? { createModelRuntime: options.createModelRuntime }
            : {}),
        });

        ctx.onDispose(() => built.dispose());

        if (built.unavailableReason) {
          ctx.logger.warn('Pi provider unavailable', {
            providerId: instance.id,
            reason: built.unavailableReason,
          });
        }

        ctx.inject(agentProviderSlot, {
          id: instance.id,
          label,
          ...(built.provider ? { provider: built.provider } : {}),
          ...(built.unavailableReason
            ? { unavailableReason: built.unavailableReason }
            : {}),
        });
      }
    },
  });
}

export const piPlugin: ReefPlugin<PiPluginConfig> = createPiPlugin();
