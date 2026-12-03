# Back up the production database before any production change (a migration push, a manual SQL
# fix, a big import). Run it from the repo root in PowerShell:
#
#   .\scripts\backup-prod.ps1
#
# It asks for the production connection string without showing it, and writes a compressed dump
# to W:\backups (change it with -OutDir). The password is never saved to a file or the history.
# Needs pg_dump 17 or newer (PostgreSQL 17 command line tools); see docs/RUNBOOK.md, "Backups".
#
# What's covered: the public schema (all app data), auth (accounts), storage (file records, not
# the files themselves) and app_private (settings). Photos and documents in Storage are not in
# this dump.

param([string]$OutDir = "W:\backups")

$ErrorActionPreference = "Stop"

$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if (-not $pgDump) {
  Write-Host "pg_dump not found. Install the PostgreSQL 17 command line tools first (docs/RUNBOOK.md, Backups)." -ForegroundColor Red
  exit 1
}
$version = (& pg_dump --version) -replace '[^\d.]', ' ' -split ' ' | Where-Object { $_ } | Select-Object -First 1
if ([int]($version.Split('.')[0]) -lt 17) {
  Write-Host "pg_dump $version is too old for the Postgres 17 database. Install version 17 or newer." -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Force $OutDir | Out-Null

Write-Host "Supabase -> uosbuddy-prod -> Connect -> 'Session pooler' -> copy the URI and put your database password in it."
$secure = Read-Host "Paste the production connection string (hidden)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $conn = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if ($conn -notmatch 'abkievekwnvodmibnybz') {
  Write-Host "That isn't the production project (abkievekwnvodmibnybz). Nothing was backed up." -ForegroundColor Red
  exit 1
}

$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$file = Join-Path $OutDir "uosbuddy-prod-$stamp.dump"
Write-Host "Backing up to $file ..."
& pg_dump $conn --format=custom --no-owner --no-privileges `
  --schema=public --schema=auth --schema=storage --schema=app_private --file=$file
$code = $LASTEXITCODE
$conn = $null

if ($code -ne 0 -or -not (Test-Path $file)) {
  Write-Host "Backup FAILED (pg_dump exit code $code). Don't make the production change yet." -ForegroundColor Red
  exit 1
}
$sizeMb = [math]::Round((Get-Item $file).Length / 1MB, 2)
Write-Host "Backup done: $file ($sizeMb MB). Now make the production change." -ForegroundColor Green
