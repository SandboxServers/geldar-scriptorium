# The character sheet, held privately on this machine (HC-26a). Sourced; bash 3.2 syntax only.
# Nothing here prints or logs the sheet text: a refusal names only its reason.

# The largest sheet the launcher stores, in bytes.
SHEET_MAX=4096

# sheet_check file id: dies with sheet_bad unless the file is a plain file of 1 to SHEET_MAX bytes,
# valid UTF-8 text whose first non-blank character is {. Links are refused before anything is read.
sheet_check() {
  local f=$1 id=$2 size
  [ ! -L "$f" ] || die 1 sheet_bad "$id" link
  [ -f "$f" ] || die 1 sheet_bad "$id" type
  size=$(wc -c < "$f" 2> /dev/null | tr -d ' ') || size=0
  [ -n "$size" ] || size=0
  if [ "$size" -lt 1 ] || [ "$size" -gt "$SHEET_MAX" ]; then
    die 1 sheet_bad "$id" size
  fi
  perl -0777 -ne 'use Encode (); my $t = $_; exit 1 unless eval { Encode::decode("UTF-8", $t, Encode::FB_CROAK | Encode::LEAVE_SRC); 1 }; exit($t =~ /\A[ \t\r\n]*\{/ ? 0 : 1);' "$f" ||
    die 1 sheet_bad "$id" text
}

# sheet_store id file: checks the file, then copies it to sheet.json in the player's state
# directory. The copy is written through a temporary file (mode 0600) and renamed into place.
sheet_store() {
  local id=$1 f=$2 d tmp
  sheet_check "$f" "$id"
  d=$(player_dir "$id")
  private_mkdir "$d"
  tmp=$(mktemp "$d/sheet.XXXXXX") || die 1 sheet_bad "$id" write
  if ! cat -- "$f" > "$tmp" || ! chmod 600 "$tmp" || ! mv -f "$tmp" "$d/sheet.json"; then
    rm -f "$tmp"
    die 1 sheet_bad "$id" write
  fi
  say sheet_stored "$id"
}

# The script the delivery helper runs (HC-26b). Exit 2 a refused sheet, 3 a refused roster (not a regular file, or
# over 16 KiB), 5 a refused key (a plain file of 256 bytes at most, one trailing LF, then 32 or more printable ASCII
# characters), 7 an unsafe instinct folder (a link or not a folder), 1, 4 or 6 a failed copy or install. With no staged
# key it deletes the volume's key (the volume mirrors the host).
# The supervisor (uid 1001) owns /vol/instinct and could swap a name in it while root writes, so the script enters the
# folder with cd -P, FREEZES it (root:root 0700) for the writes and, once frozen, checks again that /vol/instinct is not a
# link and is the very folder it holds (-ef). A trap restores 1001:1001 0700 when the script exits after it entered the
# folder (exit codes 2 to 6, the re-check's 7, TERM, HUP and INT, which exit 1); exit 7 before that point, and a failed
# mkdir, touch nothing. A SIGKILLed helper cannot restore it: the folder stays root-only until the next helper run, which
# restores it when it exits. A chmod without FSETID drops setgid, so the restored mode is 0700.
# It holds no quote, double quote or backslash: the pwsh twin passes it through a cmd shim as one argument.
SHEET_DELIVER='set -f; umask 077; D=/vol/instinct; [ ! -L $D ] || exit 7; [ ! -e $D ] || [ -d $D ] || exit 7; mkdir -p $D || exit 1; cd -P $D || exit 7; [ $(pwd -P) = $D ] || exit 7; unfreeze() { trap : HUP INT TERM; find . -maxdepth 1 -name .new.* ! -type d -delete; chown 1001:1001 . ; chmod 0700 . ; }; trap unfreeze EXIT; die() { exit 1; }; trap die HUP INT TERM; if [ -e /in/sheet.json ]; then geldar-instinct check-sheet /in/sheet.json || exit 2; fi; if [ -e /in/roster.json ]; then [ -f /in/roster.json ] && [ $(wc -c < /in/roster.json) -le 16384 ] || exit 3; fi; if [ -e /in/key ]; then export LC_ALL=C; [ -f /in/key ] && [ ! -L /in/key ] && s=$(wc -c < /in/key) && p=$(tr -cd [:graph:] < /in/key | wc -c) && [ $s -le 256 ] && [ $p -ge 32 ] && { [ $s -eq $p ] || { [ $s -eq $((p + 1)) ] && [ $(tail -c 1 /in/key | od -An -tx1) = 0a ]; }; } || exit 5; fi; chown 0:0 . && chmod 0700 . || exit 1; [ ! -L $D ] && [ $D -ef . ] || exit 7; rm -f ./.sheet.tmp ./.roster.tmp ./.key.tmp; find . -maxdepth 1 -name .new.* ! -type d -delete; if [ -e /in/sheet.json ]; then t=$(mktemp ./.new.XXXXXXXXXX) && cp /in/sheet.json $t && chown -h 1001:1001 $t && chmod 0600 $t && mv -fT $t ./sheet.json || { rm -f $t; exit 1; }; fi; if [ -e /in/roster.json ]; then t=$(mktemp ./.new.XXXXXXXXXX) && cp /in/roster.json $t && chown -h 1001:1001 $t && chmod 0600 $t && mv -fT $t ./roster.json || { rm -f $t; exit 4; }; fi; if [ -e /in/key ]; then t=$(mktemp ./.new.XXXXXXXXXX) && cp /in/key $t && chown -h 1001:1001 $t && chmod 0600 $t && mv -fT $t ./key || { rm -f $t; exit 6; }; fi; if [ ! -e /in/key ]; then rm -f ./key || exit 6; fi'

# verb_sheet_set id file: replaces the stored sheet of a player that already exists, then delivers it
# (and the roster, when one is stored) to the supervisor volume.
verb_sheet_set() {
  [ $# -eq 2 ] || die 2 usage
  read_player "$1"
  lock_acquire "$1"
  sheet_store "$1" "$2"
  pl_deliver_sheet "$1"
}
