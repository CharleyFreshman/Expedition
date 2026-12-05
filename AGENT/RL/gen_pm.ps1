$root = "d:\TraeCN\Garth\Game\AGENT\runs"
$raw  = [System.IO.File]::ReadAllText((Join-Path $root "v_1119n_tb30.js"))
$eol  = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
$n    = $raw.Replace("`r`n", "`n")

$old = '< (melee ? 150 : 120));'
$new = '< (melee ? 180 : 120));'
if (-not $n.Contains($old)) { Write-Host "!! panic line missing"; exit 1 }
$out = $n.Replace($old, $new)
[System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30pm.js"), $out.Replace("`n", $eol))
Write-Host "tb30pm written"
