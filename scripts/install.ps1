# Sangi-omp Installer (Windows PowerShell)
# 1. Checks if Oh My Pi (`omp`) is already installed -> skips if present
# 2. If missing, automatically downloads & installs a compatible `omp` CLI first
# 3. Downloads and launches the latest native Sangi-omp MSI installer from GitHub Releases

$ErrorActionPreference = "Stop"
$Repo = "zimkk/sangi-omp"

Write-Host ""
Write-Host "◆ Sangi-omp Installer" -ForegroundColor DarkYellow

# Step 1: Ensure Oh My Pi (`omp`) prerequisite
$OmpCmd = Get-Command omp -ErrorAction SilentlyContinue
if ($OmpCmd) {
    $OmpVer = (& omp --version 2>$null | Select-Object -First 1)
    Write-Host "✓ Found Oh My Pi ($OmpVer) at $($OmpCmd.Source) — skipping omp install." -ForegroundColor Green
} else {
    Write-Host "→ Oh My Pi (omp) not found. Installing compatible omp CLI first…" -ForegroundColor Yellow
    irm https://omp.sh/install.ps1 | iex
    $env:Path = "$env:LOCALAPPDATA\omp;$env:USERPROFILE\.local\bin;$env:USERPROFILE\.bun\bin;$env:Path"
    $OmpCmd = Get-Command omp -ErrorAction SilentlyContinue
    if (-not $OmpCmd) {
        Write-Error "Failed to locate omp after installation. Install manually from https://omp.sh and re-run."
        exit 1
    }
    Write-Host "✓ Installed Oh My Pi at $($OmpCmd.Source)" -ForegroundColor Green
}

# Step 2: Download & launch latest Sangi-omp MSI installer
Write-Host "→ Fetching latest Sangi-omp release…"
$Release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ "User-Agent" = "Sangi-omp-Installer" }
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
Write-Host "→ Downloading $($Asset.name)…"
# The progress bar makes this download many times slower in Windows PowerShell
$ProgressPreference = "SilentlyContinue"
Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $InstallerPath

Write-Host "✓ Launching Sangi-omp installer…" -ForegroundColor Green
if ($UpdateKind) {
    # The app closes itself once this returns, so the installer can replace it
    Start-Process -FilePath $InstallerPath
} else {
    Start-Process -FilePath $InstallerPath -Wait
}
