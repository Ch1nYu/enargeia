# enargeia SAPI bridge (MIT): Windows built-in System.Speech, fully offline.
# Usage: pwsh -NoProfile -File sapi.ps1 -Job <job.json>
#   job.mode = "voices": write the enabled voices to job.out
#   job.mode = "synth":  for each item { voice, culture, rate, segments[], out }
#                        write 16 kHz mono 16-bit WAV + word boundaries
# Word boundaries come from SpeakProgress. Its AudioPosition is reported at
# the voice's 16 kHz rate, so the WAV is written at 16 kHz to keep them exact.
param([Parameter(Mandatory = $true)][string]$Job)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$utf8 = New-Object System.Text.UTF8Encoding($false)
$spec = [System.IO.File]::ReadAllText($Job, [System.Text.Encoding]::UTF8) | ConvertFrom-Json

if ($spec.mode -eq 'voices') {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $list = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object {
      [pscustomobject]@{ name = $_.VoiceInfo.Name; culture = $_.VoiceInfo.Culture.Name; gender = "$($_.VoiceInfo.Gender)" }
    })
  $s.Dispose()
  [System.IO.File]::WriteAllText($spec.out, (ConvertTo-Json -InputObject $list -Depth 4), $utf8)
  exit 0
}

$results = New-Object System.Collections.ArrayList
foreach ($item in $spec.items) {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice([string]$item.voice)
  $s.Rate = [int]$item.rate
  $events = New-Object System.Collections.ArrayList
  $s.add_SpeakProgress({ param($o, $e) [void]$events.Add([pscustomobject]@{ t = $e.AudioPosition.TotalSeconds; text = $e.Text }) })
  $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $s.SetOutputToWaveFile([string]$item.out, $fmt)
  $pb = New-Object System.Speech.Synthesis.PromptBuilder([System.Globalization.CultureInfo]::new([string]$item.culture))
  foreach ($seg in $item.segments) {
    if ($seg.type -eq 'pause') { $pb.AppendBreak([TimeSpan]::FromSeconds([double]$seg.sec)) }
    else { $pb.AppendText([string]$seg.text) }
  }
  $s.Speak($pb)
  $s.SetOutputToNull()
  $s.Dispose()
  [void]$results.Add([pscustomobject]@{ out = $item.out; events = @($events) })
}
[System.IO.File]::WriteAllText($spec.result, (ConvertTo-Json -InputObject @($results) -Depth 6), $utf8)
