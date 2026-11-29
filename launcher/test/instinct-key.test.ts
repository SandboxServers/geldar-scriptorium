import { spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bashExe, bashPath, launchers, repoRoot, run, runLib } from './harness.ts';
import { composeEnvs, ID, setup, T, vol } from './player-support.ts';

// The instinct key: `geldar-play instinct-key set --file <path>` and `--status`, how start and restart deliver it
// to the supervisor volume, and the notice when the step is on without one. Each test runs once per launcher with
// the docker stand-in of the player verbs (no Docker). The key text is a sentinel that no output may carry.

const win = process.platform === 'win32';
const KEY = 'LAUNCHER-KEY-SENTINEL-0123456789abcdef';
const bashLibs = `GP_DIR='${bashPath(join(repoRoot, 'launcher'))}'; for f in "$GP_DIR"/lib/*.sh; do . "$f"; done; `;
const pwshLibs =
  "foreach ($f in (Get-ChildItem (Join-Path $GP_DIR 'lib') -Filter '*.ps1' | Sort-Object Name)) { . $f.FullName }; ";

const a = (n: number, c = 'a') => c.repeat(n);
/** Keys the verb must refuse, with the rule it names. */
const BAD: [string, Buffer, RegExp][] = [
  ['31 characters', Buffer.from(`${a(31)}\n`), /too short/],
  ['empty', Buffer.from(''), /too short/],
  ['only a newline', Buffer.from('\n'), /too short/],
  ['a leading space', Buffer.from(` ${a(40)}\n`), /space at the start or the end/],
  ['a trailing space', Buffer.from(`${a(40)} \n`), /space at the start or the end/],
  ['a trailing space, no newline', Buffer.from(`${a(40)} `), /space at the start or the end/],
  ['a space inside', Buffer.from(`${a(20)} ${a(20)}\n`), /not printable ASCII/],
  ['a tab inside', Buffer.from(`${a(20)}\t${a(20)}\n`), /not printable ASCII/],
  ['CRLF line end', Buffer.from(`${a(40)}\r\n`), /not printable ASCII/],
  ['two trailing newlines', Buffer.from(`${a(40)}\n\n`), /not printable ASCII/],
  ['non-ASCII', Buffer.from(`${a(40)}é\n`), /not printable ASCII/],
  ['DEL', Buffer.from(`${a(20)}\x7f${a(20)}\n`), /not printable ASCII/],
  ['257 bytes', Buffer.from(a(257)), /larger than 256 bytes/],
  ['a NUL byte', Buffer.from(`${a(20)}\0${a(20)}\n`), /NUL byte/],
  ['a byte order mark', Buffer.from(`﻿${a(40)}\n`), /byte order mark/],
];

