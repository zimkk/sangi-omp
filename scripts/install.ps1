# Sangi Installer (Windows PowerShell)
# 1. Checks whether the engine Sangi runs on, Oh My Pi (`omp`), is installed
# 2. If not, installs it first
# 3. Downloads and launches the latest native Sangi MSI installer from GitHub Releases

$ErrorActionPreference = "Stop"
$Repo = "zimkk/sangi-omp"

Write-Host ""
Write-Host "Sangi Installer" -ForegroundColor DarkYellow

# Step 1: Ensure Oh My Pi (`omp`) prerequisite
$OmpCmd = Get-Command omp -ErrorAction SilentlyContinue
if ($OmpCmd) {
    Write-Host "[OK] The engine is already installed ($($OmpCmd.Source))." -ForegroundColor Green
} else {
    Write-Host "-> Installing the engine Sangi runs on..." -ForegroundColor Yellow
    irm https://omp.sh/install.ps1 | iex
    $env:Path = "$env:LOCALAPPDATA\omp;$env:USERPROFILE\.local\bin;$env:USERPROFILE\.bun\bin;$env:Path"
    $OmpCmd = Get-Command omp -ErrorAction SilentlyContinue
    if (-not $OmpCmd) {
        Write-Error "The engine was not found after installing it. Install omp yourself from https://omp.sh and run this again."
        exit 1
    }
    Write-Host "[OK] Installed the engine ($($OmpCmd.Source))." -ForegroundColor Green
}

# Step 2: Download & launch latest Sangi MSI installer
Write-Host "-> Fetching latest Sangi release..."
$Release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ "User-Agent" = "Sangi-Installer" }
# Set by the app when it updates itself: "msi" or "nsis", the type it was installed with
$UpdateKind = $env:SANGI_OMP_UPDATE
$Asset = $null
if ($UpdateKind -ne "nsis") {
    $Asset = $Release.assets | Where-Object { $_.name -match "\.msi$" } | Select-Object -First 1
}
if (-not $Asset -and $UpdateKind -ne "msi") {
    $Asset = $Release.assets | Where-Object { $_.name -match "-setup\.exe$" } | Select-Object -First 1
}
if (-not $Asset) {
    Write-Error "No Windows installer found in the latest release."
    exit 1
}

$InstallerPath = Join-Path $env:TEMP $Asset.name
Write-Host "-> Downloading $($Asset.name)..."
# The progress bar makes this download many times slower in Windows PowerShell
$ProgressPreference = "SilentlyContinue"
Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $InstallerPath

Write-Host "[OK] Launching Sangi installer..." -ForegroundColor Green
if ($UpdateKind) {
    # The app closes itself once this returns, so the installer can replace it
    Start-Process -FilePath $InstallerPath
} else {
    Start-Process -FilePath $InstallerPath -Wait
}
