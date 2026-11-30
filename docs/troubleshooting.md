# Troubleshooting

Every message geldar-play prints has a section below, named by its key in `launcher/messages.d`. A message is printed as `geldar-play: <text>` on stderr. Messages that are not errors are in the table below; every other key has its own section.

## Not a problem

| Key | What it is |
|---|---|
| `usage` | The command line was not in a form the launcher accepts. It prints the usage line and exits, and nothing ran. |
| `created` | The player's repository was made. The message names the next command, `setup`. |
| `created_seeded` | The player was made from the persona you gave. It is already born, so `setup` is not needed; the next command is `play`. |
| `chatgpt_created` | The seeded ChatGPT player was made. Connect it with `chatgpt-login`, list its models with `chatgpt-models`, then select a model before `start`. |
| `copilot_created` | The seeded GitHub Copilot player was made. Store its token with `copilot-login <id> --token-file <path>`, then set a model before `start`. |
| `copilot_stored` | The GitHub Copilot token was written into this player's own volume. The token is never printed. |
| `copilot_ready` | The GitHub Copilot token is present for this player. This is information, not a failure. |
| `public_notice` | The player's repository is public, memory included. This is information, not a failure. |
| `mock_note` | The player was made with --mock. A mock player plays only through the dev-world setting (GELDAR_DEV_MCP_URL) or a world.conf whose address for its shard is the mock's address (`mcp_base_<shard>`, or `mcp_base` when the shard has none). This is information, not a failure. |
| `shard_base_default` | `new` found no separate MCP address (`mcp_base_<shard>`) for the shard you named, so the player gets the default `mcp_base` address. If that shard has its own address, the world.conf on this machine is old or damaged: update the launcher. `new` does not stop. |
| `many_players` | More than three players were started together. Each one uses your plan's limits, so start with one and watch. |
| `dev_world_active` | GELDAR_DEV_MCP_URL is set and valid, so this launch uses a world on your machine. The message repeats the URL. See the testing section. |
| `session_start` | A session is starting. Closing it saves the player's memory. |
| `session_end` | The session has ended. |
| `start_recorded` | The launch starts from the commit named in the message. |
| `recovering` | The last session ended before its memory was saved, and the launcher is saving it now. |
| `stale_cleared` | The workspace of an earlier session is gone, so its leftover state was cleared. |
| `saved` | The memory was saved. The message gives the number of commits. |
| `nothing_to_save` | The session made no changes, so there was nothing to save. |
| `resolved` | The held session was already saved, and its leftovers were cleaned up. |
| `archived` | The player was archived on GitHub and removed from this machine. Your own folder was left alone. |
| `verify_ok` | The check of the session passed, and saving carries on. |
| `upgrade_current` | The kit in the player is already this version, so nothing was changed. |
| `upgrade_done` | The kit upgrade is ready as a pull request. Memory was not touched. Review the pull request before you merge it. |
| `player_started` | The persistent player's containers are started. They run until you stop them. |
| `player_restarted` | The persistent player's containers were recreated. Its workspace and memory are kept. |
| `player_stopped` | The persistent player's containers are stopped. Its volumes are kept. |
| `player_not_held` | The player is not held, so release-hold had nothing to remove. |
| `player_released` | The hold on the persistent player is removed. The next launch may go ahead. |

## The world address and port

`mcp_port` in `launcher/config/world.conf` is the port of the world's MCP, set by the owner. It holds digits only, from 1024 to 65535, with no leading zero. On every port, the host of a player's server address must equal the host of the player's own base. That base is `mcp_base_<shard>` when the player's shard has a non-blank key of that name in world.conf, and `mcp_base` otherwise. Ports 80 and 443 are accepted only on that host, and any other port must also equal `mcp_port`. Blank means only ports 80 and 443 are accepted, and still only on that base's host. When it is set, `mcp_base` carries the same port, for example `https://world.example:18443`.

A refused port is a refusal on purpose. The launcher sends a session only to the address and port the owner named, so a world URL with any other port is refused as `bad_url`, and nothing is created or contacted.

The shard is a label the patron sets in player.json. It is not an authorization boundary: the shard's MCP still checks every `/p/<id>` request against that player's own token. Ports are not per shard: `mcp_port` is shared by all bases, and the port written in a base is not compared with it.

## Testing against a world on your own machine

Set GELDAR_DEV_MCP_URL, in the shell that runs geldar-play only, to exactly `http://host.docker.internal:PORT/p/ID`. PORT is from 1024 to 65535 with no leading zero, and ID is the player's id. The launcher reads the value from the environment only, never from player.json or a file. Its one check is that exact shape, and a wrong value is refused as `dev_world_bad`. The value is not checked against `mcp_base`, it goes straight to the allowlist for that launch, and it is unset for the container.

On Linux, `host.docker.internal` maps to `host-gateway` for the proxy only. That is the Docker bridge address, not 127.0.0.1, so your test server must listen on the bridge address to be reached. A server that listens on every address (the wildcard address) can be reached by other machines on your LAN, so bind it to the bridge address only.

The token travels in clear text over http. Use a separate dev token that only the test world accepts, and never the real world's token.

Each launch prints `dev_world_active` with the URL as a loud reminder that this is a local world. To switch it off, unset GELDAR_DEV_MCP_URL in that shell. While it is set, starting more than one player is refused with `dev_world_single`.

## Messages

### not_yet
What it means. The verb you asked for is not available in this build of geldar-play.
Why it is safe. The launcher stops before it touches any player, so nothing was run or changed.
What to do. Use a verb the README lists.

### bad_player_id
What it means. The player id is not valid. Use lowercase letters, digits and dashes, starting with a letter.
Why it is safe. The launcher checks the id before it looks for any folder, so nothing was read or changed under that name.
What to do. Run the command again with a valid id.

### no_such_player
What it means. There is no player with that id on this machine.
Why it is safe. The launcher only reads the state folder for the id, and it did not create anything.
What to do. Check the spelling, or create the player with the command the message prints.

### locked
What it means. A launch for this player holds its lock. It is running now, or an earlier launch stopped halfway.
Why it is safe. The lock stops two launches from using the same player at once, so the launcher refused to start.
What to do. Close the other session, then try again.

### locked_stale
What it means. The launch that held the lock is gone, but its lock folder was left behind.
Why it is safe. The launcher does not delete the folder itself. It names the folder, so you decide.
What to do. If you are sure nothing is running, remove the folder the message names, then try again.

### missing_tool
What it means. A program the command needs is not installed or is not on the PATH. The message names it and gives a hint.
Why it is safe. The launcher checks for every tool before it starts, so nothing was started.
What to do. Install the named program as the hint says, then try again. Docker also needs Compose v2.

### git_too_old
What it means. The git on this machine is older than 2.40, which the launcher needs.
Why it is safe. The launcher checks the version first and stops, so nothing was started.
What to do. Install git 2.40 or newer, then try again.

