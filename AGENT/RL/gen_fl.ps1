$root = "d:\TraeCN\Garth\Game\AGENT\runs"
$raw  = [System.IO.File]::ReadAllText((Join-Path $root "v_1119n_tb30ce_dt.js"))
$eol  = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
$n    = $raw.Replace("`r`n", "`n")

$anchor = '  function ruleMove(o) {'
$decl   = $anchor + "`n" +
  '    // loot under boss body / inside its melee shockwave: treat as unreachable' + "`n" +
  '    const bSafe = (x, y) => { const b = o.boss; if (!b || b.x === null) return true;' + "`n" +
  '      const R = b.atkRange < 300 ? b.atkRange + b.r + 12 : b.r + 45;' + "`n" +
  '      return Math.hypot(b.x - x, b.y - y) > R; };'

$pairs = @(
  @('if (!lootReach(o, h.x, h.y, 28)) continue;', 'if (!lootReach(o, h.x, h.y, 28) || !bSafe(h.x, h.y)) continue;'),
  @('if (!lootReach(o, c.x, c.y, 42)) continue;', 'if (!lootReach(o, c.x, c.y, 42) || !bSafe(c.x, c.y)) continue;'),
  @('o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32))', 'o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32) && bSafe(d.x, d.y))'),
  @('          const zd = Math.hypot(z.x - p.x, z.y - p.y) - z.r;', '          if (!bSafe(z.x, z.y)) continue;' + "`n" + '          const zd = Math.hypot(z.x - p.x, z.y - p.y) - z.r;')
)

if (-not $n.Contains($anchor)) { Write-Host "!! anchor missing"; exit 1 }
$out = $n.Replace($anchor, $decl)
foreach ($p in $pairs) {
  if (-not $out.Contains($p[0])) { Write-Host "!! pattern missing: " $p[0]; exit 1 }
  $out = $out.Replace($p[0], $p[1])
}
[System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30ce_dt_fl.js"), $out.Replace("`n", $eol))
Write-Host "fl rewritten v3"
