import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { proxyEnv, runtimeEnv } from './proxy-env.ts';

describe('proxyEnv', () => {
  it('passes the six proxy variables and nothing else', () => {
    const all = {
      HTTPS_PROXY: 'http://p:3128',
      HTTP_PROXY: 'http://p:3128',
      NO_PROXY: 'localhost',
      https_proxy: 'http://p:3128',
      http_proxy: 'http://p:3128',
      no_proxy: 'localhost',
    };
    expect(
      proxyEnv({ ...all, GELDAR_MCP_TOKEN: 't', GH_TOKEN: 'g', PATH: '/bin', HOME: '/h' }),
    ).toEqual(all);
  });
  it('drops empty and absent values', () => {
    expect(proxyEnv({ HTTPS_PROXY: '', NO_PROXY: undefined, http_proxy: 'x' })).toEqual({
      http_proxy: 'x',
    });
  });
});

describe('runtimeEnv', () => {
  it('is PATH, a private HOME and the proxy settings only', () => {
    expect(
      runtimeEnv({
        PATH: '/x',
        HOME: '/root',
        HTTPS_PROXY: 'http://p:3128',
        GH_TOKEN: 'g',
        GELDAR_MCP_TOKEN: 't',
      }),
    ).toEqual({ PATH: '/x', HOME: '/tmp', HTTPS_PROXY: 'http://p:3128' });
  });
  it('falls back to a default PATH', () => {
    expect(runtimeEnv({}).PATH).toBe('/usr/local/bin:/usr/bin:/bin');
  });
  it('cli.ts hands the runtime only runtimeEnv(process.env)', () => {
    const cli = readFileSync(new URL('./cli.ts', import.meta.url), 'utf8');
    expect(cli).toMatch(/env: runtimeEnv\(process\.env\),/);
    expect(cli).not.toContain("HOME: '/tmp'");
  });
});
