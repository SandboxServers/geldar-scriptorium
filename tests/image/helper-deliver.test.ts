// The sheet, roster and instinct-key delivery helper against REAL Docker and the built kit image, on a
// supervisor volume that looks like production's. The stubbed launcher tests run the delivery script in a plain
// shell as the current user, so they cannot see a permission failure; this file can.
//
// Production layout: image/geldar-player-entrypoint.sh (the `chown 1001:1002 /state/supervisor` and
// `chmod 2750 /state/supervisor` lines) gives every supervisor volume a root owned 1001:1002 with mode 2750. Root
// without DAC_OVERRIDE can neither create /vol/instinct there nor search the 0700 staged folder, so the helper
// needs CHOWN, FOWNER and DAC_OVERRIDE (and no other capability).
//
// The launcher's own code runs: the bash twin sources launcher/lib/*.sh and calls pl_deliver_sheet; the pwsh twin
// dot-sources launcher/lib/*.ps1 and calls Send-PlayerSheet. Both build the helper's docker flags themselves, so the
// test cannot drift from them. Docker missing is a skip locally and a failure in CI (dockerReady).
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { bashPath, launchers, repoRoot } from '../../launcher/test/harness.ts';
import { buildKit, KIT_IMAGE, run } from './docker.ts';
import {
  DROP_DAC,
  deliver,
  KEY,
  listing,
  put,
  READY,
  ROSTER,
  SHEET,
  volumeText,
  type World,
  world,
} from './helper-deliver-support.ts';

// ---- static parity: both twins ask for the same capabilities (no Docker needed) ------------------------------------
describe('the delivery helper asks for the same capabilities in both twins', () => {
  const caps = (file: string): string[] => {
    const text = readFileSync(join(repoRoot, 'launcher', 'lib', file), 'utf8');
    const line = text.split('\n').find((l) => l.includes('geldar-sup-') && l.includes('/in:ro'));
    expect(line, `${file}: the delivery helper line`).toBeDefined();
    return [...(line ?? '').matchAll(/--cap-add'?,?\s+'?([A-Z_]+)/g)].map((m) => m[1] as string);
  };

  it('are CHOWN, FOWNER and DAC_OVERRIDE, nothing else, in bash and pwsh', () => {
    const sh = caps('player.sh');
    const ps = caps('player.ps1');
    expect(sh).toEqual(['CHOWN', 'FOWNER', 'DAC_OVERRIDE']);
    expect(ps).toEqual(sh);
  });
});

