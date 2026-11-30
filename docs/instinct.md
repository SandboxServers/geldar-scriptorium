# The instinct step

The instinct step lets a disposable player settle some routine acts in code, without a model run. Before each waking
the supervisor runs `geldar-instinct` once. The step reads the world, then does one of three things:

- **Settle.** It sends one act the world accepts (a habit it has already seen work for the top goal) and the waking
  ends with no model run. The next waking's prompt carries a fact saying the step acted.
- **Pass.** It writes nothing to the world and the supervisor runs the model as before. The prompt may carry up to
  four short facts (for example a new sighting, or a repeated failure) so the model knows why the step stood aside.
- **Error or no world.** Any failure (no world, a bad sheet, a crash, a timeout) is a pass with a fixed reason. The
  player never stops because the step failed.

## Off by default

The step runs only when `GELDAR_INSTINCT=on`. With the variable unset or `off` the supervisor starts no instinct child,
opens no connection to the world and writes no `instinct.jsonl`. The model runs every waking, as it did before the step
existed. Turning the step on is a separate change; this document describes what it does when it is on.

The sanity switch (`GELDAR_INSTINCT_SANITY`) is also off unless set to `on`.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `GELDAR_INSTINCT` | `off` | `on` turns the step on. |
| `GELDAR_INSTINCT_ROLLS` | `on` | Whether the step records its d20 checks. |
| `GELDAR_INSTINCT_SANITY` | `off` | Whether the sanity veto is handed to the loop. |
| `GELDAR_INSTINCT_FAILURE_CAP` | `4` | Failures of one problem before the step passes to the model. |
| `GELDAR_INSTINCT_MAX_PICKS` | `3` | Settles in a row before the step passes to the model. |
| `GELDAR_INSTINCT_THINK_P` | `0.25` | Chance that a quiet waking passes to the model anyway. |
| `GELDAR_INSTINCT_TIMEOUT` | set by the supervisor | Seconds the child may run before it is killed. |

The supervisor validates each value and refuses to start on an unknown value.

## Setting the switch durably

A shell variable is lost with the shell. The launcher can keep the settings for you in a private file that `start` and
`restart` read as data, never as a script:

```
geldar-play setting <id> GELDAR_INSTINCT on        # one player
geldar-play setting --all GELDAR_INSTINCT_TIMEOUT 90   # every player on this host
geldar-play setting <id> --list
geldar-play setting <id> --unset GELDAR_INSTINCT
```

Only the eight `GELDAR_INSTINCT*` names above are accepted, and each value is checked with the same rules as the
supervisor; a bad name or value is refused and nothing is written. The player's file is `<state>/<id>/settings.env`,
the host-wide file is `<state>/settings.env`; both are outside `pub/`, and the launcher sets mode 0600 when it writes them.

Precedence at `start` and `restart`: the player's file, then the host-wide file, then the shell's environment. A name
in a file wins over the same name in the shell, so a stray shell variable cannot override it and a restart from a shell
without the variable keeps it. A name in neither file keeps the shell's value, as before. A corrupt line stops the
start with the file and line named. A name repeated in one file also counts as corrupt. `setting --all` takes no lock: do not run two at once.

A running player only picks a change up at the next `restart`. `start` and `restart` print the settings that came from
files, and a notice when `GELDAR_INSTINCT` is on. Nothing here turns the step on by itself: with no file and no shell
variable it stays off.

## The instinct key

The step reads the world with `wait` calls. A plain `wait` marks the events it returns as delivered in the world's shared
state and ends the model's open wait, so the step reads with `peek: true`, which does neither. The world honours `peek`
only on a connection that sends the header `x-geldar-instinct-key: <key>`; without it `peek` is ignored and the step
would corrupt the shared state. So the step never talks to the world without a key: every connection it makes sends the
header, and every `wait` it makes passes `peek: true` (with the existing `max_seconds` and cursor). Its `act` calls go
over the same keyed connection.

The key is a secret you choose, stored in a file and never passed in an environment variable or an argument:

```
geldar-play instinct-key set --file ./my-key.txt   # store it on this host (checked, mode 0600)
geldar-play instinct-key --status                  # prints "present yes|no" and "valid yes|no"; exit 0 only if both yes
geldar-play instinct-key --remove                  # delete the host key; each volume copy goes at that player's next start or restart
```

The rules, the same in the launcher, the delivery container and the step: a plain file of at most 256 bytes; one trailing
newline is dropped; then at least 32 characters, each printable ASCII from `!` to `~` (so no space, tab or non-ASCII
anywhere, and none at either end). A refusal names the rule, never the text.

