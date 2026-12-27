# Offline contract tests. Exercise the shipped script with in-memory release
# metadata. No HTTP requests, file downloads, OMP commands or installer launches.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath "$root/src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json
$override = Get-Content -LiteralPath "$root/src-tauri/tauri.windows.conf.json" -Raw | ConvertFrom-Json
if ($override.identifier -or $override.productName -or $override.bundle) {
    throw 'Review Windows package overrides against the installed product'
}
if ($config.identifier -ne 'com.sangi.omp' -or $config.productName -ne 'Sangi' -or
    $config.bundle.windows.wix.upgradeCode -ne '1d6602e5-28df-5256-9ab6-9568ba257494' -or
    $config.bundle.windows.nsis.installerHooks -ne 'windows/installer.nsh') {
    throw 'Windows upgrade identity changed since 0.6.0'
}

$msi = "Sangi_$($config.version)_x64_en-US.msi"
$setup = "Sangi_$($config.version)_x64-setup.exe"
function Test-InstallerChoice([string]$Kind, [string[]]$Names, [string]$Expected) {
    $probe = @{ downloads = 0; starts = 0 }
    $env:SANGI_OMP_UPDATE = $Kind
    function Get-Command($Name, $ErrorAction) {
        if ($Name -ne 'omp') { throw "Unexpected lookup $Name" }
        return @{ Source = 'fixture' }
    }
    function Invoke-RestMethod($Uri, $Headers) {
        if ($Uri -ne 'https://api.github.com/repos/zimkk/sangi-omp/releases/latest') {
            throw 'Unexpected release endpoint'
        }
        return @{ assets = @($Names | ForEach-Object { @{ name = $_; browser_download_url = "fixture/$_" } }) }
    }
    function Invoke-WebRequest($Uri, $OutFile) {
        $probe.downloads++
        if ($Uri -ne "fixture/$Expected" -or $OutFile -ne (Join-Path $env:TEMP $Expected)) {
            throw "Wrong installer selected for $Kind"
        }
    }
    function Start-Process($FilePath, [switch]$Wait) {
        $probe.starts++
        if ($FilePath -ne (Join-Path $env:TEMP $Expected) -or $Wait.IsPresent -ne (!$Kind)) {
            throw 'Unexpected installer path or wait mode'
        }
    }
    try {
        & "$PSScriptRoot/install.ps1" 6>$null
    } catch {
        if ($Expected -or $_.Exception.Message -notlike '*No Windows installer found*') { throw }
    }
    $count = [int][bool]$Expected
    if ($probe.downloads -ne $count -or $probe.starts -ne $count) {
        throw "Incorrect download or launch count for $Kind"
    }
}

$previous = $env:SANGI_OMP_UPDATE
try {
    Test-InstallerChoice '' @('linux.deb', $setup, $msi) $msi
    Test-InstallerChoice '' @($setup) $setup
    Test-InstallerChoice 'msi' @($setup, $msi) $msi
    Test-InstallerChoice 'nsis' @($msi, $setup) $setup
    Test-InstallerChoice 'msi' @($setup) ''
    Test-InstallerChoice 'nsis' @($msi) ''
    Test-InstallerChoice '' @('linux.deb', 'mac.dmg') ''
} finally {
    $env:SANGI_OMP_UPDATE = $previous
}
Write-Output 'Windows identity and 7 offline installer selection checks passed'
