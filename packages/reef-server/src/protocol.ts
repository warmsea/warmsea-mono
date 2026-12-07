import { z } from 'zod';

export const PluginHealthStatusSchema = z.enum([
  'healthy',
  'degraded',
  'unhealthy',
]);
export type PluginHealthStatus = z.infer<typeof PluginHealthStatusSchema>;

export const PluginHealthDtoSchema = z.object({
  status: PluginHealthStatusSchema,
  message: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type PluginHealthDto = z.infer<typeof PluginHealthDtoSchema>;

export const HealthResponseDto = z.object({
  ok: z.boolean(),
  status: PluginHealthStatusSchema,
  appName: z.string().min(1),
  plugins: z.record(z.string(), PluginHealthDtoSchema),
});
export type HealthResponseDto = z.infer<typeof HealthResponseDto>;
export const HealthResponseDtoSchema = HealthResponseDto;

export const PluginWebBundleDtoSchema = z.object({
  jsUrl: z.string().min(1),
  cssUrl: z.string().min(1).optional(),
  revision: z.number().int().nonnegative(),
});
export type PluginWebBundleDto = z.infer<typeof PluginWebBundleDtoSchema>;

export const PluginStatusSchema = z.enum([
  'loading',
  'active',
  'unloading',
  'unloaded',
  'failed',
]);

export const PluginDescriptorDto = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  version: z.string().optional(),
  status: PluginStatusSchema,
  protected: z.boolean(),
  provides: z.array(z.string()),
  requires: z.array(z.string()),
  optional: z.array(z.string()),
  dependents: z.array(z.string()),
  basePaths: z.array(z.string()),
  web: PluginWebBundleDtoSchema.optional(),
  health: PluginHealthDtoSchema.optional(),
  error: z.string().optional(),
});
export type PluginDescriptorDto = z.infer<typeof PluginDescriptorDto>;
export const PluginDescriptorDtoSchema = PluginDescriptorDto;

export const PluginUnloadRequestDto = z.object({
  cascade: z.boolean().optional(),
});
export type PluginUnloadRequestDto = z.infer<typeof PluginUnloadRequestDto>;
export const PluginUnloadRequestDtoSchema = PluginUnloadRequestDto;

export const PluginUnloadResponseDto = z.object({
  unloaded: z.array(z.string()),
});
export type PluginUnloadResponseDto = z.infer<typeof PluginUnloadResponseDto>;
export const PluginUnloadResponseDtoSchema = PluginUnloadResponseDto;

export const PluginDependentConflictDto = z.object({
  error: z.literal('dependent_plugins_active'),
  message: z.string(),
  dependents: z.array(z.string()),
});
export type PluginDependentConflictDto = z.infer<
  typeof PluginDependentConflictDto
>;
export const PluginDependentConflictDtoSchema = PluginDependentConflictDto;

export const PluginListResponseDto = z.object({
  revision: z.number().int().nonnegative(),
  plugins: z.array(PluginDescriptorDto),
});
export type PluginListResponseDto = z.infer<typeof PluginListResponseDto>;
export const PluginListResponseDtoSchema = PluginListResponseDto;

export const PluginLifecycleEventDto = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('plugin.loaded'),
    revision: z.number().int().nonnegative(),
    plugin: PluginDescriptorDto,
  }),
  z.object({
    type: z.literal('plugin.unloaded'),
    revision: z.number().int().nonnegative(),
    pluginId: z.string().min(1),
  }),
]);
export type PluginLifecycleEventDto = z.infer<typeof PluginLifecycleEventDto>;
export const PluginLifecycleEventDtoSchema = PluginLifecycleEventDto;
