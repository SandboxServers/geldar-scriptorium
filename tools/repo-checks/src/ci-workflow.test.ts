import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkWorkflow } from './workflows.ts';

const path = fileURLToPath(new URL('../../../.github/workflows/ci.yml', import.meta.url));
const text = readFileSync(path, 'utf8');

type Step = {
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
};
type Job = {
  if?: string;
  needs?: string | string[];
  steps?: Step[];
  strategy?: { matrix?: { include?: { file: string; launcher: string }[] } };
};
const jobs = (parse(text) as { jobs: Record<string, Job> }).jobs;

const needsOf = (job: string): string[] => {
  const needs = jobs[job]?.needs ?? [];
  return Array.isArray(needs) ? needs : [needs];
};

// Runs the gate's script under bash with each job's result as its env var.
const runGate = (results: Record<string, string>) => {
  const run = jobs.gate?.steps?.[0]?.run ?? '';
  const env: Record<string, string> = { PATH: process.env.PATH ?? '' };
  for (const [name, value] of Object.entries({
    changes: 'success',
    static: 'success',
    hostile: 'success',
    launcher: 'success',
    image: 'success',
    rest: 'success',
    e2e: 'success',
    markdown: 'success',
    ...results,
  })) {
    env[name.toUpperCase()] = value;
  }
  return spawnSync('bash', ['-c', run], { env, encoding: 'utf8' });
};

describe('ci.yml', () => {
  it('passes the workflow check with zero findings', () => {
    expect(checkWorkflow({ path: '.github/workflows/ci.yml', text })).toEqual([]);
  });

  it('runs the workflow check and actionlint after the repo checks', () => {
    const repo = text.indexOf('pnpm check:repo');
    const wf = text.indexOf('pnpm check:workflows');
    const lint = text.indexOf('"$dir/actionlint"');
    expect(repo).toBeGreaterThan(-1);
    expect(wf).toBeGreaterThan(repo);
    expect(lint).toBeGreaterThan(wf);
  });

  it('pins actionlint by version and sha256, and verifies the checksum', () => {
    expect(text).toContain('releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz');
    expect(text).toContain('8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8');
    expect(text).toContain('sha256sum -c');
  });

  it('scopes a pull request by the diff from the merge base, not the base tip', () => {
    // A branch cut before main moved on must not inherit the files main changed since.
    expect(text).toContain('git diff --name-only "$BASE...$HEAD"');
  });

  it('has no expression inside the actionlint run block', () => {
    const start = text.indexOf('actionlint (pinned');
    const end = text.indexOf('template checks');
    expect(text.slice(start, end)).not.toContain('${{');
  });

  it('gates on changes, static, the four vitest families, e2e and markdown', () => {
    expect(jobs.gate?.if).toBe('always()');
    for (const job of [
      'changes',
      'static',
      'hostile',
      'launcher',
      'image',
      'rest',
      'e2e',
      'markdown',
    ]) {
      expect(needsOf('gate')).toContain(job);
    }
  });

  it('skips the kit image build only in the jobs that run no image test', () => {
    // image needs it (tests/image, tests/hostile/corpus); e2e builds the stub image on it.
    const flag = (job: string) =>
      jobs[job]?.steps?.some((s) => s.env?.GELDAR_NO_KIT_BUILD === '1') ?? false;
    for (const job of ['hostile', 'launcher', 'rest']) expect(flag(job), job).toBe(true);
    for (const job of ['image', 'e2e']) expect(flag(job), job).toBe(false);
  });

  it('runs e2e per file and launcher, with malicious-world on bash only', () => {
    const rows = jobs.e2e?.strategy?.matrix?.include ?? [];
    expect(rows.map((r) => `${r.file} ${r.launcher}`).sort()).toEqual([
      'e2e.test.ts bash',
      'e2e.test.ts pwsh',
      'malicious-world.test.ts bash',
    ]);
    const env = jobs.e2e?.steps?.find((s) => s.env?.GELDAR_E2E)?.env;
    expect(env?.GELDAR_E2E_LAUNCHER).toBe('${{ matrix.launcher }}');
  });

  it('warms pwsh up and uploads the vitest timings in every vitest job', () => {
    for (const job of ['hostile', 'launcher', 'image', 'rest', 'e2e']) {
      const steps = jobs[job]?.steps ?? [];
      const warm = steps.findIndex((s) => s.run === 'pwsh -NoProfile -Command 1');
      const test = steps.findIndex((s) => s.run?.includes('pnpm vitest run'));
      const up = steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
      expect(warm, job).toBeGreaterThan(-1);
      expect(test, job).toBeGreaterThan(warm);
      expect(steps[test]?.run, job).toContain('--reporter=default --reporter=json');
      expect(up?.with?.['retention-days'], job).toBe(14);
      // Kept for failed jobs too: a failing run is where the timings are most wanted.
      // biome-ignore lint/suspicious/noTemplateCurlyInString: this is a workflow expression, not a template
      expect(up?.if, job).toBe('${{ !cancelled() }}');
    }
  });

  it('makes every vitest family, e2e and markdown wait for changes', () => {
    for (const job of ['hostile', 'launcher', 'image', 'rest', 'e2e', 'markdown']) {
      expect(needsOf(job)).toContain('changes');
    }
  });

  it.skipIf(process.platform === 'win32')(
    'gate passes when changes succeeded and every family was skipped',
    () => {
      const skipped = {
        hostile: 'skipped',
        launcher: 'skipped',
        image: 'skipped',
        rest: 'skipped',
      };
      const result = runGate({ ...skipped, e2e: 'skipped', markdown: 'skipped' });
      expect(result.status).toBe(0);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'gate fails when changes failed, even if the families were skipped',
    () => {
      const result = runGate({ changes: 'failure', hostile: 'skipped', rest: 'skipped' });
      expect(result.status).not.toBe(0);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'gate fails when one vitest family failed, even if the others were skipped',
    () => {
      const result = runGate({ image: 'failure', hostile: 'skipped', launcher: 'skipped' });
      expect(result.status).not.toBe(0);
    },
  );

  it.skipIf(process.platform === 'win32')('gate fails when static failed', () => {
    const result = runGate({ static: 'failure' });
    expect(result.status).not.toBe(0);
  });
});
