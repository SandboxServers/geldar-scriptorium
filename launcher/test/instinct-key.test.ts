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
import { bashPath, launchers, repoRoot, run, runLib } from './harness.ts';
import { a, BAD, KEY } from './instinct-key-support.ts';
import { ID, setup, T, vol } from './player-support.ts';

// The instinct key: `geldar-play instinct-key set --file <path>` and `--status`, how start and restart deliver it
// to the supervisor volume, and the notice when the step is on without one. Each test runs once per launcher with
// the docker stand-in of the player verbs (no Docker). The key text is a sentinel that no output may carry.

const win = process.platform === 'win32';
const bashLibs = `GP_DIR='${bashPath(join(repoRoot, 'launcher'))}'; for f in "$GP_DIR"/lib/*.sh; do . "$f"; done; `;
const pwshLibs =
  "foreach ($f in (Get-ChildItem (Join-Path $GP_DIR 'lib') -Filter '*.ps1' | Sort-Object Name)) { . $f.FullName }; ";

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
}
