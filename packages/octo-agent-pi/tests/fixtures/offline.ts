import { InMemoryCredentialStore, fauxProvider } from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';

export async function offline(cwd = process.cwd()) {
  const backend = fauxProvider({ tokenSize: { min: 4, max: 4 } });
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(backend.provider);
  return { backend, options: { cwd, model: backend.getModel(), modelRuntime } };
}