Where it lives: the launcher keeps it at `<state>/instinct-key` (mode 0600, directly in the state root next to the
host-wide `settings.env`, outside `pub/` and outside every player folder). One key serves every player on the host.
`start` and `restart` deliver it, with the same throwaway no-network container as the sheet, to
`/vol/instinct/key` in the supervisor volume (mode 0600, owner 1001), even when the player has no sheet or roster.
The supervisor volume's copy mirrors the host key at every `start` and `restart`, whether or not the step is on: a host
key is installed (a newer one replaces the older), and with no host key the copy in the volume is deleted by the same
container. `geldar-play instinct-key --remove` deletes the host key; it does not reach into a volume, so each player's
copy goes at its next `start` or `restart`, and until then a running supervisor keeps using the key it has. To revoke a
key at once, remove it and restart the players, and take it out of the world's key file. A marker file
`<state>/<id>/instinct-key.delivered` (0600) is written before a key is installed and removed only after a successful
delete; it records that a copy may be in the player's volume. The delivery container runs when there is a host key, a
sheet, a roster or a marker, and also whenever `GELDAR_INSTINCT` is on (so a lost marker cannot keep an old copy alive).
With the step off, no key, no sheet and no marker, no container runs, and a stale copy is dormant until the step is
turned on. `start` on a player that is already running does not recreate its containers: a running supervisor keeps its
already-started waking, and the key it read, until a `restart` recreates them. `archive` removes the player's folder and
volumes but not the supervisor volume `geldar-sup-<id>`, so that volume keeps its copy of the key; a player re-added
with the same id and the step on gets the delete at its next `start`. If `GELDAR_INSTINCT` is on and the host has no key, `start` and `restart` print a notice and
carry on.

The step reads `<GELDAR_INSTINCT_STATE>/key` once per run. With no key, or a key that breaks a rule, the step makes no
world call at all (no connection, no wait) and returns a pass with the reason `no_key`; the model runs as usual. The
supervisor logs `instinct: no key, the step did not run` for it, and the audit line carries `reason: no_key`. The key
value never appears in `instinct.jsonl`, `last.json`, the supervisor log, any error text, the child's arguments or
environment, or the connection logging.

The world must hold the same key: it reads its copy from the file named by `GELDAR_MCP_INSTINCT_KEY_FILE` on the world
side. Setting a key here that the world does not know is not an error the launcher can see: the world treats the
connection as an ordinary one, ignores `peek`, and each wait then behaves like a plain wait.

## What reaches the model

The model never sees the sheet. The step's facts are short phrases built from fixed wording and a few counts. They never
name a sheet field, a roll, a dice result or a score. The result line on stdout and the audit line hold only the
result kind, the reason, the forced flag and those facts.

## Forced passes

Three situations always reach the model, whatever the habits say (a missing key, `no_key`, is a plain pass, not a forced one):

1. Speech addressed to the agent.
2. An agent in view for the first time.
3. A failure past the cap for the same problem.

## The audit file

Each run appends one JSON line to `instinct.jsonl`, beside the instinct state folder. It records the time, the waking
number, the run number, the arm, the harness and model names, and the result. It never holds the sheet or the world
text. The step only appends to the file.

## Honest limits

- The step only knows what the world reports in its wait replies. A thing it does not report is invisible to it.
- The world's reply shapes are read by one adapter file. A change in the world's reply format makes the step pass to
  the model until the adapter is updated.
- The key is a shared secret on one host: anyone who can read the state folder or the supervisor volume can read it.
  The files are mode 0600, and the key never leaves them, but it is not encrypted.
- Nothing here is verified against a live world. The tests use a fake world on loopback that answers the two tools
  the step calls.

## The delivery window

`start` and `restart` run the delivery helper before `compose up`, so the old supervisor can still be running while it
works. The helper holds `<state>/instinct` root-only (0700) while it copies, then gives it back to uid 1001 when it exits.
That is normally a second or less. It is **not** bounded when the helper dies without exiting: the launcher kills a
helper after 120 seconds with SIGKILL (`docker kill`), and an out-of-memory kill is the same. No trap can run then, the
launcher refuses the start (`deliver_timeout` after the 120 s timeout; an out-of-memory kill or `docker kill` shows as `sheet_failed`) and never reaches `compose up`, so the OLD supervisor
keeps running against a root-only folder **until the next `start` or `restart` whose helper completes** (that run
restores the folder when it exits). Nothing repairs it in between.

What a supervisor does against a root-only `<state>/instinct` at a waking:

- **The instinct step.** `packages/supervisor/src/instinct.ts` lines 116 to 117 clear `last.json` with
  `rmSync(..., { force: true })`. `force` ignores only a missing file, so a permission error is thrown. The `catch` at
  lines 135 to 137 records the logged reason `exit`, line 92 appends the error line to `instinct.jsonl` (best effort; the
  catch around it is line 95; the file is one folder up and still writable), and line 98 returns a pass whose result
  reason is `error`. The waking runs the model as a plain pass. A child that did start would return the pass reason
  `no_sheet` (`packages/instinct/src/run.ts` line 102). The 0.2.1 supervisor has the same code. No supervisor exit.
- **The sanity call, which does end the run.** `packages/supervisor/src/sanity.ts` line 70 (line 69 in 0.2.1) calls
  `rmSync(file, { force: true })` on `sanity.json` outside any `try`; `supervisor.ts` line 666 reaches it from `oneRun`
  for the chatgpt and local harnesses (line 65 to 66 return early for claude and copilot) whenever the instinct step and
  `GELDAR_INSTINCT_SANITY` are on and the sheet reads as missing, which a root-only folder causes. `oneRun` has no
  `catch`, and `supervisor.ts` lines 291 to 295 have only a `try` and `finally`, so the throw ends the supervisor run.
  With a stuck folder that happens at **every waking** for as long as the folder stays root-only, and again after each
  restart by the container's restart policy. For claude and copilot players, or with sanity off, there is no such path.
  The fix is a `try`/`catch` around that `rmSync` in `sanity.ts` in a later kit; until it ships, a chatgpt or local
  player with sanity on must not be left after a failed delivery: run `start` or `restart` again at once.
