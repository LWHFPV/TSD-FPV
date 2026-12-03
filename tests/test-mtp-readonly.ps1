# Windows-only read-only helper regression. No controller or Shell COM is accessed.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$helper = Join-Path $root "tools/tsd-mtp-bridge.ps1"
$source = Get-Content -LiteralPath $helper -Raw
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count -gt 0) { throw ($parseErrors | Out-String) }
Write-Host "PASS PowerShell parser"

# Execute the actual helper in a child process, rather than simulating its gate.
$engine = (Get-Process -Id $PID).Path
$output = & $engine -NoProfile -NonInteractive -File $helper -Action Transfer -DeviceId "mtp:synthetic" -MissionPath "sample/sample.kmz" -LocalFile "DOES-NOT-EXIST.kmz"
$code = $LASTEXITCODE
$result = ($output -join "`n") | ConvertFrom-Json
if ($code -ne 2 -or $result.ok -ne $false -or $result.code -ne "TRANSFER_LOCKED") { throw "Direct helper write lock did not reject request" }
Write-Host "PASS direct helper Transfer rejected before accessing COM or input file"

# Load only the actual pure discovery functions, not the script entrypoint.
foreach ($name in @("Get-ShaId","Get-DeviceItems","Get-DeviceItem","Confirm-LocalCopies","Wait-LocalFile","Wait-RemoteFile")) {
    $definition = $ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true)
    if (-not $definition) { throw "Missing function $name" }
    . ([scriptblock]::Create($definition.Extent.Text))
}
function New-MockShell([string[]]$Names) {
    $computer = [pscustomobject]@{ MockItems = @($Names | ForEach-Object { [pscustomobject]@{Name=$_;IsFolder=$true} }) }
    $computer | Add-Member ScriptMethod Items { return $this.MockItems }
    $shell = [pscustomobject]@{ Computer=$computer }
    $shell | Add-Member ScriptMethod Namespace { param($id) return $this.Computer }
    return $shell
}
$one = New-MockShell @("DJI RC 2")
$devices = @(Get-DeviceItems $one)
if ($devices.Count -ne 1 -or $devices[0].serial -ne (Get-ShaId "DJI RC 2")) { throw "Unique device discovery failed" }
if ((Get-DeviceItem $one $devices[0].serial).Name -ne "DJI RC 2") { throw "Unique device selection failed" }
Write-Host "PASS unique synthetic MTP device selection"
$duplicate = New-MockShell @("DJI RC 2","DJI RC 2","DJI RC Pro")
$devices = @(Get-DeviceItems $duplicate)
if ($devices.Count -ne 1 -or $devices[0].model -ne "DJI RC Pro") { throw "Ambiguous display-name IDs were not excluded" }
$rejected = $false
try { Get-DeviceItem $duplicate (Get-ShaId "DJI RC 2") | Out-Null } catch { $rejected = $true }
if (-not $rejected) { throw "Ambiguous device selected" }
Write-Host "PASS duplicate MTP device IDs excluded and rejected"
# Exercise the actual integrity helpers against synthetic local files.
$temp = Join-Path ([System.IO.Path]::GetTempPath()) ("tsd-mtp-test-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $temp | Out-Null
try {
    $a = Join-Path $temp "original.kmz"
    $b = Join-Path $temp "backup.kmz"
    [System.IO.File]::WriteAllBytes($a,[byte[]]@(1,2,3,4))
    Copy-Item -LiteralPath $a -Destination $b
    $hash = Confirm-LocalCopies $a $b 4
    if ($hash -ne (Get-FileHash -LiteralPath $a -Algorithm SHA256).Hash) { throw "Incorrect backup digest" }
    Write-Host "PASS equal local backup copies match SHA256"
    [System.IO.File]::WriteAllBytes($b,[byte[]]@(1,2,3,5))
    $rejected = $false
    try { Confirm-LocalCopies $a $b 4 | Out-Null } catch { $rejected = $_.Exception.Message -match "SHA256 mismatch" }
    if (-not $rejected) { throw "Same-size corruption accepted" }
    Write-Host "PASS same-size corruption rejected"
    [System.IO.File]::WriteAllBytes($b,[byte[]]@(1,2,3))
    $rejected = $false
    try { Confirm-LocalCopies $a $b 4 | Out-Null } catch { $rejected = $_.Exception.Message -match "size mismatch" }
    if (-not $rejected) { throw "Truncated backup accepted" }
    Write-Host "PASS truncated backup rejected"
    $rejected = $false
    try { Wait-LocalFile $a 0 1 | Out-Null } catch { $rejected = $true }
    if (-not $rejected) { throw "Unknown local expected size accepted" }
    $rejected = $false
    try { Wait-RemoteFile $null "test.kmz" 0 1 | Out-Null } catch { $rejected = $true }
    if (-not $rejected) { throw "Unknown remote expected size accepted" }
    Write-Host "PASS unknown expected sizes rejected"
} finally {
    Remove-Item -LiteralPath $temp -Recurse -Force
}
Write-Host "8/8 MTP read-only helper and local integrity checks passed; actual Shell COM and controller unverified"
# The expected child exit code 2 must not leak into the CI wrapper.
exit 0
