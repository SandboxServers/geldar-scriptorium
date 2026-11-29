# Durable per-player and host-wide settings for the instinct step. Twin of lib/settings.sh: the files
# are read as DATA, one NAME=value per line, each checked against a fixed list of names and the same
# value rules as packages/supervisor/src/settings.ts. Nothing here dot-sources or evaluates a file.
# Every comparison is ordinal: PowerShell's -ceq, -in and switch are culture-aware and ignore characters
# such as U+200B, U+00AD and NUL, which the supervisor does not.

$script:SETTING_NAMES = @(
  'GELDAR_INSTINCT', 'GELDAR_INSTINCT_ROLLS', 'GELDAR_INSTINCT_SANITY', 'GELDAR_INSTINCT_FAILURE_CAP',
  'GELDAR_INSTINCT_MAX_PICKS', 'GELDAR_INSTINCT_THINK_P', 'GELDAR_INSTINCT_TIMEOUT', 'GELDAR_INSTINCT_ARM'
)
$script:SETTING_NAME_SET = [System.Collections.Generic.HashSet[string]]::new([string[]]$script:SETTING_NAMES, [System.StringComparer]::Ordinal)

# The merged settings of one start: an ordered list of @{ Name; Value; Source } (source host or player).
$script:SET_LIST = @()

function Test-Same([string]$A, [string]$B) {
  return [string]::Equals($A, $B, [System.StringComparison]::Ordinal)
}

# Test-SettingValue name value: returns the rule text when the value is refused, or $null when allowed.
function Test-SettingValue([string]$Name, [string]$Value) {
  $lo = 0
  $hi = 0
  if ((Test-Same $Name 'GELDAR_INSTINCT') -or (Test-Same $Name 'GELDAR_INSTINCT_ROLLS') -or (Test-Same $Name 'GELDAR_INSTINCT_SANITY')) {
    if ((Test-Same $Value 'on') -or (Test-Same $Value 'off')) { return $null }
    return 'on or off'
  } elseif ((Test-Same $Name 'GELDAR_INSTINCT_FAILURE_CAP') -or (Test-Same $Name 'GELDAR_INSTINCT_MAX_PICKS')) {
    $lo = 1; $hi = 20
  } elseif (Test-Same $Name 'GELDAR_INSTINCT_TIMEOUT') {
    $lo = 1; $hi = 600
  } elseif (Test-Same $Name 'GELDAR_INSTINCT_THINK_P') {
    if ($Value -cmatch '\A(0|1|0\.[0-9]{1,3})\z') { return $null }
    return '0, 1 or a decimal such as 0.25 (up to three digits after the point)'
  } elseif (Test-Same $Name 'GELDAR_INSTINCT_ARM') {
    if ($Value -cmatch '\A[a-z][a-z0-9-]{0,30}\z') { return $null }
    return 'a lowercase name of letters, digits and dashes, starting with a letter, 31 characters at most'
  } else {
    return 'a known setting'
  }
  $rule = "a whole number from $lo to $hi"
  if ($Value -cnotmatch '\A[0-9]{1,9}\z') { return $rule }
  $n = [int64]$Value
  if ($n -lt $lo -or $n -gt $hi) { return $rule }
  return $null
}

# Set-SettingEntry name value source: adds to the merged list, or replaces the earlier value of that name.
function Set-SettingEntry([string]$Name, [string]$Value, [string]$Source) {
  $at = -1
  for ($i = 0; $i -lt $script:SET_LIST.Count; $i++) { if (Test-Same $script:SET_LIST[$i].Name $Name) { $at = $i; break } }
  $entry = @{ Name = $Name; Value = $Value; Source = $Source }
  if ($at -lt 0) {
    $script:SET_LIST = @($script:SET_LIST) + @(, $entry)
  } else {
    $copy = @($script:SET_LIST)
    $copy[$at] = $entry
    $script:SET_LIST = $copy
  }
}

# Get-SettingFile id: the settings file of a player, or of the host when the id is empty.
function Get-SettingFile([string]$Id) {
  if ($Id) { return Join-Path (Get-PlayerDir $Id) 'settings.env' }
  return Join-Path (Get-StateDir) 'settings.env'
}

