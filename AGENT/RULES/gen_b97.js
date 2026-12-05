// rlbig97：修正 m2（可达范围内再按优先级）+ 合并臂 + h2'（停火在治疗/阻挡之后）
// 基 = 当前 rl_agent.js；每补丁必须命中且仅命中一次，生成后 node --check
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

// m2b：可达范围内按 Boss > 树精 > 普通；范围内无目标才退回最近目标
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
const P2_NEW = `    // 索敌：可达范围（同 findNearestEnemy 的 range）内按 Boss > 树精 > 普通
    const R = CAST_R;
    let tgt = null, best = Infinity, far = null, fard = Infinity;
    const b = o.boss;
    if (b && b.x !== null) {
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      far = b; fard = d;
      if (d < R) { tgt = b; best = d; }
    }
    if (!tgt) for (const e of o.enemies) {
      if (e.type !== 'tree') continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < R && d < best) { best = d; tgt = e; }
    }
    if (!tgt) for (const e of o.enemies) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < fard) { fard = d; far = e; }
      if (d < R && d < best) { best = d; tgt = e; }
    }
    if (!tgt) { tgt = far; best = fard; }   // 可达范围内无目标：退回最近目标，不空过`;

// m3：断料块 → 最近木灵挡在自己与目标连线上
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

// h2'：花仙 2unit 内恰好 1 个敌人且它就是当前目标 → 停火（位置在治疗/守护之墙之后）
const P6_OLD = `    // 普通波停火：木灵≥20+小怪残血(≤50%)+有灵贴身 → 停攻省料`;
const P6_NEW = `    // 花仙 2unit 内恰好 1 个敌人且它就是当前目标 → 停火交给花仙（治疗/阻挡之后）
    {
      const fsp = o.spirits.find(s => s.kind === 'fairy');
      if (fsp) {
        let nf = 0, one = null;
        for (const e of o.enemies)
          if (Math.hypot(e.x - fsp.x, e.y - fsp.y) < 2 * UNIT) { nf++; one = e; }
        if (nf === 1 && t.tgt === one) return null;
      }
    }
    // 普通波停火：木灵≥20+小怪残血(≤50%)+有灵贴身 → 停攻省料`;

const arms = {
  m2b: ['可达范围内 Boss>树精>普通', [['P2', P2_OLD, P2_NEW]]],
  m4b: ['m2b+m3', [['P2', P2_OLD, P2_NEW], ['P3', P3_OLD, P3_NEW]]],
  h2b: ['花仙旁恰 1 敌=tgt 停火', [['P6', P6_OLD, P6_NEW]]],
};

for (const [tag, [desc, patches]] of Object.entries(arms)) {
  let code = src;
  for (const [name, o, n] of patches) code = patch(code, o, n, tag + '/' + name);
  const file = path.join(dir, 'runs', 'v_b97_' + tag + '.js');
  fs.writeFileSync(file, code);
  execFileSync(process.execPath, ['--check', file]);
  console.log(tag.padEnd(4), 'ok  ' + desc);
}