### internal_only
What it means. You asked for a verb that is reserved for the launcher's own tests.
Why it is safe. The verb is refused unless the internal test switch is set, so it is not reachable by accident.
What to do. Use the verbs the README lists.

### cli_unsupported
What it means. You asked for the Codex CLI, which is not available yet.
Why it is safe. The launcher refuses the unsupported CLI option before it starts anything.
What to do. Use Claude Code, or select `chatgpt` for a persistent player as described in [ChatGPT setup](chatgpt.md).

### image_unsafe
What it means. The test switch GELDAR_UNSAFE_IMAGE is set, so the launcher is using a kit image that is not pinned by digest.
Why it is safe. This only happens when the internal test switch is also set to 1. A normal run never uses an unpinned image.
What to do. Unset GELDAR_UNSAFE_IMAGE. Use it only in tests.

### image_refused
What it means. The kit image is not pinned by digest, so the launcher did not use it.
Why it is safe. Only an image pinned by digest may run, so the launcher stopped before it started a container.
What to do. Use the released kit image that the launcher configuration names by digest.

### held
What it means. The last session for this player is held. Its memory was not saved, and the message gives the reason.
Why it is safe. The held session is kept, not discarded. The launcher never merges it, and it refuses every launch of this player until the session is resolved.
What to do. Read the reason, then run the resolve command the message prints.

### already_born
What it means. setup already wrote this player's identity, and setup runs only once.
Why it is safe. The launcher refused to overwrite the identity, so the existing one is unchanged.
What to do. Nothing. Run play.

### bad_branch
What it means. The branch recorded for this player is not an allowed name, or the record is missing.
Why it is safe. The launcher refused to start, so no branch was checked out or pushed.
What to do. Correct the recorded branch name to a valid one, then try again.

### export_symlink
What it means. The committed kit files of the player hold a link where a file belongs.
Why it is safe. The launcher will not export a link into the workspace, so nothing was started.
What to do. Replace the link with the real file in the player's repository, commit it, then try again.

### export_attributes
What it means. The player's repository has an attribute that changes how the kit is exported.
Why it is safe. Such a rule would make the exported kit differ from the one that was reviewed, so the launcher stopped.
What to do. Remove the export-ignore or export-subst rule from the repository, commit, then try again.

### bad_state_path
What it means. The folder that holds this player's state has a name the launcher cannot use safely, because it has control characters, a comma or a colon.
Why it is safe. Those characters cannot be passed to the container mounts safely, so nothing was started.
What to do. Move the state folder to a path without those characters. GELDAR_STATE_DIR sets where it is kept.

### dirty
What it means. Your copy of the player has changes that are not saved in git.
Why it is safe. The launcher will not start over uncommitted work, so your edits are untouched.
What to do. Commit the changes or discard them, then try again.

### pull_failed
What it means. The launcher could not bring your copy of the player up to date. The message gives the step that failed.
Why it is safe. The launcher stops before the session starts, so nothing was started or changed on GitHub.
What to do. Check your network and the remote, then try again. Do not force the branch, because the launcher never merges.

### unfinished
What it means. The last session for this player did not finish.
Why it is safe. The launcher keeps the leftover state and does not start a new session over it.
What to do. Run the resolve command the message prints.

### workspace_exists
What it means. A workspace from an earlier session was left behind.
Why it is safe. The launcher does not reuse or delete an unfinished workspace on its own, so nothing was started.
What to do. Run resolve first to see whether a session is held. Then run the resolve command with --discard the message prints, because --discard drops any held session.

### workspace_failed
What it means. The launcher could not prepare the workspace. The message names the step: the kit export, the start bundle, the volume, the staging, a timeout, or the CLI volume.
Why it is safe. The launcher stops before the container starts, so nothing ran and nothing was saved.
What to do. Check that Docker is running and that the disk has room, then try again. If it keeps failing, report the step the message names.

### bad_player_json
What it means. The player.json file for this player is not valid. The message gives the detail.
Why it is safe. The launcher stops before it uses any value from the file.
What to do. Correct the file to the format the README describes, or create the player again.

### harness_unsupported
What it means. The player asks for a program this version cannot run.
Why it is safe. The launcher refuses before it starts a container for the unsupported program.
What to do. Select `claude`, or `chatgpt` for the persistent-player flow, in the player's committed configuration.

### host_path_in_workspace
What it means. The workspace was not isolated from the host, because a host path appeared in it.
Why it is safe. The launcher stopped before the session, so nothing was started in that workspace.
What to do. Do not work around it. Report it to the project with the message text.

### branch_changed
What it means. Your copy of the player is not on its usual branch.
Why it is safe. The launcher will not save to a branch it did not expect.
What to do. Switch back to the usual branch, then try again.

### bad_export_name
What it means. A kit file name cannot be mounted safely.
Why it is safe. The launcher refused before it started, so nothing was mounted.
What to do. Report the file name to the kit maintainers.

### compose_failed
What it means. The container did not start.
Why it is safe. Nothing was saved. The launcher does not retry for you.
What to do. Check that Docker is running, then start the session again.

### run_setting_bad
What it means. A setting for the headless run is not valid. The message names the variable: GELDAR_RUN_PROMPT_FILE, GELDAR_RUN_MAX_TURNS or GELDAR_RUN_MODEL.
Why it is safe. The launcher refused before it started, so nothing was mounted and nothing ran.
What to do. Set that variable again: a full path to the prompt file, a whole number of turns, or a plain model name.

### run_start
What it means. The supervisor started for the player and will keep playing full cycles until it is stopped. A STOP file made by run-stop is cleared at the start; one the supervisor wrote itself (see run_stopped_auto) is not.
Why it is safe. Every cycle is a normal play cycle: the same checks, the same container, the same save step. Nothing is skipped.
What to do. Nothing. Run run-status to see how it is going, or run-stop to end it.

### run_stop_requested
What it means. A STOP file (first line manual) was written in the player's run folder. Nothing says a supervisor is running.
Why it is safe. A running cycle is never cut short. A running supervisor finishes the round, saves it, then stops. With none running the file is cleared at the next start.
What to do. Wait for the supervisor to print that it stopped.

### run_cap_reached
What it means. Today's cost (UTC) reached the daily cap, so the supervisor waits for the next day.
Why it is safe. Nothing runs while it waits. It resumes by itself and can still be stopped.
What to do. Nothing, or raise the cap with GELDAR_RUN_DAILY_CAP_USD and start again.

### run_backoff
What it means. The last cycle failed or ended too quickly, so the supervisor waits longer before the next one. The wait doubles each time, up to a limit.
Why it is safe. Waiting costs nothing, and a good cycle resets the wait.
What to do. Nothing. If it keeps happening, look at run/supervisor.log in the player's state folder.

