import { describe, expect, it } from 'vitest';
import {
  defaultSeconds,
  fileSeconds,
  mergeSeconds,
  modelSeconds,
  resolveWeights,
} from './ci-weights.ts';

const report = (rows: [string, number, number][]) => ({
  testResults: rows.map(([name, startTime, endTime]) => ({ name, startTime, endTime })),
});

describe('ci shard weights', () => {
  const known = ['launcher/test/a.test.ts', 'launcher/test/b.test.ts'];

  it('reads wall seconds per file and maps runner paths to repo paths', () => {
    const got = fileSeconds(
      report([
        ['/home/runner/work/r/r/launcher/test/a.test.ts', 1000, 3500],
        [String.raw`C:\w\launcher\test\b.test.ts`, 0, 400],
        ['/home/runner/work/r/r/launcher/test/unknown.test.ts', 0, 9000],
      ]),
      known,
    );
    expect([...got]).toEqual([
      ['launcher/test/a.test.ts', 2.5],
      ['launcher/test/b.test.ts', 0.4],
    ]);
  });

  it('averages the reports, except files limited to some reports by --only', () => {
    const newer = {
      label: 'reports/2/x.json',
      seconds: new Map([
        ['launcher/test/a.test.ts', 10],
        ['launcher/test/b.test.ts', 100],
      ]),
    };
    const older = {
      label: 'reports/1/x.json',
      seconds: new Map([
        ['launcher/test/a.test.ts', 20],
        ['launcher/test/b.test.ts', 300],
      ]),
    };
    expect(mergeSeconds([newer, older])).toEqual({
      'launcher/test/a.test.ts': 15,
      'launcher/test/b.test.ts': 200,
    });
    expect(mergeSeconds([newer, older], [[/b.test/, 'reports/2/']])).toEqual({
      'launcher/test/a.test.ts': 15,
      'launcher/test/b.test.ts': 100,
    });
  });

  it('models a shard by starting the largest files first on three workers', () => {
    const f = (seconds: number, size: number) => ({ seconds, size });
    expect(modelSeconds([])).toBe(0);
    expect(modelSeconds([f(429, 1), f(100, 2), f(100, 3)])).toBe(429);
    expect(modelSeconds([1, 2, 3, 4, 5, 6].map((n) => f(100, n)))).toBe(200);
    // A small file with a long test starts last and so ends the shard late.
    expect(modelSeconds([f(100, 9), f(100, 8), f(100, 7), f(400, 1)])).toBe(500);
    expect(modelSeconds([f(100, 9), f(100, 8), f(400, 7), f(100, 1)])).toBe(400);
  });

  it('gives a file with no weight the median non-zero weight, and only reports stale weights', () => {
    const weights = {
      'launcher/test/a.test.ts': 100,
      'launcher/test/b.test.ts': 0,
      'launcher/test/gone.test.ts': 300,
      'launcher/test/c.test.ts': 20,
    };
    expect(defaultSeconds(weights)).toBe(100);
    const got = resolveWeights(['launcher/test/a.test.ts', 'launcher/test/new.test.ts'], weights);
    expect(got.seconds).toEqual({
      'launcher/test/a.test.ts': 100,
      'launcher/test/new.test.ts': 100,
    });
    expect(got.unweighted).toEqual(['launcher/test/new.test.ts']);
    expect(got.stale).toEqual([
      'launcher/test/b.test.ts',
      'launcher/test/gone.test.ts',
      'launcher/test/c.test.ts',
    ]);
  });
});
