import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ReefPluginLike } from '@warmsea/reef';
import {
  extractPluginConfig,
  type ReefServerLoadEntry,
} from '@warmsea/reef-server';
import { z } from 'zod';

export function defaultDataDir(): string {
  const fromEnv = process.env.OCTO_DATA_DIR?.trim();
  if (fromEnv) return fromEnv;
  return join(homedir(), '.octo');
}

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
  return extractPluginConfig(rawConfig).enabled !== false;
}

export function resolveDefaultPluginEntry(
  plugin: ReefPluginLike,
  rawConfig: unknown,
): ReefServerLoadEntry {
  const { enabled } = extractPluginConfig(rawConfig);
  return {
    plugin,
    enabled: enabled !== false,
  };
}
