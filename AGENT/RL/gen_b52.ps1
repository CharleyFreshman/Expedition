$root = "d:\TraeCN\Garth\Game\AGENT\runs"
$raw  = [System.IO.File]::ReadAllText((Join-Path $root "v_1119n_tb30.js"))
$eol  = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
$n    = $raw.Replace("`r`n", "`n")

$fzOld = @'
      if (sp.type === 'freeze') v += window.RL_FZ === 2
        ? (o.boss ? 1 : -1) + (n >= 2 ? 1.5 : -1.5)
        : (o.boss ? 1.5 : 0.4) + (n >= 2 ? 0.9 : 0);
'@ -replace "`r`n", "`n"

$fzMild = "      if (sp.type === 'freeze') v += (o.boss && inReach(o, sp, o.boss) ? 1.5 : 0.4) + (n >= 2 ? 0.9 : 0);"
$fzAgg  = "      if (sp.type === 'freeze') v += (o.boss && inReach(o, sp, o.boss) ? 1.5 : -0.5) + 0.5 * n;"

if (-not $n.Contains($fzOld)) { Write-Host "!! freeze block not found" }

$arms = [ordered]@{
  "v_1119n_tb30f.js"  = $n.Replace($fzOld, $fzMild)
  "v_1119n_tb30fa.js" = $n.Replace($fzOld, $fzAgg)
}
foreach ($name in $arms.Keys) {
  $out = $arms[$name]
  if ($out -eq $n) { Write-Host "!! $name unchanged" }
  [System.IO.File]::WriteAllText((Join-Path $root $name), $out.Replace("`n", $eol))
  Write-Host "$name written"
}
