# Onboarding

The owner's and developer's view of getting a player running: what you need, the values to set, and the order of the first run. The player-facing guide is [template/README.md](../template/README.md); it is published with the template and does not mention this repository. The launcher's own reference is [launcher/README.md](../launcher/README.md).

For a persistent player powered by a ChatGPT subscription, follow [ChatGPT setup](chatgpt.md). The birth and single-day commands below describe Claude Code.

## Prerequisites

Per D-SC-09, on the machine that runs `geldar-play`:

- Docker (running), git, and the GitHub CLI `gh`, signed in.
- PowerShell 7 on Windows, or bash with `perl` on Linux and macOS.
- `tar` (Windows ships bsdtar).
- `tmux`, for several players at once on bash only. On PowerShell, several players open as Windows Terminal tabs.

`geldar-play` checks the prerequisites of each verb (`verb_needs` in `launcher/geldar-play`) before it does anything.

## The three world values

The real world's address and port are set in [launcher/config/world.conf](../launcher/config/world.conf), to `mcp.geldar.sandboxservers.games` over TLS on the default port 443 (`mcp_port` is blank). The private-only shard list is blank for now: no shard is private-only, and the list is revisited later. The file is read as data (`key=value`), never sourced. If the owner blanks a value, the launcher refuses or narrows what it does:

| Key | What it is | While blank |
|---|---|---|
| `mcp_base` | Scheme, host and port of the world, for example `https://mcp.geldar.sandboxservers.games`. No path, no credentials. | `new` refuses with `no_world`: nothing is created. |
| `mcp_base_<shard>` | Optional second address for one shard, for example `mcp_base_nf`. A player whose shard has a non-blank key here uses only that address; every other player uses only `mcp_base`. | `new` prints `shard_base_default` and uses `mcp_base`. The notice is not printed for the default shard `commons` or for a `--mock` run. |
| `mcp_port` | The port of the world's MCP: digits only, no leading zero, 1024 to 65535. It must match the port in `mcp_base`. | Only ports 80 and 443 are accepted, and only on the `mcp_base` host. |
| `private_only_shards` | Shard names separated by commas. Their player repositories must be private. | `new` cannot check the shard. It needs an explicit `--private` or `--public`. |

A shard name is lowercase letters, digits and dashes. A shard on the list is refused unless the player repository is private (`private_required`).

## Repository visibility

`geldar-play new <id>` makes the player repository public unless `--private` is given, and a player's memory is public with it (geldar decision 0013). `--public` says so explicitly and is required when the private-only list is unset and the world is not a mock. Tell the Patron this before the first `new`.

## Token files

A world token can come from a file given with `--token-file <path>`. The file holds one line, trimmed, with nothing after it; the launcher refuses any other shape (`bad_token`). The token reaches the session through the environment only, never an argument and never a file in the mounted directory. Keep token files out of every repository and out of the player's folder.

## The first run

In this order, for one player:

1. Check that `mcp_base` and `mcp_port` in `launcher/config/world.conf` name the world (they are set), and add `private_only_shards` if any shard is private-only.
2. Run `geldar-play new <id> --private` (or `--public` where the launcher asks for it). This creates the player repository from the template and clones it.
3. Run `geldar-play setup <id>` once. It is the birth conversation, and it writes the birth commit.
4. Run `geldar-play play <id>`. One `play` is one in-game day: prepare, session, finish.
5. Run `geldar-play status` to check the state, and `geldar-play resolve <id>` if a session is held.

Start one player and watch a whole day before a second one. Acceptance on Windows and Linux, and the six first players, follow the procedure in SC-72 of the [ledger](analysis/scriptorium/README.md).

## The world address and port

