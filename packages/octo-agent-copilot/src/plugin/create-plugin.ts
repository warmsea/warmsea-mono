import { definePlugin, type ReefPlugin } from '@warmsea/reef';
import { agentProviderSlot } from '@warmsea/octo-agent-sdk/plugin';
import { z } from 'zod';
import type { CopilotOptions, Launch } from '../cli-connection.js';
import {
  CopilotAgentProvider,
  createCopilotProviderWithLaunch,
} from '../provider.js';

const safeInstanceIdPattern = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

const copilotInstanceConfigSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(
      safeInstanceIdPattern,
      'Instance id must start and end with an alphanumeric character and contain only letters, digits, ".", "_", or "-"',
    ),
  label: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  executable: z.string().min(1).optional(),
});

export type CopilotInstanceConfig = z.infer<typeof copilotInstanceConfigSchema>;

export const copilotPluginConfigSchema = z
  .object({
    cwd: z.string().min(1).optional(),
    instances: z
      .array(copilotInstanceConfigSchema)
      .refine(
        (instances) =>
          new Set(instances.map((item) => item.id)).size === instances.length,
        'Instance ids must be unique',
      )
      .default(() => [{ id: 'copilot', label: 'GitHub Copilot' }]),
  })
  .prefault({});

export type CopilotPluginConfig = z.infer<typeof copilotPluginConfigSchema>;

export function createCopilotPlugin(
  launch?: Launch,
): ReefPlugin<CopilotPluginConfig> {
  return definePlugin({
    id: 'agent-copilot',
    configSchema: copilotPluginConfigSchema,
    contributesTo: [agentProviderSlot],
    activate(ctx) {
      for (const instance of ctx.config.instances) {
        if (ctx.signal.aborted) break;
        const label = instance.label ?? instance.id;
        const cwd = instance.cwd ?? ctx.config.cwd ?? process.cwd();
        const options: CopilotOptions =
          instance.executable !== undefined
            ? { cwd, executable: instance.executable }
            : { cwd };

        try {
          const provider = launch
            ? createCopilotProviderWithLaunch(options, launch)
            : new CopilotAgentProvider(options);
          ctx.onDispose(() => provider.dispose());
          ctx.inject(agentProviderSlot, {
            id: instance.id,
            label,
            provider,
          });
        } catch (error) {
          const unavailableReason =
            error instanceof Error ? error.message : String(error);
          ctx.logger.warn(
            `Failed to initialize Copilot agent provider "${instance.id}": ${unavailableReason}`,
            { providerId: instance.id, reason: unavailableReason },
          );
          ctx.inject(agentProviderSlot, {
            id: instance.id,
            label,
            unavailableReason,
          });
        }
      }
    },
  });
}