# Read-SettingFile file source: reads one file into the merged list. A link, a file that is not plain,
# a BOM, a NUL byte, a line that is not NAME=value, an unknown or repeated name or a refused value dies,
# naming the file (and the line, where there is one).
function Read-SettingFile([string]$File, [string]$Source) {
  $item = Get-Item -LiteralPath $File -Force -ErrorAction SilentlyContinue
  if (-not $item) { return }
  if ($item.PSIsContainer -or ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
    Die 1 setting_corrupt_file $File 'not a plain file'
  }
  if (-not $IsWindows) {
    # Links above one, or another owner, are refused (find takes a numeric uid).
    # Anything that is not a regular file (a FIFO, socket or device) is refused before any read.
    # A find that fails counts as a refusal.
    $extra = @(& find $item.FullName -maxdepth 0 '(' '!' -type f -o -links +1 -o '!' -user ([string](& id -u)) ')' 2> $null)
    if ($LASTEXITCODE -ne 0 -or $extra.Count -gt 0) { Die 1 setting_corrupt_file $File 'not a plain file' }
  }
  $bytes = [System.IO.File]::ReadAllBytes($item.FullName)
  if ($bytes.Length -eq 0) { return }
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    Die 1 setting_corrupt $File '1' 'unknown name'
  }
  if ([Array]::IndexOf($bytes, [byte]0) -ge 0) { Die 1 setting_corrupt_file $File 'it holds a NUL byte' }
  $text = [System.Text.UTF8Encoding]::new($false, $false).GetString($bytes)
  $lines = $text.Split("`n")
  if ($text.EndsWith("`n")) { $lines = @($lines | Select-Object -SkipLast 1) }
  $ln = 0
  $seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
  foreach ($line in $lines) {
    $ln++
    $eq = $line.IndexOf('=')
    if ($eq -lt 0) { Die 1 setting_corrupt $File "$ln" 'not NAME=value' }
    $n = $line.Substring(0, $eq)
    $v = $line.Substring($eq + 1)
    if (-not $script:SETTING_NAME_SET.Contains($n)) { Die 1 setting_corrupt $File "$ln" 'unknown name' }
    if (-not $seen.Add($n)) { Die 1 setting_corrupt $File "$ln" 'repeated name' }
    $rule = Test-SettingValue $n $v
    if ($rule) { Die 1 setting_corrupt $File "$ln" "$n must be $rule" }
    Set-SettingEntry $n $v $Source
  }
}

# Read-PlayerSettings id: the host file, then the player file over it, into the merged list.
function Read-PlayerSettings([string]$Id) {
  $script:SET_LIST = @()
  Read-SettingFile (Get-SettingFile '') 'host'
  Read-SettingFile (Get-SettingFile $Id) 'player'
}

# Write-PlayerSettingsReport id: one line of the settings that came from files, and a notice when the step is on.
function Write-PlayerSettingsReport([string]$Id) {
  if ($script:SET_LIST.Count -eq 0) { return }
  $parts = @()
  $on = $false
  foreach ($e in $script:SET_LIST) {
    $parts += "$($e.Name)=$($e.Value) ($($e.Source))"
    if ((Test-Same $e.Name 'GELDAR_INSTINCT') -and (Test-Same $e.Value 'on')) { $on = $true }
  }
  Say setting_active $Id ($parts -join ' ')
  if ($on) { Say setting_instinct_on $Id $Id }
}

# Save-SettingFile file label: writes the merged list to the file (owner-only, through a temporary
# file), or removes the file when the list is empty.
function Save-SettingFile([string]$File, [string]$Label) {
  if ($script:SET_LIST.Count -eq 0) {
    Remove-Item -LiteralPath $File -Force -ErrorAction SilentlyContinue
    return
  }
  $dir = Split-Path -Parent $File
  New-PrivateDir $dir
  $tmp = Join-Path $dir ('settings.' + [guid]::NewGuid().ToString('N') + '.tmp')
  try {
    $body = (($script:SET_LIST | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join "`n") + "`n"
    [System.IO.File]::WriteAllBytes($tmp, [System.Text.UTF8Encoding]::new($false).GetBytes($body))
    Set-PlayerOwnerOnly $tmp '(F)'
    [System.IO.File]::Move($tmp, $File, $true)
  } catch {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    Die 1 setting_failed $Label
  }
}

# Verb-setting <id|--all> (--list | --unset NAME | NAME value)
function Verb-setting {
  if ($args.Count -lt 2) { Die 2 usage }
  $scope = [string]$args[0]
  $second = [string]$args[1]
  $mode = 'set'
  if (Test-Same $second '--list') {
    if ($args.Count -ne 2) { Die 2 usage }
    $mode = 'list'
  } elseif (Test-Same $second '--unset') {
    if ($args.Count -ne 3) { Die 2 usage }
    $mode = 'unset'
  } elseif ($args.Count -ne 3) {
    Die 2 usage
  }
  if ($mode -ceq 'unset') {
    if (-not $script:SETTING_NAME_SET.Contains([string]$args[2])) { Die 1 setting_bad_name ([string]$args[2]) }
  } elseif ($mode -ceq 'set') {
    if (-not $script:SETTING_NAME_SET.Contains($second)) { Die 1 setting_bad_name $second }
    $rule = Test-SettingValue $second ([string]$args[2])
    if ($rule) { Die 1 setting_bad_value $second $rule }
  }
  if (Test-Same $scope '--all') {
    $label = 'all players'
    $file = Get-SettingFile ''
  } else {
    $label = $scope
    Read-Player $scope
    $file = Get-SettingFile $scope
    if ($mode -cne 'list') { Lock-Acquire $scope }
  }
  $script:SET_LIST = @()
  Read-SettingFile $file 'file'
  switch ($mode) {
    'list' {
      foreach ($e in $script:SET_LIST) { [Console]::Out.Write("$($e.Name)=$($e.Value)`n") }
      if ($script:SET_LIST.Count -eq 0) { Say setting_none $label }
    }
    'set' {
      Set-SettingEntry $second ([string]$args[2]) 'file'
      Save-SettingFile $file $label
      Say setting_set $second ([string]$args[2]) $label
    }
    'unset' {
      $name = [string]$args[2]
      $kept = @($script:SET_LIST | Where-Object { -not (Test-Same $_.Name $name) })
      if ($kept.Count -eq $script:SET_LIST.Count) {
        Say setting_unset_none $name $label
        return
      }
      $script:SET_LIST = $kept
      Save-SettingFile $file $label
      Say setting_unset $name $label
    }
  }
}
