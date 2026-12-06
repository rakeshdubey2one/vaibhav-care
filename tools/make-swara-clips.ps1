# Creates audio/<id>.mp3 for every spoken line in app.js using Azure's "Swara" voice (hi-IN-SwaraNeural, cheerful style).
# The Azure key is read from a private file OUTSIDE the project so it is never published:
#   %USERPROFILE%\azure-speech.txt   line 1 = key, line 2 = region (e.g. centralindia)
# Usage (from the project folder):  powershell -ExecutionPolicy Bypass -File tools\make-swara-clips.ps1 [-Only morning-1] [-StyleDegree 0.8] [-Rate -8%]
param(
  [string]$Only = "",
  [string]$Voice = "hi-IN-SwaraNeural",
  [string]$Style = "cheerful",
  [string]$StyleDegree = "0.8",   # 0.01-2 : lower = gentler cheerfulness
  [string]$Rate = "-8%",          # slightly slower = calmer
  [string]$Pitch = "+0%"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$keyFile = Join-Path $env:USERPROFILE "azure-speech.txt"
if (-not (Test-Path $keyFile)) { throw "Key file not found: $keyFile (line 1 = key, line 2 = region)" }
$cfg = Get-Content $keyFile | Where-Object { $_.Trim() } | ForEach-Object { $_.Trim() }
$key = $cfg[0]; $region = $cfg[1]
if (-not $key -or -not $region) { throw "Key file must have the key on line 1 and the region on line 2." }

$js = [IO.File]::ReadAllText((Join-Path $root "app.js"), [Text.Encoding]::UTF8)
$lines = [regex]::Matches($js, '\{id:"([a-z]+-\d+)",text:"([^"]+)"\}') | ForEach-Object { [pscustomobject]@{ Id = $_.Groups[1].Value; Text = $_.Groups[2].Value } }
if ($Only) { $lines = $lines | Where-Object { $_.Id -eq $Only } }
if (-not $lines) { throw "No voice lines found." }

$outDir = Join-Path $root "audio"; New-Item -ItemType Directory -Force $outDir | Out-Null
$uri = "https://$region.tts.speech.microsoft.com/cognitiveservices/v1"
$headers = @{ "Ocp-Apim-Subscription-Key" = $key; "X-Microsoft-OutputFormat" = "audio-24khz-96kbitrate-mono-mp3"; "User-Agent" = "vaibhav-care-clips" }
foreach ($l in $lines) {
  $text = [Security.SecurityElement]::Escape($l.Text)
  $ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='hi-IN'><voice name='$Voice'><mstts:express-as style='$Style' styledegree='$StyleDegree'><prosody rate='$Rate' pitch='$Pitch'>$text</prosody></mstts:express-as></voice></speak>"
  $out = Join-Path $outDir "$($l.Id).mp3"
  Invoke-WebRequest -Uri $uri -Method Post -Headers $headers -ContentType "application/ssml+xml; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($ssml)) -OutFile $out -UseBasicParsing
  "{0,-12} {1,7:N0} bytes" -f $l.Id, (Get-Item $out).Length
}
"Done: $($lines.Count) clip(s) in $outDir"