### run_too_many_failures
What it means. Too many cycles in a row failed, so the supervisor wrote a STOP file (first line auto) and stopped. It will not start again until that file is deleted.
Why it is safe. Nothing more is run, and nothing was lost: each cycle still went through the normal save step.
What to do. Find the cause in run/supervisor.log, fix it, delete the STOP file in the run folder and start again.

### run_already_running
What it means. Another supervisor holds the lock for this player. The message names the lock folder and the process number.
Why it is safe. Two supervisors would run the same player twice, so the second one refused before doing anything.
What to do. Use run-stop to end the first one, or wait for it to finish. If that process is not a supervisor, delete the lock folder named in the message and start again.

### run_status_none
What it means. The player has no run folder, so no supervisor has ever run for it.
Why it is safe. Nothing was changed.
What to do. Start one with run, then ask again.

### run_held
What it means. A cycle ended with the saved session held back (a failed check, or a hold left from before). The supervisor wrote a STOP file (first line auto) and stopped at once.
Why it is safe. Retrying cannot fix a held session, so nothing more is run, and the held bundle and workspace are kept.
What to do. Run geldar-play resolve for the player, then start the run again. Delete the STOP file in the run folder if it is still there.

### run_stopped_auto
What it means. The last run stopped itself (too many failed cycles, or a held session) and left a STOP file whose first line says why.
Why it is safe. The supervisor refused before doing anything.
What to do. Look at the file named in the message and at run/supervisor.log, fix the cause, delete that file and start again.

### run_stopping
What it means. A stop signal arrived (Ctrl-C, a closed terminal or a kill). The supervisor ends after the current round.
Why it is safe. A running cycle is never cut short: its save step finishes and its cost is recorded.
What to do. Wait for the stopped message.

### run_stopped
What it means. The supervisor ended.
Why it is safe. It only ends between cycles, never in the middle of one.
What to do. Nothing. Start it again with run when you want the player to live on.

### bundle_too_large
What it means. The session saved far too much to be packed, so it is kept.
Why it is safe. The launcher did not send the session anywhere, and it stays held for you to look at.
What to do. Run resolve for the player and look at what the session changed.

### bundle_failed
What it means. The session could not be packed up.
Why it is safe. The session is kept, not discarded, and nothing was pushed.
What to do. Run resolve for the player.

### verify_unreadable
What it means. The check of the session gave no clear answer.
Why it is safe. The launcher treats an unclear check as a failed one, so nothing was saved and the session is kept.
What to do. Run resolve for the player.

### verify_rejected
What it means. The check refused the session. The reason lines printed with it say why.
Why it is safe. A rejected session is not saved, and it is kept as held state.
What to do. Read the reason, then run resolve for the player. Do not copy the changes into GitHub by hand.

### recheck_failed
What it means. The second check of the session failed. The message gives the reason.
Why it is safe. The launcher checks again before it saves, so a session that fails the check is not saved.
What to do. Run resolve for the player.

### reason_bad_arguments
What it means. The check could not be started, so nothing was saved.
Why it is safe. The session is kept, and nothing was pushed.
What to do. Run resolve for the player. If this keeps happening, report it to the project.

### reason_verify_error
What it means. The check of the session failed to finish, so nothing was saved.
Why it is safe. The session is kept, and nothing was pushed.
What to do. Run resolve for the player. If this keeps happening, report it to the project.

### reason_bundle_too_large
What it means. The session saved far too much.
Why it is safe. The launcher refused it, and the session is kept.
What to do. Run resolve for the player and look at what the session changed.

### reason_bundle_unreadable
What it means. The session could not be read.
Why it is safe. The launcher did not save anything from an unreadable session, and it is kept.
What to do. Run resolve for the player.

### reason_bundle_refs_unexpected
What it means. The session changed more than its own branch.
Why it is safe. Only the player's own branch may change, so the launcher refused the session.
What to do. Run resolve for the player and remove the extra changes.

### reason_bundle_fetch_failed
What it means. The session could not be brought in safely.
Why it is safe. The launcher did not accept the session, and it is kept.
What to do. Run resolve for the player.

### reason_too_many_commits
What it means. The session made far too many saves.
Why it is safe. The launcher refused it, and it is kept for you to look at.
What to do. Run resolve for the player and check the session's work.

### reason_not_fast_forward
What it means. The session rewrote saves that were made before.
Why it is safe. Earlier saves are never rewritten, so the launcher refused the session.
What to do. Run resolve for the player. Do not force a push.

### reason_merge_commit
What it means. The session joined two lines of saves together, which is not allowed.
Why it is safe. The launcher never merges, so it refused the session.
What to do. Run resolve for the player and keep the saves in one line.

### reason_identity_mismatch
What it means. The session saved under a name that is not the player.
Why it is safe. Saves must come from the player, so the launcher refused the session.
What to do. Run resolve for the player and check who made the saves.

### reason_identity_changed
What it means. The session changed who the player is.
Why it is safe. The identity is written once, so the launcher refused the change.
What to do. Run resolve for the player. Report it to the project if the change was not yours.

### reason_path_not_allowed
What it means. The session changed a file that a player may not change.
Why it is safe. The launcher refused the session, so that file is unchanged.
What to do. Run resolve for the player and remove the change to that file.

### reason_symlink_not_allowed
What it means. The session added a link where a file belongs.
Why it is safe. The launcher refused the link, so nothing was saved.
What to do. Run resolve for the player and replace the link with the real file.

### reason_gitlink_not_allowed
What it means. The session added a folder that is really another repository.
Why it is safe. The launcher refused it, so nothing was saved.
What to do. Run resolve for the player and remove that folder from the session.

### reason_executable_not_allowed
What it means. The session made a file runnable.
Why it is safe. The launcher refused the file mode, so nothing was saved.
What to do. Run resolve for the player and clear the executable bit.

### reason_bad_mode
What it means. The session saved a file in a form that is not allowed.
Why it is safe. The launcher refused the file, so nothing was saved.
What to do. Run resolve for the player and save the file in its plain form.

### recheck_case_collision
What it means. A name in the session differs from a name you already have only by upper and lower case. The message names the pair.
Why it is safe. Names like these can overwrite each other on some systems, so the launcher refused the session.
What to do. Run resolve for the player and rename one of the two files.

### fetch_failed
What it means. The session could not be brought in from GitHub safely.
Why it is safe. Nothing was saved, and the session is kept.
What to do. Check the network, then run resolve for the player.

### push_failed
What it means. The launcher could not send the memory to GitHub.
Why it is safe. Nothing is lost. The session is kept and held.
What to do. Check the network and your GitHub access, then run resolve for the player.

### host_moved
What it means. Your copy of the player changed during the session.
Why it is safe. The launcher would not save over a copy that moved, so nothing was saved and the session is kept.
What to do. Look at what changed in your copy, then run resolve for the player.

### ff_failed
What it means. The memory reached GitHub, but your copy could not be brought up to date.
Why it is safe. The saved commits are on GitHub, and the launcher did not rewrite your copy.
What to do. Run resolve for the player to bring your copy up to date.

