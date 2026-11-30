// The delivery script FREEZES /vol/instinct (root:root 0700) while root writes into it and gives it back to the
// supervisor (1001:1001 0700) on every exit, so uid 1001, who owns the folder, cannot swap a freshly made name for a
// link while root copies. Real Docker, a production-shaped volume. The bash launcher only: the script text is the same
// in both twins (a test in helper-deliver.test.ts compares them) and these tests need an async delivery.
//
// A test-only hook slows `cp` inside the helper (a shim first on PATH in a volume mounted read-only) so the window
// between the temp file's creation and its copy is seconds long, which makes the race deterministic instead of lucky.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { bashExe, bashPath, childEnv, launchers, repoRoot } from '../../launcher/test/harness.ts';
import { buildKit, KIT_IMAGE, run } from './docker.ts';
import {
  containers,
  KEY,
  listing,
  put,
  READY,
  SHEET,
  stamp,
  volumes,
  volumeText,
  type World,
  world,
} from './helper-deliver-support.ts';

const bash = launchers.find((l) => l.name === 'bash');
let n = 0;

/** A volume with a PATH shim: 'slow' sleeps 3 s before the real cp; 'swap' swaps the folder away right after the freeze. */
function hookVolume(kind: 'slow' | 'swap' = 'slow'): string {
  const name = `hd-${stamp}-hook-${n++}`;
  volumes.push(name);
  expect(run(['volume', 'create', name]).status).toBe(0);
  // The shim also records the folder's owner and mode at the moment of each copy (/vol/.cpstat, test-only).
  const slow =
    "printf '%s\n' '#!/bin/sh' 'stat -c \"%u:%g %a\" /vol/instinct >> /vol/.cpstat' 'sleep 3' 'exec /bin/cp \"$@\"' > /h/cp && chmod 755 /h/cp";
  const swap =
    "printf '%s\n' '#!/bin/sh' '/usr/bin/chown \"$@\"; rc=$?' 'if [ \"$1\" = 0:0 ]; then mv /vol/instinct /vol/instinct-moved && mkdir /vol/instinct; fi' 'exit $rc' > /h/chown && chmod 755 /h/chown";
  const made = run([
    'run',
    '--rm',
    '--user',
    '0:0',
    '-v',
    `${name}:/h`,
    '--entrypoint',
    'sh',
    KIT_IMAGE,
    '-c',
    kind === 'slow' ? slow : swap,
  ]);
  expect(made.status, made.stderr).toBe(0);
  return name;
}

