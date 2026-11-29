# The instinct key, held privately on this machine and delivered to the supervisor with the sheet. Twin of
# lib/instinct-key.sh. The key is the secret that makes the instinct step's world connection the world's instinct
# class (header x-geldar-instinct-key), the only one on which `peek` is honoured. Nothing here prints, logs or passes
# in an argument the key text: a refusal names only the rule that was broken. The rules are those of
# packages/instinct/src/keyfile.ts: at most 256 bytes, one trailing LF dropped, then at least 32 characters, each
# printable ASCII 0x21-0x7e (so no space anywhere). The file is read as bytes and every comparison is ordinal.

$script:IK_MAX = 256
$script:IK_MIN = 32

# Get-InstinctKeyFile: the stored key, directly in the state root next to the host-wide settings.env.
function Get-InstinctKeyFile {
  return Join-Path (Get-StateDir) 'instinct-key'
}

# Test-InstinctKeyPresent path: $true when something (a link included) is at the path.
function Test-InstinctKeyPresent([string]$Path) {
  if (Test-Path -LiteralPath $Path) { return $true }
  return [bool](Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue)
}

# Get-InstinctKeyWhy path: $null when the file is a usable key, otherwise the rule it breaks (never its text).
function Get-InstinctKeyWhy([string]$Path) {
  $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  if (-not $item) { return 'it does not exist' }
  if ($item.LinkType -or ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) { return 'it is a link' }
  if ($item.PSIsContainer) { return 'it is not a plain file' }
  if (-not $IsWindows) {
    # Links above one, another owner or anything that is not a regular file is refused before any read.
    # A find that fails counts as a refusal.
    $extra = @(& find $item.FullName -maxdepth 0 '(' '!' -type f -o -links +1 -o '!' -user ([string](& id -u)) ')' 2> $null)
    if ($LASTEXITCODE -ne 0 -or $extra.Count -gt 0) { return 'it is not a plain file of yours with one link' }
  }
  if ($item.Length -gt $script:IK_MAX) { return "it is larger than $($script:IK_MAX) bytes" }
  $bytes = $null
  try {
    $bytes = [System.IO.File]::ReadAllBytes($item.FullName)
  } catch {
    return 'it cannot be read'
  }
  if ($bytes.Length -gt $script:IK_MAX) { return "it is larger than $($script:IK_MAX) bytes" }
  if ([Array]::IndexOf($bytes, [byte]0) -ge 0) { return 'it holds a NUL byte' }
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    return 'it starts with a byte order mark'
  }
  $end = $bytes.Length
  if ($end -gt 0 -and $bytes[$end - 1] -eq 10) { $end-- }
  $bad = $false
  for ($i = 0; $i -lt $end; $i++) {
    if ($bytes[$i] -lt 0x21 -or $bytes[$i] -gt 0x7e) { $bad = $true; break }
  }
  if ($bad) {
    if ($bytes[0] -eq 0x20 -or ($end -gt 0 -and $bytes[$end - 1] -eq 0x20)) { return 'it has a space at the start or the end' }
    return 'it holds a character that is not printable ASCII (0x21 to 0x7e), a space included'
  }
  if ($end -lt $script:IK_MIN) { return "it is too short (at least $($script:IK_MIN) characters)" }
  return $null
}

# Save-InstinctKey file: checks the file, then stores it as <state root>/instinct-key (owner-only, through a temporary
# file in the same folder, moved into place). The old key stays unless the new one is complete and checked again.
function Save-InstinctKey([string]$From) {
  $why = Get-InstinctKeyWhy $From
  if ($why) { Die 1 ik_bad $why }
  $dest = Get-InstinctKeyFile
  $dir = Split-Path -Parent $dest
  New-PrivateDir $dir
  if (Test-Path -LiteralPath $dest -PathType Container) { Die 1 ik_failed }
  $tmp = Join-Path $dir ('instinct-key.' + [guid]::NewGuid().ToString('N') + '.tmp')
  $stored = $false
  try {
    [System.IO.File]::WriteAllBytes($tmp, [System.IO.File]::ReadAllBytes($From))
    Set-PlayerOwnerOnly $tmp '(F)'
    if (Get-InstinctKeyWhy $tmp) { throw 'the copy is not a key' }
    [System.IO.File]::Move($tmp, $dest, $true)
    $stored = $true
  } catch {
    $stored = $false
  }
  if (-not $stored) {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    Die 1 ik_failed
  }
  Say ik_set $dest
}

# Get-InstinctKeyStatus: present and valid, one word each, never the value. $true only for a present, valid key.
function Get-InstinctKeyStatus {
  $f = Get-InstinctKeyFile
  $present = 'no'
  $valid = 'no'
  if (Test-InstinctKeyPresent $f) {
    $present = 'yes'
    $why = Get-InstinctKeyWhy $f
    if ($why) { Say ik_status_bad $why } else { $valid = 'yes' }
  }
  [Console]::Out.Write("present $present`nvalid $valid`n")
  return (Test-Same $valid 'yes')
}

# Remove-InstinctKey: deletes the host key (a link is removed, never followed). The supervisor volumes keep their copy
# until the next start or restart of each player, which mirrors the host and deletes it.
function Remove-InstinctKey {
  $f = Get-InstinctKeyFile
  if (-not (Test-InstinctKeyPresent $f)) { Say ik_remove_none; return }
  $item = Get-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue
  if ($item -and $item.PSIsContainer -and -not $item.LinkType) { Die 1 ik_failed }
  try {
    if ($item.LinkType) { $item.Delete() } else { Remove-Item -LiteralPath $f -Force -ErrorAction Stop }
  } catch {
    Die 1 ik_failed
  }
  if (Test-InstinctKeyPresent $f) { Die 1 ik_failed }
  Say ik_removed
}

# Verb-instinct_key set --file <path> | --status | --remove
function Verb-instinct_key {
  $first = ''
  if ($args.Count -ge 1) { $first = [string]$args[0] }
  if (Test-Same $first 'set') {
    if ($args.Count -ne 3 -or -not (Test-Same ([string]$args[1]) '--file') -or -not [string]$args[2]) { Die 2 usage }
    Save-InstinctKey ([string]$args[2])
  } elseif (Test-Same $first '--status') {
    if ($args.Count -ne 1) { Die 2 usage }
    if (-not (Get-InstinctKeyStatus)) { exit 1 }
  } elseif (Test-Same $first '--remove') {
    if ($args.Count -ne 1) { Die 2 usage }
    Remove-InstinctKey
  } else {
    Die 2 usage
  }
}

# Test-InstinctStepOn: $true when GELDAR_INSTINCT resolves to on for this start (the merged settings files win over the shell).
function Test-InstinctStepOn {
  $on = [string]$env:GELDAR_INSTINCT
  foreach ($e in $script:SET_LIST) { if (Test-Same $e.Name 'GELDAR_INSTINCT') { $on = [string]$e.Value } }
  return (Test-Same $on 'on')
}

# Write-InstinctKeyNotice id: a notice (never a block) when the instinct step is on for the start and no key is stored.
function Write-InstinctKeyNotice([string]$Id) {
  if (-not (Test-InstinctStepOn)) { return }
  if (-not (Test-InstinctKeyPresent (Get-InstinctKeyFile))) { Say ik_missing $Id }
}
