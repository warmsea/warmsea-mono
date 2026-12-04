import { mkdir } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { CreateModelRuntimeOptions } from '@earendil-works/pi-coding-agent';
import { PiAgentProvider } from './pi-agent-provider.js';
import type { PiOptions } from './pi-runtime.js';

export type PiModelRuntime = PiOptions['modelRuntime'];
export type PiModelRuntimeFactory = (
  options?: CreateModelRuntimeOptions,
) => Promise<PiModelRuntime>;

export interface LocalPiProviderOptions {
  cwd: string;
  sessionDir?: string;
  modelProvider?: string;
  modelId?: string;
  signal?: AbortSignal;
  createModelRuntime?: PiModelRuntimeFactory;
}

export interface LocalPiProviderResult {
  readonly provider?: PiAgentProvider;
  readonly unavailableReason?: string;
  dispose(): Promise<void>;
}

const NO_AUTH_MODEL_REASON =
  'No authenticated Pi model found. Sign in to Pi locally on this machine first.';

async function defaultCreateModelRuntime(
  options?: CreateModelRuntimeOptions,
): Promise<PiModelRuntime> {
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
  return ModelRuntime.create(options);
}

async function settleRuntime(modelRuntime: PiModelRuntime | undefined) {
  if (!modelRuntime) return;
  try {
    await modelRuntime.settleCredentialWrites?.();
  } catch {
    // Best-effort cleanup on disposal.
  }
}

export async function createLocalPiProvider(
  options: LocalPiProviderOptions,
): Promise<LocalPiProviderResult> {
  const noopDispose = async () => {};
  if (typeof options?.cwd !== 'string' || !isAbsolute(options.cwd)) {
    return {
      unavailableReason: 'An absolute working directory is required.',
      dispose: noopDispose,
    };
  }
  if (
    options.sessionDir !== undefined &&
    (typeof options.sessionDir !== 'string' || !isAbsolute(options.sessionDir))
  ) {
    return {
      unavailableReason: 'sessionDir must be an absolute directory path.',
      dispose: noopDispose,
    };
  }

  let modelRuntime: PiModelRuntime | undefined;
  try {
    if (options.sessionDir) {
      await mkdir(options.sessionDir, { recursive: true });
    }
    const createRuntime =
      options.createModelRuntime ?? defaultCreateModelRuntime;
    modelRuntime = await createRuntime(
      options.signal ? { signal: options.signal } : undefined,
    );
    const availableModels = await modelRuntime.getAvailable();
    const model =
      options.modelProvider && options.modelId
        ? availableModels.find(
            (m) =>
              m.provider === options.modelProvider && m.id === options.modelId,
          )
        : options.modelProvider
          ? availableModels.find((m) => m.provider === options.modelProvider)
          : options.modelId
            ? availableModels.find((m) => m.id === options.modelId)
            : availableModels[0];

    if (!model) {
      await settleRuntime(modelRuntime);
      const requested = [options.modelProvider, options.modelId]
        .filter(Boolean)
        .join('/');
      return {
        unavailableReason:
          availableModels.length === 0
            ? NO_AUTH_MODEL_REASON
            : `Configured Pi model "${requested}" was not found among authenticated Pi models.`,
        dispose: noopDispose,
      };
    }

    const provider = new PiAgentProvider({
      cwd: options.cwd,
      model,
      modelRuntime,
      ...(options.sessionDir ? { sessionDir: options.sessionDir } : {}),
    });
    const ownedRuntime = modelRuntime;
    let disposed = false;
    return {
      provider,
      async dispose() {
        if (disposed) return;
        disposed = true;
        await settleRuntime(ownedRuntime);
      },
    };
  } catch (error) {
    await settleRuntime(modelRuntime);
    return {
      unavailableReason:
        error instanceof Error
          ? error.message
          : 'Failed to initialize Pi provider.',
      dispose: noopDispose,
    };
  }
}
