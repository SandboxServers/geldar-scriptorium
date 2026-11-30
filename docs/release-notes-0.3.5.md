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

## Hardening: the delivery script never follows a planted link

The supervisor owns `/vol/instinct`, so it can pre-create names there. The old script copied to fixed temporary names
(`.sheet.tmp`, `.roster.tmp`, `.key.tmp`) and, as root, followed a symlink or hard link at those names and
overwrote and re-owned the target. The script now refuses a `/vol/instinct` that is a link, writes through fresh
`mktemp` names, and moves them with `mv -fT`. Real-Docker tests plant each case.
