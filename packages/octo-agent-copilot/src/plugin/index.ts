import { definePlugin, type ReefPlugin } from '@warmsea/reef';
import { agentProviderSlot } from '@warmsea/octo-agent-sdk/plugin';
import { z } from 'zod';
import { CopilotAgentProvider, type CopilotOptions } from '../index.js';

const copilotInstanceConfigSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  cwd: z.string().optional(),
  executable: z.string().optional(),
});

export type CopilotInstanceConfig = z.infer<typeof copilotInstanceConfigSchema>;

export const copilotPluginConfigSchema = z
  .object({
    cwd: z.string().optional(),
    instances: z
      .array(copilotInstanceConfigSchema)
      .default(() => [{ id: 'copilot', label: 'GitHub Copilot' }]),
  })
  .prefault({});

export type CopilotPluginConfig = z.infer<typeof copilotPluginConfigSchema>;

export const copilotPlugin: ReefPlugin<CopilotPluginConfig> = definePlugin({
  id: 'agent-copilot',
  configSchema: copilotPluginConfigSchema,
  contributesTo: [agentProviderSlot],
  activate(ctx) {
    for (const instance of ctx.config.instances) {
      const label = instance.label ?? instance.id;
      const cwd = instance.cwd ?? ctx.config.cwd ?? process.cwd();
      const options: CopilotOptions =
        instance.executable !== undefined
          ? { cwd, executable: instance.executable }
          : { cwd };

      try {
        const provider = new CopilotAgentProvider(options);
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