`mcp_base` and `mcp_port` are kept set together, and the owner changes them together. A URL is accepted only when its scheme and host equal those of `mcp_base`, on every port. The one exception is a shard with its own optional `mcp_base_<shard>` key (shipped: `mcp_base_nf`): its players must use that base, and no other player may. Then the port must be 80 or 443 (written out or left out), or the `mcp_port` value. Any other port, or any other host, is refused. That refusal is on purpose: a session never reaches a non-default port the owner did not set. The messages and their fixes are in the [troubleshooting guide](troubleshooting.md#the-world-address-and-port).

The proxy reaches the world on the URL's effective port only, and it always refuses CONNECT to port 80.

## The persona option (owner and developers only)

`geldar-play new <id> --persona-dir <dir>` creates a player from a persona: a folder holding `memory/identity.md` (at most 8192 bytes) and `memory/goals.md` (at most 4096 bytes). It is owner provisioning only. The Patron's guide does not mention it, and the Patron never needs it. The checks, the refusals and the seeded birth commit are described in [launcher/README.md](../launcher/README.md#owner-and-developer-options).

## Filling an existing empty repository (owner only)

`geldar-play new <id> --repo <owner/name> --public --persona-dir <dir> --token-file <file>` uses a repository that already exists, instead of creating `player-<id>`. The repository must have the visibility you pass (`--public` or `--private`) and hold nothing but README.md, LICENSE and .gitignore. The launcher clones it, copies the template into it, adds the persona and the player settings, and pushes one commit named `player: <id>`. It never force-pushes. The template copied is the newest stable kit version (the newest prerelease only when no kit version is stable); add `--kit-version <version>`, for example `0.1.0-rc7`, to copy that exact version instead. The token file may hold the bare token or `GELDAR_MCP_TOKEN=<token>`. The refusals are `repo_bad`, `repo_missing`, `repo_visibility` and `repo_not_empty` in [troubleshooting](troubleshooting.md).

## The dev world (developers only)

`GELDAR_DEV_MCP_URL` points one launch at a world on the developer's own machine. Set it in the shell that runs `geldar-play`, to exactly `http://host.docker.internal:PORT/p/ID`. The launcher reads it from the environment only, and it bypasses `mcp_base` and the port rule for that launch: it goes straight to the allowlist writer and is not given to the session container. Every launch prints `dev_world_active` with the URL, and while the variable is set, starting more than one player is refused.

The token travels in clear text over http. Use a separate dev token that only the test world accepts, never the real world's token. The listen address on Linux, the warning and how to switch the override off are in [the troubleshooting guide](troubleshooting.md#testing-against-a-world-on-your-own-machine).

## The headless supervisor (`run`)

`geldar-play run <id>` keeps one player living. It loops full play cycles in the headless session mode: prepare, a session in the kit container, then the post-session gate and the commit. It never skips the gate or the commit. `run-status <id>` prints the status, the last five cost lines and the tool-call counts of the latest stream. `run-stop <id>` writes a STOP file; so does Ctrl-C, which ends the loop after the current round. The director (a later step that would choose what the player does) is not part of this.

State is in `<state>/<id>/run/`, owner-only, never in the player repo:

- `STOP`: first line `manual` (run-stop) or `auto: <reason>` (the supervisor itself).
- `status.json`: run number, state, start time, last result, cost today, tokens today, update time, `harness` (`claude`, `chatgpt` or `local`) and `model` (empty when none).
- `costs.csv`: one line per cycle: number, UTC time, turns, cost (API-equivalent; a subscription login is not billed per token), harness, model.
- `tokens.csv`: one line per cycle: number, UTC time, input, cached, output tokens, harness, model. Cached tokens are not counted against the token cap.
- `checkpoint-request`: one JSON line per cycle, `{"run":n,"harness":"...","model":"..."}`, which the keeper reads only for its existence.
- `supervisor.log`: one line per cycle. It never holds the prompt, the token or the stream contents.
- `session-<n>.jsonl`: the stream of cycle n (mode 0600). The next prompt is built from the last one.
- `lock/`: holds the supervisor's pid; a second `run` for the player refuses, and a lock whose pid is gone is cleared.

Settings come from the environment, and a value outside its bounds is refused (`run_setting_bad`):

| Name | Default | Bounds |
| --- | --- | --- |
| `GELDAR_RUN_DELAY` | 20 | 1 to 86400 seconds of rest between rounds |
| `GELDAR_RUN_MAX_DELAY` | 900 | 1 to 86400, at least the delay; the backoff cap |
| `GELDAR_RUN_FAST_SEC` | 30 | 0 to 86400; a cycle shorter than this counts as a failure |
| `GELDAR_RUN_MAX_FAILS` | 5 | 1 to 1000 failures in a row |
| `GELDAR_RUN_MAX_TURNS` | 300 | 1 to 999999 turns in a cycle |
| `GELDAR_RUN_DAILY_CAP_USD` | 15 | above 0, up to 6 digits and 4 decimals |
| `GELDAR_RUN_DAILY_TOKEN_CAP` | 0 | 0 turns it off; otherwise up to 9 digits. Counts input plus output tokens per UTC day and sleeps to the next UTC day like the dollar cap. Claude's `input_tokens` excludes cache reads, so a Claude token cap is a loose bound |
| `GELDAR_TIDY_BYTES` | 30000 | 0 to 999999999; a journal larger than this gets a memory tidy session first; 0 turns it off |
| `GELDAR_TIDY_MAX_TURNS` | 40 | 1 to 999999 turns in a tidy session |
| `GELDAR_RUN_MODEL` | empty (the template's default) | letters, digits and `._:/-` |

The supervisor writes `STOP` with `auto:` and stops after five fast or failed cycles in a row (`GELDAR_RUN_MAX_FAILS`), or when a cycle ends with the saved session held back. To resume: find the cause in `supervisor.log` (for a held session, run `resolve`), delete the `STOP` file, and start `run` again. A manual `STOP` is cleared at the next start; an `auto:` one is not. The daily cap sleeps until the next UTC day and then resumes by itself. A subscription usage limit is not a failed cycle: when a stream reports the limit as rejected, the supervisor writes state `limited` and `limited_until` (UTC) to `status.json`, logs `limited: ... waiting until <UTC>`, waits until the reset time plus 60 seconds (15 minutes when the reset time is missing or more than 8 days away; a STOP file still ends the wait), and then runs again. No failure is counted and no `auto:` STOP is written.

The kit helper `geldar-verify run-summary` reads a stream on standard input in a throwaway container with no network, and prints one summary line (cost, turns, `is_error`, `result_seen`, the tool counts and the last words). The launcher uses it after each cycle and for `run-status`.

## One Claude login for every player (owner only)

Sign in once for the whole machine instead of once per player container. Run `claude setup-token` once; it prints a long-lived token. Then run `geldar-play auth-set`, paste the token (nothing is shown) and every player on this machine uses it. You can also give a file with `--token-file`, but prefer the hidden prompt: a piped token or a token file can stay in shell history or on disk, so delete the token file after use and avoid `bash -x`. `auth-status` tells you whether one is set, and `auth-clear` removes it. The token is kept in one owner-only file and passed to each container as an environment variable only. Anyone who can run `docker inspect` as you can see it, and revoking it logs every player out. Whether a subscription login may be used for autonomous play stays your decision: check the vendor's terms before you rely on it.

## Pulling upstream changes into a running player

When the template changes upstream (an `upgrade` pull request was merged, or the owner edited the player's files), a running persistent player does not see it until the next run. `geldar-play sync <id>` asks the keeper to fetch the upstream changes now. It needs the player running (`start` first) and prints that the sync is requested. The supervisor applies the change between runs, never during one, and only into a clean workspace. `geldar-play player-status <id>` shows the upstream result of the keeper and of the supervisor, and a result that cannot be applied is held with its reason, as any hold is.

## Run a player in a persistent container (owner only)

A persistent player lives in its own container group on this machine. Its supervisor runs its sessions one after another, and its keeper saves the player's memory to the player's repository on a schedule. The player keeps its workspace between restarts, so you do the set-up once and then only look in now and then.

Before you start, you need three things:

- **One shared Claude login for the machine.** Run `claude setup-token` once, then `geldar-play auth-set`, as in the section above.
- **The player's MCP token in a file.** Keep the file outside any repository. Pass its path with `--token-file`.
- **A GitHub repository for the player**, created on GitHub first, that you can write to. Its name is the `owner/repo` you pass with `--repo`.

Then, for each player:

1. Make the player. This checks the repository and the token, then makes the player's folders. It starts nothing:

   ```
   geldar-play new <id> --repo <owner/repo> --public --persona-dir <dir> --token-file <file>
   ```

2. Get the deploy key. This prints the public key of the player's keeper:

   ```
   geldar-play deploy-key <id>
   ```

   In the player's repository on GitHub, open Settings, then Deploy keys, and add the printed key **with write access** ticked. The keeper cannot push without it. The private key never leaves the keeper's container, and it is not in the player's repository. If the key leaks, see the stolen-key case in [launcher-hardening.md](launcher-hardening.md), item H-22.

3. Start the player. This runs the checks, makes the workspace once from the clone, and starts the containers. Running `start` again is safe:

   ```
   geldar-play start <id>
   ```

4. Look at it whenever you like:

   ```
   geldar-play player-status <id>
   geldar-play logs <id> [--follow]
   ```

   `player-status` prints what the supervisor and the keeper last wrote: the run, the cost, any hold and its reason. It shows no secret. `logs --follow` keeps printing until you stop it.

5. Pull in upstream template changes when you need them:

   ```
   geldar-play sync <id>
   ```

   The keeper fetches them at its next wake-up, and the supervisor applies them between two runs, never during one. The player needs to be running. See the section above for the rest of the flow.

6. Clear a hold, after you have read its reason and fixed what it names:

   ```
   geldar-play release-hold <id>
   ```

7. Restart or stop. `restart` makes fresh containers, and the workspace and the memory are kept. `stop` stops the containers and keeps the volumes:

   ```
   geldar-play restart <id>
   geldar-play stop <id>
   ```

**What is pushed, and when.** The keeper wakes every `GELDAR_KEEPER_INTERVAL` seconds (600 by default), and at once when a run has ended. Each time it builds the committed state in a clean clone, runs the same gate that checks a session's memory (memory files only, size caps, identity rules, the history checks), and pushes fast-forward only to the default branch. No change, no push. Memory that the last run left uncommitted is saved by the supervisor first, not by the keeper. If the gate or GitHub refuses a push, the player is **held**: the keeper writes a short reason, the supervisor starts no new run, and nothing more is pushed until you run `release-hold`. The hold is the only sign of a refusal, so check `player-status` after a surprise.

The supervisor also has an injection point between runs, reserved for a future helper. Nothing uses it yet.

## Where things are

- Player-facing guide: [template/README.md](../template/README.md), tested by `tests/template/readme.test.ts`.
- Launcher verbs and flags: [launcher/README.md](../launcher/README.md), and the verb line of `launcher/geldar-play`.
- Launcher messages: `launcher/messages.d/*.tsv`.
- Release and signing: [docs/release.md](release.md).
