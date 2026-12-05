// 生成 v_b105_min：最小改动集（不改主文件）
// 基 = RULES/runs/v_b101_fy50hp_m2.js（74.0 新锚）
// 1) targetOf 去掉树精优先级（Boss > 最近，其余交给引擎索敌）
// 2) 小怪 90px 无条件脱离 → 血够/料够时站住打
// 3) 树精理想距离并入 200+r 近战档（水线/扇可够到，能收尾）
// 4) panic 阈值 80 → 55
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = __dirname;
const src = fs.readFileSync(path.join(dir, 'runs', 'v_b101_fy50hp_m2.js'), 'utf8');
let code = src;
const patch = (oldStr, newStr, tag) => {
  const n = code.split(oldStr).length - 1;
  if (n !== 1) throw new Error(tag + ' 锚点命中 ' + n + ' 次');
  code = code.replace(oldStr, newStr);
};

// 1) targetOf 去掉树精优先
patch(`    // 索敌优先级：Boss > 树精 > 普通
    let tgt = null, best = Infinity;
    const b = o.boss;
    if (b && b.x !== null) {
      tgt = b; best = Math.hypot(b.x - p.x, b.y - p.y);
    } else {
      for (const e of o.enemies) {
        if (e.type !== 'tree') continue;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < best) { best = d; tgt = e; }
      }
      if (!tgt) for (const e of o.enemies) {
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < best) { best = d; tgt = e; }
      }
    }`,
`    // 索敌：Boss 优先，否则最近敌人（树精优先级交给引擎 findNearestEnemy，避免两处各判一套）
    let tgt = null, best = Infinity;
    const b = o.boss;
    if (b && b.x !== null) {
      tgt = b; best = Math.hypot(b.x - p.x, b.y - p.y);
    } else {
      for (const e of o.enemies) {
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < best) { best = d; tgt = e; }
      }
    }`, 'targetOf');

// 2) 小怪贴身脱离：血/料够就站住打
patch(`    if (ne) return stepToward(o, p.x - ne.x, p.y - ne.y);`,
`    // 小怪贴身：血够且料够（能一轮打死）就站住打，别一路后退把树精留到最后
    if (ne && !(p.hp / p.maxHp > 0.55 && matTotal(o) >= 6))
      return stepToward(o, p.x - ne.x, p.y - ne.y);`, 'flee');

// 3) 树精并入 200+r 近战档
patch(`               : (t.tgt.type === 'firebug' || waSup) ? 200 + t.tgt.r`,
`               : (t.tgt.type === 'firebug' || t.tgt.type === 'tree' || waSup) ? 200 + t.tgt.r`, 'ideal');

// 4) panic 阈值
patch(`    const panic = td < 80 || near;`,
`    const panic = td < 55 || near;`, 'panic');

// 5) 半血在途节流只对小怪生效，打 Boss 不节流
patch(`    if (flyDmg >= t.tgt.hp || flyDmg > 0.5 * t.tgt.hp) return null;`,
`    // 半血在途节流只对小怪；Boss 体积大、结算慢，停手只会拖输出
    if (flyDmg >= t.tgt.hp || (t.tgt !== o.boss && flyDmg > 0.5 * t.tgt.hp)) return null;`, 'flyBoss');

const out = path.join(dir, 'runs', 'v_b105_min.js');
fs.writeFileSync(out, code);
execFileSync(process.execPath, ['--check', out]);
const txt = fs.readFileSync(out, 'utf8');
if (txt.indexOf('e.type !== \'tree\'') >= 0) throw new Error('targetOf 树精分支未删净');
if ((txt.split('td < 55').length - 1) !== 1) throw new Error('panic 未替换');
console.log('v_b105_min.js 生成完毕（5 处最小改动，语法通过）');
