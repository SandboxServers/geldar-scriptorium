# new: create a player repository from the template and record it (decision 11, 0011).
# Dot-sourced; the twin of lib/new.sh.

$GP_GROUPS += 'new'

# Sleeps n seconds; GELDAR_SLEEP replaces n under GELDAR_INTERNAL=1.
function Invoke-GpSleep([double]$Seconds) {
  $s = Get-GatedEnv 'GELDAR_SLEEP'
  if ($s -match '^[0-9.]+\z') { $Seconds = [double]::Parse($s, [cultureinfo]::InvariantCulture) }
  Start-Sleep -Seconds $Seconds
}

# A base address: scheme and host only; the host rules are those of Test-McpUrl. The optional
# shard is the one whose base this is (Read-Player checks a shard's URL the same way).
function Test-BaseUrl([string]$Url, [string]$Shard = '') {
  if (-not [regex]::IsMatch($Url, '^https?://[^/@?# ]+\z')) { return $false }
  return (Test-McpUrl "$Url/p/x" -Base -Shard $Shard)
}

# Reads the token file: one line, trimmed, nothing after it. Returns the token.
function Read-TokenFile([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { Die 1 bad_token }
  # A leading byte-order mark or any NUL byte (UTF-16 has them) is refused, as the bash twin does.
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Count -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { Die 1 bad_token }
  if ($bytes -contains 0) { Die 1 bad_token }
  $lines = [System.Text.UTF8Encoding]::new($false).GetString($bytes).Split("`n")
  for ($i = 1; $i -lt $lines.Count; $i++) {
    if ($lines[$i].TrimEnd("`r") -ne '') { Die 1 bad_token }
  }
  $line = $lines[0].TrimEnd("`r").Trim()
  # A Geldar token file reads GELDAR_MCP_TOKEN=<value>; the bare value is accepted too.
  if ($line.StartsWith('GELDAR_MCP_TOKEN=', [StringComparison]::Ordinal)) { $line = $line.Substring(17) }
  if (-not [regex]::IsMatch($line, '^[A-Za-z0-9._~-]{16,200}\z')) { Die 1 bad_token }
  return $line
}

# player.json from the template with the three values replaced, line by line (not ConvertTo-Json:
# its indent and key order differ, and the diff against the template must be three lines).
function Write-PlayerJson([string]$Path, [string]$Id, [string]$Shard, [string]$Url) {
  $utf8 = [System.Text.UTF8Encoding]::new($false)
  $lines = [System.IO.File]::ReadAllText($Path, $utf8).Split("`n")
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $l = $lines[$i]
    if ($l.StartsWith('  "player_id": ', [StringComparison]::Ordinal)) { $l = "  `"player_id`": `"$Id`"," }
    elseif ($l.StartsWith('  "shard": ', [StringComparison]::Ordinal)) { $l = "  `"shard`": `"$Shard`"," }
    elseif ($l.StartsWith('  "mcp_url": ', [StringComparison]::Ordinal)) { $l = "  `"mcp_url`": `"$Url`"," }
    elseif ($l.StartsWith('  "harness": ', [StringComparison]::Ordinal)) { $l = "  `"harness`": `"$script:GP_CLI`"," }
    elseif ($l.StartsWith('  "declared_model": ', [StringComparison]::Ordinal) -and $script:GP_CLI -cin @('chatgpt', 'copilot')) { $l = '  "declared_model": "",' }
    $lines[$i] = $l
  }
  [System.IO.File]::WriteAllText("$Path.new", ($lines -join "`n"), $utf8)
  Move-Item -LiteralPath "$Path.new" -Destination $Path -Force
}

# Shard and visibility rules (0015). Returns 'private' or 'public'.
function Get-Visibility([string]$Shard, [string]$Vis, [string]$Mock) {
  $list = Get-GatedEnv 'GELDAR_PRIVATE_SHARDS_TEST'
  if (-not $list) { $list = Get-WorldConf 'private_only_shards' }
  if (-not $list) {
    Say private_list_unset
    if (-not $Mock -and -not $Vis) { Die 1 private_required $Shard }
  } else {
    foreach ($s in $list.Split([string[]]@(',', ' '), [StringSplitOptions]::RemoveEmptyEntries)) {
      if ($s -ceq $Shard -and $Vis -cne 'private') { Die 1 private_required $Shard }
    }
  }
  if ($Vis -ceq 'private') { return 'private' }
  return 'public'
}

# A file only the current user can read, restricted before the token is written into it.
function Write-TokenFile([string]$Path, [string]$Token) {
  $utf8 = [System.Text.UTF8Encoding]::new($false)
  [System.IO.File]::WriteAllText($Path, '', $utf8)
  if ($IsWindows) {
    $sid = '*' + [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & icacls.exe $Path /inheritance:r /grant:r "${sid}:(F)" *> $null
    if ($LASTEXITCODE -ne 0) {
      Remove-Item -LiteralPath $Path -Force
      Die 1 bad_token
    }
  } else {
    [System.IO.File]::SetUnixFileMode($Path, 'UserRead,UserWrite')
  }
  [System.IO.File]::WriteAllText($Path, "$Token`n", $utf8)
}

# Runs a quiet bounded command in the given working directory; returns the exit code.
function Invoke-InDir([string]$Dir, [object[]]$Words) {
  $saved = [Environment]::CurrentDirectory
  try {
    [Environment]::CurrentDirectory = $Dir
    return (Invoke-BoundedQuiet 120 @Words)
  } finally {
    [Environment]::CurrentDirectory = $saved
  }
}

# --- persona files (new --persona-dir; owner provisioning only) ---

# Code points the persona refuses as invisible: the set packages/git/src/message.ts strips beyond
# the controls, plus the tag characters and the variation selectors, plus the blank-looking
# characters (no-break and ideographic spaces, invisible operators, filler glyphs) that the bash
# twin's blank-line test would otherwise count as content.
function Test-PersonaInvisible([int]$Cp) {
  return (($Cp -ge 0x200B -and $Cp -le 0x200F) -or ($Cp -ge 0x2028 -and $Cp -le 0x202E) -or
    ($Cp -ge 0x2066 -and $Cp -le 0x2069) -or $Cp -eq 0x061C -or $Cp -eq 0xFEFF -or $Cp -eq 0x2060 -or
    $Cp -eq 0x00AD -or ($Cp -ge 0xE0000 -and $Cp -le 0xE007F) -or ($Cp -ge 0xFE00 -and $Cp -le 0xFE0F) -or
    ($Cp -ge 0xE0100 -and $Cp -le 0xE01EF) -or $Cp -eq 0x00A0 -or $Cp -eq 0x3000 -or
    ($Cp -ge 0x2061 -and $Cp -le 0x2064) -or ($Cp -ge 0x206A -and $Cp -le 0x206F) -or
    $Cp -eq 0x180E -or $Cp -eq 0x3164 -or $Cp -eq 0xFFA0 -or $Cp -eq 0x2800)
}

# One path component: it must exist ($Kind 'dir' or 'file'), not be a link or reparse point, and
# have the right type. A missing component is persona_missing; any other fault persona_bad.
function Test-PersonaPath([string]$Path, [string]$Kind, [string]$Id, [string]$Dir) {
  $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  if (-not $item) { Die 1 persona_missing $Dir $Id }
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { Die 1 persona_bad $Id link }
  $isDir = [bool]($item.Attributes -band [IO.FileAttributes]::Directory)
  if (($Kind -ceq 'dir') -ne $isDir) { Die 1 persona_bad $Id type }
  if (-not $isDir) {
    $bad = $true
    if ($IsWindows) {
      # LinkType does not show hard links on Windows; fsutil lists every name of the file.
      # A non-zero exit (for example a non-NTFS volume) is refused too: fail closed as hardlink.
      try {
        $names = @(& fsutil hardlink list $item.FullName 2>$null)
        $bad = ($LASTEXITCODE -ne 0 -or @($names | Where-Object { $_ -and $_.Trim() }).Count -gt 1)
      } catch { $bad = $true }
    } else {
      # GNU stat, then BSD stat, like new.sh; anything but a number of 1 is refused.
      $n = ''
      foreach ($fmt in @(@('-c', '%h'), @('-f', '%l'))) {
        try {
          $out = (& stat @fmt $item.FullName 2>$null | Select-Object -First 1)
          if ($LASTEXITCODE -eq 0 -and "$out".Trim() -match '^[0-9]+$') { $n = "$out".Trim(); break }
        } catch {}
      }
      $bad = ($n -eq '' -or [int64]$n -gt 1)
    }
    if ($bad) { Die 1 persona_bad $Id hardlink }
  }
  return $item
}

# Reads and validates one persona file; returns the bytes to store (CRLF turned into LF, no BOM).
# The bytes are read as bytes and decoded strictly, never through the console code page.
function Read-PersonaFile([string]$Path, [int]$Max, [bool]$IsIdentity, [string]$Id, [string]$Dir) {
  $item = Test-PersonaPath $Path 'file' $Id $Dir
  if ($item.Length -lt 1 -or $item.Length -gt $Max) { Die 1 persona_bad $Id size }
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  try {
    $text = [System.Text.UTF8Encoding]::new($false, $true).GetString($bytes)
  } catch {
    Die 1 persona_bad $Id utf8
  }
  $text = $text.Replace("`r`n", "`n")
  $invisible = $false
  $i = 0
  while ($i -lt $text.Length) {
    $cp = [char]::ConvertToUtf32($text, $i)
    $i += $(if ($cp -gt 0xFFFF) { 2 } else { 1 })
    if ($cp -eq 0x0A -or $cp -eq 0x09) { continue }
    if ($cp -le 0x1F -or ($cp -ge 0x7F -and $cp -le 0x9F)) { Die 1 persona_bad $Id control }
    if (Test-PersonaInvisible $cp) { $invisible = $true }
  }
  if ($invisible) { Die 1 persona_bad $Id invisible }
  if ($IsIdentity) {
    # What setup would see: whitespace-only lines and the line "# Identity" dropped.
    # ASCII blanks only, the same test as the bash twin's grep under LC_ALL=C.
    $kept = @($text.Split("`n") | Where-Object { $_ -cnotmatch '^[ \t]*$' -and $_ -cne '# Identity' })
    if ($kept.Count -eq 0 -or ($kept -join "`n") -ceq 'Who you are. Written once, at your birth.') {
      Die 1 persona_bad $Id empty
    }
  }
  return , [System.Text.UTF8Encoding]::new($false).GetBytes($text)
}

# Validates the two persona files for $Id under $Dir; returns @(identityBytes, goalsBytes).
# Nothing is written here and no gh call has happened yet.
function Read-Persona([string]$Dir, [string]$Id) {
  if (-not $Dir) { Die 1 persona_missing $Dir $Id }
  $root = Get-Item -LiteralPath $Dir -Force -ErrorAction SilentlyContinue
  if (-not $root) { Die 1 persona_missing $Dir $Id }
  if (-not ($root.Attributes -band [IO.FileAttributes]::Directory)) { Die 1 persona_bad $Id type }
  $idDir = Join-Path $Dir $Id
  $mem = Join-Path $idDir 'memory'
  [void](Test-PersonaPath $idDir 'dir' $Id $Dir)
  [void](Test-PersonaPath $mem 'dir' $Id $Dir)
  $ident = Read-PersonaFile (Join-Path $mem 'identity.md') 8192 $true $Id $Dir
  $goals = Read-PersonaFile (Join-Path $mem 'goals.md') 4096 $false $Id $Dir
  return , @($ident, $goals)
}

# Ends new after GitHub made the repository: removes the local clone, then prints the message and the
# recovery line. Arguments: clone folder, player id, step, then the message key and its arguments.
# For an adopted repository every failure says adopt_failed: the commit may already be on the remote.
function Die-AfterCreate {
  $clone = [string]$args[0]
  $id = [string]$args[1]
  $step = [string]$args[2]
  $rest = @($args | Select-Object -Skip 3)
  Remove-Item -LiteralPath $clone -Recurse -Force -ErrorAction SilentlyContinue
  if ($script:NEW_ADOPT) {
    Say adopt_failed $script:NEW_REPO $id $step
    exit 1
  }
  Say @rest
  Say repo_on_github $id
  exit 1
}

# Ends new on a refusal after the clone but before anything was committed: the local clone goes, and
# so does the players folder if this run made it. Arguments: clone folder, then the message and arguments.
function Die-AdoptRefuse {
  $clone = [string]$args[0]
  $rest = @($args | Select-Object -Skip 1)
  Remove-Item -LiteralPath $clone -Recurse -Force -ErrorAction SilentlyContinue
  if ($script:NEW_PLAYERS_MADE -and (Test-Path -LiteralPath $script:NEW_PLAYERS_DIR -PathType Container) -and
    -not @(Get-ChildItem -LiteralPath $script:NEW_PLAYERS_DIR -Force)) {
    Remove-Item -LiteralPath $script:NEW_PLAYERS_DIR -Force -ErrorAction SilentlyContinue
  }
  Die 1 @rest
}

# Checks the repository --repo names before anything is written: it exists, its visibility is the
# requested one, and it holds nothing but README.md, LICENSE and .gitignore at the top level.
function Test-AdoptRepo([string]$Gh, [string]$Repo, [string]$Want) {
  $v = Invoke-BoundedOut 120 @($Gh, 'repo', 'view', $Repo, '--json', 'visibility,isEmpty,name')
  if ($v.Code -ne 0) { Die 1 repo_missing $Repo }
  $vis = ''
  $m = [regex]::Match($v.Text, '"visibility"\s*:\s*"([A-Za-z]*)"')
  if ($m.Success) { $vis = $m.Groups[1].Value.ToLowerInvariant() }
  if ($vis -cne $Want) {
    $shown = $vis
    if (-not $shown) { $shown = 'unknown' }
    Die 1 repo_visibility $Repo $shown $Want
  }
  $c = Invoke-BoundedOut 120 @($Gh, 'api', "repos/$Repo/contents", '--jq', 'map(.name)')
  if ($c.Code -ne 0) { Die 1 repo_not_empty $Repo }
  # The answer is a JSON array of names; the quoted strings are the names. An empty list is refused:
  # a repository with no commit cannot be filled, and an answer that cannot be read is no answer.
  $count = 0
  foreach ($m in [regex]::Matches($c.Text, '"([^"]*)"')) {
    $n = $m.Groups[1].Value
    if ($n -cne 'README.md' -and $n -cne 'LICENSE' -and $n -cne '.gitignore') { Die 1 repo_not_empty $Repo }
    $count++
  }
  if ($count -eq 0) { Die 1 repo_not_empty $Repo }
}

# Checks the clone of an adopted repository: git must list nothing but plain files (mode 100644) named
# README.md, LICENSE or .gitignore, so no link can carry the template copy out of the clone.
function Test-AdoptClone([string]$Clone) {
  $ls = Invoke-GitOut $Clone 120 @('ls-tree', '-r', '-z', 'HEAD')
  if ($ls.Code -ne 0) { return $false }
  $count = 0
  foreach ($rec in $ls.Text.Split([char]0)) {
    if ($rec -eq '') { continue }
    $tab = $rec.IndexOf("`t")
    if ($tab -lt 0) { return $false }
    $mode = $rec.Substring(0, $tab).Split(' ')[0]
    $p = $rec.Substring($tab + 1)
    if ($mode -cne '100644') { return $false }
    if ($p -cne 'README.md' -and $p -cne 'LICENSE' -and $p -cne '.gitignore') { return $false }
    $count++
  }
  return ($count -gt 0)
}

# Picks the template release the way upgrade does: the newest stable kit-v tag, or the newest prerelease
# when no tag is stable, from GELDAR_TEMPLATE_URL (under GELDAR_INTERNAL=1) or the template repository.
# $Pin is the exact version from --kit-version ('' for none), which must be a listed tag, else
# kit_version_unknown. Returns @(url, tag); no tag at all is template_unpinned.
function Get-AdoptTemplateTag([string]$Pin = '') {
  $url = Get-TemplateUrl
  $all = @(Get-ReleaseVersions $url)
  if ($Pin) {
    if ($all -cnotcontains $Pin) { Die 1 kit_version_unknown $Pin }
    $best = $Pin
  } else {
    $best = Get-NewestKit $all
  }
  if (-not $best) { Die 1 template_unpinned }
  return , @($url, "kit-v$best")
}

# Copies the template's files (a shallow, hardened, unchecked-out clone of the pinned tag) into the
# clone. Nothing under .git crosses and a link in the template is refused. Returns the paths that git
# records as executable, $null on a refusal, or 'big' when the template holds more than 2000 files
# or 20 MB.
function Copy-TemplateInto([string]$Url, [string]$Tag, [string]$Clone) {
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('gp-tpl.' + [guid]::NewGuid().ToString('N').Substring(0, 12))
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  try {
    $src = Join-Path $tmp 'tpl'
    $words = @(Get-GitWords -c fetch.fsckObjects=true -c transfer.fsckObjects=true -c core.autocrlf=false `
        clone -q --no-checkout --depth 1 --branch $Tag -- $Url $src)
    if ((Invoke-BoundedQuiet 120 @words) -ne 0) { return $null }
    $ls = Invoke-GitOut $src 120 @('ls-tree', '-r', '-l', '-z', 'HEAD')
    if ($ls.Code -ne 0) { return $null }
    $paths = @()
    $exec = @()
    $total = [int64]0
    foreach ($rec in $ls.Text.Split([char]0)) {
      if ($rec -eq '') { continue }
      $tab = $rec.IndexOf("`t")
      if ($tab -lt 0) { return $null }
      $meta = $rec.Substring(0, $tab).Split(' ', [StringSplitOptions]::RemoveEmptyEntries)
      $mode = $meta[0]
      $p = $rec.Substring($tab + 1)
      if ($mode -ceq '100755') { $exec += $p } elseif ($mode -cne '100644') { return $null }
      if ($meta.Count -lt 4 -or $meta[3] -notmatch '^[0-9]+\z') { return $null }
      $total += [int64]$meta[3]
      if ($paths.Count + 1 -gt 2000 -or $total -gt 20971520) { return 'big' }
      if ("/$p/".ToLowerInvariant() -match '/(\.\.|\.|\.git)/' -or $p.StartsWith('/') -or $p.Contains('\') -or $p.Contains("`n")) { return $null }
      $paths += $p
    }
    if ($paths.Count -eq 0) { return $null }
    $co = Invoke-GitOut $src 120 @('-c', 'core.autocrlf=false', 'checkout', '-q', 'HEAD', '--', '.')
    if ($co.Code -ne 0) { return $null }
    foreach ($p in $paths) {
      $item = Get-Item -LiteralPath (Join-Path $src $p) -Force -ErrorAction SilentlyContinue
      if (-not $item -or $item.PSIsContainer -or $item.LinkType) { return $null }
      $to = Join-Path $Clone $p
      New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
      # The destination goes first, so a link put there after the check is not written through.
      Remove-Item -LiteralPath $to -Force -ErrorAction SilentlyContinue
      [IO.File]::Copy((Join-Path $src $p), $to, $true)
    }
    return , $exec
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}function Verb-new {
  $id = [string]$args[0]
  $more = @($args | Select-Object -Skip 1 | ForEach-Object { [string]$_ })
  $vis = ''
  $mock = ''
  $tokfile = ''
  $shard = 'commons'
  $persona = ''
  $havePersona = $false
  $repo = ''
  $repoSeen = $false
  $kit = ''
  $kitSeen = $false
  $sheet = ''
  $haveSheet = $false
  $kitRe = '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.]+)?\z'
  $i = 0
  while ($i -lt $more.Count) {
    $a = $more[$i]
    if ($a -ceq '--private' -or $a -ceq '--public') {
      $vis = $a.Substring(2)
      $i++
    } elseif ($a -ceq '--mock' -or $a -ceq '--token-file' -or $a -ceq '--shard' -or $a -ceq '--persona-dir' -or $a -ceq '--repo') {
      if ($i + 1 -ge $more.Count) { Die 2 usage }
      switch ($a) {
        '--mock' { $mock = $more[$i + 1] }
        '--token-file' { $tokfile = $more[$i + 1] }
        '--shard' { $shard = $more[$i + 1] }
        '--repo' {
          $repo = $more[$i + 1]
          if ($repoSeen -or -not [regex]::IsMatch($repo, '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}\z') -or
            $repo.Split('/')[1] -ceq '.' -or $repo.Split('/')[1] -ceq '..') { Die 1 repo_bad }
          $repoSeen = $true
        }
        '--persona-dir' {
          if ($havePersona) { Die 1 persona_bad $id twice }
          $havePersona = $true
          $persona = $more[$i + 1]
        }
      }
      $i += 2
    } elseif ($a -ceq '--kit-version') {
      if ($i + 1 -ge $more.Count -or $kitSeen -or -not [regex]::IsMatch($more[$i + 1], $kitRe)) { Die 1 kit_version_bad }
      $kit = $more[$i + 1]
      $kitSeen = $true
      $i += 2
    } elseif ($a -ceq '--sheet') {
      if ($i + 1 -ge $more.Count) { Die 2 usage }
      if ($haveSheet) { Die 1 sheet_bad $id 'twice' }
      $haveSheet = $true
      $sheet = $more[$i + 1]
      $i += 2
    } else {
      Die 2 usage
    }
  }
  # --kit-version only means something with --repo: it names the template release to copy.
  if ($script:GP_CLI -ceq 'chatgpt' -and -not $havePersona) { Die 1 chatgpt_persona }
  if ($script:GP_CLI -ceq 'copilot' -and -not $havePersona) { Die 1 copilot_persona }
  if ($kit -and -not $repo) { Die 1 kit_version_bad }
  if (-not [regex]::IsMatch($shard, '^[a-z][a-z0-9-]{0,30}\z')) { Die 1 bad_shard }
  if ($mock) {
    if (-not (Test-BaseUrl $mock $shard)) { Die 1 bad_url }
    $base = $mock
  } else {
    # A shard with a non-blank mcp_base_<shard> key uses that base; blank or absent means mcp_base.
    $base = Get-WorldConf "mcp_base_$shard"
    if (-not $base) { $base = Get-WorldConf 'mcp_base' }
    if (-not $base) { Die 1 no_world }
    if (-not (Test-BaseUrl $base $shard)) { Die 1 bad_url }
    if ($shard -cne 'commons' -and -not (Get-WorldConf "mcp_base_$shard")) { Say shard_base_default $shard }
  }
  $token = ''
  if ($tokfile) { $token = Read-TokenFile $tokfile }
  $files = $null
  if ($havePersona) { $files = Read-Persona $persona $id }
  # The sheet is checked before anything is created, as the persona is; Save-Sheet copies it later.
  if ($haveSheet) { Test-SheetFile $sheet $id }
  $newVis = Get-Visibility $shard $vis $mock
  $url = "$base/p/$id"

  $name = "player-$id"
  $players = $env:GELDAR_PLAYERS_DIR
  if (-not $players) { $players = Join-Path $HOME 'geldar-players' }
  $d = Get-PlayerDir $id
  if ((Test-Path -LiteralPath (Join-Path $players $name)) -or (Test-Path -LiteralPath (Join-Path $d 'clone'))) {
    Die 1 repo_exists $id
  }
  $gh = $env:GELDAR_GH
  if (-not $gh) { $gh = 'gh' }
  $script:NEW_ADOPT = [bool]$repo
  $script:NEW_REPO = $repo
  $tplPin = $null
  if ($repo) {
    Test-AdoptRepo $gh $repo $newVis
    $tplPin = Get-AdoptTemplateTag $kit
  }
  $script:NEW_PLAYERS_DIR = $players
  $script:NEW_PLAYERS_MADE = -not (Test-Path -LiteralPath $players)
  New-Item -ItemType Directory -Path $players -Force | Out-Null
  if ($newVis -cne 'private') { Say public_notice }
  if ($mock) { Say mock_note }

  $tpl = 'SandboxServers/geldar-player-template'
  if (-not $repo -and (Invoke-InDir $players @($gh, 'repo', 'create', $name, '--template', $tpl, "--$newVis")) -ne 0) {
    Die 1 gh_failed $id 'create'
  }
  $clone = Join-Path $players $name
  $n = 0
  while ($true) {
    $n++
    $oldMask = Set-Umask 0x12 # the human's clone keeps the user's normal modes
    try { $ok = (Invoke-InDir $players @($gh, 'repo', 'clone', $(if ($repo) { $repo } else { $name }), $name)) -eq 0 } finally { [void](Set-Umask $oldMask) }
    # A clone counts only if it has a commit: GitHub can fill the template after repo create returns.
    if ($ok) { $ok = Test-Path -LiteralPath (Join-Path $clone '.git') }
    if ($ok) {
      Invoke-Git -C $clone rev-parse --verify -q HEAD *> $null
      $ok = ($LASTEXITCODE -eq 0)
    }
    if ($ok) { break }
    Remove-Item -LiteralPath $clone -Recurse -Force -ErrorAction SilentlyContinue
    if ($n -ge 5) { Die-AfterCreate $clone $id clone clone_timeout $id }
    Invoke-GpSleep 3
  }

  $adds = @('player.json')
  if ($repo) {
    # Only the three names git lists in the clone may be there; a link would carry the copy outside it.
    if (-not (Test-AdoptClone $clone)) { Die-AdoptRefuse $clone repo_not_empty $repo }
    $exec = Copy-TemplateInto $tplPin[0] $tplPin[1] $clone
    if ($exec -is [string]) { Die-AdoptRefuse $clone template_too_big }
    if ($null -eq $exec) { Die-AfterCreate $clone $id template gh_failed $id template }
    $adds = @('-A')
  }
  Write-PlayerJson (Join-Path $clone 'player.json') $id $shard $url
  $msg = "player: $id"
  if ($havePersona) {
    # A seeded player is born at new: identity.md is no longer the stub, which is what the unborn check reads.
    [System.IO.File]::WriteAllBytes((Join-Path $clone 'memory/identity.md'), [byte[]]$files[0])
    [System.IO.File]::WriteAllBytes((Join-Path $clone 'memory/goals.md'), [byte[]]$files[1])
    if (-not $repo) { $adds += 'memory/identity.md', 'memory/goals.md' }
  }
  Invoke-Git -C $clone add @adds *> $null
  if ($LASTEXITCODE -ne 0) { Die-AfterCreate $clone $id add gh_failed $id add }
  if ($repo) {
    foreach ($p in @($exec)) { Invoke-Git -C $clone update-index --chmod=+x -- $p *> $null }
  }
  $email = "player-$id@users.noreply.github.com"
  $saved = @{}
  foreach ($k in 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL') {
    $saved[$k] = [Environment]::GetEnvironmentVariable($k)
  }
  $env:GIT_AUTHOR_NAME = $name
  $env:GIT_AUTHOR_EMAIL = $email
  $env:GIT_COMMITTER_NAME = $name
  $env:GIT_COMMITTER_EMAIL = $email
  try {
    Invoke-Git -C $clone -c "user.name=$name" -c "user.email=$email" -c commit.gpgsign=false `
      -c tag.gpgsign=false commit -q -m $msg *> $null
    $rc = $LASTEXITCODE
  } finally {
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
  }
  if ($rc -ne 0) { Die-AfterCreate $clone $id commit gh_failed $id commit }
  $words = Get-GitWords -C $clone push -q origin HEAD
  if ((Invoke-BoundedQuiet 120 @words) -ne 0) { Die-AfterCreate $clone $id push gh_failed $id push }

  New-PrivateDir (Get-StateDir)
  New-PrivateDir $d
  if ($haveSheet) { Save-Sheet $id $sheet }
  $utf8 = [System.Text.UTF8Encoding]::new($false)
  [System.IO.File]::WriteAllText((Join-Path $d 'clone'), "$clone`n", $utf8)
  $br = @(Invoke-Git -C $clone symbolic-ref --short HEAD 2> $null)
  $brText = 'main'
  if ($LASTEXITCODE -eq 0 -and $br.Count -ge 1 -and "$($br[0])" -ne '') { $brText = "$($br[0])" }
  [System.IO.File]::WriteAllText((Join-Path $d 'branch'), "$brText`n", $utf8)
  if ($token) { Write-TokenFile (Join-Path $d 'token') $token }
  if ($script:GP_CLI -ceq 'chatgpt') { Say chatgpt_created $id $id }
  elseif ($script:GP_CLI -ceq 'copilot') { Say copilot_created $id $id }
  elseif ($havePersona) { Say created_seeded $id $id } else { Say created $id $id }
}
