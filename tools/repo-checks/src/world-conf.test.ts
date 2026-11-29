import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkWorldConf } from './world-conf.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));

describe('world.conf check', () => {
  it('passes the shipped file', () => {
    expect(checkWorldConf(readFileSync(`${root}launcher/config/world.conf`, 'utf8'))).toEqual([]);
  });

  it('flags a missing or blank mcp_base_nf', () => {
    expect(checkWorldConf('mcp_base=https://a.example\n')).toHaveLength(1);
    expect(checkWorldConf('mcp_base=https://a.example\nmcp_base_nf=\n')).toHaveLength(1);
    expect(checkWorldConf('mcp_base=https://a.example\nmcp_base_nf=https://b.example\n')).toEqual(
      [],
    );
  });

  it('flags a missing mcp_base', () => {
    expect(checkWorldConf('mcp_base_nf=https://b.example\n')).toHaveLength(1);
  });
});
