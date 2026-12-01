import type {
  CreateAgentSessionOptions,
  ResourceLoader,
} from '@earendil-works/pi-coding-agent';

export type PiOptions = Required<
  Pick<CreateAgentSessionOptions, 'cwd' | 'model' | 'modelRuntime'>
>;

export async function createPiSession({ cwd, model, modelRuntime }: PiOptions) {
  const {
    createAgentSession,
    createExtensionRuntime,
    SessionManager,
    SettingsManager,
  } = await import('@earendil-works/pi-coding-agent');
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
    sessionManager: SessionManager.inMemory(cwd),
    settingsManager: SettingsManager.inMemory({
      retry: { enabled: false, provider: { maxRetries: 0 } },
      compaction: { enabled: false },
      cacheWarming: 'off',
    }),
  });
  return session;
}
