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

  it('flags an mcp_base_nf that is not a base address', () => {
    for (const bad of [
      'junk',
      'https://b.example/path',
      'https://u@b.example',
      'ftp://b.example',
      'https://b.example:',
    ]) {
      expect(
        checkWorldConf(`mcp_base=https://a.example
mcp_base_nf=${bad}
`),
        bad,
      ).toHaveLength(1);
    }
  });

  it('is called by the repo checks CLI on the shipped file', () => {
    const cli = readFileSync(`${root}tools/repo-checks/src/cli.ts`, 'utf8');
    expect(cli).toContain("checkWorldConf(readFileSync('launcher/config/world.conf', 'utf8'))");
  });

  it('flags a missing mcp_base', () => {
    expect(checkWorldConf('mcp_base_nf=https://b.example\n')).toHaveLength(1);
  });
});
