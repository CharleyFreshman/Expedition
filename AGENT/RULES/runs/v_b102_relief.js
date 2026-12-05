/* TD 战术 agent：规则战术层（默认）+ 可选双头 Q-learning（?rl_q=1 / RL_Q=1）
 * 规则层负责躲弹、风筝、拾取、元素克制与法术选择；Q 表/NN 训练内核见 RL/rl_td.js
 * 依赖 rl_bridge.js（?rl=1），由桥在 ?agent=1 时加载
 * 单击面板暂停/继续，双击面板清空 Q 缓存
 */
(() => {
  const B = window.GameBridge;
  if (!B || B.__agent) return;
  B.__agent = true;
  const QMODE = !!window.RL_Q || /[?&]rl_q=1/.test(location.search);
  const TEACH = !!window.RL_TEACH;   // 教师模式：规则层决策时记录 (状态,动作,回报) 轨迹

  // 可用法术池：1/2 星常驻，3/4 星需解锁、冷却就绪、材料足够
  const SPELLS_ALL = [];
  for (const s of SPELLS) SPELLS_ALL.push(s);
  for (const k in ENHANCE_MAP) SPELLS_ALL.push(ENHANCE_MAP[k]);
  for (const k in Epic_MAP) SPELLS_ALL.push(Epic_MAP[k]);

  const MOVES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  // 9 = 朝最近补给走，10 = 朝最近治疗源走；执行时解析成 0-8，不增加状态维度
  const MOVE_ALL = MOVES.map((_, i) => i).concat(9, 10);
  const DECIDE = 6, GAMMA = 0.95;

  let steps = 0, episodes = 0;
  let cur = null, running = true, epReward = 0, bestScore = 0, bestWave = 0, bestCleared = 0;
  let recent = [], epSteps = 0, curScore = 0, learning = true, results = [];
  let scoreWin = [];                 // 最近 100 局得分
  let waveWin = [];                  // 最近 100 局到达波
  let sessionEps = 0, curWave = 0;   // 本次页面完成局数 / 本局波次
  let sp20 = null;                   // 第20波结束时的木灵数（定 SMOB 阈值用）
  let w20 = null;                    // 第20波结束时的木料（判 SP2 是否把木料烧光）

  // 函数逼近（RL_NN=1）：训练内核见 RL/rl_td.js，由桥在模式开启时先加载
  const NNMODE = !!window.RL_NN || /[?&]rl_nn=1/.test(location.search);

  const CAST_R = 3 * UNIT;      // 基础法术射程 300px（自身已知，不涉及 Boss 索敌）
  const matTotal = o => { let t = 0; for (const k in o.materials) t += o.materials[k]; return t; };
  // 任一元素低于 2 就该去补：总量够但某系见底同样打不出法术
  const minElemMat = o => {
    let m = Infinity;
    for (const k in o.materials) if (o.materials[k] < m) m = o.materials[k];
    return m === Infinity ? 0 : m;
  };
  const needMat = o => minElemMat(o) < 2;   // 某元素见底才写进状态
  const lowMat = o => minElemMat(o) < 6;    // 势函数更早开始引导去补

  // 最近治疗源：自己放的治疗域与地图上的治疗包（近=已在圈内）
  function nearestHeal(o) {
    const p = o.player;
    if (p.x === null) return null;
    let best = Infinity, b = null;
    const hit = (x, y) => {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < best) { best = d; b = { x: x - p.x, y: y - p.y, d }; }
    };
    for (const z of o.healZones) hit(z.x, z.y);
    for (const h of o.healPacks) if (lootReach(o, h.x, h.y, 28)) hit(h.x, h.y);
    return b;
  }

  let tgtF = -1, tgtCache = null;
  function targetOf(o) {
    if (tgtF === o.frame) return tgtCache;
    const p = o.player;
    if (p.x === null) return null;
    // 索敌优先级：Boss > 树精 > 普通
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
    }
    tgtF = o.frame;
    tgtCache = tgt ? { tgt, d: best } : null;
    return tgtCache;
  }

  // 以玩家为中心的覆盖数：本帧把「敌人到玩家的有效距离」排序一次，之后二分
  let covF = -1, covD = null;
  function pCover(o, R) {
    if (covF !== o.frame) {
      covF = o.frame;
      const p = o.player, ds = [];
      for (const e of o.enemies) ds.push(Math.hypot(e.x - p.x, e.y - p.y) - (e.r || 0));
      if (o.boss && o.boss.x !== null) {
        const bd = Math.hypot(o.boss.x - p.x, o.boss.y - p.y) - (o.boss.r || 0);
        ds.push(bd, bd);   // Boss 记 2
      }
      ds.sort((a, b) => a - b);
      covD = ds;
    }
    let lo = 0, hi = covD.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (covD[m] < R) lo = m + 1; else hi = m; }
    return lo;
  }

  // 最缺的元素：补给优先它的水晶，避免在两个等距水晶间来回换目标
  function missingElem(o) {
    let m = Infinity, e = null;
    for (const k in o.materials) if (o.materials[k] < m) { m = o.materials[k]; e = k; }
    return e;
  }
  // 掉落够得着才当目标：取「最近合法站位」（边界 26px 内不可站）
  // 到掉落的距离，与该掉落的实际拾取半径比较——固定余量会误杀贴边但捡得到的包
  function lootReach(o, x, y, pr) {
    const cx = x < 26 ? 26 : x > o.arena.w - 26 ? o.arena.w - 26 : x;
    const cy = y < 26 ? 26 : y > o.arena.h - 26 ? o.arena.h - 26 : y;
    return Math.hypot(x - cx, y - cy) < pr;
  }
  function nearestCrystal(o) {
    const p = o.player;
    if (p.x === null || !o.crystals.length) return null;
    const want = missingElem(o);
    let best = Infinity, pick = null, pickD = 0;
    for (const k of o.crystals) {
      if (!lootReach(o, k.x, k.y, 42)) continue;
      const d = Math.hypot(k.x - p.x, k.y - p.y);
      const score = d + (k.elem === want ? 0 : 400);
      if (score < best) { best = score; pick = k; pickD = d; }
    }
    return pick ? { c: pick, d: pickD } : null;
  }

  // 最近敌方子弹：威胁档 + 方位（用于闪避）
  function nearestShot(o) {
    const p = o.player;
    if (p.x === null) return null;
    let best = Infinity, b = null;
    for (const pr of o.projectiles) {
      if (pr.ally) continue;
      const d = Math.hypot(pr.x - p.x, pr.y - p.y);
      if (d < best) { best = d; b = pr; }
    }
    return b ? { d: best, x: b.x - p.x, y: b.y - p.y } : null;
  }

  // 目标周围聚集数：范围法术大致能覆盖几个（2 封顶）
  function crowdAt(o, t) {
    if (!t) return 0;
    let n = 0;
    for (const e of o.enemies) {
      if (e === t.tgt) continue;
      if (Math.hypot(e.x - t.tgt.x, e.y - t.tgt.y) < 170) n++;
    }
    return n > 2 ? 2 : n;
  }

  // 法术覆盖数：(tx,ty) 半径 R 内的敌人数，贴边也算覆盖，Boss 记 2；Boss 免疫该元素时不计入
  function tCover(o, tx, ty, R, elem) {
    let n = 0;
    for (const e of o.enemies) if (Math.hypot(e.x - tx, e.y - ty) < R + (e.r || 0)) n++;
    const b = o.boss;
    if (b && b.x !== null && !(elem && b.immune &&
        (b.immune === elem || (Array.isArray(b.immune) && b.immune.indexOf(elem) >= 0))) &&
        Math.hypot(b.x - tx, b.y - ty) < R + (b.r || 0)) n += 2;
    return n;
  }


  // ================= 战术规则层（默认策略） =================
  // 观察 → 移动/施法；Q 表只保留作研究开关（RL_Q=1）
  const OFF_ALL = new Set(['projectile', 'instant', 'flash', 'line', 'fan', 'chain',
                           'freeze', 'meteor', 'quake', 'zigzag', 'blizzard', 'vortex', 'fairy']);
  const DIRS8 = [1, 5, 3, 7, 2, 8, 4, 6];

  // 评分倍率：免疫 0，克制 1.5，抵抗 0.5——评分与覆盖加成共用这一个判据
  function dmgMult(sp, tgt, o) {
    if (tgt === o.boss) {
      const imm = o.boss.immune || [];
      if (imm.indexOf(sp.elem) >= 0) return 0;
      if (o.boss.weak === sp.elem) return 1.5;
      if (o.boss.resist === sp.elem) return 0.5;
      return 1;
    }
    const ce = ENEMY_TYPES[tgt.type].elem;
    if (COUNTERS[sp.elem] === ce) return 1.5;
    if (COUNTERS[ce] === sp.elem) return 0.5;
    return 1;
  }
  function inReach(o, sp, tgt) {
    const d = Math.hypot(tgt.x - o.player.x, tgt.y - o.player.y) - (tgt.r || 0);
    if (sp.type === 'healzone' || sp.type === 'spirit' || sp.type === 'wall' ||
        sp.type === 'quake' || sp.type === 'fairy' || sp.type === 'blizzard' || sp.type === 'freeze')
      return sp.radius ? d < sp.radius + 10 : true;
    return d < reachOf(sp);
  }
  // 朝目标走一步：正向被挡就按 45° 逐档绕行
  function stepToward(o, dx, dy, alt) {
    const base = dirAction(dx, dy);
    const m = MOVES[base];
    const bi = Math.round(((Math.atan2(m[1], m[0]) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 4)) % 8;
    for (let k = 0; k < 4; k++) {
      const a = DIRS8[(bi + k + 8) % 8];
      if (safeMove(o, a)) return a;
      const b = DIRS8[(bi - k + 8) % 8];
      if (k && safeMove(o, b)) return b;
    }
    return alt != null ? alt : 0;
  }

  let castT = 0, sumT = 0, wallT = 0;
  let dodgeOn = false, dodgeX = 0, dodgeY = 0;   // 躲弹侧保持：只禁反转，防 6 帧一换边原地抖
  const EV = { x: null, y: null };   // 撤离期上一个目标：给 80px 距离优惠，防左右摇摆
  const lastCast = {};
  function resetRuleState() {
    castT = 0; sumT = 0; wallT = 0;
    tgtF = -1; tgtCache = null; covF = -1; covD = null;
    dodgeOn = false;
    for (const k in lastCast) delete lastCast[k];
  }

  // 玩家在墙内不用投掷物
  function inWall(o) {
    const p = o.player;
    for (const w of o.walls)
      if (Math.abs(p.x - w.x) < w.size / 2 && Math.abs(p.y - w.y) < w.size / 2) return true;
    return false;
  }

  // 施法选择：治疗 > 召唤/增伤 > 进攻（每材料有效伤害 × 命中可靠性）
  function chooseCast(o) {
    const now = o.frame;
    if (now < castT) return null;
    const p = o.player; let t = targetOf(o);
    if (!t) return null;
    // 急救：有效血量（血+盾）<20% 时按材料量选 水（瞬回 20）或 土（20 盾），即时结算
    if ((p.hp + p.shield) / p.maxHp < 0.2) {
      const wOK = o.unlocked.indexOf('water_chevron') >= 0 && o.materials.water >= 2 &&
                 (o.cooldowns.water_chevron || 0) <= 0;
      const eOK = o.unlocked.indexOf('earth_chevron') >= 0 && o.materials.earth >= 2 &&
                 (o.cooldowns.earth_chevron || 0) <= 0;
      if (wOK && (!eOK || o.materials.water >= o.materials.earth)) return ENHANCE_MAP['water|CHEVRON'];
      if (eOK) return ENHANCE_MAP['earth|CHEVRON'];
    }
    // <40%：无包无圈才放水圈
    if (p.hp / p.maxHp < 0.4 && o.materials.water >= 2 &&
        !o.healZones.some(z => Math.hypot(z.x - p.x, z.y - p.y) < z.r + 120) &&
        !o.healPacks.some(h => lootReach(o, h.x, h.y, 28)))
      return SPELL_MAP['water|CIRCLE'];
    let spirits = 0;
    for (const s of o.spirits) {
      if (s.kind !== 'fairy') spirits++;
    }
    // 守护之墙：敌人近身就用来阻挡。土>= 4 + hp < 40 节流
    if (pCover(o, 0.5 * UNIT) >= 2 && o.materials.earth >= 4 && p.hp / p.maxHp < 0.4) {
      return SPELL_MAP['earth|CIRCLE'];
    }
    // 普通波停火：木灵≥20+小怪残血(≤50%)+有灵贴身 → 停攻省料
    if ((!o.boss || o.boss.x === null) && spirits >= 20) {
      let covered = true;
      for (const e of o.enemies) {
        if (e.hp > 0.5 * (e.maxHp || 1)) { covered = false; break; }
        let near = false;
        for (const s of o.spirits)
          if (s.kind !== 'fairy' && Math.hypot(s.x - e.x, s.y - e.y) < 1 * UNIT) { near = true; break; }
        if (!near) { covered = false; break; }
      }
      if (covered) return null;
    }
    // ---- 进攻评分基础设施：解围与主攻共用 ----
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

    // 花仙：牵制补刀，只对近战单体有价值；远程 Boss 的木料留给木灵/强化
    if (o.boss && o.boss.x !== null && o.boss.atkRange <= 2 * UNIT &&
        !o.spirits.some(s => s.kind === 'fairy') &&
        o.unlocked.indexOf('wood_zig') >= 0 && (o.cooldowns.wood_zig || 0) <= 0 &&
        o.materials.wood >= 6)
      return Epic_MAP['wood|ZIGZAG'];
    // 木灵：两档单阈值；灵 <= 5 自由召（花 2），>5 留 4 给木强化
    if (o.materials.wood >= (spirits <= 5 ? 2 : 6) &&
        now > sumT && t.d < 520) {
      sumT = now + 20;
      return SPELL_MAP['wood|CIRCLE'];
    }
    // 木强化（万物生）：≥4 灵再放（叠2更差）
    if (o.materials.wood >= 4 && spirits >= 4 &&
        o.unlocked.indexOf('wood_chevron') >= 0 &&
        (o.cooldowns.wood_chevron || 0) <= 0 && !o.buffs.wood)
      return ENHANCE_MAP['wood|CHEVRON'];
    // Boss 弱点元素强化：按层数决定，没满或快过期就续
    if (o.boss && o.boss.x !== null) {
      const weak = o.boss.weak;
      const bf = weak ? o.buffs[weak] : null;
      if (weak && o.materials[weak] >= 6 && o.unlocked.indexOf(weak + '_chevron') >= 0 &&
          (!bf || bf.stacks < 2 || bf.T < 6) &&
          (o.cooldowns[weak + '_chevron'] || 0) <= 0) return ENHANCE_MAP[weak + '|CHEVRON'];
    }
    // 主目标停火：在途足以击杀或 >50% 当前血 → 等结算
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
    return best;
  }

  // 残血治疗点：脚下治疗域 → 最近可达治疗包 → 更近的治疗域（<520）
  function healSpot(o, p) {
    let z = null, zd = 1e9;
    for (const hz of o.healZones) {
      const q = Math.hypot(hz.x - p.x, hz.y - p.y);
      if (q < zd) { zd = q; z = hz; }
    }
    if (z && zd < z.r * 0.5) return { x: p.x, y: p.y, here: true };
    let hx = null, hy = 0, hd = 620;
    for (const h of o.healPacks) {
      if (!lootReach(o, h.x, h.y, 28)) continue;
      const d = Math.hypot(h.x - p.x, h.y - p.y);
      if (d < hd) { hd = d; hx = h.x; hy = h.y; }
    }
    if (z) { const dz = zd - z.r; if (dz < hd && dz < 520) { hx = z.x; hy = z.y; } }
    return hx === null ? null : { x: hx, y: hy };
  }

  // 移动：躲弹 > 贴脸脱身 > 缺料捡水晶 > 风筝/顺路拾取
  function ruleMove(o) {
    const p = o.player;
    if (!p || p.x === null) return lastMove;
    let mvx = 0, mvy = 0, shot = null;
    for (const pr of o.projectiles) {
      if (pr.ally) continue;
      const rx = pr.x - p.x, ry = pr.y - p.y;
      const vx = pr.vx - (p.vx || 0), vy = pr.vy - (p.vy || 0);
      const vv = vx * vx + vy * vy;
      if (vv < 0.01) continue;
      const tt = -(rx * vx + ry * vy) / vv;
      if (tt < 0 || tt > 90) continue;
      const cx = rx + vx * tt, cy = ry + vy * tt;
      const cp = Math.hypot(cx, cy);
      if (cp < 28) {
        const w = 28 - cp;
        let nx = -vy, ny = vx;
        if (nx * cx + ny * cy < 0) { nx = -nx; ny = -ny; }
        mvx += nx * w; mvy += ny * w;
        shot = pr;
      }
    }
    if (shot) {
      // 多弹斥力叠加 + 侧向惯性：不逐帧二选一，避免左右来回蹭
      if (dodgeOn) { mvx += dodgeX * 0.8; mvy += dodgeY * 0.8; }
      const ml = Math.hypot(mvx, mvy) || 1;
      dodgeOn = true; dodgeX = mvx / ml; dodgeY = mvy / ml;
      return stepToward(o, mvx, mvy);
    }
    dodgeOn = false;
    const boss = o.boss && o.boss.x !== null ? o.boss : null;
    const bd = boss ? Math.hypot(boss.x - p.x, boss.y - p.y) : 1e9;
    const melee = boss && boss.atkRange < 300 ? boss.atkRange : null;
    // 威胁半径：近战命中判据 atkRange + r + p.r，留 50 余量；远程只按身体 + 80
    const bThreat = boss ? (melee !== null ? melee + boss.r + 50 : boss.r + 80) : 0;
    const near = bd < bThreat;
    // 近战 Boss 贴身先脱离：优先于索敌/拾取（无小怪、无可用材料时也要生效）
    if (melee !== null && near) return stepToward(o, p.x - boss.x, p.y - boss.y);
    const t = targetOf(o);
    // 一次扫描同时得到：最近威胁（panic 用）、最近小怪
    let th = boss, td = bd, ne = null, nd = 90;
    for (const e of o.enemies) {
      const ed = Math.hypot(e.x - p.x, e.y - p.y);
      if (ed < td) { td = ed; th = e; }
      if (ed < nd) { nd = ed; ne = e; }
    }
    if (ne) return stepToward(o, p.x - ne.x, p.y - ne.y);
    // 残血：脚下治疗域直接踩住，否则去最近的可达治疗包/治疗域
    if (p.hp / p.maxHp < 0.4) {
      const hs = healSpot(o, p);
      if (hs) return hs.here ? 0 : stepToward(o, hs.x - p.x, hs.y - p.y);
    }
    const tot = matTotal(o);
    if (o.evac) {
      const inC = Math.hypot(p.x - o.evac.x, p.y - o.evac.y) < o.evac.r + 10;
      // 距离回滞：上一个目标有 80px 优惠，只有明显更近才换，避免两个近似等距点之间来回跑
      const bias = (x, y) => (EV.x === x && EV.y === y ? 80 : 0);
      const go = (x, y) => { EV.x = x; EV.y = y; return stepToward(o, x - p.x, y - p.y); };
      // 就近原则：强化掉落 + 水晶一起按距离排，捡完再回血/回灵（原先回血排在捡料前 → 没料空转）
      let dd = null, dmin = 1e9;
      for (const d of o.enhanceDrops) {
        if (!lootReach(o, d.x, d.y, 32)) continue;
        const s = Math.hypot(d.x - p.x, d.y - p.y) - bias(d.x, d.y);
        if (s < dmin) { dmin = s; dd = d; }
      }
      let c = null, cd = 1e9;
      for (const k of o.crystals) {
        if (!lootReach(o, k.x, k.y, 42)) continue;
        const s = Math.hypot(k.x - p.x, k.y - p.y) - bias(k.x, k.y);
        if (s < cd) { cd = s; c = k; }
      }
      if (dd && dmin <= cd) return go(dd.x, dd.y);
      if (c) return go(c.x, c.y);
      if (dd) return go(dd.x, dd.y);
      if (p.hp / p.maxHp < 0.4) {
        const hs = healSpot(o, p);
        if (hs) return go(hs.x, hs.y);
      }
      // 缺料/远水晶：可达水晶已在上面按距离排过，只剩回灵(除花仙)与中心点
      let sp = null, sd = 1e9;
      for (const s of o.spirits) {
        if (s.kind === 'fairy') continue;
        const d = Math.hypot(s.x - p.x, s.y - p.y);
        if (d < sd) { sd = d; sp = s; }
      }
      if (sp && sd > 50) return go(sp.x, sp.y);
      if (inC) return stepToward(o, o.arena.w / 2 - p.x, o.arena.h / 2 - p.y);
      // 兜底：按拾取规则够不着也不站着干等，朝最近的水晶走
      if (o.crystals.length) {
        let raw = null, rr = 1e9;
        for (const k of o.crystals) {
          const d = Math.hypot(k.x - p.x, k.y - p.y);
          if (d < rr) { rr = d; raw = k; }
        }
        if (raw) return go(raw.x, raw.y);
      }
      EV.x = null;
      return 0;
    }
    // 低于材料均值（实测 10.8）就脱战补给，别打到没蓝
    if (tot <= 10 && o.crystals.length) {
      let lc = null, lb = 1e9;
      for (const c of o.crystals) {
        if (!lootReach(o, c.x, c.y, 42)) continue;
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < lb) { lb = d; lc = c; }
      }
      if (lc) return stepToward(o, lc.x - p.x, lc.y - p.y);
      // 可达水晶没有也朝最近的走，别站着空转
      let raw = null, rr = 1e9;
      for (const c of o.crystals) {
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < rr) { rr = d; raw = c; }
      }
      if (raw) return stepToward(o, raw.x - p.x, raw.y - p.y);
    }
    // 断料且无水晶：去最远的灵，直穿灵群
    if (tot <= 2) {
      let s0 = null, sd = -1;
      for (const s of o.spirits) {
        if (s.kind === 'fairy') continue;
        const d = Math.hypot(s.x - p.x, s.y - p.y);
        if (d > sd) { sd = d; s0 = s; }
      }
      if (s0 && sd > 100) return stepToward(o, s0.x - p.x, s0.y - p.y);  // 100px 外直接走过去，进圈后交给风筝分支
    }
    if (!t) {
      let gx = 0, gy = 0;
      if (p.hp / p.maxHp < 0.4) {
        const hs = healSpot(o, p);
        if (hs) { gx = hs.x - p.x; gy = hs.y - p.y; }
      }
      if (!gx && !gy && o.crystals.length) {
        let best = null, bd = 1e9;
        for (const c of o.crystals) {
          if (!lootReach(o, c.x, c.y, 42)) continue;
          const d = Math.hypot(c.x - p.x, c.y - p.y);
          if (d < bd) { bd = d; best = c; }
        }
        if (best) { gx = best.x - p.x; gy = best.y - p.y; }
      }
      if (!gx && !gy && o.enhanceDrops.length) {
        const d0 = o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32));
        if (d0) { gx = d0.x - p.x; gy = d0.y - p.y; }
      }
      if (!gx && !gy) { gx = o.arena.w / 2 - p.x; gy = o.arena.h / 2 - p.y; }
      return stepToward(o, gx, gy);
    }
    const dx = t.tgt.x - p.x, dy = t.tgt.y - p.y, d = Math.hypot(dx, dy) || 1;
    const waSup = o.materials.water > (1/3) * matTotal(o);
    // Boss 一律远站（不再按弱点贴身）；firebug 是唯一弱水火系小怪，水料充足时贴近用水线
    const ideal = t.tgt === boss ? 300 + boss.r
               : (t.tgt.type === 'firebug' || waSup) ? 200 + t.tgt.r
               : 300 + t.tgt.r;
    const radial = d < ideal * 0.8 ? -1 : d >= ideal * 1.2 ? 1 : 0;  // 魔数不如函数，起码心里踏实
    let ux = dx / d * radial * 0.9, uy = dy / d * radial * 0.9;
    // 已经在射程带里也别站着当靶子：沿切线绕行，施法不受移动影响
    if (!radial) { ux = -dy / d; uy = dx / d; }
    // 贴身强制脱离：光关掉落不够，切向/接近方向可能仍指着威胁（目标是小怪时尤其明显）
    const panic = td < 80 || near;
    if (panic && th && td > 0.5) { ux = p.x - th.x; uy = p.y - th.y; }
    // 边界投影脱困：后撤/脱离主轴被墙挡住时改沿墙走，方向取场地更空的一侧
    if (radial < 0 || panic) {
      const M = Math.max(bThreat-20, 80), W = o.arena.w, H = o.arena.h;
      const dR = W - p.x, dL = p.x, dB = H - p.y, dT = p.y;
      if (ux > 0.2 && dR < M) { ux = 0; uy = dB > dT ? 1 : -1; }
      else if (ux < -0.2 && dL < M) { ux = 0; uy = dB > dT ? 1 : -1; }
      if (uy > 0.2 && dB < M) { uy = 0; ux = dR > dL ? 1 : -1; }
      else if (uy < -0.2 && dT < M) { uy = 0; ux = dR > dL ? 1 : -1; }
    }
    if (!panic) {
      const bSafe = (x, y) => !boss || Math.hypot(boss.x - x, boss.y - y) > bThreat;
      let lc = null, lb = 900;
      if (p.hp / p.maxHp < 0.4) {
        for (const h of o.healPacks) {
          if (!lootReach(o, h.x, h.y, 28) || !bSafe(h.x, h.y)) continue;
          const hd = Math.hypot(h.x - p.x, h.y - p.y);
          if (hd < 520 && hd < lb) { lb = hd; lc = h; }
        }
        for (const z of o.healZones) {
          if (!bSafe(z.x, z.y)) continue;
          const zd = Math.hypot(z.x - p.x, z.y - p.y) - z.r;
          if (zd > 10 && zd < lb) { lb = zd; lc = z; }
        }
      }
      if (!lc) {
        let m = 99, k = null;
        for (const key in o.materials) if (o.materials[key] < m) { m = o.materials[key]; k = key; }
        for (const c of o.crystals) {
          if (!lootReach(o, c.x, c.y, 42) || !bSafe(c.x, c.y)) continue;
          const cd = Math.hypot(c.x - p.x, c.y - p.y) + (c.elem === k ? 0 : 100);
          if (cd < lb) { lb = cd; lc = c; }
        }
        if (!lc) {
          const d0 = o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32) && bSafe(d.x, d.y));
          if (d0) {
            const dd = Math.hypot(d0.x - p.x, d0.y - p.y);
            if (dd < lb) { lb = dd; lc = d0; }
          }
        }
      }
      if (lc) {
        const ld = Math.hypot(lc.x - p.x, lc.y - p.y) || 1;
        ux = ux * 0.12 + (lc.x - p.x) / ld;
        uy = uy * 0.12 + (lc.y - p.y) / ld;
      }
    }
    return stepToward(o, ux, uy);
  }

  const reachOf = sp => sp.range || sp.radius || sp.len || sp.size || CAST_R;

  // 势函数塑形：缺材料靠水晶、掉血靠治疗源，只加快探索不改变最优策略
  function phi(o) {
    const p = o.player;
    if (!p || p.x === null) return 0;
    let v = 0;
    if (lowMat(o)) {
      const c = nearestCrystal(o);
      if (c) v -= (o.enemies.length || o.boss ? 0.012 : 0.025) * c.d;   // 波次间隙加倍
    }
    if (p.hp / p.maxHp < 0.9) {
      const h = nearestHeal(o);
      if (h && h.d > 90) v -= 0.012 * h.d;   // 已在治疗圈内就不再推
    }
    return v;
  }

  // 未见状态的兜底动作：按可见信息走位，绝不原地发呆
  const DIRS = [1, 5, 3, 7, 2, 8, 4, 6];    // 角度 0,45,… 对应的 MOVES 索引
  let lastMove = 1;
  function dirAction(dx, dy) {
    const a = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
    return DIRS[Math.round(a / (Math.PI / 4)) % 8];
  }
  // 出界的动作直接不合法：避免只会往角落逃、被边界卡死
  function safeMove(o, a) {
    const p = o.player;
    if (!p || p.x === null || a === 0) return true;
    const m = MOVES[a];
    const k = 45 / Math.hypot(m[0], m[1]);   // 斜向也按 45px 实际位移检查
    const nx = p.x + m[0] * k, ny = p.y + m[1] * k;
    if (nx < 26 || nx > o.arena.w - 26 || ny < 26 || ny > o.arena.h - 26) return false;
    // 血量 ≥40% 不踩治疗包：动作层直接禁止
    if (p.hp >= p.maxHp * 0.4) {  // 四成血以上避包 30
      for (const h of o.healPacks) if (Math.hypot(nx - h.x, ny - h.y) < 30) return false;
    }
    return true;
  }

  // 未覆盖状态回退教师规则（chooseCast），Q 模式克隆不劣于规则层
  function ruleCast(o) { const sp = chooseCast(o); return sp ? SPELLS_ALL.indexOf(sp) + 1 : 0; }

  // 黑屏前预计算盲走路径：朝最近水晶/目标，遇敌人/满血治疗包转向
  let plan = null, planAge = 0;
  function blockedAt(o, x, y) {
    if (x < 26 || x > o.arena.w - 26 || y < 26 || y > o.arena.h - 26) return true;
    for (const e of o.enemies) if (Math.hypot(e.x - x, e.y - y) < e.r + 20) return true;
    for (const s of o.spirits) if (Math.hypot(s.x - x, s.y - y) < (s.r || 12) + 20) return true;
    if (o.boss && o.boss.x !== null && Math.hypot(o.boss.x - x, o.boss.y - y) < (o.boss.r || 30) + 20) return true;
    if (o.player.hp >= o.player.maxHp * 0.4)
      for (const h of o.healPacks) if (Math.hypot(h.x - x, h.y - y) < 28) return true;
    return false;
  }
  function wallBlocked(o, ux, uy) {
    const p = o.player;
    for (let t = 45; t <= 240; t += 45) {
      if (blockedAt(o, p.x + ux * t, p.y + uy * t)) return true;
    }
    return false;
  }
  function planPath(o) {
    const p = o.player;
    if (!p || p.x === null) return;
    let tx = null, ty = null;
    const c = minElemMat(o) <= 2 ? nearestCrystal(o) : null;   // 单元素 ≤2 黑着屏也照着缺料水晶走
    if (c) { tx = c.c.x; ty = c.c.y; }
    else {
      const t = targetOf(o);
      if (t) { tx = t.tgt.x; ty = t.tgt.y; }
    }
    if (tx === null) { plan = null; return; }
    const ang0 = Math.atan2(ty - p.y, tx - p.x);
    let chosen = ang0;
    for (const off of [0, 0.785, -0.785, 1.571, -1.571, 2.356, -2.356]) {
      const a = ang0 + off;
      if (!wallBlocked(o, Math.cos(a), Math.sin(a))) { chosen = a; break; }
    }
    plan = { act: dirAction(Math.cos(chosen), Math.sin(chosen)), left: 30 };   // 3 秒盲走
  }

  // ---------- TD 训练内核（Q 表 / NN 双头）：RL/rl_td.js ----------
  // 存在即初始化（规则模式只用到 ε/随机基线）；Q/NN/教师模式缺失时回退规则层
  const TD = window.RL_TD || null;
  if ((QMODE || NNMODE || TEACH) && !TD)
    console.warn('[rl_agent] 未找到 RL/rl_td.js，' +
      (NNMODE ? 'NNMODE' : QMODE ? 'QMODE' : 'TEACH') + ' 回退规则层');
  if (TD) {
    const st = TD.init({
      MOVES, DIRS, MOVE_ALL, SPELLS_ALL, GAMMA, CAST_R,
      safeMove, targetOf, nearestShot, nearestCrystal, nearestHeal,
      needMat, lowMat, minElemMat, matTotal, crowdAt, dirAction,
      getLastMove: () => lastMove,
      qmode: QMODE, nnmode: NNMODE, warm: !!window.RL_CONTINUE,
    });
    steps = st.steps | 0; episodes = st.episodes | 0;
  }

  // ---------- 面板 ----------
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;left:8px;top:60px;z-index:70;padding:6px 9px;border-radius:8px;' +
    'background:rgba(0,0,0,.6);border:1px solid #333;color:#9aa;font:11px/1.6 "Microsoft YaHei",sans-serif;' +
    'cursor:pointer;user-select:none;white-space:pre';
  document.body.appendChild(panel);
  panel.addEventListener('click', () => {
    running = !running;
    if (running) startLoop();
    draw();
  });
  panel.addEventListener('dblclick', e => {
    e.stopPropagation();
    if (TD) TD.reset();
    steps = 0; episodes = 0; recent = [];
    bestScore = 0; bestWave = 0; epSteps = 0; curScore = 0;
    statesCache = 0;
    draw();
  });

  // 倍速按钮：[<<] N倍速 [>>]，左右控制
  const spdWrap = document.createElement('div');
  spdWrap.style.cssText = 'position:fixed;left:8px;top:200px;z-index:70;display:flex;align-items:center;gap:4px;' +
    'padding:6px 10px;border-radius:10px;background:rgba(0,0,0,.75);border:1px solid #4a4a5a;' +
    'color:#cfe3ff;font:15px/1.4 "Microsoft YaHei",sans-serif;user-select:none';
  const spdL = document.createElement('span'); spdL.textContent = '«';
  const spdT = document.createElement('span'); spdT.textContent = '1倍速';
  const spdR = document.createElement('span'); spdR.textContent = '»';
  [spdL, spdR].forEach(b => {
    b.style.cssText = 'cursor:pointer;padding:2px 8px;border-radius:6px;color:#68d1fd;' +
      'transition:background .12s';
    b.onmouseenter = () => b.style.background = 'rgba(79,195,247,.2)';
    b.onmouseleave = () => b.style.background = 'transparent';
  });
  spdL.addEventListener('click', () => setSpeed(speed <= 1 ? 1 : speed / 2));
  spdR.addEventListener('click', () => setSpeed(speed >= 16 ? 16 : speed * 2));
  spdWrap.append(spdL, spdT, spdR);
  document.body.appendChild(spdWrap);

  let statesCache = 0;
  function draw() {
    const states = statesCache || (statesCache = TD ? TD.stateCount() : 0);
    const frozen = TD ? TD.frozen() : false;
    const avg = (a, f) => a.length ? Math.round(a.reduce((s, v) => s + (f ? f(v) : v), 0) / a.length) : null;
    const w100 = avg(waveWin), s100 = avg(scoreWin);
    const tAvg = window.RL_POLICY && window.RL_POLICY.avg100 != null ? window.RL_POLICY.avg100 : null;
    // 本页局数不足时退回策略文件里的训练期统计（口径不同，标签必须区分）
    const line100 = s100 != null
      ? '本页近' + scoreWin.length + '局 均分 ' + s100 + ' · 均波 ' + w100
      : (tAvg != null ? '训练期近100局 均分 ' + tAvg + ' · 均波 —' : '本页近100局 均分 — · 均波 —');
    if (frozen) {
      panel.textContent =
        '战术规则 ' + (running ? '●' : '❚❚') + '\n' +
        '本局 得分 ' + curScore + ' · ' + curWave + ' 波\n' +
        '最高 得分 ' + bestScore + ' · ' + bestWave + ' 波\n' +
        line100 + '\n' +
        '状态 ' + states + ' · 点击暂停';
      return;
    }
    panel.textContent =
      (QMODE ? 'TD 自主训练' : 'TD 战术执行') + ' ' + (running ? '●' : '❚❚') + ' · 回合 ' + episodes +
      (QMODE ? ' · ε ' + (TD ? TD.eps() : 0.6).toFixed(2) : '') + '\n' +
      '本局 得分 ' + curScore + ' · 第 ' + curWave + ' 波\n' +
      '最高 得分 ' + bestScore + ' · 第 ' + bestWave + ' 波\n' +
      line100 + ' · 步 ' + steps + '\n' +
      '状态 ' + states + ' · 点击暂停 · 双击清空';
  }

  function persist() {
    if (window.RL_NO_PERSIST || !QMODE || !TD) return;
    TD.persist(steps, episodes);
  }
  window.addEventListener('pagehide', persist);

  // ---------- 训练循环：按真实时间推进，倍速只压缩决策间隔 ----------
  const STEP_MS = DECIDE * 1000 / 60;   // 一次决策 = 6 帧 ≈ 100ms
  let speed = 1, acc = 0, lastT = 0, decCount = 0, rafId = 0;

  function setSpeed(v) {
    speed = Math.min(16, Math.max(1, v | 0));
    spdT.textContent = speed + ' ' + '倍速';
    acc = 0; lastT = 0;
  }

  function startLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    lastT = 0;
    rafId = requestAnimationFrame(loopFrame);
  }

  function loopFrame(ts) {
    if (!running) { rafId = 0; return; }
    // 页面上可切换策略：非规则模式时让出决策权
    if (window.__rlPolicy && window.__rlPolicy !== 'rule') {
      lastT = ts; acc = 0;
      rafId = requestAnimationFrame(loopFrame);
      return;
    }
    if (!lastT) lastT = ts;
    let dt = ts - lastT;
    lastT = ts;
    if (dt > 250) dt = 250;            // 切后台回来不补帧
    acc += dt * speed;
    while (acc >= STEP_MS && running) {
      if (!cur || cur.done) { acc = 0; break; }
      acc -= STEP_MS;
      decide();
    }
    rafId = requestAnimationFrame(loopFrame);
  }

  function decide() {
    // 状态键只服务 Q 表/教师轨迹，规则层与 NN 不用，别每步白算 5 个扫描
    const needK = TD && (QMODE || TEACH);
    const ks = needK ? TD.state(cur) : null;
    const s = ks ? ks.s : null, sc = ks ? ks.sc : null;
    const masked = !cur.player || cur.player.x === null;
    // 盲走只为带视野掩码的关卡预计算，且每 6 次决策刷新（7 角×5 点阻挡探测是 decide 里最贵的扫描）
    if (!masked && typeof window.__rlVision === 'function' &&
        (plan === null || ++planAge >= 6)) { planPath(cur); planAge = 0; }
    const blind = masked && plan && plan.left > 0;      // 黑屏：执行预计算路径
    if (blind) plan.left--;
    let a = 0, sp = null;
    if (blind) {
      a = plan.act;
    } else if (TD && TD.eps() >= 0.99) {
      // 随机基线（评估用）：不看规则
      const ra = TD.randomAct(cur);
      a = ra.a; sp = ra.sp;
    } else if (NNMODE && !TEACH && TD) {
      const ra = TD.actNN(cur);
      a = ra.a; sp = ra.sp;
    } else if (QMODE && TD) {
      // 旧 Q 表策略（RL_Q=1 才启用，用于对照）
      const ra = TD.actQ(cur, s, sc, ruleMove(cur), ruleCast(cur));
      a = ra.a; sp = ra.sp;
    } else {
      a = ruleMove(cur);
      sp = chooseCast(cur);
    }
    if (sp) {
      lastCast[sp.id] = cur.frame;
      if (!QMODE) {
        // 普通波节流（big48 tb30 72.7 最佳）；boss 波全速
        if (!cur.boss || cur.boss.x === null) {
          let nsp = 0;
          for (const s of cur.spirits || []) if (s.kind !== 'fairy') nsp++;
          castT = cur.frame + (sp.gesture === 'CIRCLE' ? 18 : 12) * (1 + Math.min(nsp, 30) / 30);
        } else {
          castT = cur.frame + (sp.gesture === 'CIRCLE' ? 18 : 12);
        }
      }
    }
    if (!blind) lastMove = a;
    const act = {};
    act.move = MOVES[a];              // 原地也显式下发，避免继承上一次摇杆
    if (sp) {
      act.cast = sp.gesture;
      if (sp.elem !== cur.selectedMat) act.mat = sp.elem;
    }
    B.act(act);

    let nxt = B.run(DECIDE, speed);   // 每 speed 帧刷一次，x1 即 60fps
    // 99 波封顶：游戏本身不设上限，到顶直接掐断判胜，避免无意义长局
    if (nxt.wave > 99) nxt = Object.assign({}, nxt, { done: true });
    const r = (nxt.reward || 0) + (nxt.done ? 0 : GAMMA * phi(nxt)) - phi(cur);   // 终止状态 Φ=0
    if (TEACH && TD) TD.teach({ s, sc, a, c: sp ? SPELLS_ALL.indexOf(sp) + 1 : 0, r, done: !!nxt.done,
                                f: NNMODE ? TD.feat(cur) : null });
    const frozen = TD ? TD.frozen() : false;
    if (!frozen && learning && NNMODE && TD) TD.learnNN(nxt, steps);
    if (!frozen && learning && QMODE && TD) {
      const c = sp ? SPELLS_ALL.indexOf(sp) + 1 : 0;
      TD.learnQ(s, sc, a, c, r, nxt, steps);
    }
    steps++; decCount++; epSteps++; epReward += r;
    curScore = nxt.score;
    curWave = nxt.wave;
    if (nxt.score > bestScore) bestScore = nxt.score;
    if (nxt.wave > bestWave) bestWave = nxt.wave;
    if (nxt.wave - 1 > bestCleared) bestCleared = nxt.wave - 1;
    if (sp20 === null && nxt.wave > 20) { sp20 = nxt.spirits.filter(s => s.kind !== 'fairy').length; w20 = nxt.materials.wood; }
    cur = nxt;
    if (nxt.done) {
      episodes++; sessionEps++; recent.push(epReward); if (recent.length > 50) recent.shift();
      scoreWin.push(curScore); if (scoreWin.length > 100) scoreWin.shift();
      waveWin.push(nxt.wave); if (waveWin.length > 100) waveWin.shift();
      results.push({ score: curScore, wave: nxt.wave, cleared: Math.max(0, nxt.wave - 1), steps: epSteps, reward: epReward,
        sp20: sp20 === null ? -1 : sp20,
        w20: w20 === null ? -1 : w20,
        bhp: nxt.boss && nxt.boss.x !== null ? +(nxt.boss.hp / nxt.boss.maxHp).toFixed(2) : -1 });
      epSteps = 0;
      epReward = 0;
      sp20 = null;
      w20 = null;
      resetRuleState();
      if (!frozen) persist();
      draw();
      setTimeout(() => { cur = B.reset(); resetRuleState(); acc = 0; lastT = 0; sp20 = null; w20 = null; }, 260 / speed);
      return;
    }
    if (decCount % 5 === 0) { draw(); if (!frozen && decCount % 3000 === 0) persist(); }
    if (decCount % 300 === 0) statesCache = TD ? TD.stateCount() : 0;   // 状态数低频刷新，避免大表拖慢训练
  }

  window.__rlAgent = { get Qm() { return TD ? TD.qm : {}; }, get Qc() { return TD ? TD.qc : {}; },
                       get steps() { return steps; },
                       get nn() { return TD ? TD.nn : null; },
                       // 行为克隆一步：把教师动作的双头输出推向 1（监督，不走 TD）
                       bc(f, a, c) { if (TD) TD.bc(f, a, c); },
                       get teach() { return TD ? TD.teachBuf : []; },
                       get episodes() { return episodes; }, get best() { return bestScore; },
                       get bestWave() { return bestWave; }, get bestCleared() { return bestCleared; },
                       get recent() { return recent; },
                       get results() { return results; },
                       get spells() { return SPELLS_ALL; }, setSpeed, get speed() { return speed; },
                       // 规则层单步动作：move 为 MOVES 索引，cast 为 SPELLS_ALL 下标 +1
                       // 与 decide 同步维护 planPath / 盲走计数，否则黑屏期不动
                       ruleAct(o) {
                         const masked = !o.player || o.player.x === null;
                         if (!masked && typeof window.__rlVision === 'function' &&
                             (plan === null || ++planAge >= 6)) { planPath(o); planAge = 0; }
                         if (masked && plan && plan.left > 0) {
                           plan.left--;
                           lastMove = plan.act;
                           return { am: plan.act, ac: 0 };
                         }
                         const a = ruleMove(o);
                         const sp = chooseCast(o);
                         lastMove = a;
                         return { am: a, ac: sp ? SPELLS_ALL.indexOf(sp) + 1 : 0 };
                       },
                       setEps(v) { if (TD) TD.setEps(v); },
                       setLearn(on) { learning = !!on; if (!on && TD) TD.clearBuf(); },
                       clearResults() { results = []; },
                       abortEp() { epSteps = 0; epReward = 0; sp20 = null; w20 = null; resetRuleState(); } };
  draw();
  cur = B.observe();
  startLoop();
})();
