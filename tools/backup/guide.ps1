# The guided backup, with its second copy in Google Drive. A person starts it and answers every question. See README.md.
#   -Commit <hash>   the reviewed version. The guide refuses to back up with any other
#   -CheckOnly       looks at this computer and changes nothing
#   -Practice        sends made-up data to Google Drive and back. No production, no Docker, no recovery code
# It uses the Google Drive program and the browser as they are signed in already, and asks for no new access.
# It never shows, logs or sends the access token. The recovery code is handled only by backup.js.
param(
    [string]$Commit, [string]$Project, [switch]$CheckOnly, [switch]$Practice,
    [string]$Drive,                 # The "My Drive" folder, if it is not found by itself.
    [string]$Downloads,             # Where the browser saves, if that is not the usual folder.
    [int]$Wait = 900,               # Seconds to wait for the upload, and again for the download.
    [switch]$NoBrowser              # For the test: prints the address instead of opening it.
)
$ErrorActionPreference = "Stop"
$env:PSModulePath = Join-Path $PSHOME "Modules" # Started from PowerShell 7, this one would look in there and fail.
$base = Join-Path $env:LOCALAPPDATA "Specbound"
$backupHome = Join-Path $base "backup"
$passedFile = Join-Path $base "practice-passed.txt" # It counts for this version and this Google Drive folder only.
$version = "$(& git -C $PSScriptRoot rev-parse HEAD)"
$script:open = 0

function Show-Check($ok, $text, $help) { if ($ok) { Write-Host "  OK    $text" -ForegroundColor Green } else { $script:open++; Write-Host "  OPEN  $text" -ForegroundColor Yellow; Write-Host "        $help" } }
function Stop-Guide($text) { Write-Host "`n$text" -ForegroundColor Yellow; Write-Host "Nothing in production was changed."; exit 1 }
function Confirm-Word($question, $word) { if ((Read-Host "$question`n  Type $word to go on, or press Enter to stop") -ne $word) { Stop-Guide "Stopped, as you wished." } }
function Invoke-Tool([string[]]$words) { & node (Join-Path $PSScriptRoot "backup.js") @words; if ($LASTEXITCODE -ne 0) { Stop-Guide "'$($words[0])' did not end well. Read its last lines above, and stop here." } }
function Test-Docker { $old = $ErrorActionPreference; $ErrorActionPreference = "SilentlyContinue"; try { $null = & docker info --format "{{.ServerVersion}}" 2>$null; return $LASTEXITCODE -eq 0 } catch { return $false } finally { $ErrorActionPreference = $old } }
function Read-Mark($path, $name) { try { return (Get-Content -LiteralPath $path -Stream $name -ErrorAction Stop) -join "" } catch { return "" } }

function Find-Drive {
    if ($Drive) { if (Test-Path -LiteralPath $Drive) { return $Drive } return "" }
    foreach ($place in Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Description -eq "Google Drive" }) {
        $path = Join-Path $place.Root "My Drive"
        if (Test-Path -LiteralPath $path) { return $path }
    }
    return ""
}

# Keys without config.json: either their setup was cut off, or the file was lost later. In the second case they are the
# only ones that open the backups there are. A setup writes config.json last, and only then a log or a backup can follow.
function Test-KeysUsed($second) {
    foreach ($name in "log.txt", "confirmed.json") { if (Test-Path -LiteralPath (Join-Path $backupHome $name)) { return $true } }
    foreach ($place in (Join-Path $backupHome "backups"), $second) {
        if ((Test-Path -LiteralPath $place) -and @(Get-ChildItem -LiteralPath $place -Force).Count) { return $true }
    }
    return $false
}

# Google Drive notes on each file its id there and the checksum of what arrived. Those notes are not documented, so they
# only say when to go on. The proof is the download.
function Get-DriveId($path) { $id = Read-Mark $path "user.drive.id"; if ($id -match '^[\w-]{20,}$' -and $id -notmatch '^local') { return $id } return "" }
function Test-Arrived($folder) {
    foreach ($file in Get-ChildItem -LiteralPath $folder -Recurse -File -Force) {
        if (-not (Get-DriveId $file.FullName)) { return $false }
        if ((Read-Mark $file.FullName "user.drive.md5") -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm MD5).Hash) { return $false }
    }
    return $true
}

function Open-DriveFolder($folder) {
    $until = (Get-Date).AddSeconds([math]::Min($Wait, 60))
    while (-not ($id = Get-DriveId $folder) -and (Get-Date) -lt $until) { Start-Sleep -Seconds 1 }
    $address = if ($id) { "https://drive.google.com/drive/folders/$id" } else { "https://drive.google.com/drive/my-drive" }
    Write-Host "Opening the folder '$(Split-Path $folder -Leaf)' in your browser: $address"
    if (-not $NoBrowser) { Start-Process $address }
}

