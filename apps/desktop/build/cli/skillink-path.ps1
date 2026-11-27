<#
  Adds or removes the bundled CLI directory on the current user's PATH.

  Contract with apps/desktop/build/installer.nsh (SKILLINK_RUN_PATH_SCRIPT):
    exit 0  PATH is in the requested state (changed, or already correct)
    exit 1  PATH could not be read/written or the write did not verify
    exit 2  invalid arguments (action or directory)

  Exactly one line is written to stdout so the installer can surface it in the
  installation log; the same reason is mirrored to stderr for manual runs.
#>
[CmdletBinding()]
param(
  # Deliberately no [ValidateSet]: a parameter binding failure exits with 1 and
  # would be reported as an I/O failure, but the documented contract is exit 2.
  [string]$Action,

  [string]$CliDir
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:SkillinkLogPrefix = 'skillink-path'

# Normalizes a PATH entry for comparison: never leaves a trailing separator,
# except for a bare drive root ("C:\"), where dropping it would turn the entry
# into the drive-relative "C:".
function Remove-SkillinkTrailingSeparator {
  param([AllowNull()][string]$Value)

  if ([string]::IsNullOrEmpty($Value)) {
    return ''
  }

  $trimmed = $Value.TrimEnd('\')
  if ($trimmed -match '^[A-Za-z]:$') {
    return $trimmed + '\'
  }
  return $trimmed
}

# Pure PATH merge: no registry or environment access, so it can be exercised
# with a fake PATH string.
#   add    -> drop every existing variant of TargetDir, then prepend TargetDir
#   remove -> drop every existing variant of TargetDir, keep the rest in order
# Comparison ignores a trailing separator and letter case ("C:\X\cli\" is the
# same entry as "C:\X\cli"), and empty entries are dropped from the result.
function Merge-SkillinkPathList {
  param(
    [AllowNull()][string]$CurrentPath,
    [Parameter(Mandatory = $true)][string]$TargetDir,
    [Parameter(Mandatory = $true)][ValidateSet('add', 'remove')][string]$Mode
  )

  $canonical = Remove-SkillinkTrailingSeparator -Value $TargetDir
  $entries = New-Object 'System.Collections.Generic.List[string]'

  if (-not [string]::IsNullOrWhiteSpace($CurrentPath)) {
    foreach ($raw in $CurrentPath.Split(';')) {
      if ([string]::IsNullOrWhiteSpace($raw)) {
        continue
      }

      $candidate = $raw.Trim()
      if ((Remove-SkillinkTrailingSeparator -Value $candidate) -ieq $canonical) {
        continue
      }
      $entries.Add($candidate)
    }
  }

  if ($Mode -eq 'add') {
    $entries.Insert(0, $canonical)
  }

  return ($entries -join ';')
}

# Returns an empty string when the directory argument is usable, otherwise the
# reason it is rejected.
function Test-SkillinkCliDir {
  param([AllowNull()][string]$Value)

  if ([string]::IsNullOrWhiteSpace($Value)) {
    return 'the CLI directory is empty'
  }
  if ($Value.Contains(';')) {
    return 'the CLI directory contains ";"'
  }
  if ($Value.Contains('"')) {
    return 'the CLI directory contains a quote'
  }
  if (-not [System.IO.Path]::IsPathRooted($Value)) {
    return 'the CLI directory is not an absolute path'
  }
  return ''
}

function Write-SkillinkStatus {
  param([Parameter(Mandatory = $true)][string]$Message)

  # Single line on purpose: NSIS shows this verbatim in the install log.
  Write-Output ('{0}: {1}' -f $script:SkillinkLogPrefix, $Message)
}

$mode = ''
if (-not [string]::IsNullOrWhiteSpace($Action)) {
  $mode = $Action.Trim().ToLowerInvariant()
}

if ($mode -ne 'add' -and $mode -ne 'remove') {
  Write-SkillinkStatus ("invalid action '{0}' (expected add or remove)" -f $Action)
  exit 2
}

$dirProblem = Test-SkillinkCliDir -Value $CliDir
if ($dirProblem -ne '') {
  Write-SkillinkStatus ("invalid CLI directory '{0}': {1}" -f $CliDir, $dirProblem)
  exit 2
}

$canonicalDir = Remove-SkillinkTrailingSeparator -Value $CliDir

try {
  $current = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ($null -eq $current) {
    $current = ''
  }

  $merged = Merge-SkillinkPathList -CurrentPath $current -TargetDir $CliDir -Mode $mode

  if ($merged -eq $current) {
    if ($mode -eq 'add') {
      Write-SkillinkStatus ('PATH already contains {0}' -f $canonicalDir)
    }
    else {
      Write-SkillinkStatus ('PATH does not contain {0}' -f $canonicalDir)
    }
    exit 0
  }

  [Environment]::SetEnvironmentVariable('Path', $merged, 'User')

  # A write that silently truncates or is blocked by policy must not be
  # reported as success.
  $readBack = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ($null -eq $readBack) {
    $readBack = ''
  }
  if ($readBack -ne $merged) {
    throw 'the user PATH value did not match what was written (it may have been truncated)'
  }

  if ($mode -eq 'add') {
    Write-SkillinkStatus ('PATH updated, {0} is now the first entry' -f $canonicalDir)
  }
  else {
    Write-SkillinkStatus ('PATH updated, removed {0}' -f $canonicalDir)
  }
  exit 0
}
catch {
  $reason = $_.Exception.Message
  Write-SkillinkStatus ('failed to update PATH: {0}' -f $reason)
  [Console]::Error.WriteLine(('{0}: {1}' -f $script:SkillinkLogPrefix, $reason))
  exit 1
}
