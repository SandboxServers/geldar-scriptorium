# The instinct key, held privately on this machine and delivered to the supervisor with the sheet. Sourced; bash 3.2
# syntax only. The key is the secret that makes the instinct step's world connection the world's instinct class
# (header x-geldar-instinct-key), the only one on which `peek` is honoured. Nothing here prints, logs or passes in an
# argument the key text: a refusal names only the rule that was broken. The rules are those of
# packages/instinct/src/keyfile.ts: at most 256 bytes, one trailing LF dropped, then at least 32 characters, each
# printable ASCII 0x21-0x7e (so no space anywhere).

IK_MAX=256
IK_MIN=32

# ik_file: the stored key, directly in the state root next to the host-wide settings.env.
ik_file() {
  printf '%s/instinct-key' "$(state_dir)"
}

# ik_present file: status 0 when something (a link included) is at the path.
ik_present() {
  [ -e "$1" ] || [ -L "$1" ]
}

# ik_check file: status 0 when the file is a usable key. Otherwise status 1 and IK_WHY names the rule, never the text.
ik_check() {
  local f=$1 s b p lf=0 first last a
  IK_WHY=
  if [ -L "$f" ]; then
    IK_WHY='it is a link'
    return 1
  fi
  if [ ! -e "$f" ]; then
    IK_WHY='it does not exist'
    return 1
  fi
  if [ ! -f "$f" ]; then
    IK_WHY='it is not a plain file'
    return 1
  fi
  case $(uname -s) in
    MINGW* | MSYS* | CYGWIN*) ;;
    *)
      # Links above one, another owner or anything that is not a regular file is refused before any read.
      # A find that fails counts as a refusal.
      if ! a=$(find "$f" -maxdepth 0 '(' '!' -type f -o -links +1 -o '!' -user "$(id -u)" ')' 2> /dev/null) || [ -n "$a" ]; then
        IK_WHY='it is not a plain file of yours with one link'
        return 1
      fi
      ;;
  esac
  s=$(wc -c < "$f" 2> /dev/null | tr -d ' ') || s=
  case $s in
    '' | *[!0-9]*)
      IK_WHY='it cannot be read'
      return 1
      ;;
  esac
  if [ "$s" -gt "$IK_MAX" ]; then
    IK_WHY="it is larger than $IK_MAX bytes"
    return 1
  fi
  b=$(tr -d '\000' < "$f" | wc -c | tr -d ' ')
  if [ "$s" != "$b" ]; then
    IK_WHY='it holds a NUL byte'
    return 1
  fi
  if [ "$s" -ge 3 ] && [ "$(head -c 3 "$f" | od -An -tx1 | tr -d ' \n')" = efbbbf ]; then
    IK_WHY='it starts with a byte order mark'
    return 1
  fi
  [ "$s" -eq 0 ] || [ "$(tail -c 1 "$f" | tr -d '\n' | wc -c | tr -d ' ')" != 0 ] || lf=1
  p=$(LC_ALL=C tr -cd '\041-\176' < "$f" | wc -c | tr -d ' ')
  if [ $((s - lf)) -ne "$p" ]; then
    first=$(head -c 1 "$f" | od -An -tx1 | tr -d ' \n')
    last=$(head -c $((s - lf)) "$f" | tail -c 1 | od -An -tx1 | tr -d ' \n')
    if [ "$first" = 20 ] || [ "$last" = 20 ]; then
      IK_WHY='it has a space at the start or the end'
    else
      IK_WHY='it holds a character that is not printable ASCII (0x21 to 0x7e), a space included'
    fi
    return 1
  fi
  if [ "$p" -lt "$IK_MIN" ]; then
    IK_WHY="it is too short (at least $IK_MIN characters)"
    return 1
  fi
  return 0
}

# ik_emit file: the bytes to store (the key file as it is). A failed write is a failed status.
ik_emit() {
  cat -- "$1"
}

# ik_set file: checks the file, then stores it as <state root>/instinct-key (mode 0600, through a temporary file in the
# same folder, renamed into place). The old key stays unless the new one is complete and checked again.
ik_set() {
  local f=$1 dest d tmp
  ik_check "$f" || die 1 ik_bad "$IK_WHY"
  dest=$(ik_file)
  d=$(dirname "$dest")
  private_mkdir "$d"
  [ ! -d "$dest" ] || die 1 ik_failed
  tmp=$(mktemp "$d/instinct-key.XXXXXX") || die 1 ik_failed
  if ! ik_emit "$f" > "$tmp" || ! chmod 600 "$tmp" || ! ik_check "$tmp" || ! mv -f "$tmp" "$dest"; then
    rm -f "$tmp"
    die 1 ik_failed
  fi
  say ik_set "$dest"
}

# ik_status: present and valid, one word each, never the value. Status 0 only for a present, valid key.
ik_status() {
  local f present=no valid=no
  f=$(ik_file)
  if ik_present "$f"; then
    present=yes
    if ik_check "$f"; then valid=yes; else say ik_status_bad "$IK_WHY"; fi
  fi
  printf 'present %s\nvalid %s\n' "$present" "$valid"
  [ "$valid" = yes ]
}

# ik_remove: deletes the host key (a link is removed, never followed). The supervisor volumes keep their copy until
# the next start or restart of each player, which mirrors the host and deletes it.
ik_remove() {
  local f
  f=$(ik_file)
  if ! ik_present "$f"; then
    say ik_remove_none
    return 0
  fi
  { [ ! -d "$f" ] || [ -L "$f" ]; } || die 1 ik_failed
  rm -f "$f" || die 1 ik_failed
  say ik_removed
}

# verb_instinct_key set --file <path> | --status | --remove
verb_instinct_key() {
  case ${1:-} in
    set)
      { [ $# -eq 3 ] && [ "$2" = --file ] && [ -n "$3" ]; } || die 2 usage
      ik_set "$3"
      ;;
    --status)
      [ $# -eq 1 ] || die 2 usage
      ik_status
      ;;
    --remove)
      [ $# -eq 1 ] || die 2 usage
      ik_remove
      ;;
    *) die 2 usage ;;
  esac
}

# ik_step_on: status 0 when GELDAR_INSTINCT resolves to on for this start (the merged settings files win over the shell).
ik_step_on() {
  local on=${GELDAR_INSTINCT:-} i=0
  while [ $i -lt ${#SET_N[@]} ]; do
    if [ "${SET_N[$i]}" = GELDAR_INSTINCT ]; then on=${SET_V[$i]}; fi
    i=$((i + 1))
  done
  [ "$on" = on ]
}

# pl_instinct_key_notice id: a notice (never a block) when the instinct step is on for the start and no key is stored.
pl_instinct_key_notice() {
  ik_step_on || return 0
  ik_present "$(ik_file)" || say ik_missing "$1"
  return 0
}
