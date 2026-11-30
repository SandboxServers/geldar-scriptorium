import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bashPath, launchers, run } from './harness.ts';
import { a, KEY } from './instinct-key-support.ts';
import { composeEnvs, ID, setup, T, vol } from './player-support.ts';

// The instinct key delivery at start and restart: the helper's exit codes, the marker, the notice. Both launchers, the
// docker stand-in of the player verbs (no Docker; tests/image/helper-deliver*.test.ts run the real thing).

const win = process.platform === 'win32';

for (const l of launchers) {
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
    const NOTICE = /the host has no instinct key/;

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

    const marker = (w: ReturnType<typeof world>) => join(w.s.p.stateDir, 'instinct-key.delivered');

    it('a player that never had a key and has no sheet runs no delivery container', {
      timeout: T,
    }, () => {
      const w = world();
      const r = w.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(w.helperRuns()).toEqual([]);
      expect(existsSync(marker(w))).toBe(false);
    });

    it('a lost marker cannot keep a stale key alive while the step is on', { timeout: T }, () => {
      const w = world({ GELDAR_INSTINCT: 'on' });
      writeFileSync(
        w.stored,
        `${KEY}
`,
        { mode: 0o600 },
      );
      expect(w.go('start', ID).status).toBe(0);
      expect(readFileSync(join(w.volDir(), 'key'), 'utf8')).toBe(`${KEY}
`);
      // The state is restored from an older copy, or cleaned by hand: the marker is gone, then the host key.
      rmSync(marker(w));
      rmSync(w.stored);
      const r = w.go('restart', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(w.helperRuns()).toHaveLength(2);
      expect(existsSync(join(w.volDir(), 'key'))).toBe(false);
    });

    it('with the step off, no key, no sheet and no marker, no container runs even after a key was used', {
      timeout: T,
    }, () => {
      const w = world({ GELDAR_INSTINCT: 'off' });
      writeFileSync(
        w.stored,
        `${KEY}
`,
        { mode: 0o600 },
      );
      expect(w.go('start', ID).status).toBe(0);
      rmSync(marker(w));
      rmSync(w.stored);
      expect(w.go('restart', ID).status).toBe(0);
      // The copy is dormant while the step is off; no container ran for the second start.
      expect(w.helperRuns()).toHaveLength(1);
      expect(existsSync(join(w.volDir(), 'key'))).toBe(true);
      const idle = world({ GELDAR_INSTINCT: 'off' });
      expect(idle.go('start', ID).status).toBe(0);
      expect(idle.helperRuns()).toEqual([]);
    });

    it('the marker is written before the helper runs: a refused key keeps it', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(
        w.stored,
        `${KEY}
`,
        { mode: 0o600 },
      );
      const env = withBrokenTool(w, 'tr', 'exit 0');
      expect(run(l, ['start', ID], { env }).status).toBe(1);
      expect(existsSync(marker(w))).toBe(true);
    });

    it('the volume copy mirrors the host: gone from the host means deleted at the next start and restart', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      expect(w.go('start', ID).status).toBe(0);
      expect(readFileSync(join(w.volDir(), 'key'), 'utf8')).toBe(`${KEY}\n`);
      expect(existsSync(marker(w))).toBe(true);
      // The operator deletes the host key by hand; no sheet, no roster: the container must still run.
      rmSync(w.stored);
      const r = w.go('restart', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(w.helperRuns()).toHaveLength(2);
      expect(existsSync(join(w.volDir(), 'key'))).toBe(false);
      expect(existsSync(marker(w))).toBe(false);
      // Once deleted, a further start runs no container for this player.
      expect(w.go('start', ID).status).toBe(0);
      expect(w.helperRuns()).toHaveLength(2);
    });

    it('with a sheet and no host key the volume copy is deleted too, and the sheet is delivered', {
      timeout: T,
    }, () => {
      const w = world();
      mkdirSync(w.volDir(), { recursive: true });
      writeFileSync(join(w.volDir(), 'key'), `${KEY}\n`);
      writeFileSync(join(w.s.p.stateDir, 'roster.json'), '{"players":[]}\n', { mode: 0o600 });
      const r = w.go('start', ID);
      expect(r.status, r.stderr).toBe(0);
      expect(existsSync(join(w.volDir(), 'key'))).toBe(false);
      expect(existsSync(join(w.volDir(), 'roster.json'))).toBe(true);
    });

    it('instinct-key --remove deletes the host key, says when the copies go, and the next restart deletes the volume copy', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      expect(w.go('start', ID).status).toBe(0);
      const rm = w.go('instinct-key', '--remove');
      expect(rm.status, rm.stderr).toBe(0);
      expect(rm.stderr).toMatch(/next start or restart/);
      expect(rm.stderr).toMatch(/running supervisor keeps/);
      expect(existsSync(w.stored)).toBe(false);
      expect(readFileSync(join(w.volDir(), 'key'), 'utf8')).toBe(`${KEY}\n`);
      const st = w.go('instinct-key', '--status');
      expect(st.status).toBe(1);
      expect(st.stdout.replace(/\r/g, '')).toBe('present no\nvalid no\n');
      expect(w.go('restart', ID).status).toBe(0);
      expect(existsSync(join(w.volDir(), 'key'))).toBe(false);
      const again = w.go('instinct-key', '--remove');
      expect(again.status).toBe(0);
      expect(again.stderr).toMatch(/No instinct key is stored/);
      expect(w.go('instinct-key', '--remove', 'extra').status).toBe(2);
    });

    it('--remove also removes an invalid or linked stored key, and refuses a folder', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, 'short\n', { mode: 0o600 });
      expect(w.go('instinct-key', '--remove').status).toBe(0);
      expect(existsSync(w.stored)).toBe(false);
      mkdirSync(w.stored);
      const r = w.go('instinct-key', '--remove');
      expect(r.status).toBe(1);
      expect(existsSync(w.stored)).toBe(true);
    });

    // The helper's exit codes 5 and 6, reached with a stand-in tool that makes the script itself refuse or fail
    // (the host check agrees with the script, so a real bad key never gets that far).
    function withBrokenTool(w: ReturnType<typeof world>, tool: string, body: string) {
      const dir = join(w.s.w.root, `broken-${tool}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, tool), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      return { ...w.env, FAKE_CHOWN_BIN: `${bashPath(dir)}:${w.env.FAKE_CHOWN_BIN}` };
    }

    it('helper exit 5 (the container refuses the key): ik_deliver_bad, nothing started', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      // tr that prints nothing: the script counts no printable characters and refuses.
      const env = withBrokenTool(w, 'tr', 'exit 0');
      const r = run(l, ['start', ID], { env });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/refused by the delivery check/);
      expect(w.upCalls()).toEqual([]);
      expect(existsSync(join(w.volDir(), 'key'))).toBe(false);
      expect(existsSync(marker(w))).toBe(true);
      expect(existsSync(join(w.s.p.stateDir, 'deliver'))).toBe(false);
      clean(r);
    });

    it('helper exit 6 (the copy cannot be installed): ik_deliver_failed, nothing started', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      // Only the 0600 install step fails; the freeze and the restore (chmod 0700) go through the real chmod.
      const env = withBrokenTool(
        w,
        'chmod',
        'case "$*" in *0600*) exit 1 ;; esac; exec /usr/bin/chmod "$@"',
      );
      const r = run(l, ['restart', ID], { env });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/could not be delivered/);
      expect(w.upCalls()).toEqual([]);
      expect(existsSync(marker(w))).toBe(true);
      expect(existsSync(join(w.s.p.stateDir, 'deliver'))).toBe(false);
      clean(r);
    });

    // Exit 7: the supervisor volume's instinct folder is not a folder (here a plain file; the real-Docker test also
    // plants links). The helper writes nothing and the launcher says so by name, in both twins.
    it('helper exit 7 (the instinct folder is not a folder): deliver_unsafe, nothing started', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      mkdirSync(dirname(w.volDir()), { recursive: true });
      writeFileSync(w.volDir(), 'not a folder');
      for (const verb of ['start', 'restart']) {
        const r = w.go(verb, ID);
        expect(r.status, r.stderr).toBe(1);
        expect(r.stderr).toMatch(
          /instinct folder .* is a link, is not a folder, or was swapped while it was delivered to/,
        );
        clean(r);
      }
      expect(w.upCalls()).toEqual([]);
      expect(readFileSync(w.volDir(), 'utf8')).toBe('not a folder');
    });

    // A helper that outlives its 120 s bound is killed (SIGKILL, so no trap can give the instinct folder back). The
    // launcher says so by name: the folder may be root-only and a new start or restart repairs it.
    it('a helper timeout: deliver_timeout says the folder may be root-only and restart repairs it', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      const env = {
        ...withBrokenTool(w, 'cp', 'sleep 60'),
        GELDAR_INTERNAL: '1',
        GELDAR_HELPER_TIMEOUT_SEC: '2',
      };
      const r = run(l, ['restart', ID], { env });
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toMatch(/ran out of time and was killed/);
      expect(r.stderr).toMatch(/root-only: run start or restart again, which repairs it/);
      expect(r.stderr).toMatch(/chatgpt or local harness with the sanity setting/);
      expect(w.upCalls()).toEqual([]);
      clean(r);
    });

    it('helper exit 6 when the stale copy cannot be deleted keeps the marker', {
      timeout: T,
    }, () => {
      const w = world();
      writeFileSync(w.stored, `${KEY}\n`, { mode: 0o600 });
      expect(w.go('start', ID).status).toBe(0);
      rmSync(w.stored);
      const env = withBrokenTool(w, 'rm', 'exit 1');
      const r = run(l, ['restart', ID], { env });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/could not be delivered/);
      expect(existsSync(marker(w))).toBe(true);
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
