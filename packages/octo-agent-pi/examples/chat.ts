import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  InMemoryCredentialStore,
  fauxAssistantMessage,
  fauxProvider,
} from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { PiAgentProvider } from '@warmsea/octo-agent-pi';

const backend = fauxProvider();
backend.setResponses([
  fauxAssistantMessage('Hello from the offline model.'),
  fauxAssistantMessage('Resumed from the saved session.'),
]);
const modelRuntime = await ModelRuntime.create({
  credentials: new InMemoryCredentialStore(),
  modelsPath: null,
  refreshOnCreate: false,
});
modelRuntime.registerNativeProvider(backend.provider);
const sessionDir = await mkdtemp(join(tmpdir(), 'octo-pi-example-'));
try {
  const provider = new PiAgentProvider({
    cwd: process.cwd(),
    model: backend.getModel(),
    modelRuntime,
    sessionDir,
  });
  console.log(await provider.describe());
  let resumeToken: string | undefined;
  const first = await provider.open({ start: 'fresh', branch: 'demo' });
  try {
    for await (const event of first.prompt({
      turnId: 'greeting',
      parentTurnId: null,
      input: 'Say hello.',
    })) {
      if (event.type === 'text.delta') process.stdout.write(event.text);
      else if (event.type === 'completed') resumeToken = event.resumeToken;
      else throw Error(`Unexpected ${event.type}`);
    }
    console.log();
  } finally {
    await first.close();
  }
  if (!resumeToken) throw Error('Expected a resumeToken');
  const resumed = await provider.open({
    start: 'resume',
    branch: 'demo',
    tip: 'greeting',
    resumeToken,
  });
  try {
    for await (const event of resumed.prompt({
      turnId: 'follow-up',
      parentTurnId: 'greeting',
      input: 'Continue.',
    })) {
      if (event.type === 'text.delta') process.stdout.write(event.text);
      else if (event.type !== 'completed')
        throw Error(`Unexpected ${event.type}`);
    }
    console.log();
  } finally {
    await resumed.close();
  }
} finally {
  await rm(sessionDir, { recursive: true, force: true });
}
