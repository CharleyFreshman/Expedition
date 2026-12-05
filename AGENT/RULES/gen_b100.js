// 合并 fly50 + m2 成新基，生成 rlbig100 合并验证快照
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const dir = __dirname;
const src = fs.readFileSync(path.join(dir, '..', 'rl_agent.js'), 'utf8');

function patch(code, oldStr, newStr, tag) {
  const n = code.split(oldStr).length - 1;
  if (n !== 1) throw new Error(tag + ': 锚点命中 ' + n + ' 次');
  return code.replace(oldStr, newStr);
}

// m2: 索敌 Boss>树精>普通
const P2_OLD = `    let tgt = null, best = Infinity;
    for (const e of o.enemies) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < best) { best = d; tgt = e; }
    }
    const b = o.boss;
    if (b && b.x !== null) {
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d < best) { best = d; tgt = b; }
    }`;
const P2_NEW = `    // 索敌优先级：Boss > 树精 > 普通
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
    }`;

// fly50: 在途伤害 >50% maxHP 停火
const Pfly_OLD = `    if (flyDmg >= t.tgt.hp) return null;   // 在途伤害足以击杀，停火等结算`;
const Pfly_NEW = `    if (flyDmg >= t.tgt.hp || flyDmg > 0.5 * (t.tgt.maxHp || t.tgt.hp)) return null;   // 在途伤害足以击杀或 >50% 最大生命，停火等结算`;

const arms = {
  fy_m2: ['fly50 + m2 合并', [['P2', P2_OLD, P2_NEW], ['Pfly', Pfly_OLD, Pfly_NEW]]],
};

const outDir = path.join(dir, 'runs');
for (const [tag, [desc, patches]] of Object.entries(arms)) {
  let code = src;
  for (const [name, o, n] of patches) code = patch(code, o, n, tag + '/' + name);
  const file = path.join(outDir, 'v_b99_' + tag + '.js');
  fs.writeFileSync(file, code);
  execFileSync(process.execPath, ['--check', file]);
  console.log(tag, 'ok', desc);
}
