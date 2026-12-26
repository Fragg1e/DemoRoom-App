# Keep the CLI and its tree-sitter dependencies outside the repository.
$ErrorActionPreference = 'Stop'
$environment = Join-Path $env:LOCALAPPDATA 'DemoRoom\graphify-env'
$graphify = Join-Path $environment 'Scripts\graphify.exe'
if ($args[0] -eq 'setup') {
    if (!(Test-Path -LiteralPath "$environment\Scripts\python.exe")) {
        py -3.12 -m venv $environment
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
    }
    & "$environment\Scripts\python.exe" -m pip install 'graphifyy==0.9.133'
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $args = @('update', '.')
}
if (!(Test-Path -LiteralPath $graphify)) {
    throw 'Install Python 3.12 and run .\scripts\graphify.ps1 setup'
}
$env:PYTHONUTF8 = '1'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    & $graphify @args
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
