import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bashPath, type Launcher, repoRoot, runLib } from './harness.ts';

export interface PortCase {
  base: string;
  port: string;
  url: string;
  ok: boolean;
  // Optional: the player's shard, and the value of mcp_base_<shard> (absent: no such key).
  shard?: string;
  shardBase?: string;
  // Optional: write mcp_base_<keyShard>=<keyBase> instead, so the key and the shard differ.
  keyShard?: string;
  keyBase?: string;
}

const here = dirname(fileURLToPath(import.meta.url));
export const portCases = JSON.parse(
  readFileSync(join(here, 'mcp-port-cases.json'), 'utf8'),
) as PortCase[];

// The mcp_base_<shard> line of a row: keyShard/keyBase when given, else shard/shardBase.
function confKeyLine(c: PortCase): string {
  if (c.keyShard !== undefined && c.keyBase !== undefined)
    return `mcp_base_${c.keyShard}=${c.keyBase}\n`;
  if (c.shard !== undefined && c.shardBase !== undefined)
    return `mcp_base_${c.shard}=${c.shardBase}\n`;
  return '';
}

// One temp share dir per row, holding only that row's world.conf. The table's rows never read the
// shipped file; the shipped test below reads it on its own.
function makeShare(c: PortCase): string {
  const dir = mkdtempSync(join(tmpdir(), 'geldar-mcp-port-'));
  mkdirSync(join(dir, 'config'));
  writeFileSync(
    join(dir, 'config', 'world.conf'),
    `mcp_base=${c.base}\nmcp_port=${c.port}\n${confKeyLine(c)}`,
  );
  return dir;
}

