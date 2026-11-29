// The instinct key: its file rules, the header and peek on every world call, the no_key pass, and the key never
// leaving the step (audit, result, state, stdout, stderr, the child's argv and environment).
import { spawn } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeWorld, startFakeWorld } from './fake-world.fixture.ts';
import { KEY_MAX_BYTES, readKeyFile, validKey } from './keyfile.ts';
import { runInstinct } from './run.ts';
import { connectWorld } from './world.ts';

const POSIX = process.platform !== 'win32';
const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
const SHEET = JSON.stringify({
  version: 1,
  attributes: { curiosity: 3, common_sense: 3, cleverness: 3, aggression: 3 },
  alignment: { law: 3, good: 3 },
  op_modes: { explorer: 3, farmer: 3, miner: 3, builder: 3, crafter: 3, warrior: 3, nitwit: 3 },
});
/** A valid key that no test text or fixture contains by accident. */
const SENTINEL = 'SENTINEL-instinct-key-7f3a9c2e41d8b6055a';
const FIRST_SIGHTING = JSON.stringify({
  snapshot: { surroundings: { agents: [{ name: 'Ann', distance: 3 }] } },
});
const QUIET = '{}';

let world: FakeWorld | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

/** An instinct folder with the sheet and, unless `key` is null, the key file with that text. */
function volume(key: string | null): { stateDir: string; root: string } {
  const root = mkdtempSync(join(tmpdir(), 'instinct-key-'));
  const stateDir = join(root, 'instinct');
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, 'sheet.json'), SHEET, { mode: 0o600 });
  if (key !== null) writeFileSync(join(stateDir, 'key'), key, { mode: 0o600 });
  return { stateDir, root };
}

function auditOf(root: string): string {
  return readFileSync(join(root, 'instinct.jsonl'), 'utf8');
}

describe('validKey and readKeyFile', () => {
  it('accepts printable ASCII of 32 or more characters, with one trailing LF stripped', () => {
    expect(validKey('a'.repeat(32))).toBe(true);
    expect(validKey('a'.repeat(31))).toBe(false);
    expect(validKey(`${'a'.repeat(20)}~!${'b'.repeat(20)}`)).toBe(true);
    const { stateDir } = volume(`${SENTINEL}\n`);
    expect(readKeyFile(stateDir, process.getuid?.())).toBe(SENTINEL);
    const bare = volume(SENTINEL);
    expect(readKeyFile(bare.stateDir, process.getuid?.())).toBe(SENTINEL);
  });

  it.each([
    ['too short', 'a'.repeat(31)],
    ['leading space', ` ${'a'.repeat(40)}`],
    ['trailing space', `${'a'.repeat(40)} `],
    ['inner space', `${'a'.repeat(20)} ${'a'.repeat(20)}`],
    ['non-ASCII', `${'a'.repeat(40)}é`],
    ['a tab', `${'a'.repeat(20)}\t${'a'.repeat(20)}`],
    ['CRLF', `${'a'.repeat(40)}\r\n`],
    ['two trailing LFs', `${'a'.repeat(40)}\n\n`],
    ['a NUL', `${'a'.repeat(20)}\0${'a'.repeat(20)}`],
    ['empty', ''],
  ])('refuses a key that is %s', (_, text) => {
    const { stateDir } = volume(text);
    expect(readKeyFile(stateDir, process.getuid?.())).toBeNull();
  });

  it('refuses a file over the size limit and a missing file', () => {
    const big = volume('a'.repeat(KEY_MAX_BYTES + 1));
    expect(readKeyFile(big.stateDir, process.getuid?.())).toBeNull();
    const none = volume(null);
    expect(readKeyFile(none.stateDir, process.getuid?.())).toBeNull();
  });

  it('refuses a directory named key', () => {
    const { stateDir } = volume(null);
    mkdirSync(join(stateDir, 'key'));
    expect(readKeyFile(stateDir, process.getuid?.())).toBeNull();
  });

  it.skipIf(!POSIX)('refuses a link', () => {
    const { stateDir } = volume(null);
    const target = join(stateDir, 'real-key');
    writeFileSync(target, SENTINEL, { mode: 0o600 });
    symlinkSync(target, join(stateDir, 'key'));
    expect(readKeyFile(stateDir, process.getuid?.())).toBeNull();
  });

  it.skipIf(!POSIX)('refuses a wrong owner and a group-readable file', () => {
    const { stateDir } = volume(SENTINEL);
    const uid = process.getuid?.() as number;
    expect(readKeyFile(stateDir, uid + 1)).toBeNull();
    chmodSync(join(stateDir, 'key'), 0o640);
    expect(readKeyFile(stateDir, uid)).toBeNull();
  });
});

