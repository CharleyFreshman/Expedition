// rlbig102 relief：解围优先 + 双目标进攻评分
// 用法：node patch_relief.js [源文件] [目标文件]（默认 源=目标=../rl_agent.js）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const f = path.resolve(__dirname, '..', process.argv[2] || 'rl_agent.js');
const dst = path.resolve(__dirname, '..', process.argv[3] || process.argv[2] || 'rl_agent.js');
const raw = fs.readFileSync(f, 'utf8');
const eol = raw.includes('\r\n') ? '\r\n' : '\n';
const lines = raw.split(/\r?\n/);
const A = (i, cond, msg) => { if (!cond) throw new Error('line ' + (i + 1) + ': ' + msg + ' | [' + lines[i] + ']'); };

// 动态定位手术边界（不依赖行号，避免不同基版本错位）
const idxFairy = lines.findIndex(l => l.indexOf('// 花仙：牵制补刀') >= 0);
const idxStop  = lines.findIndex((l, i) => i > idxFairy && l.indexOf('let best = null, bv = 0;') >= 0);
const idxRet   = lines.findIndex((l, i) => i > idxStop && l.trim() === 'return best;');
if (idxFairy < 0) throw new Error('找不到花仙块');
if (idxStop < 0) throw new Error('找不到进攻块起点');
if (idxRet < 0) throw new Error('找不到 return best');
if (lines[idxRet + 1].trim() !== '}') throw new Error('return best 后不是 }');
if (lines[idxFairy - 1].trim() !== '}') throw new Error('花仙块前不是 }');

const HEAD = lines.slice(0, idxFairy);        // 含急救/水圈/守护之墙/普通波停火
const MID  = lines.slice(idxFairy, idxStop);  // 花仙/木灵/木强化/Boss弱点强化，原样保留
const TAIL = lines.slice(idxRet + 1);         // chooseCast 收尾 } 及之后
console.log('边界: HEAD 1..' + idxFairy + '  MID ' + (idxFairy + 1) + '..' + idxStop + '  RET ' + (idxRet + 1));

const HELPERS = `    // ---- 进攻评分基础设施：解围与主攻共用 ----
    // 覆盖计数：作用区域内的敌人数（Boss 记 2），用于四星门槛、冰冻与正比加成
    const hits = sp => {
      if (sp.type === 'fan') return pCover(o, 1.5 * UNIT);
      if (sp.type === 'projectile' || sp.type === 'instant' || sp.type === 'flash' || sp.type === 'line') return 1;
      const R = sp.radius || sp.size / 2 || sp.atkRange || reachOf(sp);
      if (sp.type === 'meteor') {
        const b = o.boss;
        const cx = b && b.x !== null ? b.x : t.tgt.x, cy = b && b.y !== null ? b.y : t.tgt.y;
        return tCover(o, cx, cy, R, sp.elem);
      }
      return pCover(o, R);
    };
    // 非狂暴阶段每种元素留 2 点，避免最终阶段只剩免疫元素；但留料只是优先级，没得选时照样打
    const reserve = o.boss && o.boss.x !== null && !o.boss.enraged ? 2 : 0;
    const walled = inWall(o);
    // 在途己方弹对某目标的未结算伤害（飞行 ≈100 帧、施法 12 帧，过量投掷主因）
    const flyTo = tg => {
      let d = 0;
      for (const pr of o.projectiles) {
        if (!pr.ally) continue;
        const dx = tg.x - pr.x, dy = tg.y - pr.y;
        if (dx * pr.vx + dy * pr.vy > 0 && Math.hypot(dx, dy) < CAST_R) d += pr.dmg || 0;
      }
      return d;
    };
    // 单目标进攻评分：返回 {sp,v} 或 null（停火/够不着/免疫）；bypassReserve=解围无视非狂暴留 2
    const pickOffense = (tg, bypassReserve) => {
      const fd = flyTo(tg);
      if (fd >= tg.hp || fd > 0.5 * tg.hp) return null;   // 在途足以击杀或过半当前血 → 停火等结算
      let b1 = null, v1 = 0, bL = null, vL = 0;
      for (const sp of SPELLS_ALL) {
        if (!OFF_ALL.has(sp.type)) continue;
        if (sp.type === 'meteor' && o.boss && o.boss.x !== null && tg !== o.boss) continue;   // 游戏端陨星有 Boss 必锁 Boss
        if (sp.type === 'projectile' && walled) continue;   // 墙内投掷物无效
        if (sp.gesture === 'CHEVRON' || sp.gesture === 'ZIGZAG') {
          if (o.unlocked.indexOf(sp.id) < 0) continue;
          if ((o.cooldowns[sp.id] || 0) > 0) continue;
        }
        if ((o.materials[sp.elem] || 0) < sp.cost) continue;
        // 留料放低优先级（无最佳施法时兜底）；解围只放非狂暴留 2，水低血保留仍生效
        const locked = (!bypassReserve && reserve && (o.materials[sp.elem] - sp.cost) < reserve) ||
          (sp.elem === 'water' && o.materials.water - sp.cost < 2 && p.hp / p.maxHp < 0.4);
        if (sp.id === 'wood_line') continue;
        if (sp.type === 'freeze' && o.boss && o.boss.frozen) continue;
        if (sp.cost >= 4 && sp.elem !== 'wood' && sp.elem !== 'fire') continue;
        if (!inReach(o, sp, tg)) continue;
        const n = hits(sp);
        if (n === 0) continue;
        const m = dmgMult(sp, tg, o);
        const ed = (sp.dmg || 0) * m;
        if (ed <= 0) continue;              // 免疫（m=0）或无伤害
        const REL = sp.type === 'projectile' && tg !== o.boss ? 0.8
          : sp.type === 'fan' ? 0.7 : sp.type === 'meteor' ? 0.6 : 1;
        // 评分 = 单发伤害 / 费 × 折扣；投掷物按「剩余血 - 在途伤害」截断
        const eff = sp.type === 'projectile' && tg.hp != null
          ? Math.min(ed, Math.max(0, tg.hp - fd)) : ed;
        let v = eff / sp.cost * REL;
        if (sp.type === 'projectile' && sp.elem === 'earth' && tg.r > 20) v *= 1.5;
        if (sp.cost > 1 && sp.cost < 4 && n < 2 && sp.type !== 'freeze') v *= 0.55;
        // 冻结温和档（两次对照均优，冻小怪将输出交给木灵，反而节省材料）
        if (sp.type === 'freeze') v += (o.boss && inReach(o, sp, o.boss) ? 1.5 : 0.4) + (n >= 2 ? 0.9 : 0);
        if (sp.type === 'chain') v += 0.1 * n;
        if (sp.type === 'meteor') v += 0.15 * n;
        if (sp.type === 'fan') v += 0.1 * n;
        if (locked) { if (v > vL) { vL = v; bL = sp; } }
        else if (v > v1) { v1 = v; b1 = sp; }
      }
      if (b1) return { sp: b1, v: v1 };
      if (bL) return { sp: bL, v: vL };   // 全被留料锁住就打被锁的，别站桩等死
      return null;
    };
    // 解围优先：Boss 波 + ≥2 只小怪贴身（≤1.5U）→ 先用进攻法术打最近小怪。
    // Boss 免水/够不着时水雷打小怪是唯一输出口；无视非狂暴留 2 锁（水低血保留仍生效）
    if (o.boss && o.boss.x !== null) {
      let nNear = 0, m0 = null, d0 = 1e9;
      for (const e of o.enemies) {
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d <= 1.5 * UNIT) nNear++;
        if (d < d0) { d0 = d; m0 = e; }
      }
      if (nNear >= 2 && m0) {
        const rel = pickOffense(m0, true);
        if (rel && rel.v >= 1.2) {
          const gapR = rel.sp.gesture === 'CIRCLE' ? 24 : 20;
          if ((lastCast[rel.sp.id] || 0) + gapR <= now) return rel.sp;
        }
      }
    }
`;

