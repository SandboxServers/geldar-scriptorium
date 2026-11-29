# Durable per-player and host-wide settings for the instinct step. Sourced; bash 3.2 syntax only.
# The files are read as DATA: one NAME=value per line, each line checked against a fixed list of names
# and the same value rules as packages/supervisor/src/settings.ts. Nothing here sources or evals a file.

SETTING_NAMES='GELDAR_INSTINCT GELDAR_INSTINCT_ROLLS GELDAR_INSTINCT_SANITY GELDAR_INSTINCT_FAILURE_CAP GELDAR_INSTINCT_MAX_PICKS GELDAR_INSTINCT_THINK_P GELDAR_INSTINCT_TIMEOUT GELDAR_INSTINCT_ARM'

# The merged settings of one start: parallel lists of name, value and source (host or player).
SET_N=()
SET_V=()
SET_S=()

setting_known() {
  local k
  for k in $SETTING_NAMES; do
    [ "$k" = "$1" ] && return 0
  done
  return 1
}

# setting_check name value: status 0 when the value is allowed. SETTING_RULE names the rule either way.
setting_check() {
  local n=$1 v=$2 lo hi re
  case $n in
    GELDAR_INSTINCT | GELDAR_INSTINCT_ROLLS | GELDAR_INSTINCT_SANITY)
      SETTING_RULE='on or off'
      [ "$v" = on ] || [ "$v" = off ]
      return
      ;;
    GELDAR_INSTINCT_FAILURE_CAP | GELDAR_INSTINCT_MAX_PICKS)
      lo=1 hi=20
      ;;
    GELDAR_INSTINCT_TIMEOUT)
      lo=1 hi=600
      ;;
    GELDAR_INSTINCT_THINK_P)
      SETTING_RULE='0, 1 or a decimal such as 0.25 (up to three digits after the point)'
      re='^(0|1|0\.[0-9]{1,3})$'
      [[ $v =~ $re ]]
      return
      ;;
    GELDAR_INSTINCT_ARM)
      SETTING_RULE='a lowercase name of letters, digits and dashes, starting with a letter, 31 characters at most'
      re='^[a-z][a-z0-9-]{0,30}$'
      [[ $v =~ $re ]]
      return
      ;;
    *)
      SETTING_RULE='a known setting'
      return 1
      ;;
  esac
  SETTING_RULE="a whole number from $lo to $hi"
  re='^[0-9]{1,9}$'
  [[ $v =~ $re ]] || return 1
  [ $((10#$v)) -ge "$lo" ] && [ $((10#$v)) -le "$hi" ]
}

# setting_put name value source: adds to the merged list, or replaces the earlier value of that name.
setting_put() {
  local i=0
  while [ $i -lt ${#SET_N[@]} ]; do
    if [ "${SET_N[$i]}" = "$1" ]; then
      SET_V[i]=$2
      SET_S[i]=$3
      return 0
    fi
    i=$((i + 1))
  done
  SET_N[${#SET_N[@]}]=$1
  SET_V[${#SET_V[@]}]=$2
  SET_S[${#SET_S[@]}]=$3
}

# setting_drop name: removes that name from the merged list. Status 1 when it was not there.
setting_drop() {
  local i=0 found=1 n=() v=() s=()
  while [ $i -lt ${#SET_N[@]} ]; do
    if [ "${SET_N[$i]}" = "$1" ]; then
      found=0
    else
      n[${#n[@]}]=${SET_N[$i]}
      v[${#v[@]}]=${SET_V[$i]}
      s[${#s[@]}]=${SET_S[$i]}
    fi
    i=$((i + 1))
  done
  SET_N=()
  SET_V=()
  SET_S=()
  i=0
  while [ $i -lt ${#n[@]} ]; do
    setting_put "${n[$i]}" "${v[$i]}" "${s[$i]}"
    i=$((i + 1))
  done
  return $found
}

# setting_file id: the settings file of a player, or of the host when the id is empty.
setting_file() {
  if [ -n "$1" ]; then
    printf '%s/settings.env' "$(player_dir "$1")"
  else
    printf '%s/settings.env' "$(state_dir)"
  fi
}

# setting_load_file file source: reads one file into the merged list. A link, a line that is not
# NAME=value, an unknown name or a refused value dies, naming the file and the line.
setting_load_file() {
  local f=$1 src=$2 line n v ln=0 seen=" " a b
  [ -e "$f" ] || [ -L "$f" ] || return 0
  { [ -f "$f" ] && [ ! -L "$f" ]; } || die 1 setting_corrupt_file "$f" 'not a plain file'
  # Links above one, or another owner, are refused (find takes a numeric uid); POSIX hosts only.
  case $(uname -s) in
    MINGW* | MSYS* | CYGWIN*) ;;
    *)
      # Anything that is not a regular file (a FIFO, socket or device) is refused before any read.
      # A find that fails counts as a refusal.
      if ! a=$(find "$f" -maxdepth 0 '(' '!' -type f -o -links +1 -o '!' -user "$(id -u)" ')' 2> /dev/null) || [ -n "$a" ]; then
        die 1 setting_corrupt_file "$f" 'not a plain file'
      fi
      ;;
  esac
  a=$(wc -c < "$f" | tr -d ' ')
  b=$(tr -d '\000' < "$f" | wc -c | tr -d ' ')
  [ "$a" = "$b" ] || die 1 setting_corrupt_file "$f" 'it holds a NUL byte'
  while IFS= read -r line || [ -n "$line" ]; do
    ln=$((ln + 1))
    case $line in
      *=*) ;;
      *) die 1 setting_corrupt "$f" "$ln" 'not NAME=value' ;;
    esac
    n=${line%%=*}
    v=${line#*=}
    setting_known "$n" || die 1 setting_corrupt "$f" "$ln" 'unknown name'
    case $seen in *" $n "*) die 1 setting_corrupt "$f" "$ln" 'repeated name' ;; esac
    seen="$seen$n "
    setting_check "$n" "$v" || die 1 setting_corrupt "$f" "$ln" "$n must be $SETTING_RULE"
    setting_put "$n" "$v" "$src"
  done < "$f"
}

# pl_settings_load id: the host file, then the player file over it, into the merged list.
pl_settings_load() {
  SET_N=()
  SET_V=()
  SET_S=()
  setting_load_file "$(setting_file '')" host
  setting_load_file "$(setting_file "$1")" player
}

# pl_settings_export: the merged values go in the environment, over whatever the shell had.
pl_settings_export() {
  local i=0
  while [ $i -lt ${#SET_N[@]} ]; do
    export "${SET_N[$i]}=${SET_V[$i]}"
    i=$((i + 1))
  done
}

# pl_settings_report id: one line of the settings that came from files, and a notice when the step is on.
pl_settings_report() {
  local i=0 line="" on=0
  [ ${#SET_N[@]} -gt 0 ] || return 0
  while [ $i -lt ${#SET_N[@]} ]; do
    line="$line${line:+ }${SET_N[$i]}=${SET_V[$i]} (${SET_S[$i]})"
    if [ "${SET_N[$i]}" = GELDAR_INSTINCT ] && [ "${SET_V[$i]}" = on ]; then on=1; fi
    i=$((i + 1))
  done
  say setting_active "$1" "$line"
  if [ $on -eq 1 ]; then say setting_instinct_on "$1" "$1"; fi
}

# setting_emit: the merged list as NAME=value lines; a failed write is a failed status.
setting_emit() {
  local i=0
  while [ $i -lt ${#SET_N[@]} ]; do
    printf '%s=%s\n' "${SET_N[$i]}" "${SET_V[$i]}" || return 1
    i=$((i + 1))
  done
}

# setting_store file label: writes the merged list to the file (mode 0600, through a temporary
# file), or removes the file when the list is empty. The old file stays unless the new one is complete.
setting_store() {
  local f=$1 label=$2 d tmp
  if [ ${#SET_N[@]} -eq 0 ]; then
    rm -f "$f"
    return 0
  fi
  d=$(dirname "$f")
  private_mkdir "$d"
  tmp=$(mktemp "$d/settings.XXXXXX") || die 1 setting_failed "$label"
  if ! setting_emit > "$tmp" || ! chmod 600 "$tmp" || ! mv -f "$tmp" "$f"; then
    rm -f "$tmp"
    die 1 setting_failed "$label"
  fi
}

# verb_setting <id|--all> (--list | --unset NAME | NAME value)
verb_setting() {
  local scope=${1:-} label f mode i
  [ $# -ge 2 ] || die 2 usage
  case $2 in
    --list)
      [ $# -eq 2 ] || die 2 usage
      mode=list
      ;;
    --unset)
      [ $# -eq 3 ] || die 2 usage
      mode=unset
      ;;
    *)
      [ $# -eq 3 ] || die 2 usage
      mode=set
      ;;
  esac
  if [ "$mode" = unset ]; then
    setting_known "$3" || die 1 setting_bad_name "$3"
  elif [ "$mode" = set ]; then
    setting_known "$2" || die 1 setting_bad_name "$2"
    setting_check "$2" "$3" || die 1 setting_bad_value "$2" "$SETTING_RULE"
  fi
  if [ "$scope" = --all ]; then
    label='all players'
    f=$(setting_file '')
  else
    label=$scope
    read_player "$scope"
    f=$(setting_file "$scope")
    if [ "$mode" != list ]; then lock_acquire "$scope"; fi
  fi
  SET_N=()
  SET_V=()
  SET_S=()
  setting_load_file "$f" file
  case $mode in
    list)
      i=0
      while [ $i -lt ${#SET_N[@]} ]; do
        printf '%s=%s\n' "${SET_N[$i]}" "${SET_V[$i]}"
        i=$((i + 1))
      done
      if [ ${#SET_N[@]} -eq 0 ]; then say setting_none "$label"; fi
      ;;
    set)
      setting_put "$2" "$3" file
      setting_store "$f" "$label"
      say setting_set "$2" "$3" "$label"
      ;;
    unset)
      if ! setting_drop "$3"; then
        say setting_unset_none "$3" "$label"
        return 0
      fi
      setting_store "$f" "$label"
      say setting_unset "$3" "$label"
      ;;
  esac
}
