$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$npmPath = (Get-Command npm.cmd -ErrorAction Stop).Source
$bridgeProcess = $null

try {
  Write-Host "[Blue Viral] Starting Local Bridge..."
  $bridgeProcess = Start-Process `
    -FilePath $nodePath `
    -ArgumentList "bridge/server.mjs" `
    -WorkingDirectory $projectRoot `
    -WindowStyle Hidden `
    -PassThru

  Write-Host "[Blue Viral] Starting web app..."
  & $npmPath run dev
  exit $LASTEXITCODE
}
finally {
  if ($null -ne $bridgeProcess -and -not $bridgeProcess.HasExited) {
    Stop-Process -Id $bridgeProcess.Id -ErrorAction SilentlyContinue
  }
}
