import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bashPath, forGroup, makeWorld, repoRoot, runLib } from './harness.ts';

const bashLibs = `GP_DIR='${bashPath(join(repoRoot, 'launcher'))}'; for f in "$GP_DIR"/lib/*.sh; do . "$f"; done; `;
const pwshLibs =
  "foreach ($f in (Get-ChildItem (Join-Path $GP_DIR 'lib') -Filter '*.ps1' | Sort-Object Name)) { . $f.FullName }; ";
const defaultFile = readFileSync(join(repoRoot, 'image/proxy/harness-default.txt'));
const COPILOT = 'api.github.com\napi.enterprise.githubcopilot.com\n';

// Runs the launcher's allowlist writer for one harness; returns the written file (or null) and the result.
function write(l: { name: string }, harness: string) {
  const w = makeWorld();
  const base = join(w.root, 'pl');
  mkdirSync(join(base, 'session'), { recursive: true });
  const sessionDir = join(base, 'session').replaceAll(String.fromCharCode(92), '/');
  const url = 'https://mcp.example.test/p/x';
  const r = runLib(l as never, {
    bash: `${bashLibs}PL_NAME=tester; PL_HARNESS='${harness}'; write_allowlist '${bashPath(join(base, 'pub'))}' '${url}'`,
    pwsh: `${pwshLibs}$script:PL_NAME = 'tester'; $script:PL_HARNESS = '${harness}'; Write-Allowlist '${sessionDir}' '${url}'`,
  });
  const f = join(base, 'pub', 'allowlist-harness.txt');
  return { r, f, body: existsSync(f) ? readFileSync(f) : null };
}

describe.each(forGroup('session'))('per-player harness allowlist ($name)', (l) => {
  for (const h of ['claude', 'chatgpt', 'local', 'codex']) {
    it(`${h}: the file is byte-identical to harness-default.txt`, () => {
      const { r, body } = write(l, h);
      expect(r.status, r.stderr).toBe(0);
      expect(body?.equals(defaultFile)).toBe(true);
    });
  }

  it('copilot: exactly the two Copilot hosts, mode 0644', () => {
    const { r, f, body } = write(l, 'copilot');
    expect(r.status, r.stderr).toBe(0);
    expect(body?.toString('utf8')).toBe(COPILOT);
    if (process.platform !== 'win32') expect(statSync(f).mode & 0o777).toBe(0o644);
  });

  for (const h of ['gemini', '', 'Copilot']) {
    it(`fails closed for harness "${h}"`, () => {
      const { r, body } = write(l, h);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/harness_unsupported|cannot run/);
      expect(body).toBeNull();
    });
  }
});
