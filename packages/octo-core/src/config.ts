import { existsSync, readFileSync } from 'node:fs';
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