/** A docker wrapper that mounts the hook volume and puts it first on the helper's PATH. */
function slowDocker(w: World, hook: string): string {
  const file = join(w.state, 'docker-slow');
  const path = '/hooks:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
  writeFileSync(
    file,
    [
      '#!/bin/sh',
      'sub=$1; shift',
      `if [ "$sub" = run ]; then exec docker run -v ${hook}:/hooks:ro -e PATH=${path} "$@"; fi`,
      'exec docker "$sub" "$@"',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  return bashPath(file);
}

interface Async {
  done: Promise<{ status: number; stderr: string }>;
}

/** The bash launcher's delivery, started and not waited for. */
function deliverAsync(w: World, dockerExe: string): Async {
  const dir = bashPath(join(repoRoot, 'launcher'));
  const script = `GP_DIR='${dir}'; export GP_DIR; for f in "$GP_DIR"/lib/*.sh; do . "$f"; done; PL_KIT_IMAGE='${KIT_IMAGE}'; pl_deliver_sheet '${w.id}'`;
  const child = spawn(bashExe as string, ['-c', script], {
    env: childEnv({
      GELDAR_STATE_DIR: bashPath(w.state),
      MSYS2_ARG_CONV_EXCL: '*',
      GELDAR_DOCKER: dockerExe,
    }),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c: Buffer) => {
    stderr += c.toString('utf8');
  });
  const done = new Promise<{ status: number; stderr: string }>((resolve) => {
    child.on('close', (code) => resolve({ status: code ?? 124, stderr }));
  });
  return { done };
}

/** Root-only 0700 (the folder keeps a setgid bit it was made with, so 2700 is the same state). */
const FROZEN = /^2?700 0:0$/;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls the folder's owner and mode until the delivery ends; returns every distinct value seen. */
async function watch(w: World, a: Async, stopOn?: RegExp): Promise<string[]> {
  const seen: string[] = [];
  let over = false;
  void a.done.then(() => {
    over = true;
  });
  while (!over) {
    const v = listing(w).instinct;
    if (v !== undefined && seen.at(-1) !== v) seen.push(v);
    if (stopOn !== undefined && v !== undefined && stopOn.test(v)) break;
    await sleep(400);
  }
  return seen;
}

describe.skipIf(!READY || !bash)(
  'real Docker: the delivery freezes the instinct folder while root writes',
  () => {
    beforeAll(() => {
      buildKit();
    });

    it('is root-only 0700 during the run and 1001:1001 0700 afterwards', {
      timeout: 300_000,
    }, async () => {
      const w = world('freeze');
      put(w, 'instinct-key', `${KEY}\n`);
      put(w, 'sheet.json', SHEET);
      const a = deliverAsync(w, slowDocker(w, hookVolume()));
      const seen = await watch(w, a);
      const r = await a.done;
      expect(r.status, r.stderr).toBe(0);
      expect(
        seen.some((v) => FROZEN.test(v)),
        `folder states seen: ${seen.join(' | ')}`,
      ).toBe(true);
      expect(listing(w).instinct).toBe('700 1001:1001');
    });

    it('the supervisor loses a race to swap a fresh temp name for a link to a root-owned file', {
      timeout: 600_000,
    }, async () => {
      for (let round = 0; round < 3; round++) {
        const w = world(`race${round}`);
        put(w, 'instinct-key', `${KEY}\n`);
        put(w, 'sheet.json', SHEET);
        put(w, 'roster.json', '{"players":[]}\n');
        // The victim: root-owned, 0400. The racer runs as uid 1001 (the owner of /vol/instinct).
        const prep = run([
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
          'mkdir -p /vol/instinct',
        ]);
        expect(prep.status, prep.stderr).toBe(0);
        const victim = run([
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
          'echo VICTIM > /vol/victim && chown 0:0 /vol/victim && chmod 0400 /vol/victim',
        ]);
        expect(victim.status, victim.stderr).toBe(0);
        const racer = `hd-${stamp}-racer-${n++}`;
        containers.push(racer);
        const loop =
          'end=$(( $(date +%s) + 60 )); while [ $(date +%s) -lt $end ]; do for f in /vol/instinct/.new.*; do ' +
          '[ -f "$f" ] && [ ! -L "$f" ] && mv "$f" "${f}x" 2>/dev/null && ln -s /vol/victim "$f" 2>/dev/null; done; done';
        const started = run([
          'run',
          '-d',
          '--name',
          racer,
          '--user',
          '1001:1001',
          '-v',
          `${w.volume}:/vol`,
          '--entrypoint',
          'sh',
          KIT_IMAGE,
          '-c',
          loop,
        ]);
        expect(started.status, started.stderr).toBe(0);
        const a = deliverAsync(w, slowDocker(w, hookVolume()));
        const r = await a.done;
        run(['rm', '-f', racer]);
        const check = run([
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
          'cat /v/victim; stat -c "%a %u:%g" /v/victim',
        ]);
        expect(check.status, check.stderr).toBe(0);
        expect(
          check.stdout.trim(),
          `round ${round}: the victim was changed (delivery rc ${r.status}): ${r.stderr}`,
        ).toBe('VICTIM\n400 0:0');
        expect(r.status, r.stderr).toBe(0);
        expect(volumeText(w, 'key')).toBe(`${KEY}\n`);
      }
    });

    it('a helper killed during the run leaves the folder frozen; the next delivery gives it back', {
      timeout: 300_000,
    }, async () => {
      const w = world('killed');
      put(w, 'instinct-key', `${KEY}\n`);
      put(w, 'sheet.json', SHEET);
      const a = deliverAsync(w, slowDocker(w, hookVolume()));
      await watch(w, a, FROZEN);
      // SIGKILL: no trap can run.
      expect(run(['kill', `geldar-sheet-${w.id}`]).status).toBe(0);
      const dead = await a.done;
      expect(dead.status).not.toBe(0);
      expect(listing(w).instinct).toMatch(FROZEN);
      // The next run, with no hook, restores it and installs the files.
      const again = deliverAsync(w, 'docker');
      const r = await again.done;
      expect(r.status, r.stderr).toBe(0);
      expect(listing(w).instinct).toBe('700 1001:1001');
      expect(volumeText(w, 'key')).toBe(`${KEY}\n`);
    });

    it('TERM during the copy: the helper exits non-zero, leaves no .new.* and gives the folder back', {
      timeout: 300_000,
    }, async () => {
      const w = world('term');
      put(
        w,
        'instinct-key',
        `${KEY}
`,
      );
      put(w, 'sheet.json', SHEET);
      const a = deliverAsync(w, slowDocker(w, hookVolume()));
      await watch(w, a, FROZEN);
      // Let the first copy start (the shim sleeps 3 s), then ask the helper to stop.
      await sleep(1000);
      expect(run(['kill', '--signal', 'TERM', `geldar-sheet-${w.id}`]).status).toBe(0);
      const r = await a.done;
      expect(r.status, r.stderr).not.toBe(0);
      expect(r.stderr).toMatch(/could not be put in place|Nothing was started/);
      expect(listing(w).instinct).toBe('700 1001:1001');
      expect(Object.keys(listing(w)).filter((k) => k.includes('.new.'))).toEqual([]);
    });

    it('the folder is checked again after the freeze: a swap right after it is refused with exit 7', {
      timeout: 300_000,
    }, async () => {
      const w = world('swap');
      put(
        w,
        'instinct-key',
        `${KEY}
`,
      );
      put(w, 'sheet.json', SHEET);
      const a = deliverAsync(w, slowDocker(w, hookVolume('swap')));
      const r = await a.done;
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(
        /instinct folder .* is a link, is not a folder, or was swapped while it was delivered to/,
      );
      // Nothing was written into the folder that was swapped away, nor into the one put in its place.
      const found = run([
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
        'find /v -name key -o -name sheet.json -o -name ".new.*"',
      ]);
      expect(found.status, found.stderr).toBe(0);
      expect(found.stdout.trim(), 'files written after the swap').toBe('');
    });

    it('a leftover root-only folder stays frozen through the next run and is restored when it ends', {
      timeout: 300_000,
    }, async () => {
      // The old script chowned the folder to 1001 as its first act, so it would never be seen root-only during the run.
      const w = world('leftover2');
      put(
        w,
        'instinct-key',
        `${KEY}
`,
      );
      const prep = run([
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
        'mkdir -p /vol/instinct && chown 0:0 /vol/instinct && chmod 0700 /vol/instinct',
      ]);
      expect(prep.status, prep.stderr).toBe(0);
      const a = deliverAsync(w, slowDocker(w, hookVolume()));
      const seen = await watch(w, a);
      const r = await a.done;
      expect(r.status, r.stderr).toBe(0);
      // At every copy the folder was root-only: the old script gave it to 1001 before doing anything else.
      const stat = run([
        'run',
        '--rm',
        '--user',
        '0:0',
        '-v',
        `${w.volume}:/v:ro`,
        '--entrypoint',
        'cat',
        KIT_IMAGE,
        '/v/.cpstat',
      ]);
      expect(stat.status, stat.stderr).toBe(0);
      const lines = stat.stdout.split(String.fromCharCode(10)).filter(Boolean);
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) expect(l).toMatch(/^0:0 2?700$/);
      expect(seen.length).toBeGreaterThan(0);
      expect(listing(w).instinct).toBe('700 1001:1001');
    });

    it('exit 7 on a plain file at /vol/instinct leaves it alone (the trap never ran)', {
      timeout: 300_000,
    }, () => {
      const w = world('exit7');
      put(
        w,
        'instinct-key',
        `${KEY}
`,
      );
      const text = readFileSync(join(repoRoot, 'launcher', 'lib', 'sheet.sh'), 'utf8');
      const script = /SHEET_DELIVER='(.*)'\s*$/m.exec(text)?.[1] ?? '';
      expect(script).not.toBe('');
      const prep = run([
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
        'echo plain > /vol/instinct && chown 0:0 /vol/instinct',
      ]);
      expect(prep.status, prep.stderr).toBe(0);
      const r = run([
        'run',
        '--rm',
        '--network',
        'none',
        '--user',
        '0:0',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges',
        '--cap-add',
        'CHOWN',
        '--cap-add',
        'FOWNER',
        '--cap-add',
        'DAC_OVERRIDE',
        '-v',
        `${w.volume}:/vol:rw`,
        KIT_IMAGE,
        'sh',
        '-c',
        script,
      ]);
      expect(r.status, r.stderr).toBe(7);
      const after = run([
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
        'cat /v/instinct; stat -c "%u:%g" /v/instinct',
      ]);
      expect(after.stdout.trim()).toBe(['plain', '0:0'].join(String.fromCharCode(10)));
    });

    it('every exit code after the folder is entered gives it back: 2 (sheet), 3 (roster), 5 (key), 6 (install)', {
      timeout: 300_000,
    }, () => {
      // The script is run directly with the helper's flags and a staged folder in a volume (the host check would stop a
      // bad key before the container, so exit 5 is only reachable this way).
      const text = readFileSync(join(repoRoot, 'launcher', 'lib', 'sheet.sh'), 'utf8');
      const script = /SHEET_DELIVER='(.*)'\s*$/m.exec(text)?.[1] ?? '';
      expect(script).not.toBe('');
      const cases: [string, string, number][] = [
        ['a refused sheet', 'printf "not json" > /in/sheet.json', 2],
        ['a refused roster', 'yes x | head -c 20000 > /in/roster.json', 3],
        ['a refused key', 'printf "short" > /in/key', 5],
        [
          'a folder at the key name',
          'printf "%s\\n" "KEYKEYKEYKEYKEYKEYKEYKEYKEYKEYKEYKEYKEY" > /in/key; mkdir -p /vol/instinct/key',
          6,
        ],
      ];
      for (const [label, stage, code] of cases) {
        const w = world('exit');
        const inVol = `hd-${stamp}-in-${n++}`;
        volumes.push(inVol);
        expect(run(['volume', 'create', inVol]).status).toBe(0);
        const staged = run([
          'run',
          '--rm',
          '--user',
          '0:0',
          '-v',
          `${inVol}:/in`,
          '-v',
          `${w.volume}:/vol`,
          '--entrypoint',
          'sh',
          KIT_IMAGE,
          '-c',
          stage,
        ]);
        expect(staged.status, `${label}: ${staged.stderr}`).toBe(0);
        const r = run([
          'run',
          '--rm',
          '--network',
          'none',
          '--user',
          '0:0',
          '--cap-drop',
          'ALL',
          '--security-opt',
          'no-new-privileges',
          '--cap-add',
          'CHOWN',
          '--cap-add',
          'FOWNER',
          '--cap-add',
          'DAC_OVERRIDE',
          '-v',
          `${inVol}:/in:ro`,
          '-v',
          `${w.volume}:/vol:rw`,
          KIT_IMAGE,
          'sh',
          '-c',
          script,
        ]);
        expect(r.status, `${label}: ${r.stderr}`).toBe(code);
        expect(listing(w).instinct, label).toBe('700 1001:1001');
      }
    });
  },
);
