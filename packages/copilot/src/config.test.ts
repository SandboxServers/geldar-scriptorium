import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CopilotError, readConfig, readSecretFile, readSecrets } from './config.ts';

const base = { GELDAR_RUN_MODEL: 'gpt-5.2' };
const foundry = {
  ...base,
  GELDAR_COPILOT_PROVIDER: 'foundry',
  GELDAR_FOUNDRY_BASE_URL: 'https://example.invalid/openai/v1/',
};

describe('the Copilot settings', () => {
  it('defaults to the Copilot provider with a 300 turn cap', () => {
    expect(readConfig(base)).toEqual({ provider: 'copilot', model: 'gpt-5.2', maxTurns: 300 });
  });

  it('reads a Foundry endpoint and trims the trailing slash', () => {
    expect(
      readConfig({
        ...foundry,
        GELDAR_FOUNDRY_WIRE_API: 'responses',
        GELDAR_FOUNDRY_API_VERSION: 'v1',
      }),
    ).toEqual({
      provider: 'foundry',
      model: 'gpt-5.2',
      maxTurns: 300,
      foundry: {
        baseUrl: 'https://example.invalid/openai/v1',
        type: 'openai',
        wireApi: 'responses',
        apiVersion: 'v1',
      },
    });
  });

  it.each([
    ['a missing model', { GELDAR_RUN_MODEL: '' }, 'GELDAR_RUN_MODEL'],
    ['a model with a space', { GELDAR_RUN_MODEL: 'a b' }, 'GELDAR_RUN_MODEL'],
    ['an unknown provider', { ...base, GELDAR_COPILOT_PROVIDER: 'x' }, 'GELDAR_COPILOT_PROVIDER'],
    ['a zero turn cap', { ...base, GELDAR_RUN_MAX_TURNS: '0' }, 'GELDAR_RUN_MAX_TURNS'],
    [
      'a plain http endpoint',
      { ...foundry, GELDAR_FOUNDRY_BASE_URL: 'http://example.invalid/v1' },
      'GELDAR_FOUNDRY_BASE_URL',
    ],
    [
      'an endpoint with credentials',
      { ...foundry, GELDAR_FOUNDRY_BASE_URL: 'https://u:p@example.invalid/v1' },
      'GELDAR_FOUNDRY_BASE_URL',
    ],
    [
      'an endpoint with a query',
      { ...foundry, GELDAR_FOUNDRY_BASE_URL: 'https://example.invalid/v1?key=1' },
      'GELDAR_FOUNDRY_BASE_URL',
    ],
    [
      'an unknown wire api',
      { ...foundry, GELDAR_FOUNDRY_WIRE_API: 'x' },
      'GELDAR_FOUNDRY_WIRE_API',
    ],
  ])('refuses %s and names the setting, not its value', (_name, env, setting) => {
    let message = '';
    try {
      readConfig(env);
    } catch (err) {
      expect(err).toBeInstanceOf(CopilotError);
      message = (err as Error).message;
    }
    expect(message).toContain(setting);
    for (const value of Object.values(env))
      if (value.length > 3) expect(message).not.toContain(value);
  });
});

describe('the credentials', () => {
  it('needs a GitHub token for Copilot and a key or token for Foundry', () => {
    const copilot = readConfig(base);
    expect(() => readSecrets(copilot, () => undefined)).toThrow('not connected');
    expect(readSecrets(copilot, (n) => (n === 'github-token' ? 'tok' : undefined))).toEqual({
      gitHubToken: 'tok',
    });
    const f = readConfig(foundry);
    expect(() => readSecrets(f, () => undefined)).toThrow('no key or token');
    expect(readSecrets(f, (n) => (n === 'foundry-key' ? 'k' : undefined))).toEqual({ apiKey: 'k' });
  });

  it('reads a small regular file and ignores a link, an oversized file and an empty file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'geldar-copilot-secret-'));
    try {
      writeFileSync(join(dir, 'github-token'), 'tok\n');
      writeFileSync(join(dir, 'empty'), '  \n');
      writeFileSync(join(dir, 'big'), 'x'.repeat(9000));
      mkdirSync(join(dir, 'real'));
      expect(readSecretFile(dir, 'github-token')).toBe('tok');
      expect(readSecretFile(dir, 'empty')).toBeUndefined();
      expect(readSecretFile(dir, 'big')).toBeUndefined();
      expect(readSecretFile(dir, 'missing')).toBeUndefined();
      try {
        symlinkSync(join(dir, 'github-token'), join(dir, 'link'));
        // O_NOFOLLOW is not honoured on every platform; where it is, the link is refused.
        if (process.platform !== 'win32') expect(readSecretFile(dir, 'link')).toBeUndefined();
      } catch {
        // creating a symlink needs a privilege on Windows
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
