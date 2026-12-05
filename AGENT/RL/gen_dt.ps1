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

$new = @'
      if (lc) {
        const ld = Math.hypot(lc.x - p.x, lc.y - p.y) || 1;
        let gx = (lc.x - p.x) / ld, gy = (lc.y - p.y) / ld;
        // detour: boss blocks the loot line -> add lateral offset toward the more open side
        if (boss) {
          const bx = boss.x - p.x, by = boss.y - p.y;
          const proj = bx * gx + by * gy;
          const perp = Math.abs(bx * gy - by * gx);
          const R = boss.r + 70;
          if (proj > 0 && perp < R) {
            const nx = -gy, ny = gx, look = 90;
            const room = (x, y) => Math.min(x, o.arena.w - x, y, o.arena.h - y);
            const s = room(p.x + nx * look, p.y + ny * look) >=
                      room(p.x - nx * look, p.y - ny * look) ? 1 : -1;
            const w = 1.2 * (1 - perp / R);
            gx += nx * s * w; gy += ny * s * w;
          }
        }
        ux = ux * 0.12 + gx;
        uy = uy * 0.12 + gy;
      }
'@ -replace "`r`n", "`n"

if (-not $n.Contains($old)) { Write-Host "!! loot block missing"; exit 1 }
$out = $n.Replace($old, $new)
[System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30ce_dt.js"), $out.Replace("`n", $eol))
Write-Host "tb30ce_dt written"
