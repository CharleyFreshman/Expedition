$root = "d:\TraeCN\Garth\Game\AGENT\runs"
$raw  = [System.IO.File]::ReadAllText((Join-Path $root "v_1119n_tb30.js"))
$eol  = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
$n    = $raw.Replace("`r`n", "`n")
$fail = $false

function Rep($s, $from, $to, $tag) {
  $f = $from -replace "`r`n", "`n"
  $t = $to   -replace "`r`n", "`n"
  if (-not $s.Contains($f)) { Write-Host "!! missing: $tag"; $script:fail = $true; return $s }
  return $s.Replace($f, $t)
}

# --- 1. heal-pack avoidance radius 26 -> 40 (pickup radius is r+p.r ~24-30) ---
$n = Rep $n 'for (const h of o.healPacks) if (Math.hypot(nx - h.x, ny - h.y) < 26) return false;' 'for (const h of o.healPacks) if (Math.hypot(nx - h.x, ny - h.y) < 40) return false;' 'safeMove 26'
$n = Rep $n 'if (p.hp >= p.maxHp * 0.4) for (const h of o.healPacks) hit(h.x, h.y, 22);' 'if (p.hp >= p.maxHp * 0.4) for (const h of o.healPacks) hit(h.x, h.y, 40);' 'threat hit 22'

# --- 2. top-of-function melee boss escape (50 margin) ---
$anchorA = @'
    dodgeOn = false;
    const t = targetOf(o);
'@
$declA = @'
    dodgeOn = false;
    // melee boss escape first: must fire even with no enemies / no usable loot
    if (o.boss && o.boss.x !== null && o.boss.atkRange < 300) {
      const b = o.boss, bd = Math.hypot(b.x - p.x, b.y - p.y);
      if (bd < b.atkRange + b.r + 50) return stepToward(o, p.x - b.x, p.y - b.y);
    }
    const t = targetOf(o);
'@
$n = Rep $n $anchorA $declA 'dodgeOn anchor'

# --- 3. panic threshold 150/120 -> atkRange+r+50 / r+80, plus forced escape + wall projection ---
$oldB = @'
    const panic = o.enemies.some(e => Math.hypot(e.x - p.x, e.y - p.y) < 80) ||
      (boss && Math.hypot(boss.x - p.x, boss.y - p.y) < (melee ? 150 : 120));
'@
$newB = @'
    const panic = o.enemies.some(e => Math.hypot(e.x - p.x, e.y - p.y) < 80) ||
      (boss && Math.hypot(boss.x - p.x, boss.y - p.y) < (melee ? boss.atkRange + boss.r + 50 : boss.r + 80));
    if (panic) {
      let th = boss, td = boss ? Math.hypot(boss.x - p.x, boss.y - p.y) : 1e9;
      for (const e of o.enemies) {
        const ed = Math.hypot(e.x - p.x, e.y - p.y);
        if (ed < td) { td = ed; th = e; }
      }
      if (th && td > 0.5) { ux = p.x - th.x; uy = p.y - th.y; }
    }
    // boundary escape: slide along the wall toward the more open side
    if (radial < 0 || panic) {
      const M = 130, W = o.arena.w, H = o.arena.h;
      const dR = W - p.x, dL = p.x, dB = H - p.y, dT = p.y;
      if (ux > 0.2 && dR < M) { ux = 0; uy = dB > dT ? 1 : -1; }
      else if (ux < -0.2 && dL < M) { ux = 0; uy = dB > dT ? 1 : -1; }
      if (uy > 0.2 && dB < M) { uy = 0; ux = dR > dL ? 1 : -1; }
      else if (uy < -0.2 && dT < M) { uy = 0; ux = dR > dL ? 1 : -1; }
    }
'@
$n = Rep $n $oldB $newB 'panic block'

if (-not $fail) {
  [System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30ce.js"), $n.Replace("`n", $eol))
  Write-Host "tb30ce written"
}

# --- 4. dt: detour with 50/80 clearance ---
$oldLoot = @'
      if (lc) {
        const ld = Math.hypot(lc.x - p.x, lc.y - p.y) || 1;
        ux = ux * 0.12 + (lc.x - p.x) / ld * 1.0;
        uy = uy * 0.12 + (lc.y - p.y) / ld * 1.0;
      }
'@
$newLoot = @'
      if (lc) {
        const ld = Math.hypot(lc.x - p.x, lc.y - p.y) || 1;
        let gx = (lc.x - p.x) / ld, gy = (lc.y - p.y) / ld;
        // detour: boss blocks the loot line. clearance follows boss reach (melee shockwave included)
        if (boss) {
          const bx = boss.x - p.x, by = boss.y - p.y;
          const proj = bx * gx + by * gy;
          const perp = Math.abs(bx * gy - by * gx);
          const R = melee ? boss.atkRange + boss.r + 50 : boss.r + 80;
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
'@
$dt = Rep $n $oldLoot $newLoot 'loot block'
if (-not $fail) {
  [System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30ce_dt.js"), $dt.Replace("`n", $eol))
  Write-Host "tb30ce_dt written"
}

# --- 5. fl: top-level bSafe with 50/80 + dead-corner rule ---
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
'@
$pairs = @(
  @('if (!lootReach(o, h.x, h.y, 28)) continue;', 'if (!lootReach(o, h.x, h.y, 28) || !bSafe(h.x, h.y)) continue;'),
  @('if (!lootReach(o, c.x, c.y, 42)) continue;', 'if (!lootReach(o, c.x, c.y, 42) || !bSafe(c.x, c.y)) continue;'),
  @('o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32))', 'o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32) && bSafe(d.x, d.y))'),
  @('          const zd = Math.hypot(z.x - p.x, z.y - p.y) - z.r;', '          if (!bSafe(z.x, z.y)) continue;' + "`n" + '          const zd = Math.hypot(z.x - p.x, z.y - p.y) - z.r;')
)
$fl = Rep $dt $anchor $decl 'fl anchor'
foreach ($p in $pairs) { $fl = Rep $fl $p[0] $p[1] ('fl pair: ' + $p[0].Substring(0,[Math]::Min(40,$p[0].Length))) }
if (-not $fail) {
  [System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30ce_dt_fl.js"), $fl.Replace("`n", $eol))
  Write-Host "tb30ce_dt_fl written"
}
if ($fail) { Write-Host "ABORTED with errors" }
