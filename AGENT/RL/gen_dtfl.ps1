$root = "d:\TraeCN\Garth\Game\AGENT\runs"
$raw  = [System.IO.File]::ReadAllText((Join-Path $root "v_1119n_tb30ce.js"))
$eol  = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
$n    = $raw.Replace("`r`n", "`n")

$old = @'
      if (lc) {
        const ld = Math.hypot(lc.x - p.x, lc.y - p.y) || 1;
        ux = ux * 0.12 + (lc.x - p.x) / ld * 1.0;
        uy = uy * 0.12 + (lc.y - p.y) / ld * 1.0;
      }
'@ -replace "`r`n", "`n"

$dt = @'
      if (lc) {
        const ld = Math.hypot(lc.x - p.x, lc.y - p.y) || 1;
        let gx = (lc.x - p.x) / ld, gy = (lc.y - p.y) / ld;
        // detour: boss blocks the loot line. clearance follows boss reach (melee shockwave included)
        if (boss) {
          const bx = boss.x - p.x, by = boss.y - p.y;
          const proj = bx * gx + by * gy;
          const perp = Math.abs(bx * gy - by * gx);
          const R = melee !== null ? melee + boss.r + 40 : boss.r + 80;
          if (proj > 0 && perp < R) {
            const nx = -gy, ny = gx, look = 90;
            const room = (x, y) => Math.min(x, o.arena.w - x, y, o.arena.h - y);
            const s = room(p.x + nx * look, p.y + ny * look) >=
                      room(p.x - nx * look, p.y - ny * look) ? 1 : -1;
            const w = 2.2 * (1 - perp / R);
            gx += nx * s * w; gy += ny * s * w;
            const gl = Math.hypot(gx, gy) || 1;
            gx /= gl; gy /= gl;
          }
        }
        ux = ux * 0.12 + gx;
        uy = uy * 0.12 + gy;
      }
'@ -replace "`r`n", "`n"

$anchor = '  function ruleMove(o) {'
$decl = @'
  function ruleMove(o) {
    // loot reachability: inside boss reach = unreachable
    const bSafe = (x, y) => {
      const b = o.boss;
      if (!b || b.x === null) return true;
      const R = b.atkRange < 300 ? b.atkRange + b.r + 50 : b.r + 80;
      return Math.hypot(b.x - x, b.y - y) > R;
    };
'@ -replace "`r`n", "`n"

$pairs = @(
  @('if (!lootReach(o, h.x, h.y, 28)) continue;', 'if (!lootReach(o, h.x, h.y, 28) || !bSafe(h.x, h.y)) continue;'),
  @('if (!lootReach(o, c.x, c.y, 42)) continue;', 'if (!lootReach(o, c.x, c.y, 42) || !bSafe(c.x, c.y)) continue;'),
  @('o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32))', 'o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32) && bSafe(d.x, d.y))'),
  @('          const zd = Math.hypot(z.x - p.x, z.y - p.y) - z.r;', '          if (!bSafe(z.x, z.y)) continue;' + "`n" + '          const zd = Math.hypot(z.x - p.x, z.y - p.y) - z.r;')
)

if (-not $n.Contains($old)) { Write-Host "!! loot block missing"; exit 1 }
$dtOut = $n.Replace($old, $dt)
[System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30ce_dt.js"), $dtOut.Replace("`n", $eol))

if (-not $dtOut.Contains($anchor)) { Write-Host "!! anchor missing"; exit 1 }
$flOut = $dtOut.Replace($anchor, $decl)
foreach ($p in $pairs) {
  if (-not $flOut.Contains($p[0])) { Write-Host "!! pattern missing: " $p[0]; exit 1 }
  $flOut = $flOut.Replace($p[0], $p[1])
}
# remove the old inline bSafe if a previous run left one
[System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30ce_dt_fl.js"), $flOut.Replace("`n", $eol))
Write-Host "dt + fl rewritten (corner-aware bSafe)"
