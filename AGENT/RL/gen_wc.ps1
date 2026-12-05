$root = "d:\TraeCN\Garth\Game\AGENT\runs"
$raw  = [System.IO.File]::ReadAllText((Join-Path $root "v_1119n_tb30.js"))
$eol  = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
$n    = $raw.Replace("`r`n", "`n")

$oldLine = 'if (p.hp / p.maxHp < 0.4 && o.materials.water >= 2 &&'
$newLine = 'if (p.hp / p.maxHp < 0.4 && o.materials.water > (1/3) * matTotal(o) &&'
if (-not $n.Contains($oldLine)) { Write-Host "!! water-circle line missing"; exit 1 }
$cnt = ([regex]::Matches($n, [regex]::Escape($oldLine))).Count
Write-Host "matches=$cnt"
$out = $n.Replace($oldLine, $newLine)
[System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30wc.js"), $out.Replace("`n", $eol))
Write-Host "tb30wc rewritten"
