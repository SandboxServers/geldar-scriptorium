# @geldar/scriptorium-instinct

The instinct step (HC-18): `geldar-instinct` wakes once, reads the sheet, takes one wait from the world, decides,
optionally sends one act, saves its store and writes one audit line. Its result is one JSON line on stdout.

## Verbs

- `geldar-instinct run --run <n>` prints one result line and exits 0. It exits 2 when `GELDAR_INSTINCT_STATE` is unset.
- `geldar-instinct check-sheet <path>` prints nothing; exit 0 for a valid sheet, 2 for an invalid or missing one.
- Any other use exits 2. A failure outside `run` exits 1.

## Files (under `GELDAR_INSTINCT_STATE`)

- `sheet.json` is read only. Rolls derived from the sheet (`score`, `dc`, `bonus`, `dice`) reach both the printed
  result and the audit line. The facts and the `why` text do not. Because the audit carries those rolls,
  `instinct.jsonl` is not neutral: it should live in the supervisor volume (outside `/player`) once the supervisor
  wiring exists, and the supervisor must keep the rolls out of anything the agent reads.
- `state.json` is the kit-local store, written atomically at mode 0600. A file of the wrong shape is renamed
  `state.json.bad` and an empty state is used.
- `instinct.jsonl` is the audit, one line per run, one directory up from the state directory.

## Environment

`GELDAR_MCP_URL` (the world, http or https, no credentials), `GELDAR_MCP_TOKEN`, `GELDAR_HARNESS`,
`GELDAR_RUN_MODEL`, `GELDAR_INSTINCT_ARM`, `GELDAR_INSTINCT_FAILURE_CAP` (4), `GELDAR_INSTINCT_MAX_PICKS` (3),
`GELDAR_INSTINCT_THINK_P` (0.25), `GELDAR_INSTINCT_ROLLS` (`on` or `off`). The numbers are first guesses, unmeasured.

`GELDAR_INSTINCT` is the off-by-default switch for the step. The supervisor reads it and starts `geldar-instinct` only
when it is `on`; the step itself does not read it. The key is never read from the environment.

## The key, `peek` and `no_key`

A plain `wait` marks the events it returns as delivered in the shared world state and ends the model's open wait. The
step therefore passes `peek: true` on every `wait` (the bad-cursor retry included), which changes neither. The world
honours `peek` only on a connection that sends the header `x-geldar-instinct-key: <key>`, so `connectWorld` sends it
on every connection (`act` calls use the same one) and refuses to connect without a valid key.

The key is read once per run from `<GELDAR_INSTINCT_STATE>/key` (`keyfile.ts`): a regular, non-link file of at most
256 bytes owned by the step's uid with no group or other mode bit (POSIX), one trailing LF dropped, then at least 32
characters, each printable ASCII 0x21-0x7e. With no key (missing, unreadable or invalid) the step makes no world call
and returns the pass reason `no_key`, audited like `no_sheet`. The key text never reaches the audit line, the result,
`state.json`, stdout, stderr or any thrown message. See `docs/instinct.md` for the launcher side.

Honest limits: the step cannot tell whether the world knows the key. If the world's key differs, `peek` is ignored
there and a wait advances the delivered mark as a plain wait does. An instinct wait with the right key still does not
change the world's delivered state, but the world's own behaviour is not verified by this package.

## Known gaps

- The fake-world fixture models the world's `peek` and key-header rules from their description (it counts `advanced`),
  not from the world's code. Nothing here is verified against a live world.
- The `connectWorld().call` timeout (20 s) is not covered by a test.
