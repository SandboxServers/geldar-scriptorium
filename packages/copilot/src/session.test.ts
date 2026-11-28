import type { PermissionRequest } from '@github/copilot-sdk';
import { describe, expect, it } from 'vitest';
import { readConfig } from './config.ts';
import { sessionConfig } from './session.ts';
import { permission, TOOL_FILTER } from './tools.ts';

const env = {
  PATH: '/usr/bin',
  GELDAR_MCP_URL: 'http://127.0.0.1:9/mcp',
  GELDAR_MCP_TOKEN: 'world-token',
  GELDAR_RUN_MODEL: 'gpt-5.2',
};
const foundryEnv = {
  ...env,
  GELDAR_COPILOT_PROVIDER: 'foundry',
  GELDAR_FOUNDRY_BASE_URL: 'https://example.invalid/openai/v1',
  GELDAR_FOUNDRY_API_VERSION: 'v1',
};

describe('the Copilot session', () => {
  it('allows only our custom tools and our three servers, and excludes every built-in tool', () => {
    const cfg = sessionConfig(
      readConfig(env),
      { gitHubToken: 'gh-secret' },
      '/player',
      env,
      'You.',
    );
    expect(cfg.availableTools).toEqual(['custom:*', 'mcp:world-*', 'mcp:memory-*', 'mcp:git-*']);
    expect(cfg.excludedTools).toEqual(['builtin:*']);
    expect(TOOL_FILTER.excludedTools).toContain('builtin:*');
    expect(Object.keys(cfg.mcpServers ?? {}).sort()).toEqual(['git', 'memory', 'world']);
    expect((cfg.tools ?? []).map((t) => t.name).sort()).toEqual([
      'read_skill',
      'recall_handoff',
      'write_note',
    ]);
    expect(cfg.enableConfigDiscovery).toBe(false);
    expect(cfg.infiniteSessions).toEqual({ enabled: false });
    expect(cfg.systemMessage).toEqual({ mode: 'replace', content: 'You.' });
    expect(cfg.provider).toBeUndefined();
  });

  it('never gives the GitHub token or a Foundry key to a local server or the model', () => {
    const secrets = { gitHubToken: 'gh-secret', apiKey: 'foundry-secret' };
    const cfg = sessionConfig(readConfig(env), secrets, '/player', env, 'You.');
    const text = JSON.stringify({ mcp: cfg.mcpServers, sys: cfg.systemMessage });
    expect(text).not.toContain('gh-secret');
    expect(text).not.toContain('foundry-secret');
    const memory = cfg.mcpServers?.memory;
    expect(memory && 'env' in memory ? memory.env : undefined).toEqual({
      PATH: '/usr/bin',
      HOME: '/tmp',
      GELDAR_MODE: 'play',
    });
  });

  it('points Foundry at the configured endpoint, preferring a bearer token over a key', () => {
    const cfg = sessionConfig(
      readConfig(foundryEnv),
      { apiKey: 'k', bearerToken: 'b' },
      '/player',
      foundryEnv,
      'You.',
    );
    expect(cfg.provider).toEqual({
      type: 'openai',
      baseUrl: 'https://example.invalid/openai/v1',
      wireApi: 'completions',
      bearerToken: 'b',
      azure: { apiVersion: 'v1' },
    });
    const keyed = sessionConfig(
      readConfig(foundryEnv),
      { apiKey: 'k' },
      '/player',
      foundryEnv,
      'You.',
    );
    expect(keyed.provider).toMatchObject({ apiKey: 'k' });
  });

  it('refuses a world address with credentials in it', () => {
    expect(() =>
      sessionConfig(
        readConfig(env),
        {},
        '/player',
        { ...env, GELDAR_MCP_URL: 'http://u:p@host/mcp' },
        'x',
      ),
    ).toThrow('world address');
  });
});

describe('the permission decision', () => {
  const ask = (request: unknown): string => permission(request as PermissionRequest).kind;

  it('approves our custom tools and our servers', () => {
    expect(ask({ kind: 'custom-tool', toolName: 'write_note' })).toBe('approve-once');
    for (const serverName of ['world', 'memory', 'git'])
      expect(ask({ kind: 'mcp', serverName, toolName: 'x' })).toBe('approve-once');
  });

  it.each([
    { kind: 'shell' },
    { kind: 'write' },
    { kind: 'read' },
    { kind: 'url' },
    { kind: 'memory' },
    { kind: 'hook' },
    { kind: 'extension-management' },
    { kind: 'mcp', serverName: 'github' },
  ])('rejects %j', (request) => {
    expect(ask(request)).toBe('reject');
  });
});
