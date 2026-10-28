# Desktop entry point: reuse Grex if running, otherwise start it quietly.
$ErrorActionPreference = 'Stop'
$port = 8805
$baseUrl = "http://127.0.0.1:$port"
$url = "$baseUrl/itinerary/?state=demo/state.json&view=graph&dim=3d"
$logFolder = Join-Path ([IO.Path]::GetTempPath()) 'Grex'

function Test-GrexReady {
    try {
        $config = Invoke-RestMethod -Uri "$baseUrl/__config" -TimeoutSec 2
        return ($config.platform -eq 'windows' -and $config.actions -contains 'reveal' -and $config.token)
    } catch { return $false }
}

try {
    if (-not (Test-GrexReady)) {
        $bundledPython = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
        $pythonArgs = @()
        if (Test-Path -LiteralPath $bundledPython) {
            $python = $bundledPython
        } elseif (Get-Command py.exe -ErrorAction SilentlyContinue) {
            $python = (Get-Command py.exe).Source
            $pythonArgs += '-3'
        } elseif (Get-Command python.exe -ErrorAction SilentlyContinue) {
            $python = (Get-Command python.exe).Source
        } else {
            throw 'Python was not found. Install Python 3 or restore the bundled Python runtime.'
        }
        New-Item -ItemType Directory -Path $logFolder -Force | Out-Null
        $server = Join-Path $PSScriptRoot 'serve.py'
        $pythonArgs += @('-B', ('"{0}"' -f $server), '--port', "$port", '--testing')
        $process = Start-Process -FilePath $python -ArgumentList $pythonArgs -WorkingDirectory $PSScriptRoot `
            -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logFolder 'server.log') `
            -RedirectStandardError (Join-Path $logFolder 'server-error.log') -PassThru
        $deadline = [DateTime]::UtcNow.AddSeconds(40)
        while (-not (Test-GrexReady)) {
            if ($process.HasExited -or [DateTime]::UtcNow -ge $deadline) {
                throw "Grex could not start on port $port. Details are in $logFolder\server-error.log."
            }
            Start-Sleep -Milliseconds 300
        }
    }
    Start-Process $url
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Grex could not start', 'OK', 'Error') | Out-Null
    exit 1
}
