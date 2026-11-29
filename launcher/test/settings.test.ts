import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bashPath, launchers, repoRoot, run, runLib } from './harness.ts';
import { composeEnvs, ID, setup, T } from './player-support.ts';

// The durable instinct settings: `geldar-play setting` and how start and restart read the files.
// Each test runs once per launcher, with the docker stand-in of the player verbs (no Docker).

const win = process.platform === 'win32';
const bashLibs = `GP_DIR='${bashPath(join(repoRoot, 'launcher'))}'; for f in "$GP_DIR"/lib/*.sh; do . "$f"; done; `;
const pwshLibs =
  "foreach ($f in (Get-ChildItem (Join-Path $GP_DIR 'lib') -Filter '*.ps1' | Sort-Object Name)) { . $f.FullName }; ";

for (const l of launchers) {
  describe(`setting verb and start precedence (${l.name})`, () => {
    // One world: the verb runner, the files and the environment of the last compose call.
    function world(extra: Record<string, string> = {}) {
      const s = setup(l);
      const playerFile = join(s.p.stateDir, 'settings.env');
      const hostFile = join(s.w.state, 'settings.env');
      const go = (...args: string[]) => run(l, args, { env: { ...s.env, ...extra } });
      const lastCompose = () => composeEnvs(s.w).at(-1) ?? {};
      return { s, playerFile, hostFile, go, lastCompose };
    }

    it('sets, lists and unsets a player setting', { timeout: T }, () => {
      const { go, playerFile } = world();
      expect(go('setting', ID, '--list').stdout).toBe('');
      let r = go('setting', ID, 'GELDAR_INSTINCT', 'on');
      expect(r.status, r.stderr).toBe(0);
      r = go('setting', ID, 'GELDAR_INSTINCT_TIMEOUT', '90');
      expect(r.status, r.stderr).toBe(0);
      expect(readFileSync(playerFile, 'utf8')).toBe(
        'GELDAR_INSTINCT=on\nGELDAR_INSTINCT_TIMEOUT=90\n',
      );
      r = go('setting', ID, 'GELDAR_INSTINCT', 'off');
      expect(r.status, r.stderr).toBe(0);
      expect(go('setting', ID, '--list').stdout.replace(/\r/g, '')).toBe(
        'GELDAR_INSTINCT=off\nGELDAR_INSTINCT_TIMEOUT=90\n',
      );
      r = go('setting', ID, '--unset', 'GELDAR_INSTINCT');
      expect(r.status, r.stderr).toBe(0);
      expect(readFileSync(playerFile, 'utf8')).toBe('GELDAR_INSTINCT_TIMEOUT=90\n');
      r = go('setting', ID, '--unset', 'GELDAR_INSTINCT_TIMEOUT');
      expect(r.status, r.stderr).toBe(0);
      expect(existsSync(playerFile)).toBe(false);
      r = go('setting', ID, '--unset', 'GELDAR_INSTINCT');
      expect(r.status).toBe(0);
      expect(r.stderr).toMatch(/was not set/);
    });

    it('does the same host-wide with --all', { timeout: T }, () => {
      const { go, hostFile } = world();
      let r = go('setting', '--all', 'GELDAR_INSTINCT_ARM', 'night-shift');
      expect(r.status, r.stderr).toBe(0);
      expect(readFileSync(hostFile, 'utf8')).toBe('GELDAR_INSTINCT_ARM=night-shift\n');
      expect(go('setting', '--all', '--list').stdout.replace(/\r/g, '')).toBe(
        'GELDAR_INSTINCT_ARM=night-shift\n',
      );
      r = go('setting', '--all', '--unset', 'GELDAR_INSTINCT_ARM');
      expect(r.status, r.stderr).toBe(0);
      expect(existsSync(hostFile)).toBe(false);
    });

    it.skipIf(win)('keeps both files owner-only', { timeout: T }, () => {
      const { go, playerFile, hostFile } = world();
      go('setting', ID, 'GELDAR_INSTINCT', 'on');
      go('setting', '--all', 'GELDAR_INSTINCT', 'on');
      expect(statSync(playerFile).mode & 0o777).toBe(0o600);
      expect(statSync(hostFile).mode & 0o777).toBe(0o600);
    });

    it('refuses an unknown name and writes nothing', { timeout: T }, () => {
      const { go, playerFile, hostFile } = world();
      for (const name of ['GELDAR_HARNESS', 'PATH', 'geldar_instinct', 'GELDAR_INSTINCT_X']) {
        const r = go('setting', ID, name, 'on');
        expect(r.status).toBe(1);
        expect(r.stderr).toMatch(/is not a setting the launcher manages/);
        expect(go('setting', '--all', '--unset', name).status).toBe(1);
      }
      expect(existsSync(playerFile)).toBe(false);
      expect(existsSync(hostFile)).toBe(false);
    });

    const bad: [string, string][] = [
      ['GELDAR_INSTINCT', 'yes'],
      ['GELDAR_INSTINCT', 'ON'],
      ['GELDAR_INSTINCT_ROLLS', '1'],
      ['GELDAR_INSTINCT_SANITY', ''],
      ['GELDAR_INSTINCT_FAILURE_CAP', '0'],
      ['GELDAR_INSTINCT_FAILURE_CAP', '21'],
      ['GELDAR_INSTINCT_MAX_PICKS', '-1'],
      ['GELDAR_INSTINCT_MAX_PICKS', '1.5'],
      ['GELDAR_INSTINCT_TIMEOUT', '601'],
      ['GELDAR_INSTINCT_TIMEOUT', '0'],
      ['GELDAR_INSTINCT_TIMEOUT', '1234567890'],
      ['GELDAR_INSTINCT_THINK_P', '1.5'],
      ['GELDAR_INSTINCT_THINK_P', '0.1234'],
      ['GELDAR_INSTINCT_THINK_P', '.5'],
      ['GELDAR_INSTINCT_THINK_P', '00'],
      ['GELDAR_INSTINCT_THINK_P', '1.0'],
      ['GELDAR_INSTINCT_MAX_PICKS', '0'],
      ['GELDAR_INSTINCT_MAX_PICKS', '21'],
      ['GELDAR_INSTINCT_ARM', 'Night'],
      ['GELDAR_INSTINCT_ARM', '1arm'],
      ['GELDAR_INSTINCT_ARM', 'a'.repeat(32)],
    ];
    it('refuses a bad value for each rule and writes nothing', { timeout: T }, () => {
      const { go, playerFile } = world();
      for (const [name, value] of bad) {
        const r = go('setting', ID, name, value);
        expect(r.status, `${name}=${value}`).toBe(1);
        expect(r.stderr).toMatch(/was refused: it must be/);
      }
      expect(existsSync(playerFile)).toBe(false);
    });

    it('accepts the edges of each rule', { timeout: T }, () => {
      const { go } = world();
      const good: [string, string][] = [
        ['GELDAR_INSTINCT_FAILURE_CAP', '1'],
        ['GELDAR_INSTINCT_MAX_PICKS', '1'],
        ['GELDAR_INSTINCT_TIMEOUT', '1'],
        ['GELDAR_INSTINCT_FAILURE_CAP', '20'],
        ['GELDAR_INSTINCT_MAX_PICKS', '20'],
        ['GELDAR_INSTINCT_TIMEOUT', '600'],
        ['GELDAR_INSTINCT_THINK_P', '0'],
        ['GELDAR_INSTINCT_THINK_P', '1'],
        ['GELDAR_INSTINCT_THINK_P', '0.125'],
        ['GELDAR_INSTINCT_ARM', 'a'.repeat(31)],
        ['GELDAR_INSTINCT_ROLLS', 'off'],
        ['GELDAR_INSTINCT_SANITY', 'on'],
      ];
      for (const [name, value] of good) {
        const r = go('setting', ID, name, value);
        expect(r.status, `${name}=${value}: ${r.stderr}`).toBe(0);
      }
    });

    it('refuses a shell-metacharacter value as data, never running it', { timeout: T }, () => {
      const { go, playerFile, s } = world();
      const marker = join(s.w.root, 'x');
      const values = [
        `$(touch ${marker.replace(/\\/g, '/')})`,
        '`touch x`',
        'on; touch x',
        'on\nGELDAR_INSTINCT_ARM=evil',
        'on"',
        '$' + '{HOME}',
      ];
      for (const v of values) {
        for (const name of ['GELDAR_INSTINCT', 'GELDAR_INSTINCT_ARM', 'GELDAR_INSTINCT_TIMEOUT']) {
          const r = go('setting', ID, name, v);
          expect(r.status, `${name}=${v}`).not.toBe(0);
        }
      }
      expect(existsSync(playerFile)).toBe(false);
      expect(existsSync(marker)).toBe(false);
      expect(existsSync(join(process.cwd(), 'x'))).toBe(false);
    });

    it('refuses a missing player and a bad shape of arguments', { timeout: T }, () => {
      const { go } = world();
      expect(go('setting', 'nobody-here', 'GELDAR_INSTINCT', 'on').status).toBe(1);
      expect(go('setting', ID).status).toBe(2);
      expect(go('setting', ID, 'GELDAR_INSTINCT').status).toBe(2);
      expect(go('setting', ID, '--list', 'extra').status).toBe(2);
      expect(go('setting', 'Bad_Id', '--list').status).toBe(2);
    });

    it('start: the player file wins over the shell, and a restart keeps it', { timeout: T }, () => {
      const w = world({ GELDAR_INSTINCT: 'off', GELDAR_INSTINCT_ARM: 'shellarm' });
      writeFileSync(w.playerFile, 'GELDAR_INSTINCT=on\n', { mode: 0o600 });
      const r = w.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(w.lastCompose().GELDAR_INSTINCT).toBe('on');
      // A name in neither file keeps the shell's value, as today.
      expect(w.lastCompose().GELDAR_INSTINCT_ARM).toBe('shellarm');
      // A restart from a shell without the variable still has it.
      const again = run(l, ['restart', ID], { env: w.s.env });
      expect(again.status, again.stderr).toBe(0);
      expect(w.lastCompose().GELDAR_INSTINCT).toBe('on');
    });

    it('start: the host file is used when there is no player file', { timeout: T }, () => {
      const w = world({ GELDAR_INSTINCT_TIMEOUT: '5' });
      writeFileSync(w.hostFile, 'GELDAR_INSTINCT=on\nGELDAR_INSTINCT_TIMEOUT=77\n', {
        mode: 0o600,
      });
      const r = w.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(w.lastCompose().GELDAR_INSTINCT).toBe('on');
      expect(w.lastCompose().GELDAR_INSTINCT_TIMEOUT).toBe('77');
    });

    it('start: the player file overrides the host file, name by name', { timeout: T }, () => {
      const w = world();
      writeFileSync(w.hostFile, 'GELDAR_INSTINCT=on\nGELDAR_INSTINCT_TIMEOUT=77\n', {
        mode: 0o600,
      });
      writeFileSync(w.playerFile, 'GELDAR_INSTINCT=off\n', { mode: 0o600 });
      const r = w.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(w.lastCompose().GELDAR_INSTINCT).toBe('off');
      expect(w.lastCompose().GELDAR_INSTINCT_TIMEOUT).toBe('77');
    });

    // Hostile or malformed file content: written as bytes, so no argv quirk applies. Each case must
    // stop start before compose, name the file, and never run anything.
    const fwd = (p: string) => p.replace(/\\/g, '/');
    const hostile = (marker: string): [string, string, RegExp][] => [
      ['bad value', 'GELDAR_INSTINCT=maybe\n', /line 2/],
      ['unknown name', 'GELDAR_HARNESS=evil\n', /line 2/],
      ['no equals sign', 'just some text\n', /line 2/],
      ['CR at line end', 'GELDAR_INSTINCT=on\r\n', /line 2/],
      ['blank line', '\n', /line 2/],
      ['command substitution', `GELDAR_INSTINCT=$(touch ${marker})\n`, /line 2/],
      ['backticks', `GELDAR_INSTINCT_ARM=\`touch ${marker}\`\n`, /line 2/],
      ['semicolon', `GELDAR_INSTINCT=on; touch ${marker}\n`, /line 2/],
      ['single quote', "GELDAR_INSTINCT=on'\n", /line 2/],
      ['single quote inside', "GELDAR_INSTINCT_ARM=a'b\n", /line 2/],
      ['double quote', 'GELDAR_INSTINCT_ARM=a"b\n', /line 2/],
      ['zero-width space in a value', 'GELDAR_INSTINCT=on​\n', /line 2/],
      ['soft hyphen in a value', 'GELDAR_INSTINCT_SANITY=of­f\n', /line 2/],
      ['zero-width space in a name', 'GELDAR_INSTINCT​=on\n', /line 2/],
      ['repeated name', 'GELDAR_INSTINCT_ROLLS=off\n', /line 2: repeated name/],
      ['THINK_P 00', 'GELDAR_INSTINCT_THINK_P=00\n', /line 2/],
    ];

    it('start: a corrupt line is refused with the file named, before compose runs', {
      timeout: T,
    }, () => {
      const probe = world();
      const marker = fwd(join(probe.s.w.root, 'injected-marker'));
      for (const [i, [label, tail, where]] of hostile(marker).entries()) {
        const w = i === 0 ? probe : world();
        const file = i % 4 === 3 ? w.hostFile : w.playerFile;
        writeFileSync(file, `GELDAR_INSTINCT_ROLLS=on\n${tail}`, { mode: 0o600 });
        const r = w.go('start', ID);
        expect(r.status, label).toBe(1);
        expect(r.stderr, label).toContain('settings.env');
        expect(r.stderr, label).toMatch(where);
        expect(composeEnvs(w.s.w), label).toHaveLength(0);
        expect(existsSync(marker), `${label}: the line was run`).toBe(false);
      }
      const q = probe.go('restart', ID);
      expect(q.status).toBe(1);
      expect(composeEnvs(probe.s.w)).toHaveLength(0);
    });

    it('start: a file with a byte-order mark is refused', { timeout: T }, () => {
      const w = world();
      writeFileSync(w.playerFile, Buffer.from('﻿GELDAR_INSTINCT=on\n'), { mode: 0o600 });
      const r = w.go('start', ID);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('settings.env');
      expect(composeEnvs(w.s.w)).toHaveLength(0);
    });

    it('start: a file holding a NUL byte is refused', { timeout: T }, () => {
      const w = world();
      writeFileSync(w.playerFile, Buffer.from('GELDAR_INSTINCT=o\0n\n'), { mode: 0o600 });
      const r = w.go('start', ID);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('settings.env');
      expect(r.stderr).toContain('NUL');
      expect(composeEnvs(w.s.w)).toHaveLength(0);
    });

    it.skipIf(win)('start: a file with a second hard link is refused', { timeout: T }, () => {
      const w = world();
      writeFileSync(w.playerFile, 'GELDAR_INSTINCT=on\n', { mode: 0o600 });
      linkSync(w.playerFile, join(w.s.w.root, 'second-link'));
      const r = w.go('start', ID);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('not a plain file');
      expect(r.stderr).not.toContain('line 0');
      expect(composeEnvs(w.s.w)).toHaveLength(0);
    });

    it('refuses names and values with ignorable characters through the verb', {
      timeout: T,
    }, () => {
      const { go, playerFile } = world();
      const cases: [string, string][] = [
        ['GELDAR_INSTINCT', 'on​'],
        ['GELDAR_INSTINCT', 'of­f'],
        ['GELDAR_INSTINCT_ROLLS', '​on'],
        ['GELDAR_INSTINCT​', 'on'],
        ['GELDAR_INSTINCT_ARM', 'a​b'],
      ];
      for (const [name, value] of cases) {
        const r = go('setting', ID, name, value);
        expect(r.status, `${JSON.stringify(name)}=${JSON.stringify(value)}`).toBe(1);
      }
      expect(go('setting', ID, '--unset', 'GELDAR_INSTINCT​').status).toBe(1);
      expect(existsSync(playerFile)).toBe(false);
    });

    it('keeps the old file and reports failure when the write fails', { timeout: T }, () => {
      const w = world();
      writeFileSync(w.playerFile, 'GELDAR_INSTINCT=on\n', { mode: 0o600 });
      const env = { ...w.s.env, TEST_ID: ID };
      const r = runLib(
        l,
        {
          // The write step fails after part of the file is written (bash), or the finish step throws (pwsh).
          bash: `${bashLibs}setting_emit() { printf 'GELDAR_INSTINCT_ARM=night\n'; return 1; }; verb_setting "$TEST_ID" GELDAR_INSTINCT_ARM night`,
          pwsh: `${pwshLibs}function Set-PlayerOwnerOnly { throw 'denied' }; Verb-setting $env:TEST_ID GELDAR_INSTINCT_ARM night`,
        },
        { env },
      );
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toMatch(/setting_failed|could not be written/);
      expect(r.stderr).not.toContain('is set to');
      expect(readFileSync(w.playerFile, 'utf8')).toBe('GELDAR_INSTINCT=on\n');
    });

    it.skipIf(win)('a FIFO at the settings path is refused, not read', { timeout: T }, () => {
      const w = world();
      const made = spawnSync('mkfifo', [w.playerFile]);
      expect(made.status).toBe(0);
      const r = run(l, ['start', ID], { env: { ...w.s.env }, timeoutMs: 30_000 });
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toContain('not a plain file');
      expect(composeEnvs(w.s.w)).toHaveLength(0);
    });

    it('the numeric bounds equal the settings.ts of the supervisor', { timeout: T }, () => {
      const src = readFileSync(join(repoRoot, 'packages/supervisor/src/settings.ts'), 'utf8');
      const bounds = new Map<string, [number, number]>();
      for (const m of src.matchAll(/num\(env, '(GELDAR_INSTINCT_[A-Z_]+)', \d+, (\d+), (\d+)\)/g))
        bounds.set(m[1] as string, [Number(m[2]), Number(m[3])]);
      expect([...bounds.keys()].sort()).toEqual([
        'GELDAR_INSTINCT_FAILURE_CAP',
        'GELDAR_INSTINCT_MAX_PICKS',
        'GELDAR_INSTINCT_TIMEOUT',
      ]);
      const { go, playerFile } = world();
      for (const [name, [min, max]] of bounds) {
        for (const [v, ok] of [
          [min - 1, false],
          [min, true],
          [max, true],
          [max + 1, false],
        ] as const) {
          const r = go('setting', ID, name, String(v));
          expect(r.status === 0, `${name}=${v}`).toBe(ok);
        }
      }
      expect(existsSync(playerFile)).toBe(true);
    });

    it('start with no settings files leaves the compose environment and output as before', {
      timeout: T,
    }, () => {
      const w = world({ GELDAR_INSTINCT: 'on', GELDAR_INSTINCT_ARM: 'fromshell' });
      const r = w.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      const ce = w.lastCompose();
      expect(ce.GELDAR_INSTINCT).toBe('on');
      expect(ce.GELDAR_INSTINCT_ARM).toBe('fromshell');
      expect(
        Object.keys(ce)
          .filter((k) => k.startsWith('GELDAR_INSTINCT'))
          .sort(),
      ).toEqual(['GELDAR_INSTINCT', 'GELDAR_INSTINCT_ARM']);
      expect(r.stderr).not.toMatch(/Settings from files|settings file|instinct step is on/);
      const clean = world();
      const c = clean.go('start', ID);
      expect(c.status, c.stderr).toBe(0);
      expect(
        Object.keys(clean.lastCompose()).filter((k) => k.startsWith('GELDAR_INSTINCT')),
      ).toEqual([]);
      expect(c.stderr).not.toMatch(/Settings from files|settings file|instinct step is on/);
    });

    it('stop and other compose calls ignore the settings files', { timeout: T }, () => {
      const w = world();
      const r0 = w.go('start', ID);
      expect(r0.status, r0.stderr).toBe(0);
      writeFileSync(w.playerFile, 'GELDAR_INSTINCT=bogus\n', { mode: 0o600 });
      const r = w.go('stop', ID);
      expect(r.status, r.stderr).toBe(0);
    });

    it('start and restart print the settings that came from files, and a notice when the step is on', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.hostFile, 'GELDAR_INSTINCT_TIMEOUT=77\n', { mode: 0o600 });
      writeFileSync(w.playerFile, 'GELDAR_INSTINCT=on\n', { mode: 0o600 });
      for (const verb of ['start', 'restart']) {
        const r = w.go(verb, ID);
        expect(r.status, r.stderr).toBe(0);
        expect(r.stderr).toContain(
          `Settings from files for ${ID}: GELDAR_INSTINCT_TIMEOUT=77 (host) GELDAR_INSTINCT=on (player)`,
        );
        expect(r.stderr).toContain('The instinct step is on');
      }
      writeFileSync(w.playerFile, 'GELDAR_INSTINCT=off\n', { mode: 0o600 });
      const off = w.go('start', ID);
      expect(off.stderr).toContain('GELDAR_INSTINCT=off (player)');
      expect(off.stderr).not.toContain('The instinct step is on');
    });
  });
}
