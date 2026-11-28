# The GitHub Copilot harness is local to one player and vendor volume. No repo or world token is mounted.
# Sourced; bash 3.2 syntax only. Nothing here prints or logs the token: a refusal names only its reason.

copilot_container() {
  local id=$1 action=$2
  docker_cmd run --rm --init --read-only --tmpfs /tmp --cap-drop ALL \
    --security-opt no-new-privileges --memory 512m --pids-limit 64 --log-driver none \
    --user 1000:1000 --entrypoint geldar-copilot --network none \
    -v "geldar-cli-$id-copilot:/cli-home" "$PL_KIT_IMAGE" "$action"
}

harness_persistent_key() { if [ "$PL_HARNESS" = copilot ]; then printf copilot_persistent; else printf chatgpt_persistent; fi; }

copilot_ready() { copilot_container "$1" status > /dev/null 2>&1; }

# The script the login helper runs: it moves the staged token into the volume (0600, owner 1000).
# It holds no double quote: the pwsh twin passes it through a cmd shim as one argument.
COPILOT_STORE='umask 077; [ -f /in/token ] || exit 2; cp /in/token /vol/.token.tmp && chown 1000:1000 /vol/.token.tmp && chmod 0600 /vol/.token.tmp && mv -f /vol/.token.tmp /vol/github-token || exit 1'

# copilot_read_token file: prints the token (one trailing newline removed) when the file is a plain file
# holding one line of printable ASCII, 20 to 400 characters. Otherwise dies with copilot_token_file.
copilot_read_token() {
  local f=$1 raw
  { [ -f "$f" ] && [ ! -L "$f" ]; } || die 1 copilot_token_file file
  [ "$(wc -c < "$f" | tr -d ' ')" -le 410 ] || die 1 copilot_token_file size
  raw=$(
    cat -- "$f"
    printf x
  ) || die 1 copilot_token_file file
  raw=${raw%x}
  raw=${raw%$'\n'}
  raw=${raw%$'\r'}
  # The bounds are checked apart from the pattern: a regex repeat count stops at 255 on some systems.
  LC_ALL=C bash -c 're="^[ -~]+$"; [[ $1 =~ $re ]] && [ "${#1}" -ge 20 ] && [ "${#1}" -le 400 ]' _ "$raw" || die 1 copilot_token_file shape
  printf '%s' "$raw"
}

verb_copilot_login() {
  local id tf tmp d tok rc=0
  { [ $# -eq 3 ] && [ "$2" = --token-file ]; } || die 2 usage
  id=$1
  tf=$3
  read_player "$id"
  [ "$PL_HARNESS" = copilot ] || die 1 copilot_wrong_harness
  lock_acquire "$id"
  tok=$(copilot_read_token "$tf") || exit $?
  d=$(player_dir "$id")
  tmp="$d/copilot-in"
  rm -rf "$tmp"
  private_mkdir "$d/copilot-in"
  if ! (
    umask 077
    printf '%s' "$tok" > "$tmp/token"
  ); then rc=1; fi
  tok=""
  if [ "$rc" -eq 0 ]; then
    helper_run player-copilot "geldar-copilot-$id" "$PL_KIT_IMAGE" --network none --user 0:0 \
      --cap-add CHOWN --cap-add FOWNER --cap-add DAC_OVERRIDE -v "$tmp:/in:ro" -v "geldar-cli-$id-copilot:/vol:rw" \
      -- "$COPILOT_STORE" > /dev/null 2>&1 || rc=$?
  fi
  rm -rf "$tmp"
  [ "$rc" -eq 0 ] || die 1 copilot_failed
  say copilot_stored "$id"
}

verb_copilot_status() {
  [ $# -eq 1 ] || die 2 usage
  read_player "$1"
  [ "$PL_HARNESS" = copilot ] || die 1 copilot_wrong_harness
  lock_acquire "$1"
  copilot_ready "$1" || die 1 copilot_no_login "$1"
  say copilot_ready "$1"
}
