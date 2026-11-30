# The character sheet, held privately on this machine (HC-26a). Twin of lib/sheet.sh: nothing here
# prints or logs the sheet text, and a refusal names only its reason.

# The largest sheet the launcher stores, in bytes.
$script:SHEET_MAX = 4096

# The script the delivery helper runs (HC-26b), the twin of SHEET_DELIVER in sheet.sh (same text, same exit codes; see
# the comment there for the frozen-folder design). It holds no quote, double quote or backslash and stays on one line.
$script:SHEET_DELIVER = 'set -f; umask 077; D=/vol/instinct; [ ! -L $D ] || exit 7; [ ! -e $D ] || [ -d $D ] || exit 7; mkdir -p $D || exit 1; cd -P $D || exit 7; [ $(pwd -P) = $D ] || exit 7; unfreeze() { trap : HUP INT TERM; find . -maxdepth 1 -name .new.* ! -type d -delete; chown 1001:1001 . ; chmod 0700 . ; }; trap unfreeze EXIT; die() { exit 1; }; trap die HUP INT TERM; if [ -e /in/sheet.json ]; then geldar-instinct check-sheet /in/sheet.json || exit 2; fi; if [ -e /in/roster.json ]; then [ -f /in/roster.json ] && [ $(wc -c < /in/roster.json) -le 16384 ] || exit 3; fi; if [ -e /in/key ]; then export LC_ALL=C; [ -f /in/key ] && [ ! -L /in/key ] && s=$(wc -c < /in/key) && p=$(tr -cd [:graph:] < /in/key | wc -c) && [ $s -le 256 ] && [ $p -ge 32 ] && { [ $s -eq $p ] || { [ $s -eq $((p + 1)) ] && [ $(tail -c 1 /in/key | od -An -tx1) = 0a ]; }; } || exit 5; fi; chown 0:0 . && chmod 0700 . || exit 1; [ ! -L $D ] && [ $D -ef . ] || exit 7; rm -f ./.sheet.tmp ./.roster.tmp ./.key.tmp; find . -maxdepth 1 -name .new.* ! -type d -delete; if [ -e /in/sheet.json ]; then t=$(mktemp ./.new.XXXXXXXXXX) && cp /in/sheet.json $t && chown -h 1001:1001 $t && chmod 0600 $t && mv -fT $t ./sheet.json || { rm -f $t; exit 1; }; fi; if [ -e /in/roster.json ]; then t=$(mktemp ./.new.XXXXXXXXXX) && cp /in/roster.json $t && chown -h 1001:1001 $t && chmod 0600 $t && mv -fT $t ./roster.json || { rm -f $t; exit 4; }; fi; if [ -e /in/key ]; then t=$(mktemp ./.new.XXXXXXXXXX) && cp /in/key $t && chown -h 1001:1001 $t && chmod 0600 $t && mv -fT $t ./key || { rm -f $t; exit 6; }; fi; if [ ! -e /in/key ]; then rm -f ./key || exit 6; fi'

# Test-SheetFile path id: dies with sheet_bad unless the file is a plain file of 1 to SHEET_MAX
# bytes, valid UTF-8 text whose first non-blank character is {. A link is refused before it is read.
function Test-SheetFile([string]$Path, [string]$Id) {
  $item = $null
  if ($Path) { $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue }
  if (-not $item) { Die 1 sheet_bad $Id 'type' }
  if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { Die 1 sheet_bad $Id 'link' }
  if ($item.PSIsContainer) { Die 1 sheet_bad $Id 'type' }
  if ($item.Length -lt 1 -or $item.Length -gt $script:SHEET_MAX) { Die 1 sheet_bad $Id 'size' }
  $bytes = [System.IO.File]::ReadAllBytes($item.FullName)
  $text = $null
  try {
    $text = [System.Text.UTF8Encoding]::new($false, $true).GetString($bytes)
  } catch {
    $text = $null
  }
  if ($null -eq $text -or $text -notmatch '\A[ \t\r\n]*\{') { Die 1 sheet_bad $Id 'text' }
}

# Save-Sheet id path: checks the file, then copies it to sheet.json in the player's state directory.
# The copy is written to a temporary file, owner-only, and moved into place.
function Save-Sheet([string]$Id, [string]$Path) {
  Test-SheetFile $Path $Id
  $dir = Get-PlayerDir $Id
  New-PrivateDir (Get-StateDir)
  New-PrivateDir $dir
  $tmp = Join-Path $dir ('sheet.' + [guid]::NewGuid().ToString('N') + '.tmp')
  try {
    [System.IO.File]::WriteAllBytes($tmp, [System.IO.File]::ReadAllBytes($Path))
    Set-PlayerOwnerOnly $tmp '(F)'
    [System.IO.File]::Move($tmp, (Join-Path $dir 'sheet.json'), $true)
  } catch {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    Die 1 sheet_bad $Id 'write'
  }
  Say sheet_stored $Id
}

# Verb-sheet_set id file: replaces the stored sheet of a player that already exists, then delivers it
# (and the roster, when one is stored) to the supervisor volume.
function Verb-sheet_set {
  if ($args.Count -ne 2) { Die 2 usage }
  $id = [string]$args[0]
  Read-Player $id
  Lock-Acquire $id
  Save-Sheet $id ([string]$args[1])
  Send-PlayerSheet $id
}
