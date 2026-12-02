import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';

const copilotProviderConfigSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  kind: z.literal('copilot'),
  cwd: z.string().min(1).optional(),
  executable: z.string().min(1).optional(),
});

const piProviderConfigSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  kind: z.literal('pi'),
  cwd: z.string().min(1).optional(),
  modelProvider: z.string().min(1).optional(),
  modelId: z.string().min(1).optional(),
});

export const providerConfigSchema = z.discriminatedUnion('kind', [
  copilotProviderConfigSchema,
  piProviderConfigSchema,
]);

export type ProviderConfig = z.infer<typeof providerConfigSchema>;

export const serverConfigSchema = z.object({
  host: z.enum(['127.0.0.1', 'localhost', '::1']).default('127.0.0.1'),
  port: z.number().int().min(0).max(65535).default(3789),
  allowedOrigins: z.array(z.string().url()).default([]),
  providers: z.array(providerConfigSchema).default([
    { id: 'copilot', label: 'GitHub Copilot', kind: 'copilot' },
    { id: 'pi', label: 'Pi', kind: 'pi' },
  ]),
});

export type ServerConfig = z.infer<typeof serverConfigSchema>;

export function defaultDataDir(): string {
  const fromEnv = process.env.OCTO_DATA_DIR?.trim();
  if (fromEnv) {
    return isAbsolute(fromEnv) ? fromEnv : resolve(process.cwd(), fromEnv);
  }
  return join(homedir(), '.octo');
}

export function loadConfig(dataDir = defaultDataDir()): ServerConfig {
  const configPath = join(dataDir, 'config.json');
  let raw: unknown = {};
  if (existsSync(configPath)) {
    const content = readFileSync(configPath, 'utf8');
    raw = JSON.parse(content) as unknown;
  }
  return serverConfigSchema.parse(raw);
}
