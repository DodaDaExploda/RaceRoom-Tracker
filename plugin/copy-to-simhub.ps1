param(
    [string]$TargetPath
)

$SimHubDir = $env:SIMHUB_INSTALL_PATH

if ([string]::IsNullOrWhiteSpace($TargetPath)) {
    Write-Host 'SimHub copy skipped: no build output path was supplied.'
    exit 0
}

if ([string]::IsNullOrWhiteSpace($SimHubDir)) {
    Write-Host 'SimHub copy skipped: SIMHUB_INSTALL_PATH is not set in this build process.'
    Write-Host 'Restart Visual Studio after setting SIMHUB_INSTALL_PATH, or copy the DLL manually.'
    exit 0
}

if (-not (Test-Path -LiteralPath $SimHubDir -PathType Container)) {
    Write-Host "SimHub copy skipped: directory does not exist: $SimHubDir"
    exit 0
}

$sourceDir = Split-Path -Path $TargetPath -Parent
$targetName = [System.IO.Path]::GetFileNameWithoutExtension($TargetPath)
$dll = $TargetPath

$copied = $false
try {
    Copy-Item -LiteralPath $dll -Destination $SimHubDir -Force -ErrorAction Stop
    $copied = $true
} catch {
    Write-Host "Warning: could not copy $targetName.dll to SimHub. Build will continue."
    Write-Host $_.Exception.Message
}

if ($copied) {
    $pdb = Join-Path -Path $sourceDir -ChildPath "$targetName.pdb"
    if (Test-Path -LiteralPath $pdb) {
        try {
            Copy-Item -LiteralPath $pdb -Destination $SimHubDir -Force -ErrorAction Stop
        } catch {
            Write-Host "Warning: could not copy $targetName.pdb to SimHub (not required)."
        }
    }
}

exit 0
