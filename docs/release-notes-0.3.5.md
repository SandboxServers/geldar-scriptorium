# Kit release notes: kit-v0.3.5 (draft, release is manual)

## Fix: sheet, roster and key delivery never worked on production volumes

`geldar-play start`, `restart` and `sheet-set` copy the stored sheet, roster and instinct key into the supervisor
volume with a throwaway no-network helper. That helper ran as root with CHOWN and FOWNER but without DAC_OVERRIDE. A real
supervisor volume's root is owned `1001:1002` with mode `2750` (`image/geldar-player-entrypoint.sh`), so the helper
could not create `/vol/instinct`, exited 1 and the launcher reported `sheet_failed`. No delivery of any kind has ever
landed in a production volume since the sheet wave, and every player was blocked from `restart` while a host key was
stored. The stubbed-docker launcher tests run the script as the current user, so they could not see it.

The helper now adds DAC_OVERRIDE (still `--network none`, `--cap-drop ALL`, no-new-privileges, one read-only staged
folder and the one volume). `tests/image/helper-deliver.test.ts` runs both launchers against real Docker and a volume
made exactly as production makes it, for key, sheet, roster, all three, key removal and refusals, with a control that
fails without DAC_OVERRIDE.

## Hardening: the delivery script cannot be raced through /vol/instinct

The supervisor owns `/vol/instinct`, so it can pre-create names there and swap names while the root helper writes.
The old script copied to fixed temporary names (`.sheet.tmp`, `.roster.tmp`, `.key.tmp`) and, as root, followed a
symlink or hard link at those names and overwrote and re-owned the target. The script now refuses a `/vol/instinct` that
is a link or not a folder (exit 7, `deliver_unsafe`), enters the folder by inode, checks the staged files, and then
freezes the folder (root:root 0700) while it writes through fresh `mktemp` names and `mv -fT`; a trap gives it back
(1001:1001 0700) on every exit. A helper killed with SIGKILL leaves it root-only until the next start or restart.
The folder is root-only for the length of the copies (about a second), during which the supervisor cannot read or write
`<state>/instinct`; the effect on a running supervisor is described in docs/instinct.md ("The delivery window").
Real-Docker tests plant each case, race the helper with a uid 1001 process and check the folder after every exit.
