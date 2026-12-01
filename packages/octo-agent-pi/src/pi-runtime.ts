import { isAbsolute, relative, resolve } from 'node:path';
import type {
  CreateAgentSessionOptions,
  ResourceLoader,
  SessionManager as PiSessionManager,
} from '@earendil-works/pi-coding-agent';
import { ProviderError } from '@warmsea/octo-agent-sdk';

export type PiOptions = Required<
  Pick<CreateAgentSessionOptions, 'cwd' | 'model' | 'modelRuntime'>
> & {
  sessionDir?: string;
};

const safeIdPattern = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

export function formatPiResumeToken(sessionId: string, leafId: string): string {
  return `${sessionId}:${leafId}`;
}

export function parsePiResumeToken(
  token: string,
): { sessionId: string; leafId: string } | null {
  const parts = token.split(':');
  if (parts.length !== 2) return null;
  const [sessionId, leafId] = parts;
  if (!safeIdPattern.test(sessionId) || !safeIdPattern.test(leafId))
    return null;
  return { sessionId, leafId };
}

async function buildPiSession(
  { cwd, model, modelRuntime }: PiOptions,
  sessionManager: PiSessionManager,
) {
  const { createAgentSession, createExtensionRuntime, SettingsManager } =
    await import('@earendil-works/pi-coding-agent');
  // An empty allowlist alone does not disable Pi's resource discovery.
  const runtime = createExtensionRuntime();
  const resourceLoader: ResourceLoader = {
    getExtensions: () => ({ extensions: [], errors: [], runtime }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () =>
      'You are a text-only assistant. No tools are available.',
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
  const { session } = await createAgentSession({
    cwd,
    model,
    modelRuntime,
    resourceLoader,
    tools: [],
    sessionManager,
    settingsManager: SettingsManager.inMemory({
      retry: { enabled: false, provider: { maxRetries: 0 } },
      compaction: { enabled: false },
      cacheWarming: 'off',
    }),
  });
  return session;
}

export async function createPiSession(options: PiOptions) {
  const { SessionManager } = await import('@earendil-works/pi-coding-agent');
  const sessionManager = options.sessionDir
    ? SessionManager.create(options.cwd, options.sessionDir)
    : SessionManager.inMemory(options.cwd);
  return buildPiSession(options, sessionManager);
}

export async function resumePiSession(options: PiOptions, resumeToken: string) {
  if (!options.sessionDir)
    throw new ProviderError(
      'unsupported',
      'Pi session resume requires a configured sessionDir',
    );
  const parsed = parsePiResumeToken(resumeToken);
  if (!parsed)
    throw new ProviderError(
      'context_unavailable',
      'Pi session is unavailable and cannot be resumed',
    );
  const { SessionManager } = await import('@earendil-works/pi-coding-agent');
  const resolvedDir = resolve(options.sessionDir);
  const sessionFile = SessionManager.findById(
    options.cwd,
    parsed.sessionId,
    resolvedDir,
  );
  if (!sessionFile)
    throw new ProviderError(
      'context_unavailable',
      'Pi session is unavailable and cannot be resumed',
    );
  const resolvedFile = resolve(sessionFile);
  const rel = relative(resolvedDir, resolvedFile);
  if (!rel || rel.startsWith('..') || isAbsolute(rel))
    throw new ProviderError(
      'context_unavailable',
      'Pi session is unavailable and cannot be resumed',
    );
  let sessionManager: PiSessionManager;
  try {
    sessionManager = SessionManager.open(
      resolvedFile,
      resolvedDir,
      options.cwd,
    );
  } catch {
    throw new ProviderError(
      'context_unavailable',
      'Pi session is unavailable and cannot be resumed',
    );
  }
  if (
    !sessionManager.isPersisted() ||
    sessionManager.getHeader()?.id !== parsed.sessionId ||
    !sessionManager.getEntry(parsed.leafId)
  )
    throw new ProviderError(
      'context_unavailable',
      'Pi session is unavailable and cannot be resumed',
    );
  if (sessionManager.getLeafId() !== parsed.leafId)
    sessionManager.branch(parsed.leafId);
  if (sessionManager.buildSessionContext().messages.length === 0)
    throw new ProviderError(
      'context_unavailable',
      'Pi session is unavailable and cannot be resumed',
    );
  return buildPiSession(options, sessionManager);
}
