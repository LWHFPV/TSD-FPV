param(
    [Parameter(Mandatory=$true)]
    [ValidateSet("ListDevices","ListMissions","Transfer")]
    [string]$Action,
    [string]$DeviceId = "",
    [string]$MissionPath = "",
    [string]$LocalFile = "",
    [string]$BackupDir = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Get-ShaId([string]$Text) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
        $hash = $sha.ComputeHash($bytes)
        return "mtp:" + ([System.BitConverter]::ToString($hash).Replace("-", "").Substring(0, 16).ToLowerInvariant())
    } finally {
        $sha.Dispose()
    }
}

function Get-Shell {
    return New-Object -ComObject Shell.Application
}

function Get-DeviceItems($Shell) {
    $computer = $Shell.Namespace(17)
    if (-not $computer) { throw "Windows This PC shell namespace를 열 수 없습니다." }
    $result = @()
    foreach ($item in @($computer.Items())) {
        if (-not $item.IsFolder) { continue }
        $name = [string]$item.Name
        if ($name -match "(?i)DJI|Android|RC\s?2|RC\s?Pro") {
            $result += [pscustomobject]@{
                serial = (Get-ShaId $name)
                model = $name
                state = "device"
                transport = "MTP"
                deviceName = $name
            }
        }
    }
    # A display-name hash is not a hardware serial. Never select ambiguous devices.
    $unique = @($result | Group-Object serial | Where-Object { $_.Count -eq 1 } | ForEach-Object { $_.Group[0] })
    return $unique
}

function Get-DeviceItem($Shell, [string]$Id) {
    $devices = @(Get-DeviceItems $Shell)
    $device = $devices | Where-Object { $_.serial -eq $Id } | Select-Object -First 1
    if (-not $device) { throw "MTP 조종기를 찾지 못했습니다. USB 연결, 잠금 해제, 파일 전송 모드를 확인하십시오." }
    $computer = $Shell.Namespace(17)
    $matches = @($computer.Items() | Where-Object { $_.IsFolder -and [string]$_.Name -eq $device.deviceName })
    if ($matches.Count -ne 1) { throw "MTP 장치가 사라졌거나 동일 이름이 중복됩니다. 조종기를 한 대만 연결하십시오." }
    return $matches[0]
}

function Find-Child($Folder, [string]$Name) {
    if (-not $Folder) { return $null }
    foreach ($item in @($Folder.Items())) {
        if ([string]$item.Name -ieq $Name) { return $item }
    }
    return $null
}

function Get-WaypointRoot($Shell, [string]$Id) {
    $deviceItem = Get-DeviceItem $Shell $Id
    $deviceFolder = $deviceItem.GetFolder
    if (-not $deviceFolder) { throw "조종기 저장소를 열 수 없습니다." }

    $storage = $null
    foreach ($candidate in @("Internal shared storage","Internal storage","내부 공유 저장용량","내부 저장소")) {
        $storage = Find-Child $deviceFolder $candidate
        if ($storage) { break }
    }
    if (-not $storage) {
        $names = @($deviceFolder.Items() | ForEach-Object { [string]$_.Name }) -join ", "
        throw "내부 저장소를 찾지 못했습니다. 표시된 저장소: " + $names
    }

    $folder = $storage.GetFolder
    foreach ($segment in @("Android","data","dji.go.v5","files","waypoint")) {
        $child = Find-Child $folder $segment
        if (-not $child -or -not $child.IsFolder) {
            throw "DJI Fly waypoint 폴더를 찾지 못했습니다: " + $segment + ". DJI Fly에서 임시 웨이포인트 임무를 먼저 저장했는지 확인하십시오."
        }
        $folder = $child.GetFolder
    }
    return $folder
}

function Get-MissionItems($Root) {
    $missions = @()
    foreach ($dir in @($Root.Items())) {
        if (-not $dir.IsFolder) { continue }
        $sub = $dir.GetFolder
        foreach ($file in @($sub.Items())) {
            if ([string]$file.Name -match "(?i)\.kmz$" -and [string]$file.Name -notmatch "(?i)\.tsd-backup-") {
                $size = 0
                try { $size = [int64]$file.Size } catch {}
                $missions += [pscustomobject]@{
                    path = ([string]$dir.Name + "\" + [string]$file.Name)
                    name = [string]$file.Name
                    size = $size
                }
            }
        }
    }
    return $missions
}

function Wait-LocalFile([string]$Path, [int64]$ExpectedSize, [int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-Path -LiteralPath $Path -PathType Leaf) {
            $item = Get-Item -LiteralPath $Path
            if ($ExpectedSize -le 0 -or $item.Length -eq $ExpectedSize) { return $true }
        }
        Start-Sleep -Milliseconds 350
    }
    return $false
}

function Wait-RemoteFile($Folder, [string]$Name, [int64]$ExpectedSize, [int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $item = Find-Child $Folder $Name
        if ($item) {
            $size = 0
            try { $size = [int64]$item.Size } catch {}
            if ($ExpectedSize -le 0 -or $size -eq $ExpectedSize) { return $item }
        }
        Start-Sleep -Milliseconds 500
    }
    return $null
}

