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
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bashPath,
  type Launcher,
  launchers,
  repoRoot,
  runBash,
  runLib,
} from '../../launcher/test/harness.ts';
import { buildKit, dockerReady, KIT_IMAGE, run } from './docker.ts';

const READY = dockerReady();
const stamp = `${process.pid}${Date.now().toString(36)}`;
let counter = 0;
const volumes: string[] = [];
const dirs: string[] = [];

const KEY = 'DELIVER-KEY-SENTINEL-0123456789abcdef-xyz';
const SHEET = JSON.stringify({
  version: 1,
  attributes: { curiosity: 3, common_sense: 3, cleverness: 3, aggression: 3 },
  alignment: { law: 3, good: 3 },
  op_modes: { explorer: 3, farmer: 3, miner: 3, builder: 3, crafter: 3, warrior: 3, nitwit: 3 },
});
const ROSTER = '{"players":[]}\n';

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

// ---- real Docker ----------------------------------------------------------------------------------------------------
/** The helper's own command with `--cap-add DAC_OVERRIDE` dropped: the control that shows the permission model is real. */
const DROP_DAC = [
  '#!/bin/sh',
  'n=$#; i=0',
  'while [ $i -lt $n ]; do',
  '  a=$1; shift; i=$((i + 1))',
  '  if [ "$a" = --cap-add ] && [ "${1:-}" = DAC_OVERRIDE ]; then shift; i=$((i + 1)); continue; fi',
  '  set -- "$@" "$a"',
  'done',
  'exec docker "$@"',
].join('\n');

interface World {
  id: string;
  state: string;
  volume: string;
  player: string;
}

/** A state folder, a player folder and a supervisor volume made exactly as the entrypoint makes it (1001:1002, 2750). */
function world(tag: string): World {
  const id = `hd-${stamp}-${counter++}-${tag}`.slice(0, 38).toLowerCase();
  const state = mkdtempSync(join(tmpdir(), 'geldar-hd-'));
  dirs.push(state);
  chmodSync(state, 0o700);
  const player = join(state, id);
  mkdirSync(player, { recursive: true, mode: 0o700 });
  const volume = `geldar-sup-${id}`;
  volumes.push(volume);
  expect(run(['volume', 'create', volume]).status).toBe(0);
  const prep = run([
    'run',
    '--rm',
    '--user',
    '0:0',
    '-v',
    `${volume}:/state/supervisor`,
    '--entrypoint',
    'sh',
    KIT_IMAGE,
    '-c',
    'chown 1001:1002 /state/supervisor && chmod 2750 /state/supervisor && stat -c "%a %u:%g" /state/supervisor',
  ]);
  expect(prep.status, prep.stderr).toBe(0);
  expect(prep.stdout.trim()).toBe('2750 1001:1002');
  return { id, state, volume, player };
}

/** What the volume holds under /instinct: `name -> "mode uid:gid"`, hidden files included. */
function listing(w: World): Record<string, string> {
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
    'cd /v && [ -d instinct ] && stat -c "%n %a %u:%g" instinct instinct/.[!.]* instinct/* 2>/dev/null; true',
  ]);
  const out: Record<string, string> = {};
  for (const line of r.stdout.split('\n').filter(Boolean)) {
    const [name, mode, owner] = line.split(' ');
    out[name as string] = `${mode} ${owner}`;
  }
  return out;
}

function volumeText(w: World, file: string): string {
  return run([
    'run',
    '--rm',
    '--user',
    '0:0',
    '-v',
    `${w.volume}:/v:ro`,
    '--entrypoint',
    'cat',
    KIT_IMAGE,
    `/v/instinct/${file}`,
  ]).stdout;
}

/** Runs one delivery with the launcher's own code. `dockerExe` replaces docker (the control strips DAC_OVERRIDE). */
function deliver(l: Launcher, w: World, dockerExe?: string) {
  const env: Record<string, string> = {
    GELDAR_STATE_DIR: l.name === 'bash' ? bashPath(w.state) : w.state,
    MSYS2_ARG_CONV_EXCL: '*',
  };
  if (dockerExe) env.GELDAR_DOCKER = dockerExe;
  if (l.name === 'bash') {
    const dir = bashPath(join(repoRoot, 'launcher'));
    return runBash(
      `GP_DIR='${dir}'; export GP_DIR; for f in "$GP_DIR"/lib/*.sh; do . "$f"; done; PL_KIT_IMAGE='${KIT_IMAGE}'; pl_deliver_sheet '${w.id}'`,
      { env, timeoutMs: 240_000 },
    );
  }
  const libs =
    "foreach ($f in (Get-ChildItem (Join-Path $GP_DIR 'lib') -Filter '*.ps1' | Sort-Object Name)) { . $f.FullName }";
  return runLib(
    l,
    {
      bash: '',
      pwsh: `${libs}; Import-Messages; $script:PL_KIT_IMAGE = '${KIT_IMAGE}'; Send-PlayerSheet '${w.id}'`,
    },
    { env, timeoutMs: 240_000 },
  );
}

const put = (w: World, rel: string, text: string) =>
  writeFileSync(join(rel === 'instinct-key' ? w.state : w.player, rel), text, { mode: 0o600 });

afterAll(() => {
  for (const v of volumes) run(['volume', 'rm', '-f', v]);
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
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
      expect(listing(w)).toEqual({ instinct: '2700 1001:1001', 'instinct/key': '600 1001:1001' });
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
        instinct: '2700 1001:1001',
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
  },
);
