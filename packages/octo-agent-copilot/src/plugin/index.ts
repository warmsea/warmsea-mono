import type { ReefPlugin } from '@warmsea/reef';
import {
  copilotPluginConfigSchema,
  createCopilotPlugin,
  type CopilotInstanceConfig,
  type CopilotPluginConfig,
} from './create-plugin.js';

export {
  copilotPluginConfigSchema,
  type CopilotInstanceConfig,
  type CopilotPluginConfig,
};

export const copilotPlugin: ReefPlugin<CopilotPluginConfig> =
  createCopilotPlugin();
