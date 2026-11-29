/**
 * Per-file test durations that balance the CI shards (docs/ci.md, "Shard weights").
 *
 * Regenerate from the `vitest-<group>` artifacts of recent green runs:
 *   gh run download <run-id> -n vitest-launcher-a -D reports/<run-id>/launcher-a   (and -b, -c)
 *   node tools/repo-checks/src/ci-weights.ts --note "runs ..." --only "core|pre=<run-id>" <every report json>
 * (the --only text is matched against each report's path).
 * A file's weight is the mean of its durations over the reports. `--only "<regex>=<text>"` limits
 * the files matching the regex to the reports whose path contains the text (several runs: `a|b`; a file whose test was
 * changed after the older runs).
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

/**
 * Mean per file over the reports. `only` entries restrict matching files to the reports whose
 * label contains the given text.
 */
export function mergeSeconds(
  reports: { label: string; seconds: Map<string, number> }[],
  only: [RegExp, string][] = [],
): Record<string, number> {
  const seen = new Map<string, number[]>();
  for (const { label, seconds } of reports) {
    for (const [file, s] of seconds) {
      const rule = only.find(([re]) => re.test(file));
      if (rule !== undefined && !rule[1].split('|').some((text) => label.includes(text))) continue;
      seen.set(file, [...(seen.get(file) ?? []), s]);
    }
  }
  const out: Record<string, number> = {};
  for (const [file, all] of [...seen].sort(([a], [b]) => a.localeCompare(b))) {
    out[file] = Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 10) / 10;
  }
  return out;
}

export interface Timed {
  seconds: number;
  /** Bytes of the file: vitest starts the largest files first when it has no cached durations. */
  size: number;
}

/**
 * Modelled test-step seconds of a shard. Vitest (no duration cache in CI) hands the files to its
 * workers largest file first, each to the first free worker, so a small file with a long test
 * (an import shim such as upgrade.pwsh.test.ts) starts late. This reproduced all nine measured
 * launcher shard times of three runs within 1 percent when given each run's own file durations.
 */
export function modelSeconds(files: Timed[], workers = WORKERS): number {
  const lanes = Array.from({ length: workers }, () => 0);
  for (const f of [...files].sort((a, b) => b.size - a.size)) {
    let at = 0;
    for (let i = 1; i < lanes.length; i++) if ((lanes[i] ?? 0) < (lanes[at] ?? 0)) at = i;
    lanes[at] = (lanes[at] ?? 0) + f.seconds;
  }
  return Math.max(0, ...lanes);
}

/**
 * The weight a file with no entry gets: the median of the non-zero weights. A new test file is
 * more likely a real suite than a case table (those are about 0 s), and the median is not pulled
 * by the few 200 to 400 s suites. It lands in the catch-all shard (launcher-c) either way.
 */
export function defaultSeconds(weights: Record<string, number>): number {
  const sorted = Object.values(weights)
    .filter((s) => s > 0)
    .sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * Seconds for each of `files`, using the default for a file with no weight. `unweighted` and
 * `stale` (weights for files that are gone) are for warnings only: neither may fail CI, because a
 * new, renamed or deleted test file must not need a weights regeneration to merge.
 */
export function resolveWeights(
  files: string[],
  weights: Record<string, number>,
): { seconds: Record<string, number>; unweighted: string[]; stale: string[] } {
  const fallback = defaultSeconds(weights);
  const seconds: Record<string, number> = {};
  for (const f of files) seconds[f] = weights[f] ?? fallback;
  return {
    seconds,
    unweighted: files.filter((f) => !(f in weights)),
    stale: Object.keys(weights).filter((f) => !files.includes(f)),
  };
}

export function loadWeights(path = WEIGHTS_PATH): WeightsFile {
  return JSON.parse(readFileSync(path, 'utf8')) as WeightsFile;
}

function main(argv: string[]): void {
  const reports: string[] = [];
  let note = '';
  let out = WEIGHTS_PATH;
  const only: [RegExp, string][] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--note') note = argv[++i] ?? '';
    else if (arg === '--out') out = argv[++i] ?? out;
    else if (arg === '--only') {
      const [re = '', text = ''] = (argv[++i] ?? '').split('=');
      only.push([new RegExp(re), text]);
    } else reports.push(arg);
  }
  if (reports.length === 0 || note === '') {
    console.error(
      'usage: ci-weights.ts --note "<run ids>" [--out f] [--only "re=text"] <report.json>...',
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
      parsed.map((report, i) => ({
        label: reports[i] ?? '',
        seconds: fileSeconds(report, keys),
      })),
      only,
    ),
  };
  writeFileSync(out, `${JSON.stringify(weights, null, 2)}\n`);
  console.log(`wrote ${Object.keys(weights.files).length} file weights to ${out}`);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
