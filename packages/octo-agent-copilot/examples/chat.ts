import { CopilotAgentProvider } from '@warmsea/octo-agent-copilot';

const provider = new CopilotAgentProvider({ cwd: process.cwd() });
const args = process.argv.slice(2);
if (args.length === 0) {
  console.log(await provider.describe());
} else {
  const resumeToken = args[0] === '--resume' ? args[1] : undefined;
  const prompts = resumeToken ? args.slice(2) : args;
  const session = resumeToken
    ? await provider.open({
        branch: 'example',
        start: 'resume',
        tip: 'previous',
        resumeToken,
      })
    : await provider.open({ branch: 'example', start: 'fresh' });
  try {
    let parentTurnId: string | null = session.binding.tip;
    for (const [i, input] of prompts.entries()) {
      const turnId = String(i + 1);
      for await (const e of session.prompt({ turnId, parentTurnId, input })) {
        if (e.type === 'text.delta') process.stdout.write(e.text);
        else if (e.type === 'approval.requested') await session.cancel(turnId);
        else if (e.type === 'failed') throw Error(e.error.message);
        else if (e.type === 'cancelled') throw Error('Turn cancelled');
      }
      process.stdout.write('\n');
      parentTurnId = turnId;
    }
    if (session.binding.resumeToken)
      console.error(`resumeToken: ${session.binding.resumeToken}`);
  } finally {
    await session.close();
  }
}