# A finished download from Google that is newer than $since. Windows notes on each download where it came from. It
# also gives a file the creation time of one of the same name that was deleted just before, hence both times.
function Find-Download($place, $since) {
    foreach ($zip in Get-ChildItem -LiteralPath $place -Filter *.zip -File | Where-Object { $_.CreationTime -ge $since -or $_.LastWriteTime -ge $since } | Sort-Object CreationTime -Descending) {
        if ((Read-Mark $zip.FullName "Zone.Identifier") -notmatch 'HostUrl=https://([\w-]+\.)*(google\.com|googleusercontent\.com|storage\.googleapis\.com)[/:]') { continue }
        try { [IO.File]::Open($zip.FullName, "Open", "Read", "None").Close(); return $zip.FullName } catch { continue }
    }
    return ""
}

# Unpacks a download and compares it. Returns what is wrong, or nothing. The zip file is deleted only if it is right.
function Test-Download($zip, $toolHome, $folder) {
    $name = Split-Path $folder -Leaf
    $unpacked = Join-Path $base "download-$([guid]::NewGuid().ToString('N'))"
    New-Item -ItemType Directory -Path $unpacked -Force | Out-Null
    try {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        try { [IO.Compression.ZipFile]::ExtractToDirectory($zip, $unpacked) } catch { return "The zip file cannot be opened." }
        $kit = @(Get-ChildItem -LiteralPath $unpacked -Recurse -File -Filter "private-key.asc")
        if ($kit.Count -eq 0) { return "The zip file is not the folder '$name', or not all of it had arrived yet." }
        $inside = $kit[0].DirectoryName + "\"
        if (@(Get-ChildItem -LiteralPath $unpacked -Recurse -File -Force | Where-Object { -not $_.FullName.StartsWith($inside) }).Count) { return "The zip file holds something else too. Download only the folder '$name'." }
        & node (Join-Path $PSScriptRoot "backup.js") confirm --home $toolHome --from $kit[0].DirectoryName | Out-Host
        if ($LASTEXITCODE -ne 0) { return "The download is not the same as the backup here." }
    } finally {
        Remove-Item -LiteralPath $unpacked -Recurse -Force
    }
    Remove-Item -LiteralPath $zip -Force
    Write-Host "Deleted the zip file again: $zip"
    return ""
}

# Waits for the upload, has a person download the folder in the browser, and compares what comes back.
function Confirm-Upload($toolHome, $folder) {
    Write-Host "`nUploading to Google Drive. Leave this computer on and online." -ForegroundColor Cyan
    $place = if ($Downloads) { $Downloads } else { (New-Object -ComObject Shell.Application).NameSpace("shell:Downloads").Self.Path }
    while ($true) {
        $until = (Get-Date).AddSeconds($Wait)
        while (-not ($arrived = Test-Arrived $folder) -and (Get-Date) -lt $until) { Start-Sleep -Seconds 2 }
        if ($arrived) { Write-Host "Google Drive says that everything has arrived. The download shows whether that is true." }
        else { Write-Host "Google Drive has not said that everything has arrived. Look at its icon beside the clock: is it paused, or full?" -ForegroundColor Yellow }

        $since = Get-Date
        Open-DriveFolder $folder
        Write-Host "`nIn the browser: click the folder's name at the top, then Download. Google makes one zip file of it." -ForegroundColor Cyan
        Write-Host "Use Chrome or Edge, in a normal window. Do not open the zip file. This window waits for it in $place"
        $until = (Get-Date).AddSeconds($Wait)
        while (-not ($zip = Find-Download $place $since) -and (Get-Date) -lt $until) { Start-Sleep -Seconds 1 }
        $wrong = if ($zip) { Test-Download $zip $toolHome $folder } else { "No zip file from Google has come to $place. If the browser saved it elsewhere, download it again to there." }
        if (-not $wrong) { return }
        Write-Host "`n$wrong" -ForegroundColor Yellow
        if ($zip) { Write-Host "The zip file is still there: $zip" }
        Write-Host "So nothing shows yet that the copy has arrived. The backup itself does not have to be made again."
        Confirm-Word "Try the download once more?" "AGAIN"
    }
}

