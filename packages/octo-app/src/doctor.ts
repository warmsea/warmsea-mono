import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import type { StandardSchemaV1Issue } from '@warmsea/reef';
import {
  extractPluginConfig,
  loadServerConfig,
  type ServerHostConfig,
} from '@warmsea/reef-server';
import { z } from 'zod';
import { defaultDataDir, isPluginEnabled, isRecord } from './config.js';
import { DEFAULT_OCTO_PLUGINS } from './index.js';

export type DoctorCheckStatus = 'ok' | 'warn' | 'fail' | 'skip';

export interface DoctorCheck {
  readonly id: string;
  readonly label: string;
  readonly status: DoctorCheckStatus;
  readonly summary: string;
  readonly details?: readonly string[];
}

export interface DoctorReport {
  readonly ok: boolean;
  readonly dataDir: string;
  readonly configPath: string;
  readonly checks: readonly DoctorCheck[];
}

export interface DoctorOptions {
  readonly dataDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
  readonly nodeVersion?: string;
  readonly bunVersion?: string | null;
  readonly findExecutable?: (command: string) => string | undefined;
}

const PI_PROVIDER_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'MISTRAL_API_KEY',
  'XAI_API_KEY',
  'GITHUB_TOKEN',
  'COPILOT_GITHUB_TOKEN',
] as const;

const PI_CONFIG_FILES = ['auth.json', 'models.json', 'settings.json'] as const;

