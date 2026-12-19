# Sets the three GitHub secrets the Barn IDE build needs, using the GitHub CLI (gh).
# Your keys go straight from this PC to GitHub; nothing is saved in this repo.
# Run it with "Set GitHub Secrets.bat" in the Barn-IDE folder. You only need to do this once.

# Windows PowerShell treats notes that programs print (like gh's "not logged in") as errors,
# so don't stop on them; every step below checks the result itself.
$ErrorActionPreference = 'Continue'
$repo = 'dtron7th/Barn-IDE'
$home_ = [Environment]::GetFolderPath('UserProfile')
$places = @([Environment]::GetFolderPath('Desktop'), (Join-Path $home_ 'Downloads'), [Environment]::GetFolderPath('MyDocuments'))

# Finds files by name pattern in Desktop, Downloads and Documents (and one level of folders inside them)
function Find-Files($pattern) {
    $found = @()
    foreach ($p in $places) {
        if (Test-Path $p) {
            $found += Get-ChildItem -Path $p -Filter $pattern -File -ErrorAction SilentlyContinue
            Get-ChildItem -Path $p -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -notin @('node_modules', '.git') } | ForEach-Object {
                $found += Get-ChildItem -Path $_.FullName -Filter $pattern -File -ErrorAction SilentlyContinue
            }
        }
    }
    return $found | Sort-Object FullName -Unique
}

# Lets you choose one file from a numbered list, or type a path
function Choose($what, $files) {
    $files = @($files | Where-Object { $_ })
    if ($files.Count -eq 1) {
        Write-Host "Found $what`: $($files[0].FullName)"
        $a = Read-Host 'Use this file? (y/n)'
        if ($a -eq 'y') { return $files[0].FullName }
    } elseif ($files.Count -gt 1) {
        Write-Host "Found these $what files:"
        for ($i = 0; $i -lt $files.Count; $i++) { Write-Host ("  {0}. {1}" -f ($i + 1), $files[$i].FullName) }
        $n = Read-Host 'Type the number of the right one (or press Enter to type a path)'
        if ($n -match '^\d+$' -and [int]$n -ge 1 -and [int]$n -le $files.Count) { return $files[[int]$n - 1].FullName }
    } else {
        Write-Host "Couldn't find the $what file on your Desktop, Downloads or Documents." -ForegroundColor Yellow
    }
    $path = (Read-Host "Type or paste the full path of the $what file").Trim('"', ' ')
    if (-not (Test-Path $path)) { throw "No file at $path" }
    return $path
}

try {
    Write-Host ''
    Write-Host 'Barn IDE - set GitHub secrets for' $repo -ForegroundColor Cyan
    Write-Host ''

    # 1. GitHub CLI
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    }
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
        Write-Host 'The GitHub CLI (gh) is not installed.' -ForegroundColor Yellow
        $a = Read-Host 'Install it now with winget? (y/n)'
        if ($a -ne 'y') { throw 'GitHub CLI is needed. Install it from https://cli.github.com and run this again.' }
        winget install --id GitHub.cli -e --accept-source-agreements --accept-package-agreements
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    }
    cmd /c "gh auth status >nul 2>nul"
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Sign in to GitHub in the browser window that opens...' -ForegroundColor Yellow
        gh auth login --web --git-protocol https
        if ($LASTEXITCODE -ne 0) { throw 'GitHub sign-in did not finish.' }
    } else {
        Write-Host 'Signed in to GitHub.' -ForegroundColor Green
    }

    # 2. Signing key
    Write-Host ''
    $jks = Choose 'signing key (barn-release.jks)' (Find-Files 'barn-release.jks')
    $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($jks))
    gh secret set BARN_IDE_KEYSTORE --repo $repo --body $b64
    if ($LASTEXITCODE -ne 0) { throw 'Could not set BARN_IDE_KEYSTORE.' }
    Write-Host '  BARN_IDE_KEYSTORE set' -ForegroundColor Green

    # 3. Its password
    Write-Host ''
    $sec = Read-Host 'Type the keystore password (barnide123 for barn-release.jks)' -AsSecureString
    $pw = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    if (-not $pw) { throw 'No password typed.' }
    gh secret set BARN_IDE_KEYSTORE_PASSWORD --repo $repo --body $pw
    if ($LASTEXITCODE -ne 0) { throw 'Could not set BARN_IDE_KEYSTORE_PASSWORD.' }
    Write-Host '  BARN_IDE_KEYSTORE_PASSWORD set' -ForegroundColor Green

    # 4. Google Play upload access: JSON files that are Google service account keys
    Write-Host ''
    $a = Read-Host 'Add the Google Play upload key (service account JSON) now? (y/n)'
    if ($a -eq 'y') {
        $keys = Find-Files '*.json' | Where-Object { $_.Length -lt 20000 -and (Select-String -Path $_.FullName -Pattern '"service_account"' -Quiet) }
        $json = Choose 'Google Play service account JSON' $keys
        Get-Content -Raw -Path $json | gh secret set PLAY_SERVICE_ACCOUNT_JSON --repo $repo
        if ($LASTEXITCODE -ne 0) { throw 'Could not set PLAY_SERVICE_ACCOUNT_JSON.' }
        Write-Host '  PLAY_SERVICE_ACCOUNT_JSON set' -ForegroundColor Green
    }

    Write-Host ''
    Write-Host 'Done. Secrets on GitHub now:' -ForegroundColor Cyan
    gh secret list --repo $repo
    Write-Host ''
    Write-Host 'Push with GitHub Desktop to start the first build.'
} catch {
    Write-Host ''
    Write-Host ('Stopped: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'Fix that, then double-click Set GitHub Secrets.bat again. Secrets already set stay set.'
}
