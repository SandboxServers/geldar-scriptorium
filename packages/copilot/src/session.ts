import type { ProviderConfig, SessionConfig } from '@github/copilot-sdk';
import type { CopilotConfig, Secrets } from './config.ts';
import { CopilotError } from './config.ts';
import { customTools, mcpServers, permission, TOOL_FILTER } from './tools.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** The Foundry endpoint as the SDK's bring-your-own-key provider. Credentials are used here only. */
export function foundryProvider(config: CopilotConfig, secrets: Secrets): ProviderConfig {
  const f = config.foundry;
  if (f === undefined) throw new CopilotError('The Foundry settings are missing.');
  return {
    type: f.type,
    baseUrl: f.baseUrl,
    wireApi: f.wireApi,
    ...(secrets.bearerToken === undefined
      ? secrets.apiKey === undefined
        ? {}
        : { apiKey: secrets.apiKey }
      : { bearerToken: secrets.bearerToken }),
    ...(f.apiVersion === undefined ? {} : { azure: { apiVersion: f.apiVersion } }),
  };
}

/**
 * The session this mind runs in: one fresh session per waking, no history carried by the runtime
 * (the handoff note and memory carry the mind between wakings), only our tools, and every other
 * request refused.
 */
export function sessionConfig(
  config: CopilotConfig,
  secrets: Secrets,
  root: string,
  env: Env,
  instructions: string,
): SessionConfig {
  return {
    model: config.model,
    clientName: 'geldar-copilot',
    onPermissionRequest: permission,
    availableTools: [...TOOL_FILTER.availableTools],
    excludedTools: [...TOOL_FILTER.excludedTools],
    tools: customTools(root),
    mcpServers: mcpServers(root, env),
    systemMessage: { mode: 'replace', content: instructions },
    enableConfigDiscovery: false,
    infiniteSessions: { enabled: false },
    workingDirectory: root,
    ...(config.provider === 'foundry' ? { provider: foundryProvider(config, secrets) } : {}),
  };
}
