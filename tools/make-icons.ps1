# Regenerate NoctRead crescent-moon icons (16/32/48/128). Run from anywhere.
Add-Type -AssemblyName System.Drawing
$sizes = 16,32,48,128
$out = Join-Path $PSScriptRoot "..\icons"
foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s,$s
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode='AntiAlias'; $g.Clear([System.Drawing.Color]::Transparent)
  $bg = [System.Drawing.Color]::FromArgb(255,18,22,34); $brush = New-Object System.Drawing.SolidBrush $bg
  $r = [Math]::Max(2,[int]($s*0.18)); $d=$s-1
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc(0,0,$r,$r,180,90); $path.AddArc($d-$r,0,$r,$r,270,90); $path.AddArc($d-$r,$d-$r,$r,$r,0,90); $path.AddArc(0,$d-$r,$r,$r,90,90); $path.CloseFigure()
  $g.FillPath($brush,$path)
  $gold = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255,240,196,98))
  $cx=$s*0.40; $cy=$s*0.30; $dia=$s*0.52
  $g.FillEllipse($gold,[single]$cx,[single]$cy,[single]$dia,[single]$dia)
  $cut = New-Object System.Drawing.SolidBrush $bg
  $g.FillEllipse($cut,[single]($cx+$s*0.16),[single]($cy-$s*0.04),[single]$dia,[single]$dia)
  $bmp.Save((Join-Path $out "icon$s.png"),[System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
}
Write-Host "Icons regenerated."
