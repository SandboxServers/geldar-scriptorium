import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bashPath, forGroup, git, repoRoot, runLib } from './harness.ts';
import { MOCK, ID as NEW_ID, newRun, setupWorld } from './new-support.ts';
import { composeCalls, composeEnvs, ID, setup, T } from './player-support.ts';

const bashLibs = `GP_DIR='${bashPath(join(repoRoot, 'launcher'))}'; for f in "$GP_DIR"/lib/*.sh; do . "$f"; done; `;
const pwshLibs =
  "foreach ($f in (Get-ChildItem (Join-Path $GP_DIR 'lib') -Filter '*.ps1' | Sort-Object Name)) { . $f.FullName }; ";

const TOKEN = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';

describe.each(forGroup('new'))('GitHub Copilot launch ($name)', (l) => {
  it('creates a seeded Copilot player with an empty model and points to the login verb', {
    timeout: T,
  }, () => {
    const s = setupWorld();
    const persona = join(s.w.root, 'persona');
    mkdirSync(join(persona, NEW_ID, 'memory'), { recursive: true });
    writeFileSync(join(persona, NEW_ID, 'memory/identity.md'), '# Identity\nI am a wanderer.\n');
    writeFileSync(join(persona, NEW_ID, 'memory/goals.md'), '# Goals\nLearn about this place.\n');
    const r = newRun(l, s, [
      NEW_ID,
      '--cli',
      'copilot',
      '--mock',
      MOCK,
      '--persona-dir',
      l.name === 'bash' ? bashPath(persona) : persona,
    ]);
    expect(r.status, r.stderr).toBe(0);
    const player = JSON.parse(
      readFileSync(join(s.w.players, `player-${NEW_ID}`, 'player.json'), 'utf8'),
    );
    expect(player.harness).toBe('copilot');
    expect(player.declared_model).toBe('');
    expect(r.stderr).toContain(`copilot-login ${NEW_ID}`);
  });

  it('refuses an unseeded Copilot birth before creating a remote repository', {
    timeout: T,
  }, () => {
    const s = setupWorld();
    const r = newRun(l, s, [NEW_ID, '--cli', 'copilot', '--mock', MOCK]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--persona-dir');
    expect(s.ghCalls()).toEqual([]);
  });

  it('constructs the status container with no network, its own volume and no workspace mounts', () => {
    const r = runLib(l, {
      bash: `${bashLibs}PL_KIT_IMAGE=kit-test; docker_cmd() { printf "%s\n" "$@"; }; copilot_container player-test status`,
      pwsh: `${pwshLibs}$script:PL_KIT_IMAGE = "kit-test"; function Invoke-Docker { $args | ForEach-Object { [Console]::Out.Write("$_\u0060n") } }; Invoke-CopilotContainer player-test status`,
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.split(/\r?\n/)).toEqual(
      expect.arrayContaining([
        'none',
        'geldar-cli-player-test-copilot:/cli-home',
        '--cap-drop',
        'ALL',
        '--read-only',
        'geldar-copilot',
        'status',
      ]),
    );
    expect(r.stdout).not.toMatch(/\/player|TOKEN|privileged|docker.sock/);
  });

  it('strips one trailing newline and accepts a good token file', { timeout: T }, () => {
    const s = setupWorld();
    const f = join(s.w.root, 'tok');
    writeFileSync(f, `${TOKEN}\n`);
    const p = l.name === 'bash' ? bashPath(f) : f;
    const r = runLib(l, {
      bash: `${bashLibs}copilot_read_token '${p}'; echo`,
      pwsh: `${pwshLibs}[Console]::Out.Write((Read-CopilotToken '${p}'))`,
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe(TOKEN);
  });

  it.each([
    ['too short', 'ghp_short\n'],
    ['two lines', `${TOKEN}\n${TOKEN}\n`],
    ['not printable', `${TOKEN}\u00e9\n`],
    ['too long', `${'a'.repeat(401)}\n`],
  ])('refuses a token file that is %s and never prints it', { timeout: T }, (_n, body) => {
    const s = setupWorld();
    const f = join(s.w.root, 'tok');
    writeFileSync(f, body, 'utf8');
    const p = l.name === 'bash' ? bashPath(f) : f;
    const r = runLib(l, {
      bash: `${bashLibs}copilot_read_token '${p}'`,
      pwsh: `${pwshLibs}Read-CopilotToken '${p}'`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/copilot_token_file|token file was refused/);
    expect(r.stdout + r.stderr).not.toContain(TOKEN);
  });

  it('refuses copilot-login for a player that is not a Copilot player', { timeout: T }, () => {
    const s = setup(l, { login: false });
    const r = runLib(
      l,
      {
        bash: `${bashLibs}verb_copilot_login "$TEST_PLAYER_ID" --token-file /nonexistent`,
        pwsh: `${pwshLibs}Verb-copilot_login $env:TEST_PLAYER_ID --token-file /nonexistent`,
      },
      { env: { ...s.env, TEST_PLAYER_ID: ID } },
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/copilot_wrong_harness|does not use GitHub Copilot/);
  });

  it('dispatches a persistent Copilot player without a Claude login and refuses when not logged in', {
    timeout: T,
  }, () => {
    const s = setup(l, { login: false });
    const file = join(s.p.clone, 'player.json');
    const player = JSON.parse(readFileSync(file, 'utf8'));
    player.harness = 'copilot';
    player.declared_model = 'account-model';
    writeFileSync(file, `${JSON.stringify(player, null, 2)}\n`);
    git(s.p.clone, ['add', 'player.json']);
    git(s.p.clone, [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.test',
      'commit',
      '-qm',
      'select Copilot',
    ]);
    const env = { ...s.env, TEST_PLAYER_ID: ID };
    const no = runLib(
      l,
      {
        bash: `${bashLibs}copilot_ready() { return 1; }; verb_start "$TEST_PLAYER_ID"`,
        pwsh: `${pwshLibs}function Test-CopilotReady { return $false }; Verb-start $env:TEST_PLAYER_ID`,
      },
      { env },
    );
    expect(no.status).toBe(1);
    expect(no.stderr).toMatch(/copilot_no_login|copilot-login/);
    expect(composeCalls(s.w, 'up')).toHaveLength(0);
    const r = runLib(
      l,
      {
        bash: `${bashLibs}copilot_ready() { return 0; }; verb_start "$TEST_PLAYER_ID"`,
        pwsh: `${pwshLibs}function Test-CopilotReady { return $true }; Verb-start $env:TEST_PLAYER_ID`,
      },
      { env },
    );
    expect(r.status, r.stderr).toBe(0);
    expect(composeCalls(s.w, 'up')).toHaveLength(1);
    const ce = composeEnvs(s.w).at(-1);
    expect(ce?.GELDAR_HARNESS).toBe('copilot');
    expect(ce?.GELDAR_RUN_MODEL).toBe('account-model');
    expect(ce?.CLAUDE_CODE_OAUTH_TOKEN ?? '').toBe('');
    // The start path writes the per-player harness allowlist and hands its path to compose.
    const hl = (ce?.GELDAR_HARNESS_ALLOWLIST ?? '').replace(/\\/g, '/');
    expect(hl).toMatch(/\/pub\/allowlist-harness\.txt$/);
  });
});