function isRunnableFile(filePath: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) return false;
    if (platform !== 'win32') {
      accessSync(filePath, constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

export function findExecutableOnPath(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const trimmed = command.trim();
  if (!trimmed) return undefined;

  const hasSeparator = trimmed.includes('/') || trimmed.includes('\\');
  const extensions =
    platform === 'win32'
      ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .map((ext) => ext.trim())
          .filter(Boolean)
      : [''];

  const candidatesFor = (basePath: string): string[] => {
    if (platform !== 'win32') return [basePath];
    const lower = basePath.toLowerCase();
    if (extensions.some((ext) => lower.endsWith(ext.toLowerCase()))) {
      return [basePath];
    }
    return [...extensions.map((ext) => `${basePath}${ext}`), basePath];
  };

  if (isAbsolute(trimmed) || hasSeparator) {
    for (const candidate of candidatesFor(trimmed)) {
      if (isRunnableFile(candidate, platform)) {
        return candidate;
      }
    }
    return undefined;
  }

  const pathEnv = env.PATH ?? env.Path ?? '';
  for (const dir of pathEnv.split(delimiter).filter(Boolean)) {
    const basePath = join(dir, trimmed);
    for (const candidate of candidatesFor(basePath)) {
      if (isRunnableFile(candidate, platform)) {
        return candidate;
      }
    }
  }
  return undefined;
}

function detectBunVersion(
  findExecutable: (command: string) => string | undefined,
  platform: NodeJS.Platform,
): string | null {
  const globalBun = (globalThis as { Bun?: { version?: string } }).Bun;
  if (typeof globalBun?.version === 'string' && globalBun.version.length > 0) {
    return globalBun.version;
  }
  const bunPath = findExecutable('bun');
  if (!bunPath) return null;
  try {
    const out =
      platform === 'win32' && /\.(?:cmd|bat)$/i.test(bunPath)
        ? execFileSync(
            process.env.ComSpec ?? 'cmd.exe',
            ['/d', '/s', '/c', bunPath, '--version'],
            {
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
              timeout: 3000,
            },
          ).trim()
        : execFileSync(bunPath, ['--version'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 3000,
          }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function parseNodeVersion(
  version: string,
): { major: number; minor: number; patch: number } | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return undefined;
  return {
    major: Number.parseInt(match[1]!, 10),
    minor: Number.parseInt(match[2]!, 10),
    patch: Number.parseInt(match[3]!, 10),
  };
}

function checkRuntime(
  nodeVersion: string,
  bunVersion: string | null,
): DoctorCheck {
  const parsed = parseNodeVersion(nodeVersion);
  const meetsNodeRequirement =
    parsed !== undefined && parsed.major === 24 && parsed.minor >= 20;

  const details = [
    `Node: ${nodeVersion}${meetsNodeRequirement ? '' : ' (recommended: >=24.20.0 <25)'}`,
    `Bun: ${bunVersion ? `v${bunVersion.replace(/^v/, '')}` : 'not detected on PATH'}`,
  ];

  return {
    id: 'runtime',
    label: 'Runtime versions',
    status: meetsNodeRequirement ? 'ok' : 'warn',
    summary: meetsNodeRequirement
      ? `Node ${nodeVersion}${bunVersion ? `, Bun ${bunVersion}` : ''}`
      : `Node ${nodeVersion} (expected >=24.20.0 <25)`,
    details,
  };
}

function extractCopilotExecutables(
  rawConfig: unknown,
): Array<{ id: string; executable: string }> {
  if (!isRecord(rawConfig) || !Array.isArray(rawConfig.instances)) {
    return [{ id: 'copilot', executable: 'copilot' }];
  }
  const results: Array<{ id: string; executable: string }> = [];
  for (const item of rawConfig.instances) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' && item.id ? item.id : 'copilot';
    const executable =
      typeof item.executable === 'string' && item.executable.trim()
        ? item.executable.trim()
        : 'copilot';
    results.push({ id, executable });
  }
  return results.length > 0
    ? results
    : [{ id: 'copilot', executable: 'copilot' }];
}

function checkCopilotProvider(
  config: ServerHostConfig | undefined,
  findExecutable: (command: string) => string | undefined,
): DoctorCheck {
  const rawConfig = config?.plugins['agent-copilot'];
  if (!isPluginEnabled(rawConfig)) {
    return {
      id: 'provider-copilot',
      label: 'Copilot provider',
      status: 'skip',
      summary: 'Disabled in config.json',
    };
  }

  const instances = extractCopilotExecutables(rawConfig);
  const found: string[] = [];
  const missing: string[] = [];

  for (const instance of instances) {
    const resolved = findExecutable(instance.executable);
    if (resolved) {
      found.push(`${instance.id}: ${resolved}`);
    } else {
      missing.push(
        `${instance.id}: "${instance.executable}" not found on PATH`,
      );
    }
  }

  if (missing.length === 0) {
    return {
      id: 'provider-copilot',
      label: 'Copilot provider',
      status: 'ok',
      summary:
        instances.length === 1
          ? `Executable discoverable (${found[0]})`
          : `All ${instances.length} configured executables discoverable`,
      details: found,
    };
  }

  return {
    id: 'provider-copilot',
    label: 'Copilot provider',
    status: 'warn',
    summary: `Copilot executable not found (${missing.length}/${instances.length} missing)`,
    details: [
      ...found,
      ...missing,
      'Install the GitHub Copilot CLI or set plugins["agent-copilot"].instances[].executable.',
    ],
  };
}

function checkPiProvider(
  config: ServerHostConfig | undefined,
  env: NodeJS.ProcessEnv,
  homeDir: string,
): DoctorCheck {
  const rawConfig = config?.plugins['agent-pi'];
  if (!isPluginEnabled(rawConfig)) {
    return {
      id: 'provider-pi',
      label: 'Pi provider',
      status: 'skip',
      summary: 'Disabled in config.json',
    };
  }

  const piDir =
    env.PI_CODING_AGENT_DIR?.trim() || join(homeDir, '.pi', 'agent');
  const existingFiles = PI_CONFIG_FILES.filter((file) =>
    existsSync(join(piDir, file)),
  );
  const configuredEnvKeys = PI_PROVIDER_ENV_KEYS.filter((key) =>
    Boolean(env[key]?.trim()),
  );

  const details: string[] = [`Pi agent directory: ${piDir}`];
  if (existingFiles.length > 0) {
    details.push(`Found local files: ${existingFiles.join(', ')}`);
  }
  if (configuredEnvKeys.length > 0) {
    details.push(`Detected API key env vars: ${configuredEnvKeys.join(', ')}`);
  }

  const hasAuthSignals =
    existingFiles.includes('auth.json') ||
    existingFiles.includes('models.json') ||
    configuredEnvKeys.length > 0;

  if (hasAuthSignals) {
    return {
      id: 'provider-pi',
      label: 'Pi provider',
      status: 'ok',
      summary: 'Local Pi configuration or provider credentials detected',
      details,
    };
  }

  return {
    id: 'provider-pi',
    label: 'Pi provider',
    status: 'warn',
    summary: 'No local Pi credentials or model config detected',
    details: [
      ...details,
      'Sign in to Pi locally or set a provider API key environment variable to enable Pi models.',
    ],
  };
}

function formatStandardIssuePath(
  pluginId: string,
  issue: StandardSchemaV1Issue,
): string {
  const segments = ['plugins', pluginId];
  if (issue.path) {
    for (const segment of issue.path) {
      const key =
        typeof segment === 'object' && segment !== null && 'key' in segment
          ? segment.key
          : segment;
      segments.push(String(key));
    }
  }
  return segments.join('.');
}

function validateDefaultPluginConfigs(
  plugins: Readonly<Record<string, unknown>>,
): string[] {
  const details: string[] = [];
  for (const plugin of DEFAULT_OCTO_PLUGINS) {
    if (!plugin.configSchema) continue;
    const { config: pluginConfig } = extractPluginConfig(plugins[plugin.id]);
    const result = plugin.configSchema['~standard'].validate(pluginConfig);
    if (result instanceof Promise) continue;
    if (result.issues && result.issues.length > 0) {
      for (const issue of result.issues) {
        details.push(
          `${formatStandardIssuePath(plugin.id, issue)}: ${issue.message}`,
        );
      }
    }
  }
  return details;
}

export function runDoctor(options: DoctorOptions = {}): DoctorReport {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? homedir();
  const dataDir = options.dataDir ?? defaultDataDir();
  const configPath = join(dataDir, 'config.json');
  const findExecutable =
    options.findExecutable ??
    ((command: string) => findExecutableOnPath(command, env, platform));
  const nodeVersion = options.nodeVersion ?? process.version;
  const bunVersion =
    options.bunVersion !== undefined
      ? options.bunVersion
      : detectBunVersion(findExecutable, platform);

  const checks: DoctorCheck[] = [];

  // 1. Runtime versions
  checks.push(checkRuntime(nodeVersion, bunVersion));

  // 2. config.json validity
  let config: ServerHostConfig | undefined;
  const configExists = existsSync(configPath);
  if (!configExists) {
    config = loadServerConfig(dataDir);
    checks.push({
      id: 'config',
      label: 'Configuration',
      status: 'ok',
      summary: `Not found at ${configPath} (using defaults)`,
    });
  } else {
    try {
      const loaded = loadServerConfig(dataDir);
      const pluginIssues = validateDefaultPluginConfigs(loaded.plugins);
      if (pluginIssues.length > 0) {
        checks.push({
          id: 'config',
          label: 'Configuration',
          status: 'fail',
          summary: `Invalid configuration in ${configPath}`,
          details: pluginIssues,
        });
      } else {
        config = loaded;
        checks.push({
          id: 'config',
          label: 'Configuration',
          status: 'ok',
          summary: `Valid (${configPath})`,
        });
      }
    } catch (error) {
      const details: string[] = [];
      let summary = `Invalid configuration in ${configPath}`;
      if (error instanceof SyntaxError) {
        summary = `Malformed JSON in ${configPath}`;
        details.push(error.message);
      } else if (error instanceof z.ZodError) {
        for (const issue of error.issues) {
          const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
          details.push(`${path}: ${issue.message}`);
        }
      } else if (error instanceof Error) {
        details.push(error.message);
      } else {
        details.push(String(error));
      }
      checks.push({
        id: 'config',
        label: 'Configuration',
        status: 'fail',
        summary,
        details,
      });
    }
  }

  // 3. Enabled plugins
  if (config) {
    const enabled: string[] = ['server'];
    const disabled: string[] = [];
    for (const plugin of DEFAULT_OCTO_PLUGINS) {
      if (isPluginEnabled(config.plugins[plugin.id])) {
        enabled.push(plugin.id);
      } else {
        disabled.push(plugin.id);
      }
    }
    const details = [`Enabled: ${enabled.join(', ')}`];
    if (disabled.length > 0) {
      details.push(`Disabled: ${disabled.join(', ')}`);
    }
    checks.push({
      id: 'plugins',
      label: 'Plugins',
      status: 'ok',
      summary: `${enabled.length} enabled${disabled.length > 0 ? `, ${disabled.length} disabled` : ''}`,
      details,
    });
  } else {
    checks.push({
      id: 'plugins',
      label: 'Plugins',
      status: 'skip',
      summary: 'Skipped because config.json is invalid',
    });
  }

  // 4. Local agent provider readiness
  if (config) {
    checks.push(checkCopilotProvider(config, findExecutable));
    checks.push(checkPiProvider(config, env, homeDir));
  } else {
    checks.push({
      id: 'provider-copilot',
      label: 'Copilot provider',
      status: 'skip',
      summary: 'Skipped because config.json is invalid',
    });
    checks.push({
      id: 'provider-pi',
      label: 'Pi provider',
      status: 'skip',
      summary: 'Skipped because config.json is invalid',
    });
  }

  return {
    ok: checks.every((check) => check.status !== 'fail'),
    dataDir,
    configPath,
    checks,
  };
}

const STATUS_BADGE: Record<DoctorCheckStatus, string> = {
  ok: 'OK',
  warn: 'WARN',
  fail: 'FAIL',
  skip: 'SKIP',
};

export function formatDoctorReport(report: DoctorReport): string {
  const lines: string[] = [`Octo doctor (dataDir: ${report.dataDir})`, ''];

  for (const check of report.checks) {
    lines.push(
      `[${STATUS_BADGE[check.status]}] ${check.label}: ${check.summary}`,
    );
    if (check.details) {
      for (const detail of check.details) {
        lines.push(`       ${detail}`);
      }
    }
  }

  const failures = report.checks.filter((c) => c.status === 'fail').length;
  const warnings = report.checks.filter((c) => c.status === 'warn').length;
  lines.push('');
  if (failures > 0) {
    lines.push(
      `Result: ${failures} failed, ${warnings} warning${warnings === 1 ? '' : 's'}.`,
    );
  } else if (warnings > 0) {
    lines.push(
      `Result: ready with ${warnings} warning${warnings === 1 ? '' : 's'}.`,
    );
  } else {
    lines.push('Result: all checks passed.');
  }

  return lines.join('\n');
}
