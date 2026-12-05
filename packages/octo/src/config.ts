import type { LoadEntry, ReefPluginLike } from '@warmsea/reef';
import { z } from 'zod';

export const ALLOWED_HOSTS = ['127.0.0.1', 'localhost', '::1'] as const;
export type AllowedHost = (typeof ALLOWED_HOSTS)[number];

export const serverPluginConfigSchema = z
  .object({
    host: z.enum(ALLOWED_HOSTS).optional(),
    port: z.number().int().min(0).max(65535).optional(),
    allowedOrigins: z.array(z.string().url()).optional(),
    maxBodyBytes: z.number().int().positive().optional(),
  })
  .optional();

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isPluginEnabled(rawConfig: unknown): boolean {
  if (!isRecord(rawConfig)) {
    return true;
  }
  return rawConfig.enabled !== false;
}

export function resolveDefaultPluginEntry(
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
