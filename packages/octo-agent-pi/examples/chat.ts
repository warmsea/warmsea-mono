import {
  InMemoryCredentialStore,
  fauxAssistantMessage,
  fauxProvider,
} from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { PiAgentProvider } from '@warmsea/octo-agent-pi';

const backend = fauxProvider();
backend.setResponses([fauxAssistantMessage('Hello from the offline model.')]);
const modelRuntime = await ModelRuntime.create({
  credentials: new InMemoryCredentialStore(),
  modelsPath: null,
  refreshOnCreate: false,
});
modelRuntime.registerNativeProvider(backend.provider);
const provider = new PiAgentProvider({
  cwd: process.cwd(),
  model: backend.getModel(),
  modelRuntime,
});
console.log(await provider.describe());
const session = await provider.open({ start: 'fresh', branch: 'demo' });
try {
  for await (const event of session.prompt({
    turnId: 'greeting',
    parentTurnId: null,
    input: 'Say hello.',
  })) {
    if (event.type === 'text.delta') process.stdout.write(event.text);
    else if (event.type !== 'completed')
      throw Error(`Unexpected ${event.type}`);
  }
  console.log();
} finally {
  await session.close();
}