# Defense in depth: the helper is read-only even when invoked outside HTTP.
# No CLI flag or request metadata may enable Transfer in this validation build.
if ($Action -eq "Transfer") {
    @{ ok = $false; code = "TRANSFER_LOCKED"; error = "Device writes are disabled pending controller verification." } | ConvertTo-Json -Compress
    exit 2
}
$shell = $null
try {
    $shell = Get-Shell
    if ($Action -eq "ListDevices") {
        $devices = @(Get-DeviceItems $shell)
        @{ ok = $true; devices = $devices } | ConvertTo-Json -Depth 6 -Compress
        exit 0
    }

    if ($Action -eq "ListMissions") {
        $root = Get-WaypointRoot $shell $DeviceId
        $missions = @(Get-MissionItems $root)
        @{ ok = $true; missions = $missions; transport = "MTP" } | ConvertTo-Json -Depth 6 -Compress
        exit 0
    }

    if ($Action -eq "Transfer") {
        if (-not (Test-Path -LiteralPath $LocalFile -PathType Leaf)) { throw "전송할 로컬 KMZ 파일이 없습니다." }
        if ($MissionPath -match "\.\." -or $MissionPath -notmatch "^[A-Za-z0-9._-]+[\\/][A-Za-z0-9._-]+\.kmz$") { throw "임무 경로 형식이 올바르지 않습니다." }
        $segments = $MissionPath -split "[\\/]"
        if ($segments.Count -ne 2) { throw "선택한 임무 경로 형식이 올바르지 않습니다." }

        $root = Get-WaypointRoot $shell $DeviceId
        $missionFolderItem = Find-Child $root $segments[0]
        if (-not $missionFolderItem -or -not $missionFolderItem.IsFolder) { throw "대상 임무 폴더가 없습니다." }
        $missionFolder = $missionFolderItem.GetFolder
        $existing = Find-Child $missionFolder $segments[1]
        if (-not $existing) { throw "대상 KMZ가 없습니다. DJI Fly에서 임시 임무를 먼저 저장하십시오." }

        if (-not (Test-Path -LiteralPath $BackupDir -PathType Container)) {
            New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
        }
        $localBackup = Join-Path $BackupDir $segments[1]
        if (Test-Path -LiteralPath $localBackup) { throw "기존 백업 파일이 있어 덮어쓰기를 차단합니다." }
        $expectedOldSize = 0
        try { $expectedOldSize = [int64]$existing.Size } catch {}
        if ($expectedOldSize -le 0) { throw "원본 크기를 확인하지 못해 교체를 차단합니다." }
        $localFolder = $shell.Namespace($BackupDir)
        if (-not $localFolder) { throw "로컬 백업 폴더를 열 수 없습니다." }
        $localFolder.CopyHere($existing, 0x14)
        if (-not (Wait-LocalFile $localBackup $expectedOldSize 45)) {
            throw "기존 KMZ의 로컬 백업을 확인하지 못해 교체를 중단했습니다."
        }

        # Kept for future review only; blocked by the read-only gate above.
        # CopyHere preserves the source basename. Stage under the exact target basename.
        $newSize = (Get-Item -LiteralPath $LocalFile).Length
        $stageDir = Join-Path $BackupDir ("stage-" + [guid]::NewGuid().ToString("N"))
        New-Item -ItemType Directory -Path $stageDir | Out-Null
        $stagedFile = Join-Path $stageDir $segments[1]
        Copy-Item -LiteralPath $LocalFile -Destination $stagedFile
        if ((Get-FileHash -LiteralPath $stagedFile -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $LocalFile -Algorithm SHA256).Hash) { throw "로컬 전송 준비 파일 해시 불일치" }

        $stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
        $remoteBackupName = [System.IO.Path]::GetFileNameWithoutExtension($segments[1]) + ".tsd-backup-" + $stamp + ".kmz"
        try {
            $existing.Name = $remoteBackupName
        } catch {
            throw "조종기 파일 이름 변경을 지원하지 않아 안전한 교체를 중단했습니다. 로컬 백업: " + $localBackup
        }
        $renamed = Wait-RemoteFile $missionFolder $remoteBackupName $expectedOldSize 20
        if (-not $renamed) { throw "기존 KMZ를 조종기 내부 백업 이름으로 변경하지 못했습니다. 로컬 백업: " + $localBackup }

        $missionFolder.CopyHere($stagedFile, 0x14)
        $newFile = Wait-RemoteFile $missionFolder $segments[1] $newSize 60
        if (-not $newFile) {
            try { $renamed.Name = $segments[1] } catch {}
            throw "새 KMZ 전송 후 파일 크기 확인에 실패했습니다. 기존 임무는 백업 이름으로 보존했습니다. 로컬 백업: " + $localBackup
        }

        @{
            ok = $true
            remotePath = $MissionPath
            remoteBytes = $newSize
            backupPath = $localBackup
            remoteBackupName = $remoteBackupName
            verified = $true
            transport = "MTP"
            message = "MTP 전송 및 파일 크기 확인 완료. DJI Fly에서 임무를 다시 열어 경로를 확인하십시오."
        } | ConvertTo-Json -Depth 6 -Compress
        exit 0
    }
} catch {
    @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Depth 5 -Compress
    exit 2
} finally {
    if ($shell) { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell) }
}