const quote = (s: string) => s.replace(/'/g, "''");

// The owner's real world: the shipped launcher/config/world.conf must name it and accept only HTTPS
// on the default port, on its host. Each row is [url, expected outcome].
const shippedConf = join(repoRoot, 'launcher', 'config', 'world.conf');
const shippedRows: [string, 'ok' | 'no'][] = [
  ['https://mcp.geldar.sandboxservers.games/p/ag-jason-01', 'ok'],
  ['https://mcp.geldar.sandboxservers.games:443/p/ag-jason-01', 'ok'],
  ['https://mcp.geldar.sandboxservers.games:18443/p/ag-jason-01', 'no'],
  ['https://geldar.sandboxservers.games/p/ag-jason-01', 'no'],
  ['https://other.sandboxservers.games/p/ag-jason-01', 'no'],
  ['http://mcp.geldar.sandboxservers.games/p/ag-jason-01', 'no'],
  ['https://mcp.neoforge.geldar.sandboxservers.games/p/ag-jason-01', 'no'],
];
// With shard nf the host must be the nf one; with no shard it must not be.
const shippedNf: [string, string, 'ok' | 'no'][] = [
  ['nf', 'https://mcp.neoforge.geldar.sandboxservers.games/p/ag-jason-01', 'ok'],
  ['nf', 'https://mcp.geldar.sandboxservers.games/p/ag-jason-01', 'no'],
  ['', 'https://mcp.neoforge.geldar.sandboxservers.games/p/ag-jason-01', 'no'],
  ['other', 'https://mcp.geldar.sandboxservers.games/p/ag-jason-01', 'ok'],
];

// The value of a key in world.conf text, read as the launcher reads it: key=value lines only.
function confValue(text: string, key: string): string {
  const line = text
    .split('\n')
    .map((l) => l.replace(/\r$/, ''))
    .find((l) => l.startsWith(`${key}=`));
  return line === undefined ? '' : line.slice(key.length + 1);
}

// Runs every row through the launcher's own URL check in one process and compares with the table.
export function mcpPortSuite(launcher: Launcher): void {
  describe(`mcp_port table (${launcher.name})`, () => {
    it('agrees with the shared table on every row', () => {
      const dirs = portCases.map(makeShare);
      try {
        // Chunks keep each command line under the Windows limit.
        const got: string[] = [];
        for (let at = 0; at < portCases.length; at += 20) {
          const idx = portCases.slice(at, at + 20).map((_, k) => at + k);
          let r: ReturnType<typeof runLib>;
          if (launcher.name === 'bash') {
            const lib = bashPath(join(repoRoot, 'launcher', 'lib', 'player.sh'));
            const rows = idx.map(
              (i) =>
                `export GELDAR_SHARE='${bashPath(dirs[i])}'; if valid_mcp_url '${portCases[i].url}' '' '${portCases[i].shard ?? ''}'; then echo ok; else echo no; fi`,
            );
            r = runLib(launcher, { bash: `. '${lib}'; ${rows.join('; ')}`, pwsh: '' });
          } else {
            const lib = quote(join(repoRoot, 'launcher', 'lib', 'player.ps1'));
            const rows = idx.map(
              (i) =>
                `$env:GELDAR_SHARE = '${quote(dirs[i])}'; if (Test-McpUrl '${quote(portCases[i].url)}' -Shard '${quote(portCases[i].shard ?? '')}') { 'ok' } else { 'no' }`,
            );
            r = runLib(launcher, { bash: '', pwsh: `. '${lib}'; ${rows.join('; ')}` });
          }
          expect(r.status, r.stderr).toBe(0);
          got.push(...r.stdout.split(/\r?\n/).filter(Boolean));
        }
        const lines = portCases.map(
          (c, i) =>
            `${c.base} ${c.port} ${c.shard ?? ''} ${c.shardBase ?? ''} ${c.url} -> ${got[i]}${got[i] === (c.ok ? 'ok' : 'no') ? '' : ' MISMATCH'}`,
        );
        expect(got.length).toBe(portCases.length);
        expect(lines.filter((l) => l.endsWith('MISMATCH'))).toEqual([]);
      } finally {
        for (const d of dirs) rmSync(d, { recursive: true, force: true });
      }
    });

    it('the shipped world.conf names the real world and accepts only HTTPS on its host', () => {
      const text = readFileSync(shippedConf, 'utf8');
      expect(new URL(confValue(text, 'mcp_base')).hostname).toBe('mcp.geldar.sandboxservers.games');
      expect(confValue(text, 'mcp_port')).toBe('');
      expect(confValue(text, 'mcp_base_nf')).toBe(
        'https://mcp.neoforge.geldar.sandboxservers.games',
      );
      const dir = mkdtempSync(join(tmpdir(), 'geldar-mcp-shipped-'));
      try {
        mkdirSync(join(dir, 'config'));
        writeFileSync(join(dir, 'config', 'world.conf'), text);
        let r: ReturnType<typeof runLib>;
        if (launcher.name === 'bash') {
          const lib = bashPath(join(repoRoot, 'launcher', 'lib', 'player.sh'));
          const rows = [
            ...shippedRows.map(([u]): [string, string] => ['', u]),
            ...shippedNf.map(([s, u]): [string, string] => [s, u]),
          ].map(([s, u]) => `if valid_mcp_url '${u}' '' '${s}'; then echo ok; else echo no; fi`);
          r = runLib(launcher, {
            bash: `export GELDAR_SHARE='${bashPath(dir)}'; . '${lib}'; ${rows.join('; ')}`,
            pwsh: '',
          });
        } else {
          const lib = quote(join(repoRoot, 'launcher', 'lib', 'player.ps1'));
          const rows = [
            ...shippedRows.map(([u]): [string, string] => ['', u]),
            ...shippedNf.map(([s, u]): [string, string] => [s, u]),
          ].map(([s, u]) => `if (Test-McpUrl '${quote(u)}' -Shard '${s}') { 'ok' } else { 'no' }`);
          r = runLib(launcher, {
            bash: '',
            pwsh: `$env:GELDAR_SHARE = '${quote(dir)}'; . '${lib}'; ${rows.join('; ')}`,
          });
        }
        expect(r.status, r.stderr).toBe(0);
        expect(r.stdout.split(/\r?\n/).filter(Boolean)).toEqual([
          ...shippedRows.map(([, want]) => want),
          ...shippedNf.map(([, , want]) => want),
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
}
