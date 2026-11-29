# Kit release notes: kit-v0.3.4 (draft, release is manual)

The instinct step now reads the world without disturbing it, and it needs a key to do so.

## What changes

- Every `wait` the instinct step makes passes `peek: true`, and every connection it makes sends the header
  `x-geldar-instinct-key`. The world honours `peek` only on such a connection, so the step no longer marks events as
  delivered or ends the model's open wait.
- The key is read from `<GELDAR_INSTINCT_STATE>/key`. With no usable key the step makes no world call and returns the
  new pass reason `no_key`; the supervisor logs `instinct: no key, the step did not run` and the model runs as usual.
- Launcher: `geldar-play instinct-key set --file <path>` and `geldar-play instinct-key --status`. The key lives in
  `<state>/instinct-key` (0600); `start` and `restart` deliver it to `/vol/instinct/key` with the sheet helper, even
  when a player has no sheet, and keep the volume copy equal to the host key (a host without a key deletes it; `instinct-key --remove` deletes the host key), and print a notice when the step is on and the host has no key.
- Operators must also give the world the same key (`GELDAR_MCP_INSTINCT_KEY_FILE` on the world side).

## Unchanged

The step stays off unless `GELDAR_INSTINCT` is on. The key never reaches the model, the audit, the result file, the
supervisor log, the child's arguments or environment. See `docs/instinct.md`.