if ($Practice) {
    Write-Host "`nSpecbound: practice with made-up data`n" -ForegroundColor Cyan
    $root = Find-Drive
    if (-not $root) { Stop-Guide "Google Drive is not running, or not signed in." }
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $folder = Join-Path $root "Specbound practice $stamp"; $toolHome = Join-Path $base "practice-$stamp"
    New-Item -ItemType Directory -Path $base -Force | Out-Null
    try {
        & node (Join-Path $PSScriptRoot "test\practice.mjs") $toolHome $folder
        if ($LASTEXITCODE -ne 0) { Stop-Guide "The made-up backup could not be made." }
        Confirm-Upload $toolHome $folder
        [IO.File]::WriteAllText($passedFile, "$version $root")
        Write-Host "`nPASSED: made-up data went to Google Drive and came back unchanged." -ForegroundColor Green
    } finally {
        foreach ($made in $folder, $toolHome) { if (Test-Path -LiteralPath $made) { Remove-Item -LiteralPath $made -Recurse -Force } }
        Write-Host "Removed the made-up data from Google Drive and this computer. Google keeps it in the trash for 30 days."
    }
    exit 0
}

Write-Host "`nSpecbound: guided backup`n" -ForegroundColor Cyan
Write-Host "This computer:"
$changes = & git -C $PSScriptRoot status --porcelain
$reviewed = $Commit -match '^[0-9a-f]{40}$' -and $version -eq $Commit -and -not $changes
Show-Check $reviewed "The tool is the reviewed version, unchanged" "Expected $Commit and no changed files. Do not go on."
Show-Check (Test-Path (Join-Path $PSScriptRoot "node_modules")) "The tool is installed" "In its folder, run: npm ci"
$root = Find-Drive
Show-Check ([bool]$root) "Google Drive is running ($root)" "Start Google Drive and sign in with the account that is to hold the second copy."
$passed = (Test-Path $passedFile) -and [IO.File]::ReadAllText($passedFile) -eq "$version $root"
Show-Check $passed "The practice with made-up data has passed" $(if ($root) { "Do that first: guide.ps1 -Practice" } else { "This can only be seen while Google Drive is running." })
$freeMemory = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB, 1)
$docker = Test-Docker
Show-Check ($docker -or $freeMemory -ge 6) "Enough free memory ($freeMemory GB)" "Docker needs about 6 GB. Save your work and close large programs first."
$freeDisk = [math]::Round((Get-PSDrive C).Free / 1GB, 1)
Show-Check ($freeDisk -ge 10) "Enough room on drive C ($freeDisk GB)" "At least 10 GB should be free."
Show-Check $docker "Docker Desktop is running" "This guide can start it."
$lock = (New-Object -ComObject Shell.Application).NameSpace("C:").Self.ExtendedProperty("System.Volume.BitLockerProtection")
$encrypted = $lock -eq 1 # The other numbers mean off, not finished, or suspended.
Show-Check $encrypted "Drive C is encrypted (BitLocker)" "Off, not finished, or suspended. Your decision: turn it on first, or accept it for this one backup. This guide does not change it."
$configFile = Join-Path $backupHome "config.json"
$isSet = Test-Path $configFile
$hasKeys = Test-Path (Join-Path $backupHome "public-key.asc")
Write-Host "  Keys: $(if ($isSet) { 'set up already' } elseif ($hasKeys) { 'there, but config.json is missing' } else { 'not made yet' })"
if ($CheckOnly) { Write-Host "`nOnly looked. $script:open open."; exit 0 }
if (-not $reviewed) { Stop-Guide "The tool is not the reviewed version." }
if (-not $Project) { Stop-Guide "Say which project: -Project <ref>" }
if (-not $root) { Stop-Guide "Google Drive is not running, or not signed in. Start it, wait until its folder is there, and start this again. The backups and their keys are not affected." }
$second = Join-Path $root "Specbound backups"
if ($isSet) {
    $set = [IO.File]::ReadAllText($configFile) | ConvertFrom-Json
    if ($set.source -cne $Project) { Stop-Guide "The keys here belong to another project. See $configFile" }
    foreach ($copy in @($set.copies) | Where-Object { $_ -and -not (Test-Path -LiteralPath $_) }) {
        if ($copy -ceq $set.cloud) { Stop-Guide "Google Drive is running ($root), but the folder with the second copy is not there: $copy. Is it signed in with the account that you chose for the backup? If it is, look for the folder in the trash of Google Drive." }
        Stop-Guide "$copy is not there. Plug it in, or take it out of $configFile"
    }
} elseif ($hasKeys -and (Test-KeysUsed $second)) {
    Stop-Guide "config.json is missing from $backupHome, but the keys there have been in use. Do not rename, move or delete that folder, and make no new keys: only these keys and your recovery code open the backups that you have. README.md says how to write the file again, under 'If config.json is lost'."
} elseif ($hasKeys) {
    Stop-Guide "An earlier setup was cut off, so its keys were never used. Rename the folder $backupHome and start this again. That makes new keys and a new recovery code."
}
if (-not $passed) { Stop-Guide "Do the practice with made-up data first." }