describe.skipIf(!READY).each(launchers.map((l) => [l.name, l] as const))(
  'real Docker: the delivery helper on a production-shaped volume (%s)',
  (_, l) => {
    beforeAll(() => {
      buildKit();
    });
    const mode = (w: World, name: string) => listing(w)[`instinct/${name}`];

    it('delivers only a key: instinct/ and key are 1001:1001, the key is 0600, the marker is written', {
      timeout: 300_000,
    }, () => {
      const w = world('key');
      put(w, 'instinct-key', `${KEY}\n`);
      const r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(listing(w)).toEqual({ instinct: '700 1001:1001', 'instinct/key': '600 1001:1001' });
      expect(volumeText(w, 'key')).toBe(`${KEY}\n`);
      expect(existsSync(join(w.player, 'instinct-key.delivered'))).toBe(true);
      expect(r.stderr + r.stdout).not.toContain(KEY);
    });

    it('delivers only a sheet', { timeout: 300_000 }, () => {
      const w = world('sheet');
      put(w, 'sheet.json', SHEET);
      const r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(mode(w, 'sheet.json')).toBe('600 1001:1001');
      expect(mode(w, 'key')).toBeUndefined();
      expect(existsSync(join(w.player, 'instinct-key.delivered'))).toBe(false);
    });

    it('delivers only a roster', { timeout: 300_000 }, () => {
      const w = world('roster');
      put(w, 'roster.json', ROSTER);
      const r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(mode(w, 'roster.json')).toBe('600 1001:1001');
      expect(volumeText(w, 'roster.json')).toBe(ROSTER);
    });

    it('delivers key, sheet and roster together, then deletes the key when the host key is gone', {
      timeout: 300_000,
    }, () => {
      const w = world('all');
      put(w, 'instinct-key', `${KEY}\n`);
      put(w, 'sheet.json', SHEET);
      put(w, 'roster.json', ROSTER);
      let r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(listing(w)).toEqual({
        instinct: '700 1001:1001',
        'instinct/key': '600 1001:1001',
        'instinct/sheet.json': '600 1001:1001',
        'instinct/roster.json': '600 1001:1001',
      });
      // The host key goes: the next delivery deletes the volume copy and the marker, and leaves the rest.
      rmSync(join(w.state, 'instinct-key'));
      r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(mode(w, 'key')).toBeUndefined();
      expect(mode(w, 'sheet.json')).toBe('600 1001:1001');
      expect(mode(w, 'roster.json')).toBe('600 1001:1001');
      expect(existsSync(join(w.player, 'instinct-key.delivered'))).toBe(false);
    });

    it('the key removal works with no sheet and no roster (the marker alone starts the helper)', {
      timeout: 300_000,
    }, () => {
      const w = world('rm');
      put(w, 'instinct-key', `${KEY}\n`);
      expect(deliver(l, w).status).toBe(0);
      rmSync(join(w.state, 'instinct-key'));
      const r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(mode(w, 'key')).toBeUndefined();
      expect(existsSync(join(w.player, 'instinct-key.delivered'))).toBe(false);
    });

    it('a newer key replaces the older one', { timeout: 300_000 }, () => {
      const w = world('rotate');
      put(w, 'instinct-key', `${KEY}\n`);
      expect(deliver(l, w).status).toBe(0);
      const newer = `${'n'.repeat(40)}\n`;
      put(w, 'instinct-key', newer);
      expect(deliver(l, w).status).toBe(0);
      expect(volumeText(w, 'key')).toBe(newer);
      expect(mode(w, 'key')).toBe('600 1001:1001');
    });

    it('a refused sheet stops the delivery and leaves the older files in place', {
      timeout: 300_000,
    }, () => {
      const w = world('refuse');
      put(w, 'instinct-key', `${KEY}\n`);
      put(w, 'sheet.json', SHEET);
      expect(deliver(l, w).status).toBe(0);
      put(w, 'sheet.json', '{"version":1,"secret_field":9}');
      put(w, 'instinct-key', `${'z'.repeat(40)}\n`);
      const r = deliver(l, w);
      expect(r.status).toBe(1);
      // The sheet check runs first, so neither the new sheet nor the new key was installed.
      expect(volumeText(w, 'sheet.json')).toBe(SHEET);
      expect(volumeText(w, 'key')).toBe(`${KEY}\n`);
      // A refusal gives the folder back too: the trap runs on every exit.
      expect(listing(w).instinct).toBe('700 1001:1001');
    });

    it('a stored key that fails the check stops the start and leaves the older key in place', {
      timeout: 300_000,
    }, () => {
      const w = world('badkey');
      put(w, 'instinct-key', `${KEY}\n`);
      expect(deliver(l, w).status).toBe(0);
      put(w, 'instinct-key', 'BADKEYTEXT\n');
      const r = deliver(l, w);
      expect(r.status).toBe(1);
      expect(volumeText(w, 'key')).toBe(`${KEY}\n`);
      expect(r.stderr).not.toContain('BADKEYTEXT');
    });

    it.skipIf(l.name !== 'bash')(
      'CONTROL: without DAC_OVERRIDE the same delivery fails on this volume (the permission model is real)',
      { timeout: 300_000 },
      () => {
        const w = world('control');
        put(w, 'instinct-key', `${KEY}\n`);
        put(w, 'sheet.json', SHEET);
        const wrapper = join(w.state, 'docker-no-dac');
        writeFileSync(wrapper, `${DROP_DAC}\n`, { mode: 0o755 });
        const r = deliver(l, w, bashPath(wrapper));
        expect(r.status).toBe(1);
        expect(r.stderr).toMatch(/could not be delivered|was not stored|sheet|delivered/i);
        expect(listing(w)).toEqual({});
      },
    );

    // ---- the helper must never write through a name the supervisor (uid 1001) planted ---------------------------
    /** Runs a script in the volume as uid 1001, the owner of /vol/instinct: how a planted name would get there. */
    function plant(w: World, script: string) {
      const r = run([
        'run',
        '--rm',
        '--user',
        '1001:1001',
        '-v',
        `${w.volume}:/vol`,
        '--entrypoint',
        'sh',
        KIT_IMAGE,
        '-c',
        script,
      ]);
      expect(r.status, r.stderr).toBe(0);
    }
    /** The victim, and every file under the volume that holds the key text, as root. */
    function victim(w: World) {
      const r = run([
        'run',
        '--rm',
        '--user',
        '0:0',
        '-v',
        `${w.volume}:/v:ro`,
        '--entrypoint',
        'sh',
        KIT_IMAGE,
        '-c',
        'cat /v/victim; stat -c "links=%h" /v/victim; grep -rlF DELIVER-KEY-SENTINEL /v | sort; ls -A /v/other 2>/dev/null | sed s/^/other:/; true',
      ]);
      return r.stdout.split(String.fromCharCode(10)).filter(Boolean);
    }
    const BASE =
      'echo VICTIM > /vol/victim; chmod 600 /vol/victim; mkdir -p /vol/instinct /vol/other;';
    const PLANTS: [string, string, string[], boolean][] = [
      // name, plant script, files that may hold the key text afterwards, delivery must be refused
      [
        'a symlink .key.tmp to the victim',
        'ln -s /vol/victim /vol/instinct/.key.tmp',
        ['/v/instinct/key'],
        false,
      ],
      [
        'a hard link .key.tmp to the victim',
        'ln /vol/victim /vol/instinct/.key.tmp',
        ['/v/instinct/key'],
        false,
      ],
      ['a symlink at key', 'ln -s /vol/victim /vol/instinct/key', ['/v/instinct/key'], false],
      [
        'a symlink at sheet.json',
        'ln -s /vol/victim /vol/instinct/sheet.json',
        ['/v/instinct/key'],
        false,
      ],
      [
        'a symlink .sheet.tmp and .roster.tmp to the victim',
        'ln -s /vol/victim /vol/instinct/.sheet.tmp; ln -s /vol/victim /vol/instinct/.roster.tmp',
        ['/v/instinct/key'],
        false,
      ],
      [
        '/vol/instinct itself a symlink to another folder',
        'rm -rf /vol/instinct; ln -s /vol/other /vol/instinct',
        [],
        true,
      ],
    ];
    it.each(PLANTS)(
      'planted: %s leaves the victim untouched and the key only in instinct/key',
      { timeout: 300_000 },
      (_, script, holders, refused) => {
        const w = world('plant');
        put(
          w,
          'instinct-key',
          `${KEY}
`,
        );
        put(w, 'sheet.json', SHEET);
        put(w, 'roster.json', ROSTER);
        plant(w, `${BASE} ${script}`);
        const before = victim(w);
        const r = deliver(l, w);
        if (refused) expect(r.status).toBe(1);
        const after = victim(w);
        // The folder is given back to the supervisor after the run (it was frozen root-only while root wrote).
        if (!refused) expect(listing(w).instinct).toBe('700 1001:1001');
        // The victim: same text, and the link count it had (2 when a hard link was planted).
        expect(after[0]).toBe('VICTIM');
        // The link count may only go down (the helper removes a planted .key.tmp name); it never writes through it.
        expect(Number((after[1] ?? '').slice(6))).toBeLessThanOrEqual(
          Number((before[1] ?? '').slice(6)),
        );
        const keyHolders = after.filter((x) => x.startsWith('/v/'));
        for (const h of keyHolders) expect(holders, `key text in ${h}`).toContain(h);
        expect(after.filter((x) => x.startsWith('other:'))).toEqual([]);
        expect(r.stderr + r.stdout).not.toContain(KEY);
      },
    );

    it('a symlink planted at key is replaced, not followed, when the host key is removed', {
      timeout: 300_000,
    }, () => {
      const w = world('plantrm');
      put(
        w,
        'instinct-key',
        `${KEY}
`,
      );
      expect(deliver(l, w).status).toBe(0);
      plant(w, `${BASE} rm -f /vol/instinct/key; ln -s /vol/victim /vol/instinct/key`);
      rmSync(join(w.state, 'instinct-key'));
      const r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      const after = victim(w);
      expect(after[0]).toBe('VICTIM');
      expect(after[1]).toBe('links=1');
      expect(listing(w)['instinct/key']).toBeUndefined();
      // The folder was frozen and given back (the old script left it as it was planted).
      expect(listing(w).instinct).toBe('700 1001:1001');
    });

    it('a folder planted at key is refused, and the older files stay', { timeout: 300_000 }, () => {
      const w = world('plantdir');
      put(w, 'sheet.json', SHEET);
      put(
        w,
        'instinct-key',
        `${KEY}
`,
      );
      plant(w, `${BASE} mkdir /vol/instinct/key`);
      const r = deliver(l, w);
      expect(r.status).not.toBe(0);
      expect(listing(w)['instinct/key']).toMatch(/^\d+ 1001:[0-9]+$/);
      // A failed install still gives the folder back.
      expect(listing(w).instinct).toBe('700 1001:1001');
      expect(victim(w)[0]).toBe('VICTIM');
    });
    // ---- exit 7 (deliver_unsafe): the folder is a link or not a folder ------------------------------------------
    it.each([
      ['a symlink to another folder', 'rm -rf /vol/instinct; ln -s /vol/other /vol/instinct'],
      ['a plain file', 'rm -rf /vol/instinct; echo x > /vol/instinct'],
      ['a dangling symlink', 'rm -rf /vol/instinct; ln -s /vol/nowhere /vol/instinct'],
    ])(
      '/vol/instinct is %s: exit 7, the deliver_unsafe message, nothing written',
      { timeout: 300_000 },
      (_, script) => {
        const w = world('unsafe');
        put(w, 'instinct-key', `${KEY}\n`);
        put(w, 'sheet.json', SHEET);
        plant(w, `${BASE} ${script}`);
        const r = deliver(l, w);
        expect(r.status).toBe(1);
        expect(r.stderr).toMatch(
          /instinct folder .* is a link, is not a folder, or was swapped while it was delivered to/,
        );
        expect(r.stderr).not.toContain(KEY);
        expect(victim(w).filter((x) => x.startsWith('other:'))).toEqual([]);
        expect(victim(w)[0]).toBe('VICTIM');
      },
    );

    // ---- a link to a folder at the final name is replaced, never followed or refused -----------------------------
    it('a symlink to a folder at key is replaced by the new key, and the folder is untouched', {
      timeout: 300_000,
    }, () => {
      const w = world('linkdir');
      put(w, 'instinct-key', `${KEY}\n`);
      plant(w, `${BASE} ln -s /vol/other /vol/instinct/key`);
      const r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(listing(w)['instinct/key']).toBe('600 1001:1001');
      expect(volumeText(w, 'key')).toBe(`${KEY}\n`);
      expect(victim(w).filter((x) => x.startsWith('other:'))).toEqual([]);
    });

    // ---- leftovers of a killed run: .new.* names (a file and a link) are swept, never followed -------------------
    it('a .new.* file and a .new.* link left by a killed run are removed, the link target untouched', {
      timeout: 300_000,
    }, () => {
      const w = world('sweep');
      put(w, 'instinct-key', `${KEY}\n`);
      plant(
        w,
        `${BASE} echo OLDKEY > /vol/instinct/.new.AAAAAAAAAA; ln -s /vol/victim /vol/instinct/.new.BBBBBBBBBB`,
      );
      const r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(Object.keys(listing(w)).sort()).toEqual(['instinct', 'instinct/key']);
      expect(victim(w)[0]).toBe('VICTIM');
    });

    // ---- a folder left root-only by a SIGKILLed helper is given back by the next run -------------------------------
    it('a root-only folder left by a killed helper is restored by the next delivery', {
      timeout: 300_000,
    }, () => {
      const w = world('leftover');
      put(w, 'instinct-key', `${KEY}\n`);
      plant(w, `${BASE} touch /vol/instinct/sheet.json`);
      const left = run([
        'run',
        '--rm',
        '--user',
        '0:0',
        '-v',
        `${w.volume}:/vol`,
        '--entrypoint',
        'sh',
        KIT_IMAGE,
        '-c',
        'chown 0:0 /vol/instinct && chmod 0700 /vol/instinct',
      ]);
      expect(left.status, left.stderr).toBe(0);
      expect(listing(w).instinct).toMatch(/^2?700 0:0$/);
      const r = deliver(l, w);
      expect(r.status, r.stderr).toBe(0);
      expect(listing(w).instinct).toBe('700 1001:1001');
      expect(volumeText(w, 'key')).toBe(`${KEY}\n`);
    });

    // ---- the folder is given back after a refusal too -------------------------------------------------------------
    it('a refused sheet (exit 2) leaves the folder 1001:1001 0700', { timeout: 300_000 }, () => {
      const w = world('refuse2');
      put(w, 'sheet.json', '{"version":1,"secret_field":9}');
      plant(w, `${BASE} true`);
      const r = deliver(l, w);
      expect(r.status).toBe(1);
      expect(listing(w).instinct).toBe('700 1001:1001');
    });
  },
);
