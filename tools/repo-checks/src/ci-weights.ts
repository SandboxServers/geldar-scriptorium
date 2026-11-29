/**
 * Per-file test durations that balance the CI shards (docs/ci.md, "Shard weights").
 *
 * Regenerate from the `vitest-<group>` artifacts of a recent green run:
 *   gh run download <run-id> -n vitest-launcher-a -D reports/<run-id>/launcher-a   (and -b, -c)
 *   node tools/repo-checks/src/ci-weights.ts --note "run <run-id>" \
 *     --newest-only "upgrade\.(bash|pwsh)" reports/<run-id>/*\/*.json reports/<older-run>/*\/*.json
 * Reports are listed newest first; a file's weight is the mean of its durations over the reports,
 * or its duration in the first report that has it when it matches --newest-only (a file whose
 * test was changed since the older runs).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const WEIGHTS_PATH = fileURLToPath(new URL('./ci-group-weights.json', import.meta.url));

/** Vitest runs about three test files at once on the 4 vCPU ubuntu runner (measured, docs/ci.md). */
export const WORKERS = 3;

export interface WeightsFile {
  generatedFrom: string;
  workers: number;
  /** Repo-relative path to wall seconds of that file in a run. */
  files: Record<string, number>;
}

interface VitestReport {
  testResults?: { name: string; startTime: number; endTime: number }[];
}

/** Wall seconds per test file of one vitest JSON report, keyed by the matching path in `known`. */
export function fileSeconds(report: unknown, known: Iterable<string>): Map<string, number> {
  const set = new Set(known);
  const out = new Map<string, number>();
  for (const result of (report as VitestReport).testResults ?? []) {
    const name = result.name.replaceAll('\\', '/');
    let at = -1;
    for (;;) {
      const path = name.slice(at + 1);
      if (set.has(path)) {
        out.set(path, (result.endTime - result.startTime) / 1000);
        break;
      }
      at = name.indexOf('/', at + 1);
      if (at === -1) break;
    }
  }
  return out;
}

/** Mean per file over the reports (newest first); `newestOnly` files take the first report that has them. */
export function mergeSeconds(
  reports: Map<string, number>[],
  newestOnly?: RegExp,
): Record<string, number> {
  const seen = new Map<string, number[]>();
  for (const report of reports) {
    for (const [file, seconds] of report) seen.set(file, [...(seen.get(file) ?? []), seconds]);
  }
  const out: Record<string, number> = {};
  for (const [file, all] of [...seen].sort(([a], [b]) => a.localeCompare(b))) {
    const used = newestOnly?.test(file) ? all.slice(0, 1) : all;
    out[file] = Math.round((used.reduce((a, b) => a + b, 0) / used.length) * 10) / 10;
  }
  return out;
}

/**
 * Modelled test-step seconds of a shard: files are started longest first on `workers` workers (the
 * shard cannot finish before its longest file). Measured against the CI shards in docs/ci.md.
 */
export function modelSeconds(seconds: number[], workers = WORKERS): number {
  const lanes = Array.from({ length: workers }, () => 0);
  for (const s of [...seconds].sort((a, b) => b - a)) {
    let at = 0;
    for (let i = 1; i < lanes.length; i++) if ((lanes[i] ?? 0) < (lanes[at] ?? 0)) at = i;
    lanes[at] = (lanes[at] ?? 0) + s;
  }
  return Math.max(0, ...lanes);
}

export function loadWeights(path = WEIGHTS_PATH): WeightsFile {
  return JSON.parse(readFileSync(path, 'utf8')) as WeightsFile;
}

function main(argv: string[]): void {
  const reports: string[] = [];
  let note = '';
  let out = WEIGHTS_PATH;
  let newestOnly: RegExp | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--note') note = argv[++i] ?? '';
    else if (arg === '--out') out = argv[++i] ?? out;
    else if (arg === '--newest-only') newestOnly = new RegExp(argv[++i] ?? '');
    else reports.push(arg);
  }
  if (reports.length === 0 || note === '') {
    console.error(
      'usage: ci-weights.ts --note "<run ids>" [--out f] [--newest-only re] <report.json>...',
    );
    process.exitCode = 2;
    return;
  }
  const known = new Set<string>();
  const parsed = reports.map((file) => JSON.parse(readFileSync(file, 'utf8')) as unknown);
  for (const report of parsed) {
    for (const r of (report as VitestReport).testResults ?? [])
      known.add(r.name.replaceAll('\\', '/'));
  }
  // A report names files by absolute runner path; the repo-relative key is the longest suffix that
  // starts at `launcher/`, `tools/`, `packages/` or `tests/`.
  const keys = new Set<string>();
  for (const name of known) {
    const m = /(?:^|\/)((?:launcher|tools|packages|tests)\/.*\.test\.ts)$/.exec(name);
    if (m?.[1] !== undefined) keys.add(m[1]);
  }
  const weights: WeightsFile = {
    generatedFrom: note,
    workers: WORKERS,
    files: mergeSeconds(
      parsed.map((report) => fileSeconds(report, keys)),
      newestOnly,
    ),
  };
  writeFileSync(out, `${JSON.stringify(weights, null, 2)}\n`);
  console.log(`wrote ${Object.keys(weights.files).length} file weights to ${out}`);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
