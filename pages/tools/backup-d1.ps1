$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$folder = Join-Path (Split-Path -Parent $project) 'class-10001-d1-backups'
New-Item -ItemType Directory -Path $folder -Force | Out-Null
$log = Join-Path $folder 'backup.log'
$stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
$partial = Join-Path $folder "class-10001-$stamp.partial"
$final = Join-Path $folder "class-10001-$stamp.sql"
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:Path
$env:CI = 'true'
Push-Location $project
try {
    $result = & wrangler.cmd d1 export DB --remote --output $partial 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Wrangler export failed (exit $LASTEXITCODE)." }
    if (!(Test-Path -LiteralPath $partial)) { throw 'Export file missing.' }
    $sql = [IO.File]::ReadAllText($partial)
    foreach ($table in 'users','students','score_records','attendance_records','audit_logs') {
        if ($sql -notmatch ('(?im)^CREATE TABLE (?:IF NOT EXISTS )?["`\[]?' + $table + '\b')) { throw "Missing table: $table" }
    }
    if ($sql -notmatch '(?im)^INSERT INTO ["`\[]?users\b') { throw 'Export contains no accounts.' }
    Move-Item -LiteralPath $partial -Destination $final
    Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) SUCCESS $final"
    $oldBackups = Get-ChildItem -LiteralPath $folder -File -Filter 'class-10001-*.sql' |
        Where-Object { $_.Name -match '^class-10001-\d{8}-\d{6}-\d{3}\.sql$' -and $_.Name -clt (Split-Path -Leaf $final) }
    foreach ($old in $oldBackups) {
        try {
            Remove-Item -LiteralPath $old.FullName -Force -ErrorAction Stop
        } catch {
            Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) CLEANUP FAILED $($old.Name)"
        }
    }
    Write-Output $final
} catch {
    Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) FAILED $($_.Exception.Message)"
    Write-Error $_ -ErrorAction Continue
    exit 1
} finally {
    Pop-Location
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
}
