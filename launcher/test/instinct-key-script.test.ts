import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bashExe, bashPath, repoRoot } from './harness.ts';
import { a, BAD, KEY } from './instinct-key-support.ts';

const win = process.platform === 'win32';

// The script the delivery container runs, taken from the launcher text and run here in a shell against staged
// folders: its own check refuses what the host check would, so a swapped file cannot slip a bad key in.
describe('the delivery script checks the key itself', () => {
  const read = (name: string) => readFileSync(join(repoRoot, 'launcher', 'lib', name), 'utf8');
  // The whole assignment line: from the opening quote to the last quote on the line, so a stray quote inside shows.
  const script = (text: string) => /SHEET_DELIVER\s*=\s*'(.*)'\s*$/m.exec(text)?.[1] ?? '';

  it('is the same text in both launchers and holds no double quote', () => {
    const sh = script(read('sheet.sh'));
    expect(sh).not.toBe('');
    expect(script(read('sheet.ps1'))).toBe(sh);
    expect(sh).not.toContain('"');
    // No single quote (it sits inside one) and no backslash: the helper's argument passes through shells and shims.
    expect(sh.includes("'")).toBe(false);
    expect(sh.includes(String.fromCharCode(92))).toBe(false);
    expect(sh).toContain('D=/vol/instinct');
    expect(sh).toContain('mv -fT');
    expect(sh).toContain('trap unfreeze EXIT');
    expect(sh).toContain('mktemp');
  });

  // The container's sh is dash: the script runs under bash and, where it exists (Linux CI), under dash too.
  const dash = spawnSync('dash', ['-c', 'exit 0']).status === 0 ? 'dash' : null;
  const shells: [string, string][] = [];
  if (bashExe) shells.push(['bash', bashExe]);
  if (dash) shells.push(['dash', dash]);
  // Linux (and any CI run outside Windows) must have dash: a missing one fails here instead of dropping the cases.
  const mustHaveDash =
    process.platform === 'linux' || (!!process.env.CI && process.platform !== 'win32');
  it('has dash where the container shell is dash (Linux and CI)', () => {
    if (mustHaveDash && !dash)
      throw new Error('dash is required on Linux and in CI to test the delivery script');
    expect(true).toBe(true);
  });
  const roots: string[] = [];
  afterAll(() => {
    for (const r of roots) rmSync(r, { recursive: true, force: true });
  });
  /** Runs the script with /in and /vol mapped to folders; chown is a no-op stand-in. */
  function deliver(shell: string, body: Buffer | null, link = false, stale = false) {
    const root = join(
      repoRoot,
      'node_modules',
      '.cache',
      `ik-${process.pid}-${Math.random().toString(36).slice(2)}`,
    );
    roots.push(root);
    const inDir = join(root, 'in');
    const volDir = join(root, 'vol');
    const bin = join(root, 'bin');
    for (const d of [inDir, volDir, bin]) mkdirSync(d, { recursive: true });
    writeFileSync(join(bin, 'chown'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    if (stale) {
      mkdirSync(join(volDir, 'instinct'), { recursive: true });
      writeFileSync(join(volDir, 'instinct', 'key'), 'STALE');
    }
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
    const r = spawnSync(shell, [bashPath(join(root, 'deliver.sh'))], {
      env: { ...process.env, PATH: `${bashPath(bin)}:${process.env.PATH ?? ''}` },
      encoding: 'utf8',
    });
    return {
      status: r.status,
      keyFile: join(volDir, 'instinct', 'key'),
      out: `${r.stdout}${r.stderr}`,
    };
  }

  describe.each(shells)('under %s', (_, shell) => {
    it('installs a good key, with or without the trailing newline', () => {
      for (const body of [`${KEY}\n`, KEY, a(32), a(256), `${a(255)}\n`]) {
        const r = deliver(shell, Buffer.from(body));
        expect(r.status, `${body.length} ${r.out}`).toBe(0);
        expect(readFileSync(r.keyFile, 'utf8')).toBe(body);
      }
    });

    it.each(BAD)('refuses %s with exit 5 and installs nothing', (_, body) => {
      const r = deliver(shell, body);
      expect(r.status).toBe(5);
      expect(existsSync(r.keyFile)).toBe(false);
      expect(r.out).not.toContain(KEY);
    });

    it('a refused key leaves an older copy where it was (the host check stops the start first)', () => {
      const r = deliver(shell, Buffer.from(a(5)), false, true);
      expect(r.status).toBe(5);
      expect(readFileSync(r.keyFile, 'utf8')).toBe('STALE');
    });

    it.skipIf(win)('refuses a link with exit 5', () => {
      const r = deliver(shell, Buffer.from(`${KEY}\n`), true);
      expect(r.status).toBe(5);
      expect(existsSync(r.keyFile)).toBe(false);
    });

    it('with no staged key it installs none and deletes a stale copy', () => {
      expect(existsSync(deliver(shell, null).keyFile)).toBe(false);
      const r = deliver(shell, null, false, true);
      expect(r.status, r.out).toBe(0);
      expect(existsSync(r.keyFile)).toBe(false);
    });

    it('a newer key replaces an older copy', () => {
      const r = deliver(shell, Buffer.from(KEY), false, true);
      expect(r.status, r.out).toBe(0);
      expect(readFileSync(r.keyFile, 'utf8')).toBe(KEY);
    });
  });
});