const TAILPART = `    // 主目标停火：在途足以击杀或 >50% 当前血 → 等结算
    const fdT = flyTo(t.tgt);
    if (fdT >= t.tgt.hp || fdT > 0.5 * t.tgt.hp) return null;
    // 进攻评估：主目标（Boss/树精优先）；免疫/够不着时退给最近小怪
    let pick = pickOffense(t.tgt, false), pickTg = t.tgt;
    if (!pick) {
      let m1 = null, d1 = 1e9;
      for (const e of o.enemies) {
        if (e === t.tgt) continue;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < d1) { d1 = d; m1 = e; }
      }
      if (m1) { pick = pickOffense(m1, false); if (pick) pickTg = m1; }
    }
    if (!pick) return null;
    const best = pick.sp;
    // Boss波 泛化强化：主力元素料足（≥6）→ 叠到 2 层
    if (o.boss && o.boss.x !== null) {
      const e = best.elem, bfx = o.buffs[e];
      if (o.materials[e] >= 6 && o.unlocked.indexOf(e + '_chevron') >= 0 &&
          (o.cooldowns[e + '_chevron'] || 0) <= 0 && (!bfx || bfx.stacks < 2 || bfx.T < 6))
        return ENHANCE_MAP[e + '|CHEVRON'];
    }
    if (best.id === 'water_line' && Math.hypot(pickTg.x - p.x, pickTg.y - p.y) - (pickTg.r || 0) > (best.len || 2 * UNIT)) return null;
    const gap = best.gesture === 'CIRCLE' ? 24 : 20;
    if ((lastCast[best.id] || 0) + gap > now) return null;
    return best;`;

const NEW = [...HEAD, ...HELPERS.split('\n'), ...MID, ...TAILPART.split('\n'), ...TAIL];
if (dst === f) fs.writeFileSync(f + '.bak', raw);   // 原地手术才备份
fs.writeFileSync(dst, NEW.join(eol));
execFileSync(process.execPath, ['--check', dst]);
const out = fs.readFileSync(dst, 'utf8');
const cnt = s => out.split(s).length - 1;
if (cnt('function chooseCast') !== 1) throw new Error('chooseCast 数量异常');
if (cnt('// 花仙：牵制补刀') !== 1) throw new Error('花仙块丢失');
if (cnt('return best;') < 1) throw new Error('return best 丢失');
if (out.indexOf('function healSpot') < 0) throw new Error('后续函数丢失');
if (cnt('解围优先') !== 1) throw new Error('解围块缺失');
console.log(path.basename(dst) + ' 手术完成，语法+结构通过');
