$ErrorActionPreference = "Stop"
$root = "d:\TraeCN\Garth\Game\AGENT\runs"
$raw  = [System.IO.File]::ReadAllText((Join-Path $root "v_1119n_tb30.js"))
$eol  = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
$n    = [string]$raw.Replace("`r`n", "`n")

$anchorA = "    dodgeOn = false;`n    const t = targetOf(o);`n"
$declA = @'
    dodgeOn = false;
    // melee boss escape first: must fire even with no enemies / no usable loot
    if (o.boss && o.boss.x !== null && o.boss.atkRange < 300) {
      const b = o.boss, bd = Math.hypot(b.x - p.x, b.y - p.y);
      if (bd < b.atkRange + b.r + 50) return stepToward(o, p.x - b.x, p.y - b.y);
    }
    const t = targetOf(o);
'@ -replace "`r`n", "`n"
$oldB = @'
    const panic = o.enemies.some(e => Math.hypot(e.x - p.x, e.y - p.y) < 80) ||
      (boss && Math.hypot(boss.x - p.x, boss.y - p.y) < (melee ? 150 : 120));
'@ -replace "`r`n", "`n"

$newB = @'
    const panic = o.enemies.some(e => Math.hypot(e.x - p.x, e.y - p.y) < 80) ||
      (boss && Math.hypot(boss.x - p.x, boss.y - p.y) < (melee ? 150 : 120));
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
'@ -replace "`r`n", "`n"

if (-not $n.Contains($oldB))    { throw "panic block missing" }
# 只在 ruleMove 内插入，避免命中 resetRuleState 里同名的 dodgeOn = false
$i = $n.IndexOf("  function ruleMove(o) {")
if ($i -lt 0) { throw "ruleMove missing" }
$body = $n.Substring($i)
if (-not $body.Contains($anchorA)) { throw "anchorA missing" }
$out = [string]($n.Substring(0, $i) + $body.Replace($anchorA, $declA)).Replace($oldB, $newB)
[System.IO.File]::WriteAllText((Join-Path $root "v_1119n_tb30ce.js"), $out.Replace("`n", $eol))
Write-Host "tb30ce rebuilt (escape 50, panic dedup)"
