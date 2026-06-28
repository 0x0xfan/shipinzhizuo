param(
  [Parameter(Mandatory = $true)]
  [string]$InputJson,

  [Parameter(Mandatory = $true)]
  [string]$OutputJson
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
[void][Windows.Storage.FileAccessMode, Windows.Storage, ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
[void][Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType=WindowsRuntime]

function Await-WinRt {
  param(
    [Parameter(Mandatory = $true)]
    $Operation,

    [Parameter(Mandatory = $true)]
    [Type]$ResultType
  )

  $method = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object {
      $_.Name -eq "AsTask" -and
      $_.IsGenericMethod -and
      $_.GetParameters().Count -eq 1 -and
      $_.GetParameters()[0].ParameterType.Name -like "IAsyncOperation*"
    } |
    Select-Object -First 1

  $task = $method.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  $task.Wait()
  return $task.Result
}

function Rect-ToObject {
  param($Rect)
  if ($null -eq $Rect) {
    return $null
  }
  return [ordered]@{
    x = [math]::Round([double]$Rect.X, 3)
    y = [math]::Round([double]$Rect.Y, 3)
    width = [math]::Round([double]$Rect.Width, 3)
    height = [math]::Round([double]$Rect.Height, 3)
  }
}

$items = Get-Content -LiteralPath $InputJson -Raw -Encoding UTF8 | ConvertFrom-Json
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {
  throw "Windows OCR engine is unavailable for current user profile languages."
}

$results = New-Object System.Collections.Generic.List[object]

foreach ($item in $items) {
  try {
    $file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync([string]$item.path)) ([Windows.Storage.StorageFile])
    $stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $ocr = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

    $lines = @()
    foreach ($line in $ocr.Lines) {
      $words = @()
      foreach ($word in $line.Words) {
        $words += [ordered]@{
          text = [string]$word.Text
          bbox = Rect-ToObject $word.BoundingRect
        }
      }
      $lines += [ordered]@{
        text = [string]$line.Text
        words = $words
      }
    }

    $results.Add([ordered]@{
      id = [string]$item.id
      path = [string]$item.path
      ok = $true
      text = [string]$ocr.Text
      angle = [math]::Round([double]($ocr.TextAngle -as [double]), 3)
      lines = $lines
    })
  } catch {
    $results.Add([ordered]@{
      id = [string]$item.id
      path = [string]$item.path
      ok = $false
      error = $_.Exception.Message
      text = ""
      lines = @()
    })
  }
}

$parent = Split-Path -Parent $OutputJson
if ($parent) {
  New-Item -ItemType Directory -Force -Path $parent | Out-Null
}
$results | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $OutputJson -Encoding UTF8
