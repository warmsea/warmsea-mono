import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';

export const CoreConfigSchema = z.object({
  host: z.enum(['127.0.0.1', 'localhost', '::1']).default('127.0.0.1'),
  port: z.number().int().min(0).max(65535).default(3789),
  allowedOrigins: z.array(z.string().url()).default([]),
  maxBodyBytes: z
    .number()
    .int()
    .positive()
    .default(1024 * 1024),
  plugins: z.record(z.string(), z.unknown()).default({}),
});

export type CoreConfig = z.infer<typeof CoreConfigSchema>;

export interface ExtractedPluginConfig {
  readonly enabled: boolean | undefined;
  readonly config: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function extractPluginConfig(rawConfig: unknown): ExtractedPluginConfig {
  if (!isPlainObject(rawConfig)) {
    return { enabled: undefined, config: rawConfig };
  }

  const enabled =
    typeof rawConfig.enabled === 'boolean' ? rawConfig.enabled : undefined;
  if (!('enabled' in rawConfig)) {
    return { enabled, config: rawConfig };
  }

  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawConfig)) {
    if (key !== 'enabled') {
      rest[key] = value;
    }
  }
  return {
    enabled,
    config: Object.keys(rest).length > 0 ? rest : undefined,
  };
}

export function defaultDataDir(): string {
  const fromEnv = process.env.OCTO_DATA_DIR?.trim();
  if (fromEnv) {
    return isAbsolute(fromEnv) ? fromEnv : resolve(process.cwd(), fromEnv);
  }
  return join(homedir(), '.octo');
}

export function loadCoreConfig(dataDir = defaultDataDir()): CoreConfig {
  const configPath = join(dataDir, 'config.json');
  let raw: unknown = {};
  if (existsSync(configPath)) {
    const content = readFileSync(configPath, 'utf8');
    raw = JSON.parse(content) as unknown;
  }
  return CoreConfigSchema.parse(raw);
}

export async function persistPluginEnabledStates(
  dataDir: string,
  updates: Readonly<Record<string, boolean>>,
): Promise<void> {
  const entries = Object.entries(updates);
  if (entries.length === 0) {
    return;
  }

  const configPath = join(dataDir, 'config.json');
  let root: Record<string, unknown> = {};
  if (existsSync(configPath)) {
    const content = readFileSync(configPath, 'utf8');
    const parsed: unknown = JSON.parse(content);
    if (isPlainObject(parsed)) {
      root = { ...parsed };
    }
  }

  const existingPlugins = isPlainObject(root.plugins)
    ? { ...root.plugins }
    : {};

  for (const [pluginId, enabled] of entries) {
    const prev = existingPlugins[pluginId];
    existingPlugins[pluginId] = isPlainObject(prev)
      ? { ...prev, enabled }
      : { enabled };
  }

  root.plugins = existingPlugins;

  await mkdir(dataDir, { recursive: true });
  const tempPath = join(dataDir, `.config.${process.pid}.${randomUUID()}.tmp`);
  try {
    await writeFile(tempPath, `${JSON.stringify(root, null, 2)}\n`, 'utf8');
    await rename(tempPath, configPath);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    throw error;
  }
}
