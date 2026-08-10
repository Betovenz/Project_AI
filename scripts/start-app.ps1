$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$npmPath = (Get-Command npm.cmd -ErrorAction Stop).Source
$appUrl = "http://localhost:3000"
$appPort = 3000

$chromeCandidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)
$chromePath = $chromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chromePath) {
  Write-Host "[Blue Viral] Google Chrome was not found in any of the usual install locations."
  Read-Host "Press Enter to exit"
  exit 1
}

function Get-PortOwnerCommandLine {
  param([int]$Port)
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if (-not $conn) { return $null }
  $ownerPid = $conn[0].OwningProcess
  $wmi = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerPid" -ErrorAction SilentlyContinue
  return $wmi.CommandLine
}

# Port 3000 might already be occupied by a completely different program on this
# machine (not something we started). Detect that up front instead of silently
# opening whatever answers on that port.
$existingCommandLine = Get-PortOwnerCommandLine -Port $appPort
$portOwnedByUs = $false
if ($existingCommandLine) {
  if ($existingCommandLine -like "*$projectRoot*") {
    Write-Host "[Blue Viral] Blue Viral's web app is already running on port $appPort - reusing it."
    $portOwnedByUs = $true
  } else {
    Write-Host "[Blue Viral] Port $appPort is already in use by a different program on this PC:"
    Write-Host "  $existingCommandLine"
    Write-Host "[Blue Viral] Close that program first, then run electron.bat again."
    Read-Host "Press Enter to exit"
    exit 1
  }
}

$bridgeProcess = $null
$devProcess = $null
$startedDevServer = $false
$chromeUserDataDir = Join-Path $env:LOCALAPPDATA "BlueViralAppWindow"

try {
  Write-Host "[Blue Viral] Starting Local Bridge..."
  $bridgeProcess = Start-Process `
    -FilePath $nodePath `
    -ArgumentList "bridge/server.mjs" `
    -WorkingDirectory $projectRoot `
    -WindowStyle Hidden `
    -PassThru

  if (-not $portOwnedByUs) {
    Write-Host "[Blue Viral] Starting web app..."
    $devProcess = Start-Process `
      -FilePath $npmPath `
      -ArgumentList "run", "dev" `
      -WorkingDirectory $projectRoot `
      -WindowStyle Hidden `
      -PassThru
    $startedDevServer = $true
  }

  Write-Host "[Blue Viral] Waiting for the app to be ready..."
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    try {
      $response = Invoke-WebRequest -Uri $appUrl -UseBasicParsing -TimeoutSec 2
      if ($response.StatusCode -eq 200 -and $response.Content -like "*Blue Viral*") { $ready = $true; break }
    } catch { }
  }
  if (-not $ready) {
    Write-Host "[Blue Viral] The app did not respond as Blue Viral within 60s - opening the window anyway."
  }

  # A dedicated --user-data-dir forces Chrome to launch as a genuinely separate
  # process instead of just relaying to an already-running Chrome instance
  # (which would exit immediately and make WaitForExit below return right away).
  Write-Host "[Blue Viral] Opening Blue Viral in an app window..."
  $chromeProcess = Start-Process -FilePath $chromePath -ArgumentList `
    "--app=$appUrl", `
    "--window-size=1280,860", `
    "--window-position=40,20", `
    "--user-data-dir=`"$chromeUserDataDir`"" `
    -PassThru
  $chromeProcess.WaitForExit()
}
finally {
  Write-Host "[Blue Viral] Closing background services..."
  if ($startedDevServer -and $null -ne $devProcess -and -not $devProcess.HasExited) {
    & taskkill /F /T /PID $devProcess.Id 2>$null | Out-Null
  }
  if ($null -ne $bridgeProcess -and -not $bridgeProcess.HasExited) {
    & taskkill /F /T /PID $bridgeProcess.Id 2>$null | Out-Null
  }
}