describe('the step against a world that models peek', () => {
  it('sends the key header and peek on every wait, across runs, and never advances the world', async () => {
    world = await startFakeWorld({ wait: [QUIET] }, { key: SENTINEL });
    const { stateDir } = volume(SENTINEL);
    const env = { GELDAR_INSTINCT_STATE: stateDir, GELDAR_MCP_URL: world.url };
    for (let n = 1; n <= 3; n++) await runInstinct(env, n);
    const waits = world.calls.filter((c) => c.name === 'wait');
    expect(waits.length).toBeGreaterThanOrEqual(3);
    for (const c of world.calls) {
      expect(c.headers['x-geldar-instinct-key']).toBe(SENTINEL);
      if (c.name === 'wait') expect(c.args.peek).toBe(true);
    }
    // Every HTTP request of every run carried the header, not only the tool calls.
    expect(world.requests.length).toBeGreaterThan(0);
    for (const r of world.requests) expect(r.headers['x-geldar-instinct-key']).toBe(SENTINEL);
    expect(world.advanced).toBe(0);
  });

  it('the bad-cursor retry wait also carries the header and peek', async () => {
    world = await startFakeWorld({ wait: ['ERROR:bad_cursor: nope', QUIET] }, { key: SENTINEL });
    const { stateDir } = volume(SENTINEL);
    const state = {
      v: 1,
      waking: 1,
      picks_in_a_row: 0,
      attempts: {},
      tried: {},
      seen: [],
      last_intent: null,
      submitted: null,
      habits: {},
      pending_acts: [],
      cursor: 'c_5',
    };
    writeFileSync(join(stateDir, 'state.json'), JSON.stringify(state));
    await runInstinct({ GELDAR_INSTINCT_STATE: stateDir, GELDAR_MCP_URL: world.url }, 2);
    const waits = world.calls.filter((c) => c.name === 'wait');
    expect(waits.map((c) => c.args)).toEqual([
      { max_seconds: 5, cursor: 'c_5', peek: true },
      { max_seconds: 5, peek: true },
    ]);
    for (const c of waits) expect(c.headers['x-geldar-instinct-key']).toBe(SENTINEL);
    expect(world.advanced).toBe(0);
  });

  it('the fake world really counts a wait without the key or without peek as advancing', async () => {
    world = await startFakeWorld({ wait: [QUIET] }, { key: SENTINEL });
    const url = { GELDAR_MCP_URL: world.url };
    const keyed = await connectWorld(url, SENTINEL);
    await keyed.call('wait', { max_seconds: 5 });
    await keyed.close();
    expect(world.advanced).toBe(1);
    const other = await connectWorld(url, 'z'.repeat(40));
    await other.call('wait', { max_seconds: 5, peek: true });
    await other.close();
    expect(world.advanced).toBe(2);
  });

  it('an act goes over the keyed connection too', async () => {
    world = await startFakeWorld(
      { wait: [QUIET], act: [JSON.stringify({ accepted: [{ id: 'a' }], rejected: [] })] },
      { key: SENTINEL },
    );
    const { stateDir } = volume(SENTINEL);
    const actFx = () => ({
      kind: 'act' as const,
      fx: 'idle' as const,
      why: 'test',
      act: { tool: 'act' as const, arguments: { program: 'walk' } },
    });
    const result = await runInstinct(
      { GELDAR_INSTINCT_STATE: stateDir, GELDAR_MCP_URL: world.url },
      1,
      new Date(),
      connectWorld,
      [actFx],
    );
    expect(result.kind).toBe('settle');
    const act = world.calls.find((c) => c.name === 'act');
    expect(act?.headers['x-geldar-instinct-key']).toBe(SENTINEL);
  });
});

