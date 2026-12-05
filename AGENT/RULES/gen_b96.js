// 生成 rlbig96 臂快照：基 = 当前 rl_agent.js（v2 新口径最优 cur 63.3）
// 每个补丁必须命中且仅命中一次，生成后逐份 node --check
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = __dirname;
const src = fs.readFileSync(path.join(dir, '..', 'rl_agent.js'), 'utf8');

function patch(code, oldStr, newStr, tag) {
  const n = code.split(oldStr).length - 1;
  if (n !== 1) throw new Error(tag + ': 锚点命中 ' + n + ' 次（必须 1 次）');
  return code.replace(oldStr, newStr);
}

// 修改1：停火敌-灵距 1.5 unit → 1 unit
const P1_OLD = "if (s.kind !== 'fairy' && Math.hypot(s.x - e.x, s.y - e.y) < 1.5 * UNIT) { near = true; break; }";
const P1_NEW = "if (s.kind !== 'fairy' && Math.hypot(s.x - e.x, s.y - e.y) < 1 * UNIT) { near = true; break; }";

// 修改2：索敌优先级 Boss > 树精 > 普通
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

// 修改3：断料块 → 最近的木灵挡在自己与目标连线上
const P3_OLD = `    // 断料且无水晶：去最远的灵，直穿灵群
    if (tot <= 2) {
      let s0 = null, sd = -1;
      for (const s of o.spirits) {
        if (s.kind === 'fairy') continue;
        const d = Math.hypot(s.x - p.x, s.y - p.y);
        if (d > sd) { sd = d; s0 = s; }
      }
      if (s0 && sd > 100) return stepToward(o, s0.x - p.x, s0.y - p.y);  // 100px 外直接走过去，进圈后交给风筝分支
    }`;
const P3_NEW = `    // 断料且无水晶：最近的木灵挡在自己与目标之间（自己 → 灵 → 目标 共线）
    if (tot <= 2) {
      let s0 = null, sd = 1e9;
      for (const s of o.spirits) {
        if (s.kind === 'fairy') continue;
        const d = Math.hypot(s.x - p.x, s.y - p.y);
        if (d < sd) { sd = d; s0 = s; }
      }
      if (s0) {
        const tg = targetOf(o);
        if (tg && tg.tgt && Math.hypot(tg.tgt.x - s0.x, tg.tgt.y - s0.y) > 40) {
          const ax = s0.x - tg.tgt.x, ay = s0.y - tg.tgt.y;
          const al = Math.hypot(ax, ay) || 1;
          const gx = s0.x + ax / al * 120, gy = s0.y + ay / al * 120;  // 灵在连线中间，自己站外侧
          return stepToward(o, gx - p.x, gy - p.y);
        }
        return stepToward(o, s0.x - p.x, s0.y - p.y);
      }
    }`;

// 猜想1：花仙在 木灵≤6 且 木≥4 时放（去掉近战 Boss 限制）
const P5_OLD = `    // 花仙：牵制补刀，只对近战单体有价值；远程 Boss 的木料留给木灵/强化
    if (o.boss && o.boss.x !== null && o.boss.atkRange <= 2 * UNIT &&
        !o.spirits.some(s => s.kind === 'fairy') &&
        o.unlocked.indexOf('wood_zig') >= 0 && (o.cooldowns.wood_zig || 0) <= 0 &&
        o.materials.wood >= 6)
      return Epic_MAP['wood|ZIGZAG'];`;
const P5_NEW = `    // 花仙：木灵 ≤6 且木 ≥4 就放（比再召一只木灵更值）
    if (o.boss && o.boss.x !== null &&
        !o.spirits.some(s => s.kind === 'fairy') &&
        o.unlocked.indexOf('wood_zig') >= 0 && (o.cooldowns.wood_zig || 0) <= 0 &&
        spirits <= 6 && o.materials.wood >= 4)
      return Epic_MAP['wood|ZIGZAG'];`;

// 猜想2：距花仙 2 unit 内只有 1 个敌人 → 停火（交给花仙）
const P6_OLD = `    // <40%：有治疗包就去捡；无包无圈才放水圈`;
const P6_NEW = `    // 花仙 2 unit 内只有 1 个敌人：交给花仙处理，停火省料
    if (o.spirits.some(s => s.kind === 'fairy')) {
      const f = o.spirits.find(s => s.kind === 'fairy');
      let nf = 0;
      for (const e of o.enemies) if (Math.hypot(e.x - f.x, e.y - f.y) < 2 * UNIT) nf++;
      if (nf === 1) return null;
    }
    // <40%：有治疗包就去捡；无包无圈才放水圈`;

const arms = {
  m1: ['停火敌-灵距 1.5→1 unit', [['P1', P1_OLD, P1_NEW]]],
  m2: ['索敌 Boss>树精>普通', [['P2', P2_OLD, P2_NEW]]],
  m3: ['断料块改灵挡连线', [['P3', P3_OLD, P3_NEW]]],
  m4: ['m2+m3', [['P2', P2_OLD, P2_NEW], ['P3', P3_OLD, P3_NEW]]],
  h1: ['花仙 灵≤6&木≥4', [['P5', P5_OLD, P5_NEW]]],
  h2: ['花仙旁 1 敌停火', [['P6', P6_OLD, P6_NEW]]],
  h3: ['h1+h2', [['P5', P5_OLD, P5_NEW], ['P6', P6_OLD, P6_NEW]]],
};

const outDir = path.join(dir, 'runs');
for (const [tag, [desc, patches]] of Object.entries(arms)) {
  let code = src;
  for (const [name, o, n] of patches) code = patch(code, o, n, tag + '/' + name);
  const file = path.join(outDir, 'v_b96_' + tag + '.js');
  fs.writeFileSync(file, code);
  execFileSync(process.execPath, ['--check', file]);
  console.log(tag.padEnd(3), 'ok  ' + desc);
}
