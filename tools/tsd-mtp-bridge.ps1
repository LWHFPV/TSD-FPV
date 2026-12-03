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
    if ($ExpectedSize -le 0) { throw "Expected file size must be positive." }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-Path -LiteralPath $Path -PathType Leaf) {
            $item = Get-Item -LiteralPath $Path
            if ($item.Length -eq $ExpectedSize) { return $true }
        }
        Start-Sleep -Milliseconds 350
    }
    return $false
}

function Wait-RemoteFile($Folder, [string]$Name, [int64]$ExpectedSize, [int]$TimeoutSeconds) {
    if ($ExpectedSize -le 0) { throw "Expected file size must be positive." }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $item = Find-Child $Folder $Name
        if ($item) {
            $size = 0
            try { $size = [int64]$item.Size } catch {}
            if ($size -eq $ExpectedSize) { return $item }
        }
        Start-Sleep -Milliseconds 500
    }
    return $null
}

# Future write-path helpers. No device writes are enabled by these functions.
function Confirm-LocalCopies([string]$First, [string]$Second, [int64]$ExpectedSize) {
    if ($ExpectedSize -le 0) { throw "Expected file size must be positive." }
    foreach ($path in @($First,$Second)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -ne $ExpectedSize) {
            throw "Backup/readback size mismatch."
        }
    }
    $firstHash = (Get-FileHash -LiteralPath $First -Algorithm SHA256).Hash
    $secondHash = (Get-FileHash -LiteralPath $Second -Algorithm SHA256).Hash
    if ($firstHash -ne $secondHash) { throw "Backup/readback SHA256 mismatch." }
    return $firstHash
}

function Copy-RemoteReadback($Shell,$Item,[string]$Directory,[string]$Name,[int64]$Size) {
    if ($Size -le 0) { throw "Remote size unavailable." }
    New-Item -ItemType Directory -Path $Directory -ErrorAction Stop | Out-Null
    $destination = $Shell.Namespace($Directory)
    if (-not $destination) { throw "Readback folder unavailable." }
    $destination.CopyHere($Item,0x14)
    $file = Join-Path $Directory $Name
    if (-not (Wait-LocalFile $file $Size 45)) { throw "Remote readback incomplete." }
    return $file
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

        # Read twice to distinct local directories; equality is a repeatability check,
        # not a trusted hash computed on the controller.
        $secondBackup = Copy-RemoteReadback $shell $existing (Join-Path $BackupDir ("verify-" + [guid]::NewGuid().ToString("N"))) $segments[1] $expectedOldSize
        $backupHash = Confirm-LocalCopies $localBackup $secondBackup $expectedOldSize

        # Kept for future review only; blocked by the read-only gate above.
        # CopyHere preserves the source basename. Stage under the exact target basename.
        $newSize = (Get-Item -LiteralPath $LocalFile).Length
        $stageDir = Join-Path $BackupDir ("stage-" + [guid]::NewGuid().ToString("N"))
        New-Item -ItemType Directory -Path $stageDir | Out-Null
        $stagedFile = Join-Path $stageDir $segments[1]
        Copy-Item -LiteralPath $LocalFile -Destination $stagedFile
        $expectedNewHash = Confirm-LocalCopies $stagedFile $LocalFile $newSize

        $stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ") + "-" + [guid]::NewGuid().ToString("N")
        $remoteBackupName = [System.IO.Path]::GetFileNameWithoutExtension($segments[1]) + ".tsd-backup-" + $stamp + ".kmz"
        if (Find-Child $missionFolder $remoteBackupName) { throw "Remote backup name already exists." }
        try {
            $existing.Name = $remoteBackupName
        } catch {
            throw "조종기 파일 이름 변경을 지원하지 않아 안전한 교체를 중단했습니다. 로컬 백업: " + $localBackup
        }
        $renamed = Wait-RemoteFile $missionFolder $remoteBackupName $expectedOldSize 20
        if (-not $renamed) { throw "기존 KMZ를 조종기 내부 백업 이름으로 변경하지 못했습니다. 로컬 백업: " + $localBackup }

        try {
            if (Find-Child $missionFolder $segments[1]) { throw "Original target name is still occupied." }
            $missionFolder.CopyHere($stagedFile, 0x14)
            $newFile = Wait-RemoteFile $missionFolder $segments[1] $newSize 60
            if (-not $newFile) { throw "New KMZ size verification failed." }
            $readback = Copy-RemoteReadback $shell $newFile (Join-Path $BackupDir ("readback-" + [guid]::NewGuid().ToString("N"))) $segments[1] $newSize
            if ((Confirm-LocalCopies $stagedFile $readback $newSize) -ne $expectedNewHash) { throw "New KMZ readback hash mismatch." }
        } catch {
            $failure = $_.Exception.Message
            # Never delete or overwrite a partially copied target. COM copies are
            # asynchronous; a timed-out operation may still be running.
            # Preserve both backups and require manual recovery instead of claiming
            # an unverified rollback.
            throw ("RECOVERY_REQUIRED: " + $failure + "; local backup: " + $localBackup + "; backup SHA256: " + $backupHash + "; remote backup: " + $remoteBackupName)
        }

        @{
            ok = $true
            remotePath = $MissionPath
            remoteBytes = $newSize
            backupPath = $localBackup
            remoteBackupName = $remoteBackupName
            verified = $true
            readbackSha256 = $expectedNewHash
            backupSha256 = $backupHash
            transport = "MTP"
            message = "MTP 전송 및 읽기 복원 SHA256 확인 완료. DJI Fly에서 임무를 다시 열어 경로를 확인하십시오."
        } | ConvertTo-Json -Depth 6 -Compress
        exit 0
    }
} catch {
    @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Depth 5 -Compress
    exit 2
} finally {
    if ($shell) { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell) }
}
