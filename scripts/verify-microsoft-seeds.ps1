param(
  [ValidateRange(1, 2147483647)]
  [int]$StartSeed = 1,

  [ValidateRange(1, 2147483647)]
  [long]$StopSeed = 32000,

  [ValidateRange(1, 256)]
  [int]$Threads = [Environment]::ProcessorCount,

  [ValidateRange(0, [int]::MaxValue)]
  [int]$MaxExpanded = 500000,

  [ValidateRange(0, [int]::MaxValue)]
  [int]$TimeLimitMs = 180000,

  [ValidateRange(0.0001, 100)]
  [double]$Weight = 1,

  [string]$LogDirectory = "coverage"
)

$ErrorActionPreference = "Stop"

if ($StopSeed -lt $StartSeed) {
  throw "StopSeed must be greater than or equal to StartSeed."
}

$worktreeRoot = Split-Path -Parent $PSScriptRoot
$logRoot = if ([System.IO.Path]::IsPathRooted($LogDirectory)) {
  $LogDirectory
} else {
  Join-Path $worktreeRoot $LogDirectory
}
[System.IO.Directory]::CreateDirectory($logRoot) | Out-Null

$label = "microsoft-seeds-$StartSeed-$StopSeed"
$logPath = Join-Path $logRoot "$label.log"
$wallClock = [System.Diagnostics.Stopwatch]::StartNew()

Write-Host "Running Microsoft seeds $StartSeed-$StopSeed with solution validation..."
Write-Host "Log: $logPath"

$benchmarkArgs = @(
  "run",
  "benchmark",
  "--",
  "--microsoft-seeds",
  "--start-seed",
  "$StartSeed",
  "--stop-seed",
  "$StopSeed",
  "--threads",
  "$Threads",
  "--move-mode",
  "supermoves",
  "--max-expanded",
  "$MaxExpanded",
  "--time-limit-ms",
  "$TimeLimitMs",
  "--weight",
  "$Weight",
  "--validate-solutions"
)

Push-Location $worktreeRoot
try {
  & npm @benchmarkArgs *> $logPath
  $benchmarkExitCode = $LASTEXITCODE
} finally {
  Pop-Location
}

$wallClock.Stop()
$lines = Get-Content -LiteralPath $logPath
$gameLines = @(
  $lines | Where-Object {
    $_ -match '^games=(\d+) .* unresolved=(\d+) .* solutions_validated=(\d+) valid_solutions=(\d+) invalid_solutions=(\d+)'
  }
)

if ($gameLines.Count -eq 0) {
  throw "No benchmark game records were found in $logPath."
}

$previousUnresolved = 0
$unresolvedSeeds = [System.Collections.Generic.List[long]]::new()
$previousInvalid = 0
$invalidSeeds = [System.Collections.Generic.List[long]]::new()

foreach ($line in $gameLines) {
  if (
    $line -notmatch '^games=(\d+) .* unresolved=(\d+) .* solutions_validated=(\d+) valid_solutions=(\d+) invalid_solutions=(\d+)'
  ) {
    continue
  }

  $gameNumber = [long]$Matches[1]
  $unresolved = [long]$Matches[2]
  $invalid = [long]$Matches[5]
  $seed = [long]$StartSeed + $gameNumber - 1

  if ($unresolved -gt $previousUnresolved) {
    $unresolvedSeeds.Add($seed)
    $previousUnresolved = $unresolved
  }
  if ($invalid -gt $previousInvalid) {
    $invalidSeeds.Add($seed)
    $previousInvalid = $invalid
  }
}

$expectedGames = $StopSeed - $StartSeed + 1
$gamesCompleted = $gameLines.Count
$finalSummary = @(
  $lines | Where-Object {
    $_ -match '^(Games completed:|Solvable:|Unbeatable |Unresolved |Solution validation:|Benchmark wall time:)'
  }
)

Write-Host ""
Write-Host "Coverage summary"
Write-Host "Seed range: $StartSeed-$StopSeed"
Write-Host "Games completed: $gamesCompleted / $expectedGames"
Write-Host "Unresolved seeds: $(if ($unresolvedSeeds.Count -eq 0) { 'none' } else { $unresolvedSeeds -join ', ' })"
Write-Host "Invalid solutions: $(if ($invalidSeeds.Count -eq 0) { 'none' } else { $invalidSeeds -join ', ' })"
Write-Host ("Wall clock: {0:N3} s" -f $wallClock.Elapsed.TotalSeconds)
Write-Host "Benchmark summary:"
$finalSummary | ForEach-Object { Write-Host "  $_" }

if ($gamesCompleted -ne $expectedGames) {
  throw "Expected $expectedGames game records, found $gamesCompleted."
}
if ($benchmarkExitCode -ne 0) {
  throw "Benchmark exited with code $benchmarkExitCode."
}
if ($unresolvedSeeds.Count -gt 0) {
  throw "Unresolved Microsoft seeds: $($unresolvedSeeds -join ', ')."
}
if ($invalidSeeds.Count -gt 0) {
  throw "Invalid solutions for Microsoft seeds: $($invalidSeeds -join ', ')."
}

Write-Host "All $gamesCompleted seeds solved and passed legal solution validation."
