# CI scope

The workflow is `.github/workflows/ci.yml`. Its jobs are `changes`, `static`,
four vitest families (`hostile`, `launcher`, `image`, `rest`, each a matrix of
file groups), `e2e`, `markdown` and `ci gate`.

## Required check

`ci gate` is the one check to require on `main`. Today nothing enforces that:
`main` has no branch protection and no ruleset, so the gate is advisory. The owner
can make it binding by requiring the single status check `ci gate` (and
nothing else: the matrix job names change when a shard is added) in a branch
protection rule or ruleset for `main`. The gate passes only when `changes`
succeeded and each of `static`, the four vitest families, `e2e` and `markdown`
either succeeded or was skipped. A skip is only possible because `changes` said
the job had nothing to do. A failed or cancelled job fails the gate.

## What runs on a pull request

`changes` diffs the pull request's base and head commits with
`git diff --name-only BASE...HEAD` (from the merge base, so a branch cut before main moved on is not scoped by main's newer files). The rules are in `tools/repo-checks/src/ci-scope.ts`.

- `static` always runs: lint, typecheck, repo checks, test-group coverage,
  spec references, workflow policy, actionlint and the scriptorium smoke test.
- `hostile` and `launcher` run when a changed path is under `launcher/`,
  `image/`, `packages/`, `tools/release/` or `.github/workflows/`, when it is a
  non-markdown file under `template/`, or when it is a toolchain file (a
  `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.nvmrc`, a
  `vitest.config.*` or a `tsconfig*.json`). A README-only change under
  `template/` does not run them.
- `image` runs when a changed path is under `launcher/`, `image/`, `packages/`,
  `template/`, `tools/`, `tests/` (not `tests/e2e/`) or `.github/workflows/`,
  or is a toolchain file. It covers `tests/image/`, `tests/hostile/` and
  `tests/template/`.
- `rest` runs for the same changes as `image`, and for any path no rule knows
  that is not markdown. It covers every other test file.
- `e2e` runs when a changed path is under `launcher/`, `image/`, `packages/`,
  `template/`, `tests/e2e/`, `tools/release/` or `.github/workflows/`, or when
  a changed file is a toolchain file. The basename rules also match nested
  files, so a stray match runs more, not less.
- `markdown` runs when any changed path ends in `.md`.

A changed `.md` file that no test reads (a root `README.md`, say) turns every
vitest family off. The files the tests read are `docs/linux-tests.md`,
`docs/release.md` and `docs/ci.md`, and they keep `rest` and `image` on.

A docs-only change (every path a `.md` under `docs/analysis/` or
`.claude/agent-memory/`) turns every vitest family and `e2e` off.

## Test groups

Each test file is in exactly one group in `tools/repo-checks/src/ci-groups.ts`.
Each group belongs to one family, and a family's matrix runs only when its
scope flag is on. The hostile shards are balanced by hand on earlier timings (about 525 s of file
time each for `hostile-a` and `hostile-b`):

- `hostile-a`: h11-gate, h08-allowlist, h17-recovery.
- `hostile-b`: h13-recheck, devworld.pwsh, h14-push, h07-clivolume.
- `hostile-c`: every other hostile file, including new ones.

The launcher shards are packed from measured per-file seconds (next section):

- `launcher-a`: upgrade.pwsh and six light files (upgrade.bash, player, run.pwsh,
  stage, chatgpt, run.bash), about 475 s modelled.
- `launcher-b`: twelve files listed by name in `ci-groups.ts` (session, finish,
  instinct-key, new-adopt and others), about 475 s.
- `launcher-c`: every other launcher file, including new ones (bundle, settings,
  new, commands, pre and others), about 470 s. It is the catch-all.
  `core-timing` stays here on purpose.

The rest: `image` is `tests/image/`, `tests/hostile/` and `tests/template/`;
`rest` is every other test file. Run
`node tools/repo-checks/src/ci-groups-cli.ts check` to confirm every file is in
one group.

### Shard weights

`tools/repo-checks/src/ci-group-weights.json` holds the wall seconds of each
launcher test file (its `generatedFrom` field names the runs). The model in
`ci-weights.ts` is how vitest schedules a shard: with no duration cache (CI)
it starts the files largest first, each on the first free of about three workers
(the 4 vCPU runner). A small file with a long test, such as the import shim
`upgrade.pwsh.test.ts` (180 bytes, about 430 s), therefore starts last.

How good it is, from five runs and 15 shard jobs (three compositions):

- Given a run's own per-file times it reproduces the measured shard test steps
  within 1 percent. The structure (largest file first, three workers) is right.
- The per-file times are the uncertain part. Predicting each job from the mean of
  the other four runs was off by 17 percent on average and up to 35 percent
  (the two worst are old-composition jobs that ran before PR 154). The same
  composition varied by itself: the old `launcher-c` took 744 s in one run and
  639 s in another, and individual files moved up to 37 percent (bundle 312 vs
  228 s) with nothing else changed. A shard of process-spawning files
  (bundle, finish, new-adopt, commands, setup) ran 30 percent over its
  weights once, but the same files in the old `launcher-c` ran 33 percent under
  the weights in another run, so the data does not support a composition
  dependent inflation; runner-to-runner speed is the larger effect.
- Treat a predicted shard time as good to about 25 percent, and balance the
  shards (the packing does) so that no shard is structurally slower.

A launcher test file with no weight gets the median non-zero weight
(`defaultSeconds`: a new file is more likely a real suite than a case table), and
a weight for a file that is gone is ignored. Both only print a warning from
`ci-groups.test.ts`, so adding, renaming or deleting a launcher test never needs a
weights regeneration to merge. The test still fails when the launcher shards'
modelled times (with those defaults) differ by more than 30 percent, and when a
launcher file is in no shard or two.

To regenerate (after that test fails, or when a shard looks slow):

1. Pick the latest one or two green `ci.yml` runs on `main` (or a PR run with
   all the vitest jobs; they all upload timings, even when a job failed).
2. `gh run download <run-id> -n vitest-launcher-a -D reports/<run-id>/launcher-a`
   and the same for `launcher-b` and `launcher-c`.
3. `node tools/repo-checks/src/ci-weights.ts --note "<run ids and what they are>" <every report json>`.
   A file's weight is its mean over the reports. `--only "<regex>=<text>"` limits the
   files matching the regex to the reports whose path contains the text, for files
   whose tests changed after the older runs.
4. Repack: minimise the largest modelled shard time (`modelSeconds` in
   `ci-weights.ts`, which takes each file's seconds and byte size), keep
   `launcher-c` no heavier than the others, edit the claims in `ci-groups.ts`, and run
   `pnpm vitest run tools/repo-checks/src/ci-groups.test.ts`.

Three shards are enough: `upgrade.pwsh` alone takes 430 to 590 s, so no shard
can finish faster than that, and the other files (about 3,500 s of file time in
total) fit beside it. A fourth shard would add a runner and rename the
required matrix checks for no gain. Only making `upgrade.pwsh` faster or
splitting its cases would lower the floor.

## The kit image build

The root `vitest.config.ts` runs `tests/image/global-setup.ts`, which builds the
kit image once per run. `GELDAR_NO_KIT_BUILD=1` skips it. Unset (the default) it
still builds, so a developer or a new job that forgets the flag works. The
`hostile`, `launcher` and `rest` jobs set it: their tests use a fake docker or
`docker compose config` and never run the kit image (the one exception in
`rest`, `packages/stub-cli/src/http-world.test.ts`, builds its own). `image`
(`tests/image/`, `tests/hostile/`) and `e2e` build it. A test that calls
`buildKit()` with the flag set and no image fails with "the kit image was not
built: this job sets GELDAR_NO_KIT_BUILD". Before adding an image test to a
group of a skipping job, remove the flag from that job.

## End to end jobs

`e2e` is a matrix of three jobs: `e2e.test.ts` on `bash`, `e2e.test.ts` on
`pwsh`, and `malicious-world.test.ts` (bash only; it has no pwsh variant). The
job sets `GELDAR_E2E_LAUNCHER=bash|pwsh`; unset, both launchers run (local runs).
The jobs are separate runners and every container, volume and temp path carries
the player id or the process id, so they do not collide. The gate sees one
`e2e` result.

## Timings

Every vitest job writes a JSON report (`--reporter=json`, next to the default
reporter) and uploads it as the artifact `vitest-<group>` (14 days; for e2e
`vitest-e2e-<file>-<launcher>`). The per-file durations of the launcher shards
feed `ci-group-weights.json` through `ci-weights.ts` (see "Shard weights"); the other
families' reports are not read by anything yet. A `pwsh -NoProfile -Command 1` step before vitest warms pwsh up.

The kit image is not layer cached in CI. The image scan must not be (its
`apt-get` layer would hide new CVEs), and the `egress` test rebuilds the
`nettest` stage with the classic builder, which a buildx cache does not feed.

## Fail open

Scope only ever turns jobs off for a clearly docs-only change. These all run
every job:

- a pull request whose changed-path list is empty,
- a failed `git diff`,
- a path that is not a non-empty string,
- any error reading the list.

A non-markdown path that no rule knows turns `rest` on. A mistake in the scope
rules therefore runs more checks, never fewer.

## Main and manual runs

A push to `main` and a `workflow_dispatch` run every job. The scope step is not
consulted, so a merge is always fully tested.

## Markdown lint

`pnpm lint:md` runs markdownlint-cli2 with the pinned version in
`package.json`. The rules and the reason for each disabled rule are in
`.markdownlint-cli2.jsonc`. The lint runs in the `markdown` job and locally.

## Changing the rules

Change `ci-scope.ts` and its tests together. Change `ci-groups.ts` and the
matrix in `ci.yml` together. `ci-workflow.test.ts` checks that the gate waits
for every job and that each family job is gated by its scope flag, and
`ci-groups.test.ts` checks that each family's matrix lists exactly its shards.
