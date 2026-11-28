# The GitHub Copilot harness is local to one player and vendor volume. No repo or world token is mounted.
# Nothing here prints or logs the token: a refusal names only its reason.
function Invoke-CopilotContainer([string]$Id, [string]$Action) {
  Invoke-Docker run --rm --init --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges `
    --memory 512m --pids-limit 64 --log-driver none --user 1000:1000 --entrypoint geldar-copilot --network none `
    -v "geldar-cli-${Id}-copilot:/cli-home" $script:PL_KIT_IMAGE $Action
}

function Get-HarnessPersistentKey { if ($script:PL_HARNESS -ceq 'copilot') { return 'copilot_persistent' } return 'chatgpt_persistent' }

function Test-CopilotReady([string]$Id) {
  Invoke-CopilotContainer $Id status *> $null
  return $LASTEXITCODE -eq 0
}

# The script the login helper runs: it moves the staged token into the volume (0600, owner 1000).
# It holds no double quote: it passes through a cmd shim as one argument.
$script:COPILOT_STORE = 'umask 077; [ -f /in/token ] || exit 2; cp /in/token /vol/.token.tmp && chown 1000:1000 /vol/.token.tmp && chmod 0600 /vol/.token.tmp && mv -f /vol/.token.tmp /vol/github-token || exit 1'

# Returns the token (one trailing newline removed) when the file is a plain file holding one line of
# printable ASCII, 20 to 400 characters. Otherwise dies with copilot_token_file.
function Read-CopilotToken([string]$Path) {
  $it = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  if (-not $it -or $it.PSIsContainer -or $it.LinkType) { Die 1 copilot_token_file 'file' }
  if ($it.Length -gt 410) { Die 1 copilot_token_file 'size' }
  $raw = [System.Text.Encoding]::Latin1.GetString([System.IO.File]::ReadAllBytes($Path))
  if ($raw.EndsWith("`n")) { $raw = $raw.Substring(0, $raw.Length - 1) }
  if ($raw.EndsWith("`r")) { $raw = $raw.Substring(0, $raw.Length - 1) }
  if (-not [regex]::IsMatch($raw, '^[ -~]{20,400}\z')) { Die 1 copilot_token_file 'shape' }
  return $raw
}

function Verb-copilot_login {
  if ($args.Count -ne 3 -or [string]$args[1] -cne '--token-file') { Die 2 usage }
  $id = [string]$args[0]
  $tf = [string]$args[2]
  Read-Player $id
  if ($script:PL_HARNESS -cne 'copilot') { Die 1 copilot_wrong_harness }
  Lock-Acquire $id
  $tok = Read-CopilotToken $tf
  $d = Get-PlayerDir $id
  $tmp = Join-Path $d 'copilot-in'
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  New-PrivateDir (Join-Path $d 'copilot-in')
  $rc = 0
  try {
    [System.IO.File]::WriteAllBytes((Join-Path $tmp 'token'), [System.Text.Encoding]::ASCII.GetBytes($tok))
  } catch {
    $rc = 1
  }
  $tok = $null
  if ($rc -eq 0) {
    $r = Invoke-PlayerHelper 'copilot' "geldar-copilot-$id" @('--network', 'none', '--user', '0:0', '--cap-add', 'CHOWN', '--cap-add', 'FOWNER', '--cap-add', 'DAC_OVERRIDE', '-v', "${tmp}:/in:ro", '-v', "geldar-cli-${id}-copilot:/vol:rw") $script:COPILOT_STORE
    $rc = $r.Code
  }
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  if ($rc -ne 0) { Die 1 copilot_failed }
  Say copilot_stored $id
}

function Verb-copilot_status {
  if ($args.Count -ne 1) { Die 2 usage }
  $id = [string]$args[0]
  Read-Player $id
  if ($script:PL_HARNESS -cne 'copilot') { Die 1 copilot_wrong_harness }
  Lock-Acquire $id
  if (-not (Test-CopilotReady $id)) { Die 1 copilot_no_login $id }
  Say copilot_ready $id
}
