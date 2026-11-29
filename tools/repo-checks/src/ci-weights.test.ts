import { describe, expect, it } from 'vitest';
import { fileSeconds, mergeSeconds, modelSeconds } from './ci-weights.ts';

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

  it('averages the reports, except a newest-only file which takes the first report', () => {
    const newer = new Map([
      ['launcher/test/a.test.ts', 10],
      ['launcher/test/b.test.ts', 100],
    ]);
    const older = new Map([
      ['launcher/test/a.test.ts', 20],
      ['launcher/test/b.test.ts', 300],
    ]);
    expect(mergeSeconds([newer, older])).toEqual({
      'launcher/test/a.test.ts': 15,
      'launcher/test/b.test.ts': 200,
    });
    expect(mergeSeconds([newer, older], /b\.test/)).toEqual({
      'launcher/test/a.test.ts': 15,
      'launcher/test/b.test.ts': 100,
    });
  });

  it('models a shard as the longest file or the work spread over three workers', () => {
    expect(modelSeconds([])).toBe(0);
    expect(modelSeconds([429, 100, 100])).toBe(429);
    expect(modelSeconds([100, 100, 100, 100, 100, 100])).toBe(200);
    expect(modelSeconds([90, 80, 70, 60, 50])).toBe(130);
  });
});
