import {
  parse,
  schemas,
  type AgentProvider,
  type OpenSessionRequest,
} from '@warmsea/octo-agent-sdk';
import { validate, type CopilotOptions } from './cli-connection.js';
import { capabilities, openCopilotSession } from './copilot-agent-session.js';
export type { CopilotOptions } from './cli-connection.js';

export class CopilotAgentProvider implements AgentProvider {
  private readonly options: CopilotOptions;
  constructor(options: CopilotOptions) {
    validate(options);
    this.options = { ...options };
  }
  async describe() {
    return capabilities;
  }
  async open(request: OpenSessionRequest) {
    return openCopilotSession(parse(schemas.open, request), this.options);
  }
}