Write-Host "`nFor the adult owner" -ForegroundColor Cyan
Write-Host "This copies everything in production: accounts with email addresses and password hashes, all projects,"
Write-Host "and all pictures. The copy is encrypted before it is saved, on this computer and in Google Drive."
Write-Host "Nothing in production is changed. What you should know about Google Drive:"
Write-Host "  - The private key goes there too, locked with your recovery code. Without it, a lost computer would mean lost"
Write-Host "    backups. Whoever gets the files still cannot open them without the code. So the code never goes into Drive."
Write-Host "  - Whoever gets into that Google account, or this computer, can delete the copy. Use 2-Step Verification."
Write-Host "  - What is deleted stays in the trash for 30 days and takes up room until then."
Write-Host "  - Nobody may share the folder. If the account is lost, so is this copy."
Write-Host "Two things to settle before backups become regular (README.md, 'Setting it up'): the privacy policy has to say how"
Write-Host "long they are kept, and migration 0060 has to be applied. Until you turn on deleting, every backup stays."
Confirm-Word "Are you the adult owner, and do you approve this copy of the real data, here and in Google Drive?" "APPROVE"
if (-not $encrypted) { Confirm-Word "Drive C is not encrypted. Windows may write parts of memory to it. Accept that for this one backup?" "ACCEPT" }

New-Item -ItemType Directory -Path $second -Force | Out-Null
Open-DriveFolder $second
Write-Host "Look at the browser. At the top right is the Google account. If it says that you need access, the browser uses"
Write-Host "another account than Google Drive on this computer: switch there. Then click the folder's name, Share: only you may be listed,"
Write-Host "and General access has to be Restricted."
Confirm-Word "Is this the account that you chose for the backup, and is the folder open to nobody else?" "PRIVATE"

if (-not $docker) {
    if ($freeMemory -lt 6) { Stop-Guide "Save your work and close large programs, then start this again." }
    Confirm-Word "Docker Desktop is not running. Start it now? It takes up to two minutes." "START"
    & docker desktop start --timeout 150
    if (-not (Test-Docker)) { Stop-Guide "Docker Desktop did not start. Start it yourself, then start this again." }
}
if (-not $isSet) {
    Write-Host "`nNext, the recovery code appears once. Save it in your password manager AND on paper." -ForegroundColor Cyan
    Write-Host "Without it, nobody can ever open the backup. Never photograph it, never put it into Google Drive, and never send it"
    Write-Host "to anybody, also not to Claude. Chrome's password manager belongs to a Google account: do not use it if that is the"
    Write-Host "account with the backup, because then one stolen password would open everything."
    Confirm-Word "Are the password manager and paper ready, and is nobody else watching or recording this screen?" "READY"
    Invoke-Tool @("setup", $Project)
}
# Adds Google Drive to what is set, and leaves other copies and "deleteOld" as they are.
$config = [IO.File]::ReadAllText($configFile) | ConvertFrom-Json
$copies = @(@($config.copies) | Where-Object { $_ })
if ($copies -cnotcontains $second) { $copies += $second }
$config | Add-Member -Force -NotePropertyName copies -NotePropertyValue $copies
$config | Add-Member -Force -NotePropertyName cloud -NotePropertyValue $second
[IO.File]::WriteAllText($configFile, ($config | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))

Write-Host "`nIn Supabase, in your own browser:" -ForegroundColor Cyan
Write-Host "  1. The project, Settings, API Keys: add a secret key named  backups  . Do not copy it."
Write-Host "  2. Account, Access Tokens: a token for this project only, that expires in 7 days, with"
Write-Host "     Database (read and write), Connection pooling (read), API keys (read), API key secrets (read)."
Write-Host "  Also look at Project Settings, Integrations, GitHub: 'Deploy to production' has to be OFF."
$token = Read-Host -AsSecureString "Paste the access token here (it stays hidden), or press Enter to use the saved one"
if ($token.Length -gt 0) { $token | Export-Clixml -LiteralPath (Join-Path $backupHome "token.xml") }
elseif (-not (Test-Path (Join-Path $backupHome "token.xml"))) { Stop-Guide "There is no saved token." }
$token = $null

Write-Host "`nMaking the backup. The first time, a Postgres image may be downloaded." -ForegroundColor Cyan
Invoke-Tool @("run")
Confirm-Upload $backupHome $second
Write-Host "`nNow it is opened again, as a test. It asks for the recovery code." -ForegroundColor Cyan
Invoke-Tool @("drill")
Invoke-Tool @("status")
Write-Host "`nDone at $(Get-Date -Format 'yyyy-MM-dd HH:mm'). Tell Claude only this time, and the last line above." -ForegroundColor Green