describe('no key: no world call at all', () => {
  const bad: Array<[string, string | null]> = [
    ['missing', null],
    ['too short', 'a'.repeat(31)],
    ['leading space', ` ${'a'.repeat(40)}`],
    ['trailing space', `${'a'.repeat(40)} `],
    ['non-ASCII', `${'a'.repeat(40)}é`],
  ];
  it.each(bad)(
    'a key that is %s gives pass no_key, one audit line, zero requests',
    async (_, text) => {
      world = await startFakeWorld({ wait: [FIRST_SIGHTING] }, { key: SENTINEL });
      const { stateDir, root } = volume(text);
      const result = await runInstinct(
        { GELDAR_INSTINCT_STATE: stateDir, GELDAR_MCP_URL: world.url },
        7,
      );
      expect(result).toEqual({ v: 1, kind: 'pass', reason: 'no_key', forced: false, rolls: [] });
      expect(world.requests).toEqual([]);
      expect(world.calls).toEqual([]);
      const lines = auditOf(root).trim().split('\n');
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0] as string)).toMatchObject({
        source: 'instinct',
        kind: 'pass',
        reason: 'no_key',
        run: 7,
        model_called: true,
      });
    },
  );

  it.skipIf(!POSIX)('a link gives no_key and no request', async () => {
    world = await startFakeWorld({ wait: [QUIET] }, { key: SENTINEL });
    const { stateDir } = volume(null);
    const target = join(stateDir, 'elsewhere');
    writeFileSync(target, SENTINEL, { mode: 0o600 });
    symlinkSync(target, join(stateDir, 'key'));
    const result = await runInstinct(
      { GELDAR_INSTINCT_STATE: stateDir, GELDAR_MCP_URL: world.url },
      1,
    );
    expect(result).toMatchObject({ reason: 'no_key' });
    expect(world.requests).toEqual([]);
  });

  it('the key is read from the file, never from the environment', async () => {
    world = await startFakeWorld({ wait: [QUIET] }, { key: SENTINEL });
    const { stateDir } = volume(null);
    const result = await runInstinct(
      {
        GELDAR_INSTINCT_STATE: stateDir,
        GELDAR_MCP_URL: world.url,
        GELDAR_INSTINCT_KEY: SENTINEL,
        GELDAR_MCP_INSTINCT_KEY: SENTINEL,
        INSTINCT_KEY: SENTINEL,
      },
      1,
    );
    expect(result).toMatchObject({ reason: 'no_key' });
    expect(world.requests).toEqual([]);
  });
});

/** The real child with only the step's variables; stdout and stderr are captured. */
function runChild(
  env: Record<string, string>,
): Promise<{ code: number | null; stdout: string; stderr: string; argv: string[] }> {
  const inherited: Record<string, string> = {};
  for (const name of ['PATH', 'SystemRoot']) {
    const value = process.env[name];
    if (value !== undefined) inherited[name] = value;
  }
  const argv = [CLI, 'run', '--run', '1'];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, argv, {
      env: { ...inherited, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => child.kill(), 25_000);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => {
      stdout += c.toString('utf8');
    });
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, argv });
    });
  });
}

describe('the key never leaves the step', () => {
  /** Every file under the volume root as text. */
  function everyFile(root: string): string {
    return (readdirSync(root, { recursive: true }) as string[])
      .map((rel) => join(root, rel))
      .map((p) => {
        try {
          return readFileSync(p, 'utf8');
        } catch {
          return '';
        }
      })
      .join('\n');
  }

  it.each([
    ['a forced wake', [FIRST_SIGHTING], true],
    ['a quiet wake', [QUIET], true],
    ['no world at the address', [QUIET], false],
  ])('%s: the sentinel is in no output, audit, state or stderr', async (_, wait, up) => {
    world = await startFakeWorld({ wait }, { key: SENTINEL });
    const { stateDir, root } = volume(SENTINEL);
    const out = await runChild({
      GELDAR_INSTINCT_STATE: stateDir,
      GELDAR_MCP_URL: up ? world.url : 'http://127.0.0.1:1/p/life1',
      GELDAR_MCP_TOKEN: 'test-token',
    });
    expect(out.code).toBe(0);
    expect(out.stdout).not.toContain(SENTINEL);
    expect(out.stderr).not.toContain(SENTINEL);
    expect(out.argv.join(' ')).not.toContain(SENTINEL);
    expect(auditOf(root)).not.toContain(SENTINEL);
    // The key file is the one file allowed to hold it; no other file under the volume does.
    rmSync(join(stateDir, 'key'));
    expect(everyFile(root)).not.toContain(SENTINEL);
  });

  it('a refused key (no_key) leaks nothing either, whatever is in the file', async () => {
    world = await startFakeWorld({ wait: [QUIET] }, { key: SENTINEL });
    const { stateDir, root } = volume(`${SENTINEL} `);
    const out = await runChild({
      GELDAR_INSTINCT_STATE: stateDir,
      GELDAR_MCP_URL: world.url,
    });
    expect(JSON.parse(out.stdout.trim())).toMatchObject({ reason: 'no_key' });
    expect(out.stdout).not.toContain(SENTINEL);
    expect(out.stderr).not.toContain(SENTINEL);
    expect(auditOf(root)).not.toContain(SENTINEL);
    expect(world.requests).toEqual([]);
  });
});
