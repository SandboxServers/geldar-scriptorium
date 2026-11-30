// Shared by the real-Docker delivery tests: a production-shaped supervisor volume, the launcher's own delivery, and
// reliable cleanup of every docker object (names are tracked before they are created).
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect } from 'vitest';
import { bashPath, type Launcher, repoRoot, runBash, runLib } from '../../launcher/test/harness.ts';
import { dockerReady, KIT_IMAGE, run } from './docker.ts';

export const READY = dockerReady();
export const stamp = `${process.pid}${Date.now().toString(36)}`;
let counter = 0;
export const volumes: string[] = [];
export const containers: string[] = [];
export const dirs: string[] = [];

export const KEY = 'DELIVER-KEY-SENTINEL-0123456789abcdef-xyz';
export const SHEET = JSON.stringify({
  version: 1,
  attributes: { curiosity: 3, common_sense: 3, cleverness: 3, aggression: 3 },
  alignment: { law: 3, good: 3 },
  op_modes: { explorer: 3, farmer: 3, miner: 3, builder: 3, crafter: 3, warrior: 3, nitwit: 3 },
});
export const ROSTER = '{"players":[]}\n';

// ---- real Docker ----------------------------------------------------------------------------------------------------
/** The helper's own command with `--cap-add DAC_OVERRIDE` dropped: the control that shows the permission model is real. */
export const DROP_DAC = [
  '#!/bin/sh',
  'n=$#; i=0',
  'while [ $i -lt $n ]; do',
  '  a=$1; shift; i=$((i + 1))',
  '  if [ "$a" = --cap-add ] && [ "${1:-}" = DAC_OVERRIDE ]; then shift; i=$((i + 1)); continue; fi',
  '  set -- "$@" "$a"',
  'done',
  'exec docker "$@"',
].join('\n');

export interface World {
  id: string;
  state: string;
  volume: string;
  player: string;
}

/** A state folder, a player folder and a supervisor volume made exactly as the entrypoint makes it (1001:1002, 2750). */
export function world(tag: string): World {
  const id = `hd-${stamp}-${counter++}-${tag}`.slice(0, 38).toLowerCase();
  const state = mkdtempSync(join(tmpdir(), 'geldar-hd-'));
  dirs.push(state);
  chmodSync(state, 0o700);
  const player = join(state, id);
  mkdirSync(player, { recursive: true, mode: 0o700 });
  const volume = `geldar-sup-${id}`;
  volumes.push(volume);
  // The helper's container name (the launcher names it geldar-sheet-<id>); tracked before any docker call.
  containers.push(`geldar-sheet-${id}`);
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
export function listing(w: World): Record<string, string> {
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
  // A docker hiccup (a mount failure, a timeout reported as 124) must fail loudly, not read as an empty folder.
  expect(r.status, `docker run (listing): ${r.stderr}`).toBe(0);
  const out: Record<string, string> = {};
  for (const line of r.stdout.split('\n').filter(Boolean)) {
    const [name, mode, owner] = line.split(' ');
    out[name as string] = `${mode} ${owner}`;
  }
  return out;
}

export function volumeText(w: World, file: string): string {
  const r = run([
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
  ]);
  expect(r.status, `docker run (cat ${file}): ${r.stderr}`).toBe(0);
  return r.stdout;
}

/** Runs one delivery with the launcher's own code. `dockerExe` replaces docker (the control strips DAC_OVERRIDE). */
export function deliver(l: Launcher, w: World, dockerExe?: string) {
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

export const put = (w: World, rel: string, text: string) =>
  writeFileSync(join(rel === 'instinct-key' ? w.state : w.player, rel), text, { mode: 0o600 });

/** Removes every container and volume this file made (names are tracked before they are created); returns what stays. */
function removeAll(): string[] {
  const left: string[] = [];
  for (const c of containers) run(['rm', '-f', c]);
  for (const v of volumes) {
    let gone = false;
    for (let i = 0; i < 6 && !gone; i++) {
      // A volume held by a container that just exited can refuse for a moment.
      gone =
        run(['volume', 'rm', '-f', v]).status === 0 && run(['volume', 'inspect', v]).status !== 0;
      if (!gone) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }
    if (!gone) left.push(`volume ${v}`);
  }
  // Anything with this run's stamp that was missed (a name tracked too late, a container left by a killed helper).
  const vols = run(['volume', 'ls', '-q', '--filter', `name=hd-${stamp}`])
    .stdout.split(String.fromCharCode(10))
    .filter(Boolean);
  const cons = run(['ps', '-a', '--format', '{{.Names}}', '--filter', `name=hd-${stamp}`])
    .stdout.split(String.fromCharCode(10))
    .filter(Boolean);
  for (const c of cons) if (run(['rm', '-f', c]).status !== 0) left.push(`container ${c}`);
  for (const v of vols) if (run(['volume', 'rm', '-f', v]).status !== 0) left.push(`volume ${v}`);
  volumes.length = 0;
  containers.length = 0;
  return left;
}

afterEach(() => {
  const left = removeAll();
  if (left.length > 0) throw new Error(`docker objects left behind: ${left.join(', ')}`);
});

afterAll(() => {
  const left = removeAll();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  if (left.length > 0) throw new Error(`docker objects left behind: ${left.join(', ')}`);
});