### no_world
What it means. No world address is set in `launcher/config/world.conf`. The shipped file sets it, so this means the value was blanked.
Why it is safe. The launcher refused before it created anything.
What to do. The owner sets the world address in `launcher/config/world.conf`. A player cannot set it.

### private_list_unset
What it means. The list of private-only shards is not set, so the launcher cannot check whether this shard needs a private repository.
Why it is safe. The launcher says so instead of guessing which shards need a private repository.
What to do. Ask the owner to set `private_only_shards`, or pass --private yourself.

### private_required
What it means. The shard needs a private repository, so the message asks for --private.
Why it is safe. The launcher refused to create a public repository for it, so nothing was created.
What to do. Run new again with --private. A public repository needs an explicit --public.

### repo_exists
What it means. A player with that name already exists on this machine.
Why it is safe. Nothing was created, and the existing player is untouched.
What to do. Choose another name, or use the existing player.

### gh_failed
What it means. GitHub did not finish a step of making the repository. The message names the step: create, template, add, commit or push.
Why it is safe. Nothing was kept on this machine: the launcher removed its local folder for the attempt.
What to do. Check that gh is signed in and has access. If the step was add, commit or push, the repository was already made on GitHub, so read the message after this one before you try again.

### clone_timeout
What it means. GitHub did not finish making the repository in time.
Why it is safe. The launcher stopped waiting after five checks and removed its local folder, so no half-made clone is left here.
What to do. Check the repository on GitHub. If it is there, follow repo_on_github before you run new again.

### repo_on_github
What it means. The repository player-<id> was made on GitHub, but a later step failed, so the local folder was removed.
Why it is safe. The launcher did not write the player's state, so no half-made player is left on this machine.
What to do. Delete the repository player-<id> on GitHub, then run new for the same id again. While the repository is still there, the next new stops at the create step.

### repo_bad
What it means. The value given to --repo is not owner/name. The owner has letters, digits and dashes (up to 39); the name has letters, digits and . _ - (up to 100); the name is not . or .., and --repo is given once.
Why it is safe. The launcher refused the option before it called GitHub, so nothing was created.
What to do. Give the value as owner/name, for example SandboxServers/player-mmpr-pink.

### repo_missing
What it means. The repository given to --repo was not found, or gh cannot see it. The message names it.
Why it is safe. The launcher stopped before it cloned or changed anything.
What to do. Check the spelling and that gh is signed in with access to that repository, then run new again.

### repo_visibility
What it means. The repository given to --repo has a different visibility from the one asked for. The message names the repository, its visibility and the requested one.
Why it is safe. The launcher stopped before it cloned or changed anything.
What to do. Pass --public or --private to match the repository, or change the repository's visibility on GitHub first.

### repo_not_empty
What it means. The repository given to --repo must hold at least one of README.md, LICENSE and .gitignore, and nothing else, at the top level. It holds other files, or a link in place of one of those names, or it has no commit yet, or gh could not list its files.
Why it is safe. The launcher fills only a repository it has verified as nearly empty. It stopped before it changed anything on GitHub (a local clone it made is removed), and it never force-pushes.
What to do. Give the repository its first commit with one initial README (GitHub offers this when you create it), or remove the extra files on GitHub, then run new again.

### adopt_failed
What it means. A step failed after new cloned the repository given to --repo (the message names it: clone, template, add, commit or push). The repository may already hold the first commit for the player, for example when a push was cut off by the time limit.
Why it is safe. The launcher removed its local folder and wrote no state, and it never force-pushes. It does not delete a repository that was there before.
What to do. Look at the repository on GitHub. If it holds the player's files, clear it (delete the files and commit, or recreate the repository with its initial README), then run new again. If it holds only the README, run new again.

### template_unpinned
What it means. The template repository has no kit-v tag at all (a tag kit-v followed by a version), so new --repo has nothing fixed to copy from. When it has a stable kit-v tag, new and upgrade use the newest stable one; when it has only prereleases (for example 0.1.0-rc7), they use the newest prerelease.
Why it is safe. The launcher stopped before it cloned or changed anything.
What to do. Ask the owner to release the template, or try again later.

### kit_version_bad
What it means. The --kit-version value is not an exact version (MAJOR.MINOR.PATCH, with an optional -prerelease such as -rc7), it is given more than once, or it is given without --repo.
Why it is safe. The launcher refused the option before it called GitHub, so nothing was created.
What to do. Give --kit-version once, together with --repo, as a version such as 0.1.0 or 0.1.0-rc7. Leave it out to take the newest stable kit version.

### kit_version_unknown
What it means. The template repository has no kit-v tag with the version given to --kit-version. The message names the version.
Why it is safe. The launcher checked the template's tags before it cloned or changed anything.
What to do. Check the version against the template's tags (kit-v<version>), or leave --kit-version out to take the newest kit version.

### template_too_big
What it means. The template holds more than 2000 files or more than 20 MB, so new --repo refused to copy it.
Why it is safe. The launcher removed its local clone and changed nothing on GitHub.
What to do. Tell the owner: the template release is not the size the launcher expects.

### bad_shard
What it means. The shard name is not allowed.
Why it is safe. The launcher checked the name before it created anything.
What to do. Use lowercase letters, digits and dashes.

### bad_url
What it means. The world address is not allowed. It must use http or https and a host name only.
Why it is safe. The launcher refused the address before it created anything.
What to do. The owner corrects the address in `launcher/config/world.conf`. A port is allowed only when it is the `mcp_port`.

### bad_token
What it means. The token file is not valid. It needs one line of 16 to 200 letters, digits, or `. _ ~ -`. The line may start with `GELDAR_MCP_TOKEN=` (the form Geldar writes); any other prefix is refused.
Why it is safe. The launcher refused the file before it created anything.
What to do. Replace the file with a token in that form. Never paste a token into a chat or a commit.

### setup_empty
What it means. setup finished without writing who the player is.
Why it is safe. The launcher reports the identity as still empty, so the player is not treated as set up.
What to do. Run setup for the player again, and write who the player is when it asks.

### resolve_diverged
What it means. origin has moved on since the session was held. The held session cannot be added without a merge, and the launcher never merges. The exit code is 3.
Why it is safe. The launcher did not merge or change GitHub, and the held session is still held.
What to do. Keep the held work by merging it yourself outside the launcher. resolve --discard drops the whole held session.

### resolve_host_changed
What it means. Your copy changed since the session was held, so the held session cannot be added. The exit code is 3.
Why it is safe. The launcher did not overwrite your copy, and the held session remains.
What to do. Look at your copy. Use resolve --discard only if you are willing to lose the held session.

### resolve_nothing
What it means. Nothing is held for this player.
Why it is safe. There was nothing to resolve, so nothing changed.
What to do. Nothing. Start play as usual.