for (const l of launchers) {
  describe(`instinct-key verb (${l.name})`, () => {
    // One world: the verb runner, the state root, a place for input files and the delivery volume.
    function world() {
      const s = setup(l);
      const stored = join(s.w.state, 'instinct-key');
      const input = join(s.w.root, 'key-input');
      const arg = (p: string) => (l.name === 'bash' ? bashPath(p) : p);
      const put = (body: Buffer | string, name = 'key-input') => {
        const f = join(s.w.root, name);
        writeFileSync(f, body, { mode: 0o600 });
        return f;
      };
      const go = (...args: string[]) => run(l, args, { env: s.env });
      const set = (f: string) => go('instinct-key', 'set', '--file', arg(f));
      const volDir = () => join(vol(s.w, `geldar-sup-${ID}`), 'instinct');
      const helperRuns = () =>
        s.w.calls().filter((c) => c[0] === 'run' && c.includes(`geldar-sheet-${ID}`));
      return { s, stored, input, arg, put, go, set, volDir, helperRuns };
    }
    const clean = (r: { stdout: string; stderr: string }) => {
      expect(r.stdout).not.toContain(KEY);
      expect(r.stderr).not.toContain(KEY);
    };

    it('sets a key, reads it back as present and valid, and never prints the text', {
      timeout: T,
    }, () => {
      const w = world();
      const st0 = w.go('instinct-key', '--status');
      expect(st0.status).toBe(1);
      expect(st0.stdout.replace(/\r/g, '')).toBe('present no\nvalid no\n');
      const r = w.set(w.put(`${KEY}\n`));
      expect(r.status, r.stderr).toBe(0);
      expect(r.stderr).toContain('The instinct key was stored');
      clean(r);
      expect(readFileSync(w.stored, 'utf8')).toBe(`${KEY}\n`);
      const st = w.go('instinct-key', '--status');
      expect(st.status, st.stderr).toBe(0);
      expect(st.stdout.replace(/\r/g, '')).toBe('present yes\nvalid yes\n');
      clean(st);
    });

    it.skipIf(win)('stores the key mode 0600 and leaves no temporary file', { timeout: T }, () => {
      const w = world();
      expect(w.set(w.put(KEY)).status).toBe(0);
      expect(statSync(w.stored).mode & 0o777).toBe(0o600);
      expect(readdirSync(w.s.w.state).filter((n) => n.startsWith('instinct-key'))).toEqual([
        'instinct-key',
      ]);
    });

    it('replaces an older key, and accepts the edges of the rules', { timeout: T }, () => {
      const w = world();
      for (const body of [a(32), `${a(32)}\n`, a(256), `${a(255)}\n`, `${a(20)}!~${a(20)}`]) {
        const r = w.set(w.put(body));
        expect(r.status, `${body.length}: ${r.stderr}`).toBe(0);
        expect(readFileSync(w.stored, 'utf8')).toBe(body);
      }
    });

    it.each(BAD)(
      'refuses %s, names the rule, and changes nothing',
      { timeout: T },
      (_, body, rule) => {
        const w = world();
        writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
        const r = w.set(w.put(body));
        expect(r.status).toBe(1);
        expect(r.stderr).toMatch(rule);
        expect(r.stderr).toContain('Nothing was changed');
        clean(r);
        const text = body.toString('latin1').trim();
        expect(text === '' || !r.stderr.includes(text)).toBe(true);
        expect(readFileSync(w.stored, 'utf8')).toBe(`${KEY}\n`);
      },
    );

    it('a refusal never echoes a bad key that is long and readable', { timeout: T }, () => {
      const w = world();
      const r = w.set(w.put(`${KEY} `));
      expect(r.status).toBe(1);
      clean(r);
      expect(existsSync(w.stored)).toBe(false);
    });

    it('refuses a missing file and a folder', { timeout: T }, () => {
      const w = world();
      const none = w.set(join(w.s.w.root, 'no-such-key'));
      expect(none.status).toBe(1);
      expect(none.stderr).toMatch(/does not exist/);
      const dir = join(w.s.w.root, 'a-folder');
      mkdirSync(dir);
      const d = w.set(dir);
      expect(d.status).toBe(1);
      expect(d.stderr).toMatch(/not a plain file/);
      expect(existsSync(w.stored)).toBe(false);
    });

    it.skipIf(win)('refuses a link, a second hard link and a FIFO', { timeout: T }, () => {
      const w = world();
      const real = w.put(`${KEY}\n`, 'real-key');
      const link = join(w.s.w.root, 'sym-key');
      symlinkSync(real, link);
      let r = w.set(link);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/is a link/);
      linkSync(real, join(w.s.w.root, 'second-name'));
      r = w.set(real);
      expect(r.status).toBe(1);
      // PowerShell reports a hard link as a link (its LinkType), bash by the link count; both refuse.
      expect(r.stderr).toMatch(/not a plain file of yours with one link|is a link/);
      const fifo = join(w.s.w.root, 'fifo-key');
      expect(spawnSync('mkfifo', [fifo]).status).toBe(0);
      r = run(l, ['instinct-key', 'set', '--file', w.arg(fifo)], {
        env: w.s.env,
        timeoutMs: 30_000,
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/not a plain file/);
      expect(existsSync(w.stored)).toBe(false);
    });

    it.skipIf(win)('refuses a stored key that is a link when it is read', { timeout: T }, () => {
      const w = world();
      const real = w.put(`${KEY}\n`, 'real-key');
      symlinkSync(real, w.stored);
      const st = w.go('instinct-key', '--status');
      expect(st.status).toBe(1);
      expect(st.stdout.replace(/\r/g, '')).toBe('present yes\nvalid no\n');
      expect(st.stderr).toMatch(/is a link/);
      clean(st);
    });

    it('--status on a stored key that is invalid says so and exits 1', { timeout: T }, () => {
      const w = world();
      writeFileSync(w.stored, `${a(10)}\n`, { mode: 0o600 });
      const st = w.go('instinct-key', '--status');
      expect(st.status).toBe(1);
      expect(st.stdout.replace(/\r/g, '')).toBe('present yes\nvalid no\n');
      expect(st.stderr).toMatch(/too short/);
    });

    it('takes only its own shapes', { timeout: T }, () => {
      const w = world();
      const f = w.arg(w.put(KEY));
      for (const args of [
        [],
        ['set'],
        ['set', '--file'],
        ['set', '--file', ''],
        ['set', f],
        ['set', '--file', f, 'extra'],
        ['--status', 'extra'],
        ['status'],
        ['SET', '--file', f],
        ['set', '--files', f],
      ]) {
        const r = w.go('instinct-key', ...args);
        expect(r.status, args.join(' ')).toBe(2);
        clean(r);
      }
      expect(existsSync(w.stored)).toBe(false);
    });

    it('keeps the old key and reports failure when the write fails', { timeout: T }, () => {
      const w = world();
      writeFileSync(w.stored, `${a(40, 'o')}\n`, { mode: 0o600 });
      const input = w.put(`${KEY}\n`);
      const env = { ...w.s.env, TEST_FILE: l.name === 'bash' ? bashPath(input) : input };
      const r = runLib(
        l,
        {
          // The write step fails after part of the file is written (bash), or the finish step throws (pwsh).
          bash: `${bashLibs}ik_emit() { printf 'partial'; return 1; }; verb_instinct_key set --file "$TEST_FILE"`,
          pwsh: `${pwshLibs}function Set-PlayerOwnerOnly { throw 'denied' }; Verb-instinct_key set --file $env:TEST_FILE`,
        },
        { env },
      );
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toMatch(/ik_failed|could not be written/);
      expect(r.stderr).not.toContain('was stored');
      clean(r);
      expect(readFileSync(w.stored, 'utf8')).toBe(`${a(40, 'o')}\n`);
      expect(readdirSync(w.s.w.state).filter((n) => n.startsWith('instinct-key'))).toEqual([
        'instinct-key',
      ]);
    });
  });

  describe(`instinct key delivery at start (${l.name})`, () => {
    function world(extraEnv: Record<string, string> = {}) {
      const s = setup(l);
      const stored = join(s.w.state, 'instinct-key');
      const env = { ...s.env, ...extraEnv };
      const go = (...args: string[]) => run(l, args, { env });
      const volDir = () => join(vol(s.w, `geldar-sup-${ID}`), 'instinct');
      const helperRuns = () =>
        s.w.calls().filter((c) => c[0] === 'run' && c.includes(`geldar-sheet-${ID}`));
      const upCalls = () => s.w.calls().filter((c) => c[0] === 'compose' && c.includes('up'));
      return { s, stored, go, volDir, helperRuns, upCalls, env };
    }
    const flagValues = (c: string[], flag: string) =>
      c.flatMap((x, i) => (c[i - 1] === flag ? [x] : []));
    const NOTICE = /no instinct key is stored/;

    it('a key and no sheet: the delivery container still runs, with the key only, and installs it', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      const r = w.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      const runs = w.helperRuns();
      expect(runs).toHaveLength(1);
      const [helper] = runs;
      expect(flagValues(helper ?? [], '--network')).toEqual(['none']);
      const mounts = flagValues(helper ?? [], '-v');
      expect(mounts).toHaveLength(2);
      expect(mounts[0]).toMatch(/:\/in:ro$/);
      expect(mounts[1]).toBe(`geldar-sup-${ID}:/vol:rw`);
      expect(mounts.join(' ')).not.toMatch(/geldar-ws-|:\/player(:|$)/);
      // Only the key was staged and installed: no sheet, no roster; the key is never in an argument.
      expect(readFileSync(join(w.volDir(), 'key'), 'utf8')).toBe(`${KEY}\n`);
      expect(existsSync(join(w.volDir(), 'sheet.json'))).toBe(false);
      expect(existsSync(join(w.volDir(), 'roster.json'))).toBe(false);
      expect(readdirSync(w.volDir()).sort()).toEqual(['key']);
      expect(existsSync(join(w.s.p.stateDir, 'deliver'))).toBe(false);
      for (const c of w.s.w.calls()) expect(c.join(' ')).not.toContain(KEY);
      for (const e of composeEnvs(w.s.w)) expect(Object.values(e).join('\n')).not.toContain(KEY);
      expect(r.stderr).not.toMatch(NOTICE);
      clean(r);
      const calls = w.s.w.calls();
      expect(calls.indexOf(helper ?? [])).toBeLessThan(
        calls.findIndex((c) => c[0] === 'compose' && c.includes('up')),
      );
    });

    function clean(r: { stdout: string; stderr: string }) {
      expect(r.stdout).not.toContain(KEY);
      expect(r.stderr).not.toContain(KEY);
    }

    it.skipIf(win)('the installed key is mode 0600', { timeout: T }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      expect(w.go('start', ID).status).toBe(0);
      expect(statSync(join(w.volDir(), 'key')).mode & 0o777).toBe(0o600);
    });

    it('restart delivers the key again, and a newer key replaces the old one', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      expect(w.go('start', ID).status).toBe(0);
      const newer = `${a(40, 'n')}\n`;
      writeFileSync(w.stored, newer, { mode: 0o600 });
      const r = w.go('restart', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(w.helperRuns()).toHaveLength(2);
      expect(readFileSync(join(w.volDir(), 'key'), 'utf8')).toBe(newer);
    });

    it('no key on the host: nothing runs and a key already in the volume is kept', {
      timeout: T,
    }, () => {
      const w = world();
      mkdirSync(w.volDir(), { recursive: true });
      writeFileSync(join(w.volDir(), 'key'), `${KEY}\n`);
      const r = w.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(w.helperRuns()).toEqual([]);
      expect(readFileSync(join(w.volDir(), 'key'), 'utf8')).toBe(`${KEY}\n`);
    });

    it('a stored key that is not valid stops the start before any helper or compose', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${a(10)}\n`, { mode: 0o600 });
      for (const verb of ['start', 'restart']) {
        const r = w.go(verb, ID);
        expect(r.status).toBe(1);
        expect(r.stderr).toMatch(/stored instinct key was refused \(it is too short/);
        expect(r.stderr).toContain('geldar-play instinct-key set --file');
      }
      expect(w.helperRuns()).toEqual([]);
      expect(w.upCalls()).toEqual([]);
    });

    it('prints a notice, and carries on, when the step is on from the shell and no key is stored', {
      timeout: T,
    }, () => {
      const w = world({ GELDAR_INSTINCT: 'on' });
      for (const verb of ['start', 'restart']) {
        const r = w.go(verb, ID);
        expect(r.status, r.stderr).toBe(0);
        expect(r.stderr).toMatch(NOTICE);
        expect(r.stderr).toContain(ID);
      }
      expect(w.upCalls()).toHaveLength(2);
    });

    it('prints the notice when the step is on from the host or the player settings file', {
      timeout: T,
    }, () => {
      const host = world();
      writeFileSync(join(host.s.w.state, 'settings.env'), 'GELDAR_INSTINCT=on\n', { mode: 0o600 });
      expect(host.go('start', ID).stderr).toMatch(NOTICE);
      const player = world();
      writeFileSync(join(player.s.p.stateDir, 'settings.env'), 'GELDAR_INSTINCT=on\n', {
        mode: 0o600,
      });
      expect(player.go('restart', ID).stderr).toMatch(NOTICE);
    });

    it('a settings file saying off wins over the shell saying on: no notice', {
      timeout: T,
    }, () => {
      const w = world({ GELDAR_INSTINCT: 'on' });
      writeFileSync(join(w.s.p.stateDir, 'settings.env'), 'GELDAR_INSTINCT=off\n', { mode: 0o600 });
      expect(w.go('start', ID).stderr).not.toMatch(NOTICE);
    });

    it('prints no notice when the step is off or unset, or when a key is stored', {
      timeout: T,
    }, () => {
      const off = world({ GELDAR_INSTINCT: 'off' });
      expect(off.go('start', ID).stderr).not.toMatch(NOTICE);
      const unset = world();
      expect(unset.go('start', ID).stderr).not.toMatch(NOTICE);
      const keyed = world({ GELDAR_INSTINCT: 'on' });
      writeFileSync(keyed.stored, `${KEY}\n`, { mode: 0o600 });
      const r = keyed.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stderr).not.toMatch(NOTICE);
    });

    it('the key verbs and start never leave the key in a docker argument or a compose environment', {
      timeout: T,
    }, () => {
      const w = world({ GELDAR_INSTINCT: 'on' });
      const f = join(w.s.w.root, 'key-in');
      writeFileSync(f, `${KEY}\n`, { mode: 0o600 });
      const set = w.go('instinct-key', 'set', '--file', l.name === 'bash' ? bashPath(f) : f);
      expect(set.status, set.stderr).toBe(0);
      const rs = [
        set,
        w.go('instinct-key', '--status'),
        w.go('start', ID),
        w.go('restart', ID),
        w.go('stop', ID),
      ];
      for (const r of rs) clean(r);
      for (const c of w.s.w.calls()) expect(c.join(' ')).not.toContain(KEY);
      for (const e of composeEnvs(w.s.w)) {
        expect(Object.keys(e).filter((k) => /INSTINCT.*KEY|KEY.*INSTINCT/.test(k))).toEqual([]);
        expect(Object.values(e).join('\n')).not.toContain(KEY);
      }
    });
  });
}

// The script the delivery container runs, taken from the launcher text and run here in a shell against staged
// folders: its own check refuses what the host check would, so a swapped file cannot slip a bad key in.
describe('the delivery script checks the key itself', () => {
  const read = (name: string) => readFileSync(join(repoRoot, 'launcher', 'lib', name), 'utf8');
  const script = (text: string) => /SHEET_DELIVER\s*=\s*'([^']*)'/.exec(text)?.[1] ?? '';

  it('is the same text in both launchers and holds no double quote', () => {
    const sh = script(read('sheet.sh'));
    expect(sh).not.toBe('');
    expect(script(read('sheet.ps1'))).toBe(sh);
    expect(sh).not.toContain('"');
    // No single quote (it sits inside one) and no backslash: the helper's argument passes through shells and shims.
    expect(sh.includes("'") || sh.includes(String.fromCharCode(92))).toBe(false);
    expect(sh).toContain('/vol/instinct/key');
  });

  const sh = bashExe ? it : it.skip;
  /** Runs the script with /in and /vol mapped to folders; chown is a no-op stand-in. */
  function deliver(body: Buffer | null, link = false) {
    const root = join(
      repoRoot,
      'node_modules',
      '.cache',
      `ik-${process.pid}-${Math.random().toString(36).slice(2)}`,
    );
    const inDir = join(root, 'in');
    const volDir = join(root, 'vol');
    const bin = join(root, 'bin');
    for (const d of [inDir, volDir, bin]) mkdirSync(d, { recursive: true });
    writeFileSync(join(bin, 'chown'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    if (body !== null) {
      if (link) {
        writeFileSync(join(root, 'real'), body);
        symlinkSync(join(root, 'real'), join(inDir, 'key'));
      } else {
        writeFileSync(join(inDir, 'key'), body);
      }
    }
    const text = script(read('sheet.sh'))
      .replaceAll('/in/', `${bashPath(inDir)}/`)
      .replaceAll('/vol/', `${bashPath(volDir)}/`)
      .replaceAll('/vol ', `${bashPath(volDir)} `);
    // The script goes in as a file: a command-line argument would pass through Windows quoting.
    writeFileSync(join(root, 'deliver.sh'), text);
    const r = spawnSync(bashExe as string, [bashPath(join(root, 'deliver.sh'))], {
      env: { ...process.env, PATH: `${bashPath(bin)}:${process.env.PATH ?? ''}` },
      encoding: 'utf8',
    });
    return {
      status: r.status,
      keyFile: join(volDir, 'instinct', 'key'),
      out: `${r.stdout}${r.stderr}`,
    };
  }

  sh('installs a good key, with or without the trailing newline', () => {
    for (const body of [`${KEY}\n`, KEY, a(32), a(256), `${a(255)}\n`]) {
      const r = deliver(Buffer.from(body));
      expect(r.status, `${body.length} ${r.out}`).toBe(0);
      expect(readFileSync(r.keyFile, 'utf8')).toBe(body);
    }
  });

  sh.each(BAD)('refuses %s with exit 5 and installs nothing', (_, body) => {
    const r = deliver(body);
    expect(r.status).toBe(5);
    expect(existsSync(r.keyFile)).toBe(false);
    expect(r.out).not.toContain(KEY);
  });

  it.skipIf(win)('refuses a link with exit 5', () => {
    const r = deliver(Buffer.from(`${KEY}\n`), true);
    expect(r.status).toBe(5);
    expect(existsSync(r.keyFile)).toBe(false);
  });

  sh('with no staged key it installs none', () => {
    const r = deliver(null);
    expect(r.status).toBe(0);
    expect(existsSync(r.keyFile)).toBe(false);
  });
});
