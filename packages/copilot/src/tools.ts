import {
  defineTool,
  type MCPServerConfig,
  type PermissionRequest,
  type PermissionRequestResult,
  type Tool as SdkTool,
} from '@github/copilot-sdk';
import { CopilotError } from './config.ts';
import { fileTools } from './files.ts';

/** The servers the mind may use. The runtime names their tools `<server>-<tool>`. */
export const SERVERS = ['world', 'memory', 'git'] as const;

type Env = Readonly<Record<string, string | undefined>>;

/** The world server over HTTP, plus the memory and git servers as fixed local programs. */
export function mcpServers(root: string, env: Env): Record<string, MCPServerConfig> {
  let url: URL;
  try {
    url = new URL(env.GELDAR_MCP_URL ?? '');
  } catch {
    throw new CopilotError('The world address is not usable.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new CopilotError('The world address is not usable.');
  // Fixed programs and a fresh environment: these servers never receive the Copilot credentials.
  const local = (command: string, args: string[]): MCPServerConfig => ({
    type: 'stdio',
    command,
    args,
    env: { PATH: env.PATH ?? '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', GELDAR_MODE: 'play' },
    timeout: 300_000,
  });
  return {
    world: {
      type: 'http',
      url: url.toString(),
      headers: { Authorization: `Bearer ${env.GELDAR_MCP_TOKEN ?? ''}` },
      timeout: 300_000,
    },
    memory: local('geldar-memory', ['--root', root]),
    git: local('geldar-git', ['mcp', '--root', root]),
  };
}

/** The kit's own file tools as SDK custom tools. A failure answers in words and never leaks a path. */
export function customTools(root: string): SdkTool<unknown>[] {
  return fileTools(root).map((t) =>
    defineTool(t.name, {
      description: t.description,
      parameters: t.parameters,
      handler: async (args: unknown) => {
        try {
          return await t.call(typeof args === 'object' && args !== null ? { ...args } : {});
        } catch {
          return 'That tool call could not be completed.';
        }
      },
    }),
  );
}

/**
 * Only our custom tools and our three servers. Every built-in tool (shell, file edits, web, memory,
 * agents) is excluded, and the exclusion wins over the allow list.
 */
export const TOOL_FILTER = {
  availableTools: ['custom:*', ...SERVERS.map((s) => `mcp:${s}-*`)],
  excludedTools: ['builtin:*'],
} as const;

/** Approves a call to one of our custom tools or servers, and rejects everything else. */
export function permission(request: PermissionRequest): PermissionRequestResult {
  if (request.kind === 'custom-tool') return { kind: 'approve-once' };
  if (request.kind === 'mcp' && (SERVERS as readonly string[]).includes(request.serverName))
    return { kind: 'approve-once' };
  return { kind: 'reject', feedback: 'That is not available to you.' };
}