### discarded
What it means. The held session was dropped with resolve --discard. The message gives the number of commits lost.
Why it is safe. The launcher drops only what you asked it to drop, and it reports the count.
What to do. The commits were never pushed and cannot be recovered by the launcher. Check the count is what you expected.

### not_pushed
What it means. Your copy is not the same as GitHub's. It has unsaved changes, or changes that are not pushed.
Why it is safe. The launcher refused to archive, so GitHub and your copy are untouched.
What to do. Save and push your changes, then run archive again.

### archive_confirm
What it means. The launcher asks you to type the confirmation text, which is archive followed by the player id.
Why it is safe. Archiving stops play and removes the player from this machine, so the launcher needs the exact words. Nothing was archived.
What to do. Type the exact text to confirm, or stop.

### archive_target
What it means. The origin of the player is not a player repository on GitHub.
Why it is safe. The launcher does not archive a repository it does not recognise, so nothing was archived.
What to do. Check the origin of the player's copy. It must point at the player's repository.

### archive_held
What it means. The player has a held or unfinished session.
Why it is safe. Archiving would lose that session, so the launcher refused.
What to do. Run resolve for the player, then archive again.

### dup_player
What it means. The same player id is listed twice.
Why it is safe. The launcher refused before any session started.
What to do. List each player once.

### persona_missing
What it means. The persona directory does not hold memory/identity.md and memory/goals.md for the player. The message names the directory.
Why it is safe. Nothing was created.
What to do. Give a directory that holds both files, then run the command again.

### persona_bad
What it means. The persona files were refused. The reason is in brackets: size means over the byte cap (8192 bytes for identity.md, 4096 for goals.md); control means a control character; utf8 means not valid UTF-8; invisible means an invisible code point; link means a symbolic link; hardlink means a file with more than one hard link; type means not a plain file or folder; empty means an empty file; twice means the option was given twice.
Why it is safe. The files are checked before anything is written, so nothing was created.
What to do. Fix the named problem in the persona files, then run the command again.

### sheet_stored
What it means. The character sheet was copied into the private state folder of this player on this machine, as sheet.json with owner-only access.
Why it is safe. The sheet is not in the player repository, and nothing has been delivered to the player yet.
What to do. Nothing is needed. Run sheet-set again with a new file to replace the stored sheet.

