// 生成 rlbig101 四臂：换 hp 版 fly 阈值 + 组合 h2b
// 基 = 当前 rl_agent.js（m1 1unit + m2 Boss>树精>普通 + fly50_maxhp）≈67.5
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

// fly50_maxhp → fly50_hp（当前血 50% 停火）
const FY50_MAXHP = "if (flyDmg >= t.tgt.hp || flyDmg > 0.5 * (t.tgt.maxHp || t.tgt.hp)) return null;   // 在途伤害足以击杀或 >50% 最大生命，停火等结算";
const FY50_HP     = "if (flyDmg >= t.tgt.hp || flyDmg > 0.5 * t.tgt.hp) return null;   // 在途伤害足以击杀或 >50% 当前生命，停火等结算";
const FY25_HP     = "if (flyDmg >= t.tgt.hp || flyDmg > 0.25 * t.tgt.hp) return null;  // 在途伤害足以击杀或 >25% 当前生命（更激进），停火等结算";

// h2b：花仙 2unit 内恰好 1 敌 = 当前目标 → 停火；位置在「守护之墙」之前
const H2B_OLD = `    }
    // 守护之墙：敌人近身就用来阻挡。土>= 4 + hp < 40 节流`;
const H2B_NEW = `    }
    // 花仙旁 2unit 内恰好 1 敌 = 当前目标 → 停火（交给花仙，省料）
    if (o.spirits.some(s => s.kind === 'fairy')) {
      const f = o.spirits.find(s => s.kind === 'fairy');
      let nf = 0, lastE = null;
      for (const e of o.enemies) if (Math.hypot(e.x - f.x, e.y - f.y) < 2 * UNIT) { nf++; lastE = e; }
      if (nf === 1 && lastE && t && t.tgt === lastE) return null;
    }
    // 守护之墙：敌人近身就用来阻挡。土>= 4 + hp < 40 节流`;

const arms = {
  fy50hp_m2:  ['fly50_hp（当前血 50%）+ m2',            [['FY', FY50_MAXHP, FY50_HP]]],
  fy25hp_m2:  ['fly25_hp（当前血 25%）+ m2',            [['FY', FY50_MAXHP, FY25_HP]]],
  fy50hp_full:['fly50_hp + m1 + m2 + h2b 四变量合并',    [['FY', FY50_MAXHP, FY50_HP], ['H2B', H2B_OLD, H2B_NEW]]],
  fy25hp_full:['fly25_hp + m2 + h2b 三变量合并',         [['FY', FY50_MAXHP, FY25_HP], ['H2B', H2B_OLD, H2B_NEW]]],
};

const outDir = path.join(dir, 'runs');
for (const [tag, [desc, patches]] of Object.entries(arms)) {
  let code = src;
  for (const [name, o, n] of patches) code = patch(code, o, n, tag + '/' + name);
  const file = path.join(outDir, 'v_b101_' + tag + '.js');
  fs.writeFileSync(file, code);
  execFileSync(process.execPath, ['--check', file]);
  console.log(tag.padEnd(12), 'ok  ' + desc);
}
