import { describe, expect, it } from 'vitest';
import { proxyEnv } from './proxy-env.ts';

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
