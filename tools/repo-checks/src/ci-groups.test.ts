import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import config from '../../../vitest.config.ts';
import {
  assign,
  EXCLUDE_PARTS,
  FAMILIES,
  GROUPS,
  groupOf,
  INCLUDE_DIRS,
  isTestFile,
  listTestFiles,
} from './ci-groups.ts';
import { loadWeights, modelSeconds, resolveWeights } from './ci-weights.ts';

const ci = parse(
  readFileSync(
    fileURLToPath(new URL('../../../.github/workflows/ci.yml', import.meta.url)),
    'utf8',
  ),
);

describe('ci test groups', () => {
  it('mirror the include and exclude globs of vitest.config.ts', () => {
    const test = config.test ?? {};
    expect(test.include).toEqual([
      '**/src/**/*.test.ts',
      '**/test/**/*.test.ts',
      'tests/**/*.test.ts',
    ]);
    expect(INCLUDE_DIRS).toEqual(['/src/', '/test/', 'tests/']);
    expect(test.exclude).toEqual(['**/node_modules/**', '**/dist/**', '.claude/worktrees/**']);
    expect(EXCLUDE_PARTS).toHaveLength(3);
  });

  it('put every test file in exactly one group, none empty, so none can fall out of CI', () => {
    const files = listTestFiles();
    expect(files.length).toBeGreaterThan(50);
    const groups = assign(files);
    expect([...groups.values()].flat().sort()).toEqual(files);
    for (const [name, members] of groups) expect(members.length, name).toBeGreaterThan(0);
  });

  it('send a file nobody claims to rest, and e2e to its own group', () => {
    expect(groupOf('packages/brand-new/src/x.test.ts')).toBe('rest');
    expect(groupOf('tests/e2e/e2e.test.ts')).toBe('e2e');
    expect(isTestFile('.claude/worktrees/x/src/a.test.ts')).toBe(false);
  });

  it('send a new hostile or launcher file to that family catch-all shard', () => {
    expect(groupOf('launcher/test/hostile/brand-new.test.ts')).toBe('hostile-c');
    expect(groupOf('launcher/test/brand-new.test.ts')).toBe('launcher-c');
    expect(groupOf('launcher/test/hostile/h01-clean.test.ts')).toBe('hostile-c');
  });

  it('keep the timed heavy files in their balanced shards', () => {
    expect(groupOf('launcher/test/hostile/h11-gate.test.ts')).toBe('hostile-a');
    expect(groupOf('launcher/test/hostile/devworld.pwsh.test.ts')).toBe('hostile-b');
    expect(groupOf('launcher/test/upgrade.pwsh.test.ts')).toBe('launcher-a');
    expect(groupOf('launcher/test/finish.test.ts')).toBe('launcher-b');
    expect(groupOf('launcher/test/settings.test.ts')).toBe('launcher-c');
    expect(groupOf('launcher/test/core-timing.test.ts')).toBe('launcher-c');
  });

  describe('launcher shards', () => {
    const launcher = GROUPS.filter((g) => g.family === 'launcher').map((g) => g.name);
    const onDisk = listTestFiles().filter(
      (f) => f.startsWith('launcher/test/') && !f.startsWith('launcher/test/hostile/'),
    );
    const weights = loadWeights().files;

    it('own every launcher test file on disk exactly once', () => {
      const groups = assign(onDisk);
      const owned = launcher.flatMap((name) => groups.get(name) ?? []);
      expect(onDisk.length).toBeGreaterThan(30);
      expect(owned.sort()).toEqual(onDisk);
      expect(new Set(owned).size).toBe(owned.length);
    });

    it('claim only launcher files that exist, so a rename cannot leave a dead claim', () => {
      for (const name of launcher.filter((n) => n !== 'launcher-c')) {
        const claims = GROUPS.find((g) => g.name === name)?.claims ?? [];
        for (const claim of claims) expect(onDisk, `${name} claims ${claim}`).toContain(claim);
      }
    });

    // A new, renamed or deleted test file must not need a weights regeneration to merge: a file
    // with no weight gets the default weight and a stale weight is ignored; both only warn.
    const resolved = resolveWeights(onDisk, weights);
    if (resolved.unweighted.length > 0 || resolved.stale.length > 0) {
      console.warn(
        `ci-group-weights.json is out of date (unweighted files get the median weight): ${[
          ...resolved.unweighted.map((f) => `+${f}`),
          ...resolved.stale.map((f) => `-${f}`),
        ].join(', ')}. Regenerate it (docs/ci.md, "Shard weights").`,
      );
    }

    it('stay within 30% of each other by modelled time (else regenerate the weights and repack)', () => {
      const groups = assign(onDisk);
      const modelled = launcher.map((name) => ({
        name,
        seconds: modelSeconds(
          (groups.get(name) ?? []).map((f) => ({
            seconds: resolved.seconds[f] ?? 0,
            size: statSync(f).size,
          })),
        ),
      }));
      const max = Math.max(...modelled.map((m) => m.seconds));
      const min = Math.min(...modelled.map((m) => m.seconds));
      expect(
        max,
        `modelled launcher shard seconds drifted apart (${modelled.map((m) => `${m.name} ${m.seconds.toFixed(0)}`).join(', ')}): regenerate ci-group-weights.json from a recent run and repack the shards in ci-groups.ts (docs/ci.md, "Shard weights")`,
      ).toBeLessThanOrEqual(min * 1.3);
    });
  });

  it('give every group a family that ci.yml runs as a job', () => {
    for (const group of GROUPS) {
      expect(group.family === 'e2e' || FAMILIES.includes(group.family), group.name).toBe(true);
    }
  });

  it('runs each family as a ci.yml job with exactly its shards, gated by its scope flag', () => {
    for (const family of FAMILIES) {
      const job = ci.jobs[family];
      const shards = GROUPS.filter((g) => g.family === family).map((g) => g.name);
      expect([...job.strategy.matrix.group].sort(), family).toEqual([...shards].sort());
      expect(job.strategy['fail-fast'], family).toBe(false);
      expect(job.if, family).toBe(`needs.changes.outputs.${family} == 'true'`);
      expect(ci.jobs.changes.outputs, family).toHaveProperty(family);
    }
    expect(JSON.stringify(ci.jobs.e2e)).toContain('tests/e2e/$E2E_FILE');
  });

  it('gates on every job', () => {
    expect([...ci.jobs.gate.needs].sort()).toEqual(
      ['changes', 'e2e', 'hostile', 'image', 'launcher', 'markdown', 'rest', 'static'].sort(),
    );
  });
});