### sheet_bad
What it means. The sheet file was refused, and the reason is in brackets: link means a symbolic link; type means not a plain file; size means empty or over 4096 bytes; text means not UTF-8 text whose first character is {; write means the copy into the state folder failed; twice means --sheet was given twice.
Why it is safe. The file is checked before anything is written, so a refusal changes nothing. The sheet text is never printed.
What to do. Fix the named problem in the sheet file, which must be a plain UTF-8 JSON file of at most 4096 bytes, then run the command again.

### sheet_failed
What it means. The stored sheet could not be put in place before the start, so the start was refused. The throwaway helper that copies it into the supervisor volume failed.
Why it is safe. Compose was never called, so nothing started or changed on the player. One exception: the delivery helper may have been killed (exit 137 from an out-of-memory kill or `docker kill`, which shows here), and a killed helper can leave the instinct folder in the supervisor volume root-only until the next start or restart repairs it.
What to do. Check that Docker is running and the kit image is present, then run the command again. If it repeats, run sheet-set with the sheet file again. The helper runs as root with only the CHOWN, FOWNER and DAC_OVERRIDE capabilities; before kit-v0.3.5 it lacked DAC_OVERRIDE, so on a real supervisor volume (owned 1001:1002, mode 2750) it could not create the instinct folder and every delivery failed here. Update the launcher to 0.3.5 or later.

### roster_failed
What it means. The stored roster could not be put in place before the start, so the start was refused.
Why it is safe. Compose was never called, so nothing started or changed on the player.
What to do. Check that Docker is running, then run the command again. The roster file is a plain JSON file of at most 16 KiB.

### setting_bad_name
What it means. The name is not one of the eight instinct settings the launcher manages (GELDAR_INSTINCT and its ROLLS, SANITY, FAILURE_CAP, MAX_PICKS, THINK_P, TIMEOUT and ARM variants).
Why it is safe. The name is checked before anything is written, so nothing changed.
What to do. Use one of the listed names, in capitals.

### setting_bad_value
What it means. The value breaks the rule for that setting, which the message states (on or off, a whole number in a range, a probability, or an arm name). Shell characters, quotes and line breaks are never accepted.
Why it is safe. The value is checked before anything is written, and it is never run or expanded.
What to do. Give a value that follows the stated rule.

### setting_set
What it means. The setting is stored in the settings file of that player (or of all players with --all), owner-only.
Why it is safe. A file in the private state folder; a start reads it as data. Nothing was started or changed in a running player.
What to do. Run restart for a running player so it takes effect. Remove it with setting --unset.

### setting_unset
What it means. The setting was removed from that settings file.
Why it is safe. Only the stored line changed. A running player keeps its values until restart.
What to do. Nothing is needed. Run restart for a running player to apply it.

### setting_unset_none
What it means. That setting was not stored in the file, so there was nothing to remove.
Why it is safe. Nothing was changed.
What to do. Run setting <id> --list to see what is stored.

### setting_none
What it means. No settings are stored for that player (or for all players with --all).
Why it is safe. Nothing was changed.
What to do. Nothing is needed. Use setting to store one.

### setting_corrupt
What it means. A settings file holds a line the launcher refuses: it is not NAME=value, the name is not allowed, or the value breaks its rule. The message names the file and the line.
Why it is safe. The file is read as data and checked before anything starts, so nothing was started or changed. A line is never skipped silently.
What to do. Open the named file, fix or delete that line (or delete the whole file), then run the command again. The setting command itself cannot repair it, because it reads the file first. A name that appears twice in one file is also refused.

### setting_corrupt_file
What it means. A settings file is not a plain file the launcher will read: it is a link, a folder, a FIFO, socket or device, has more than one hard link, belongs to another user, or holds a NUL byte. The message says which. The hard-link, owner and file-type checks run on Linux and macOS, not on Windows. A file that starts with a byte-order mark is reported as setting_corrupt at line 1, unknown name.
Why it is safe. The file is checked before it is read, so nothing was started or changed.
What to do. Delete the named file and set the values again with the setting command.

### setting_failed
What it means. The settings file could not be written.
Why it is safe. The old file is replaced only when the new one is complete, so nothing was changed.
What to do. Check that the state folder exists and has room, then run the command again.

### setting_active
What it means. Start or restart used these settings from the settings files (host means the file for all players, player means the player's own file). They win over the same names in your shell.
Why it is safe. It is information only. The values are not secrets.
What to do. Nothing is needed. Change them with setting.

### setting_instinct_on
What it means. A settings file turns the instinct step on for this player, so the supervisor runs it before each waking.
Why it is safe. It is information only. The step is off unless a file or the shell turns it on.
What to do. To turn it off, run setting <id> --unset GELDAR_INSTINCT (or set it to off) and restart.

### ik_set
What it means. The instinct key was stored in the state folder. The message names the file, never the key.
Why it is safe. The file is owner-only, and the key text was not printed or logged.
What to do. Nothing is needed. The key goes to the supervisor at the next start or restart. The world must hold the same key in its own key file.

### ik_bad
What it means. The key file you gave was refused, and the message names the rule: a link or a file that is not plain, a second hard link or another owner, a file over 256 bytes, a NUL byte, a byte-order mark, a space at either end, a character that is not printable ASCII (0x21 to 0x7e, so no space inside either), or fewer than 32 characters. One newline at the end is allowed. The link, owner and file-type checks run on Linux and macOS, not on Windows.
Why it is safe. The file is checked before anything is written, so the stored key, if any, is unchanged. The message never repeats the key.
What to do. Put the key alone in a plain file (32 or more characters from ! to ~, no spaces), then run instinct-key set --file again.

### ik_failed
What it means. The instinct key could not be written, or the new copy did not pass the check.
Why it is safe. The old key is replaced only when the new one is complete, so nothing was changed.
What to do. Check that the state folder exists and has room, then run the command again.

### ik_status_bad
What it means. A key file is stored but it is not valid, and the message names the rule it breaks.
Why it is safe. It is information only. The instinct step makes no world call without a valid key.
What to do. Replace it with instinct-key set --file, or delete it with instinct-key --remove.

### ik_stored_bad
What it means. Start or restart found a stored instinct key that does not pass the check (the message names the rule), so it did not start the player.
Why it is safe. The check ran before any container or compose call, so nothing was started or changed.
What to do. Run instinct-key set --file with a good key file, or delete it with instinct-key --remove, then start again.

### ik_deliver_bad
What it means. The helper container refused the staged instinct key when it checked it again before installing it.
Why it is safe. Nothing was installed and the player was not started.
What to do. Run instinct-key --status, replace the key with instinct-key set --file if it is not valid, then start again.

### deliver_timeout
What it means. The delivery helper (the throwaway container that copies the sheet, roster and instinct key into the supervisor volume) did not finish in 120 seconds and was killed, so the start was refused. A killed helper cannot give the volume's instinct folder back: it may be left owned by root with mode 0700 (the folder is held that way while the helper writes).
Why it is safe. Nothing was started or changed on the player. But a supervisor that is already running keeps running against that folder: it cannot read it, so the instinct step passes to the model with an error reason, and a supervisor on the chatgpt or local harness with GELDAR_INSTINCT_SANITY on stops its run at the next waking (an unguarded call in sanity.ts, to be fixed in a later kit).
What to do. Run start or restart again as soon as Docker is responsive: the next helper run restores the folder when it exits. If the helper times out again, check that Docker is healthy and the kit image is present.

### deliver_unsafe
What it means. The delivery helper found that the instinct folder in the supervisor volume is a symbolic link, is not a folder, or was swapped while it was delivered to, and refused to write there (exit 7). Only the supervisor can make such a link or swap.
Why it is safe. Nothing was written, deleted or started. The helper refuses before it freezes or touches the folder. (When it does write, it holds the folder root-only so the supervisor cannot swap a name, writes through fresh temporary names and renames them over the final names; a trap gives the folder back on every exit. A helper killed with SIGKILL cannot restore it: the next start or restart does.)
What to do. Ask the owner to look at the volume's instinct folder (it should be a plain folder owned by uid 1001), remove the link, then start again.

### ik_deliver_failed
What it means. The helper container could not install the instinct key in the supervisor volume.
Why it is safe. The key is installed through a temporary file and a rename, so an old key is not half-replaced, and the player was not started.
What to do. Check that Docker is running and the kit image is present, then start again. Launchers before 0.3.5 failed here (as sheet_failed) on every real volume because the helper lacked the DAC_OVERRIDE capability; update the launcher.

### ik_removed
What it means. The instinct key was deleted from this host.
Why it is safe. Nothing was started or stopped. Each player's copy in its supervisor volume is deleted at that player's next start or restart; until then a running supervisor keeps using the key it already has.
What to do. Restart the players that should stop using the key, and remove the key from the world's key file too.

### ik_remove_none
What it means. No instinct key was stored on this host.
Why it is safe. Nothing was changed.
What to do. Nothing is needed.

### ik_missing
What it means. GELDAR_INSTINCT is on for this player but the host has no instinct key, so any copy in the supervisor volume was deleted at this start and the step will not run: it reports no_key, makes no call to the world, and the model runs as usual. When the step is on the delivery container runs at every start and restart, even with no key, sheet or marker, so a lost marker cannot keep an old copy alive.
Why it is safe. It is a notice only; the start went ahead. The volume copy mirrors the host, so without a host key the step has no key and never reads the world. `start` on a player that is already running is `up -d` and does not recreate its containers, so a running supervisor keeps its already-started waking, and the key it read, until a `restart` recreates them.
What to do. Store a key with instinct-key set --file, put the same key in the world's key file, then restart. Or turn the step off with setting.

### dev_world_bad
What it means. GELDAR_DEV_MCP_URL is set, but it is not exactly `http://host.docker.internal:PORT/p/ID` with PORT from 1024 to 65535 and no leading zero.
Why it is safe. The launcher refused before any lock, state or Docker call, so nothing ran.
What to do. Correct the value to that shape, or unset it. The testing section explains the rest.

### dev_world_single
What it means. GELDAR_DEV_MCP_URL names one player's world, and you started more than one player.
Why it is safe. The launcher refused before any session started.
What to do. Start one player at a time while the variable is set.

### upgrade_downgrade
What it means. The kit release is older than the kit in the player. The message gives both versions.
Why it is safe. The launcher does not move a player to an older kit, so nothing was changed.
What to do. Wait for a newer release.

### upgrade_no_release
What it means. No kit release was found in the template repository.
Why it is safe. The launcher had nothing to use, so nothing was changed.
What to do. Try again later. The release may not be published yet.

### upgrade_bad_release
What it means. The kit release did not pass the checks.
Why it is safe. The launcher did not use it, so nothing in the player changed.
What to do. Wait for a corrected release. Do not copy kit files in by hand.

### upgrade_branch_exists
What it means. The upgrade branch already exists in the player's repository.
Why it is safe. The launcher did not overwrite it.
What to do. Look at that branch. Remove it by hand only if you do not need it, then run the upgrade again.

### upgrade_held
What it means. A held session is waiting for this player, so the upgrade cannot start.
Why it is safe. The launcher refused, and the held session is kept.
What to do. Run resolve for the player, then run the upgrade again.

### upgrade_pr_failed
What it means. The upgrade branch was pushed, but the pull request could not be made.
Why it is safe. Memory was not touched, and the branch is on GitHub for you to review.
What to do. Open the pull request by hand from that branch.

### upgrade_push_failed
What it means. The upgrade branch could not be pushed to GitHub.
Why it is safe. Nothing was changed in the player's memory, and the player's branch was not touched.
What to do. Check the network and your GitHub access, then run the upgrade again.

### upgrade_pushed
What it means. The upgrade branch is pushed, but the GitHub CLI (gh) is not installed, so no pull request was made.
Why it is safe. Memory was not touched. The branch only holds the new kit files on GitHub.
What to do. Open the pull request by hand from that branch on GitHub, or install gh and run the upgrade again.

### upgrade_dirty
What it means. The player's copy has unsaved changes, or could not be brought up to date.
Why it is safe. The launcher stopped before it changed any branch.
What to do. Commit or discard the changes, make sure the copy is up to date, then run the upgrade again.

### upgrade_verify
What it means. The launcher prints a cosign command that checks the signature of the kit image.
Why it is safe. The launcher does not merge anything. The command lets you check the image first.
What to do. Run the command, which needs cosign installed. Merge the pull request only if the check passes.

### auth_set_prompt
What it means. The launcher is asking you to paste the shared login token. Nothing you type is shown on screen.
Why it is safe. The token is read without echo, is never written to the screen or to a log, and is stored in one file that only your account can read.
What to do. If you have no token yet, run `claude setup-token` once, copy what it prints, and paste it here. You can also pipe it in or give a file with `--token-file`, but the hidden prompt is safer: a piped token or a token file can stay in shell history or on disk, so delete the token file after use and avoid `bash -x`.

### auth_set_done
What it means. The shared login token is stored in one private file on this machine. Every player started from now on uses it, so no player needs to sign in again.
Why it is safe. The file is readable by your account only. The token reaches a player's container only as an environment variable of the compose process, never on a command line.
What to do. Nothing. Run `auth-status` to check it, or `auth-clear` to remove it.

### auth_status_set
What it means. A shared login token is stored and its file and folder are owner only. Players use it instead of a login of their own.
Why it is safe. The command never shows the token or any part of it.
What to do. Nothing. Run `auth-clear` if you want players to sign in on their own again.

### auth_status_not_set
What it means. No shared login token is stored (or the stored file is not valid). Each player signs in on their own, as before.
Why it is safe. Nothing is shared, so nothing is at risk.
What to do. Run `claude setup-token` once, then `auth-set`, if you want one login for every player on this machine.

### auth_status_open_mode
What it means. A shared login token is stored, but its file or folder can be read by other accounts on this machine.
Why it is safe. The command did not change anything and did not show the token.
What to do. Run `auth-set` again with the token: it writes a fresh owner-only file. If other accounts could have read the old file, replace the token as well by running `claude setup-token` again.

### auth_status_invalid
What it means. A shared login file is present but it is not a valid token (two lines, a trailing space, a byte order mark, a NUL byte, or over 400 characters), so it is not used.
Why it is safe. The command did not change anything and did not show the file's content.
What to do. Run `claude setup-token`, then `geldar-play auth-set`. Or run `auth-clear` so each player signs in on their own.

### auth_stored_invalid
What it means. A session start found a shared login file that is not valid, or whose file or folder can be read by others. It was not passed to the player, which then asks for a login of its own.
Why it is safe. Nothing is sent to the container from a file that is not valid or not private.
What to do. Run `claude setup-token`, then `geldar-play auth-set`. If a session fails to sign in with a stored token, the token may be revoked or expired: run `claude setup-token` again, then `geldar-play auth-set`. Run `auth-clear` to fall back to a login for each player.
### auth_cleared
What it means. The stored shared login token file was removed (or there was none).
Why it is safe. Players that already signed in on their own keep their own login. A removed file does not revoke the token itself.
What to do. To revoke the token itself, run `claude setup-token` again or use the account's settings. Run `auth-set` to store a new one.

### auth_bad_token
What it means. What was given is not a usable token. It must be exactly one line of 20 to 400 letters, digits and the characters `.`, `_`, `~` and `-`. Spaces, an equals sign or a second line are refused.
Why it is safe. Nothing was stored and the old token, if any, is unchanged. The refused text is not shown.
What to do. Run `claude setup-token`, copy only the token it prints, and run `auth-set` again.

### player_remote_bad
What it means. The keeper of the persistent player cannot push its work, because the clone's origin is not a GitHub repository this launcher can use. Only github.com addresses are accepted.
Why it is safe. The launcher checks the address before it starts any container, so nothing was pushed and nothing was started.
What to do. Point the clone's origin at the player's GitHub repository, then start the player again.

### player_ws_failed
What it means. The workspace volume for the persistent player could not be made from the host clone.
Why it is safe. The launcher removed the half-made volume, so nothing was started and the clone was not changed.
What to do. Check that Docker is running and that the clone is readable, then start the player again.

### player_no_key
What it means. The persistent player has no deploy key yet, so the keeper cannot push.
Why it is safe. The launcher refused before any container started, so nothing was pushed or changed.
What to do. Run deploy-key for the player, add the printed public key to its repository with write access, then start again.

### player_no_token
What it means. The persistent player has no MCP token file, so it cannot reach its world.
Why it is safe. The launcher refused before any container started. No token was read or printed.
What to do. Store the player's token, then start the player again.

### player_no_login
What it means. No shared Claude login is stored, so the player cannot run its harness.
Why it is safe. The launcher refused before any container started. The stored login, if any, was not printed.
What to do. Run auth-set to store the login, then start the player again.

### player_no_status
What it means. One part of player-status could not be read. The message names the part: supervisor or keeper. The player may not have started yet, or its volume may be missing.
Why it is safe. player-status only reads files and prints nothing secret. The other parts are still shown.
What to do. Start the player, then run player-status again. If it stays the same, look at the player's logs.

### player_held
What it means. The persistent player is held, and the reason is printed after it. A hold stops every launch until it is released.
Why it is safe. A held player runs no session, so nothing new was saved or pushed. Its supervisor waits and starts sessions again once the hold is released.
What to do. Read the reason, fix what it names, then run release-hold to clear the hold.

### player_stop_upstream
What it means. The supervisor of the persistent player stopped after its upstream sync failed, and the reason is printed after it. It idles until the stop is cleared, and it starts again once the stop is removed.
Why it is safe. The stopped supervisor runs no session, so nothing new was saved or pushed. The player's workspace and memory are kept.
What to do. Read the reason, fix what it names, then run release-hold to clear the stop.

### player_key_failed
What it means. The deploy key for the persistent player could not be made.
Why it is safe. The new key was made in its own folder and was not moved into place, so an old key, if there is one, is kept.
What to do. Check that ssh-keygen works on this machine or that Docker is running, then run deploy-key again.

### player_key_chown_failed
What it means. The new deploy key for the persistent player was made, but it could not be handed to the keeper, which must be able to read it.
Why it is safe. The key was removed and not moved into place, so an old key, if there is one, is kept, and nothing was pushed with the new key.
What to do. Check that Docker can run the kit image on this machine, then run deploy-key again.

### player_key_rotated
What it means. A new deploy key was made for the persistent player, and the public key is printed above this line.
Why it is safe. Nothing was pushed with the new key yet. The old key no longer works for the keeper once the new one is in place.
What to do. Add the new public key to the player's repository with write access, and remove the old one there.

### player_key_add
What it means. The public key printed above is the deploy key of the persistent player. This message only tells you what to do with it.
Why it is safe. Printing the public key shows no secret: the private key stays in the player's folder.
What to do. Add the public key to the player's repository as a deploy key with write access.

### player_release_failed
What it means. The hold on the persistent player could not be removed, so it is still set.
Why it is safe. The hold stays in place, so no launch goes ahead.
What to do. Check that Docker is running, then run release-hold again.

### player_not_running
What it means. The persistent player is not running: its keeper or its supervisor is stopped, so there is no one to take a sync request. Nothing was asked of it.
Why it is safe. The launcher refused before it touched the player's volumes, so nothing changed.
What to do. Start the player, wait until both containers run, then run sync again.

### player_sync_requested
What it means. The sync request was left for the keeper of the persistent player. The keeper fetches the upstream changes at its next wake-up, and the supervisor applies them between runs.
Why it is safe. A sync never changes the workspace during a run. A change that cannot be applied is held with its reason, as any hold is.
What to do. Wait for the next run to start, then run player-status to see the upstream result of the keeper and the supervisor.

### player_sync_failed
What it means. The sync request for the persistent player could not be written into the keeper's state, so the keeper was not asked to fetch.
Why it is safe. Nothing changed: no fetch ran and the workspace is as it was.
What to do. Check that Docker is running, then run sync again.

### pull_done
What it means. The clone of the player is up to date with its repository.
Why it is safe. The pull only fast-forwards: it refuses a clone with changes or on another branch, and it never rewrites history.
What to do. Nothing. Run player-status or start the player to continue.

### chatgpt_no_login
What it means. This player's ChatGPT login is missing or unusable.
Why it is safe. The launcher refused before starting the persistent player, and no credentials were printed.
What to do. Run `geldar-play chatgpt-login <id>` on the Docker host and approve plan usage in the browser, then retry `start`.

### chatgpt_wrong_harness
What it means. A ChatGPT account command was used for a player whose committed harness is not `chatgpt`.
Why it is safe. No login container started and no stored account was changed.
What to do. Use the player's existing provider, or commit `"harness": "chatgpt"` and select an account model before starting it. See [ChatGPT setup](chatgpt.md).

### chatgpt_failed
What it means. ChatGPT sign-in or model listing failed, for example because access was declined or the connection failed.
Why it is safe. An unverified account cannot replace valid credentials, and a failed model listing starts no world session.
What to do. Check Docker, the network and ChatGPT account eligibility. Retry the account command; stop the player before reconnecting its account.

### chatgpt_persistent
What it means. The ChatGPT provider was requested through a birth, single-day or host run command it does not support.
Why it is safe. No ChatGPT mind is launched through the Claude-only session path.
What to do. Seed the persona first, connect its account, select a model and use `start`, `stop` and `restart`.

### chatgpt_persona
What it means. A new ChatGPT player was requested without a seeded persona.
Why it is safe. No remote player repository was created for this incomplete request.
What to do. Supply `--persona-dir` with the player's identity and goals. ChatGPT players use the persistent-player flow rather than interactive `setup`.

### chatgpt_no_model
What it means. No usable ChatGPT model has been selected for this player.
Why it is safe. The persistent player was not started, and no Claude model or API billing fallback was substituted.
What to do. Run `chatgpt-models <id>`, then commit a returned slug as `declared_model` in `player.json`, or set `GELDAR_RUN_MODEL` before starting it.

### local_unavailable
What it means. The local harness was requested with `--cli local`. This release does not offer it.
Why it is safe. Nothing was created, started or changed, and no remote call was made.
What to do. Create the player without `--cli local`. Nothing in this release sets up a local player for you.

### local_persistent
What it means. A local player was asked to run `play` or `run`. Local players are persistent.
Why it is safe. No local mind was launched through the Claude-only session path.
What to do. Seed the persona first, set the model and the model server, then use `start`, `stop` and `restart`.

### local_no_model
What it means. No usable model name is set for this local player.
Why it is safe. The persistent player was not started, and no other model was substituted.
What to do. Set `declared_model` in `player.json` to the model name your server serves and commit it, or set `GELDAR_RUN_MODEL` before starting it.

### local_no_endpoint
What it means. No model server is stored for this local player: its `local/base-url` file in the player's state folder is missing, empty or a link.
Why it is safe. The launcher refused before starting the persistent player. The server's address is kept outside the repository, so nothing was written to it.
What to do. Put the model server's base URL in `local/base-url` in the player's state folder, as a single line, then retry `start`. Nothing in this release writes that file for you.

### local_no_context
What it means. This local player has no usable `context_tokens` setting in its committed `player.json`.
Why it is safe. The persistent player was not started, and no default context size was assumed.
What to do. Set `context_tokens` to the context size your model server serves, a whole number from 1024 to 2000000, and commit it.

### copilot_no_login
What it means. This player has no GitHub Copilot token stored, so it cannot start.
Why it is safe. The persistent player was not started and nothing was sent anywhere.
What to do. Run `geldar-play copilot-login <id> --token-file <path>` with a file that holds the token on one line, then retry `start`. Check it with `geldar-play copilot-status <id>`.

### copilot_wrong_harness
What it means. A GitHub Copilot command was used for a player whose committed harness is not `copilot`.
Why it is safe. The launcher refuses before it touches any volume.
What to do. Use the player's existing provider, or commit `"harness": "copilot"` in its `player.json` first.

### copilot_failed
What it means. The GitHub Copilot token could not be written into the player's volume.
Why it is safe. The token file stays where you left it, and the throwaway container had no network.
What to do. Check that Docker is running and the disk has room, then run `copilot-login` again.

### copilot_token_file
What it means. The token file was refused. The message names the reason: not a plain file, too large, or not one line of printable characters 20 to 400 long.
Why it is safe. Nothing was changed and the token is never printed.
What to do. Save only the token, on one line, in a plain file, and pass its path with `--token-file`.

### copilot_persistent
What it means. The GitHub Copilot provider was requested through a birth, single-day or host run command it does not support.
Why it is safe. No Copilot mind is launched through the Claude-only session path.
What to do. Use `start`, `stop` and `restart` for this player.

### copilot_persona
What it means. A new GitHub Copilot player was requested without a seeded persona.
Why it is safe. The launcher stops before it creates anything.
What to do. Supply `--persona-dir` with the player's identity and goals.

### copilot_no_model
What it means. No usable model has been selected for this GitHub Copilot player.
Why it is safe. The persistent player was not started.
What to do. Commit a model name as `declared_model` in `player.json`, or set `GELDAR_RUN_MODEL` before starting it.
