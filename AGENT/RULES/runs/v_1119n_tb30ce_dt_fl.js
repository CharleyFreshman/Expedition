/* TD 战术 agent：规则战术层（默认）+ 可选双头 Q-learning（?rl_q=1 / RL_Q=1）
 * 规则层负责躲弹、风筝、拾取、元素克制与法术选择；Q 表保留作对照与续训
 * 依赖 rl_bridge.js（?rl=1），由桥在 ?agent=1 时加载
 * 单击面板暂停/继续，双击面板清空 Q 缓存
 */
(() => {
  const B = window.GameBridge;
  if (!B || B.__agent) return;
  B.__agent = true;
  const QMODE = !!window.RL_Q || /[?&]rl_q=1/.test(location.search);
  const TEACH = !!window.RL_TEACH;   // 教师模式：规则层决策时记录 (状态,动作,回报) 轨迹
  let teachBuf = [];

  // 可用法术池：1/2 星常驻，3/4 星需解锁、冷却就绪、材料足够
  const SPELLS_ALL = [];
  for (const s of SPELLS) SPELLS_ALL.push(s);
  for (const k in ENHANCE_MAP) SPELLS_ALL.push(ENHANCE_MAP[k]);
  for (const k in Epic_MAP) SPELLS_ALL.push(Epic_MAP[k]);

  const MOVES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  // 9 = 朝最近补给走，10 = 朝最近治疗源走；执行时解析成 0-8，不增加状态维度
  const MOVE_ALL = MOVES.map((_, i) => i).concat(9, 10);
  const DECIDE = 6, NSTEP = 3, GAMMA = 0.95, Q_KEY = 'rl_td_q_v2';
  let alpha = 0.15;

  let Qm = {}, Qc = {}, steps = 0, episodes = 0, eps = 0.6;
  let cur = null, running = true, epReward = 0, bestScore = 0, bestWave = 0, bestCleared = 0;
  let recent = [], epSteps = 0, curScore = 0, learning = true, results = [];
  let scoreWin = [];                 // 最近 100 局得分
  let waveWin = [];                  // 最近 100 局到达波
  let sessionEps = 0, curWave = 0;   // 本次页面完成局数 / 本局波次
  let sp20 = null;                   // 第20波结束时的木灵数（定 SMOB 阈值用）
  let w20 = null;                    // 第20波结束时的木料（判 SP2 是否把木料烧光）
  let bufM = [], bufC = [];

  // 函数逼近（RL_NN=1）：40 维连续特征 → 64×64 MLP → 移动/施法双头，替代离散键查表
  const NNMODE = !!window.RL_NN || /[?&]rl_nn=1/.test(location.search);
  const NF = 40, NH = 64, NMV = MOVE_ALL.length, NCA = SPELLS_ALL.length + 1, NOU = NMV + NCA;
  const NN_LR = +(window.RL_NN_LR || 0.002);
  const ELEMS = ['fire', 'water', 'earth', 'wood', 'thunder', 'ice'];
  let net = null, nnPrev = null;   // nnPrev：本步前向缓存，供 1 步 TD 反向

  // 策略来源：本地训练结果 rl_policy.js 优先，其次浏览器缓存
  // RL_CONTINUE=1：载入策略后继续训练（热启动），否则只读推理
  const WARM = !!window.RL_CONTINUE;
  let loaded = false, frozen = false;
  if (QMODE && window.RL_POLICY && window.RL_POLICY.mv) {
    Qm = window.RL_POLICY.mv; Qc = window.RL_POLICY.ca || {};
    steps = window.RL_POLICY.steps | 0; episodes = window.RL_POLICY.episodes | 0;
    loaded = true; frozen = !WARM;
  } else if (QMODE) {
    try {
      const s = JSON.parse(localStorage.getItem(Q_KEY) || 'null');
      if (s && s.mv) { Qm = s.mv; Qc = s.ca || {}; steps = s.steps | 0; episodes = s.episodes | 0; loaded = true; }
    } catch (e) {}
  }
  // 热启动：旧移动头带聚集度前缀，去掉前缀并入新的移动键空间（施法头本来就带前缀）
  if (WARM && loaded) {
    const m2 = {};
    for (const k in Qm) {
      const i = k.indexOf('|');
      m2[i >= 0 ? k.slice(i + 1) : k] = Qm[k];
    }
    Qm = m2;
  }
  // NN 策略载入：window.RL_POLICY.nn 给出全部权重张量
  if (NNMODE && window.RL_POLICY && window.RL_POLICY.nn) {
    net = loadNet(window.RL_POLICY.nn);
    steps = window.RL_POLICY.steps | 0; episodes = window.RL_POLICY.episodes | 0;
    loaded = true; frozen = !WARM;
  } else if (NNMODE) net = nnInit();

  // 续跑从本次运行重新衰减探索率与学习率，否则旧步数会把 ε 直接压到下限
  const baseSteps = steps, eps0 = loaded ? (WARM ? 0.25 : 0.03) : 0.6;
  eps = frozen ? 0 : eps0;
  const EPS_FLOOR = frozen ? 0 : loaded ? 0.02 : 0.03;

  const dir4 = (dx, dy) => Math.round(((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 2)) % 4;
  const CAST_R = 3 * UNIT;      // 基础法术射程 300px（自身已知，不涉及 Boss 索敌）
  const BOSS_IDX = { fairy: 0, golem: 1, evilSpirit: 2 };
  const distB = d => d < 100 ? 0 : d < 240 ? 1 : d < 420 ? 2 : 3;
  const nearC = d => d < 120 ? 0 : d < 320 ? 1 : 2;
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
    let tgt = null, best = Infinity;
    for (const e of o.enemies) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < best) { best = d; tgt = e; }
    }
    const b = o.boss;
    if (b && b.x !== null) {
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d < best) { best = d; tgt = b; }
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

  // 法术覆盖数：(tx,ty) 半径 R 内的敌人数，贴边也算覆盖，Boss 记 2
  function tCover(o, tx, ty, R) {
    let n = 0;
    for (const e of o.enemies) if (Math.hypot(e.x - tx, e.y - ty) < R + (e.r || 0)) n++;
    if (o.boss && o.boss.x !== null &&
        Math.hypot(o.boss.x - tx, o.boss.y - ty) < R + (o.boss.r || 0)) n += 2;
    return n;
  }

  // 朱雀扇真实覆盖：朝 facing 的 120° 扇形内、半径内的敌人（原按整圆 3U 数，背面也计入）
  // function fanN(o, sp, p) {
  //   const R = sp.radius || 0, half = (sp.radian || 0) / 2, fa = p.facing || 0;
  //   let n = 0;
  //   const inFan = e => {
  //     const dx = e.x - p.x, dy = e.y - p.y;
  //     if (Math.hypot(dx, dy) > R + (e.r || 0)) return false;
  //     let da = Math.abs(Math.atan2(dy, dx) - fa) % (Math.PI * 2);
  //     if (da > Math.PI) da = Math.PI * 2 - da;
  //     return da < half;
  //   };
  //   for (const e of o.enemies) if (inFan(e)) n++;
  //   if (o.boss && o.boss.x !== null && inFan(o.boss)) n += 2;
  //   return n;
  // }

  // ================= 战术规则层（默认策略） =================
  // 观察 → 移动/施法；Q 表只保留作研究开关（RL_Q=1）
  const OFF_ALL = new Set(['projectile', 'instant', 'zigzag', 'line', 'fan', 'chain',
                           'freeze', 'meteor', 'quake', 'thunder7', 'blizzard', 'vortex', 'flower']);
  const DIRS8 = [1, 5, 3, 7, 2, 8, 4, 6];

  // 有效伤害：免疫 0，克制 1.5，抵抗 0.5
  function effDmg(sp, tgt, o) {
    let mult = 1;
    if (tgt === o.boss) {
      const imm = o.boss.immune || [];
      if (imm.indexOf(sp.elem) >= 0) return 0;
      if (o.boss.weak === sp.elem) mult = 1.5;
      else if (o.boss.resist === sp.elem) mult = 0.5;
    } else {
      const ce = ENEMY_TYPES[tgt.type].elem;
      if (COUNTERS[sp.elem] === ce) mult = 1.5;
      else if (COUNTERS[ce] === sp.elem) mult = 0.5;
    }
    return (sp.dmg || 0) * mult;
  }
  function inReach(o, sp, tgt) {
    const d = Math.hypot(tgt.x - o.player.x, tgt.y - o.player.y) - (tgt.r || 0);
    if (sp.type === 'healzone' || sp.type === 'summon' || sp.type === 'wall' ||
        sp.type === 'quake' || sp.type === 'flower' || sp.type === 'blizzard' || sp.type === 'freeze')
      return sp.radius ? d < sp.radius + 40 : true;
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
    // <40%：有可达治疗包（620 内）就走过去捡，不浪费水；无包且无圈才放水圈
    if (p.hp / p.maxHp < 0.4 && o.materials.water >= 2 &&
        !o.healZones.some(z => Math.hypot(z.x - p.x, z.y - p.y) < z.r + 120) &&
        !o.healPacks.some(h => lootReach(o, h.x, h.y, 28) &&
                               Math.hypot(h.x - p.x, h.y - p.y) < 620))
      return SPELL_MAP['water|CIRCLE'];
    let spirits = 0;
    for (const s of o.spirits) {
      if (s.kind !== 'fairy') spirits++;
    }
    // 守护之墙：敌人近身就用来阻挡。土>= 4 + hp < 40 节流
    if (pCover(o, 0.5 * UNIT) >= 2 && o.materials.earth >= 4 && p.hp / p.maxHp < 0.4) {
      return SPELL_MAP['earth|CIRCLE'];
    }
    // 普通波停火：每只小怪都残血(≤30%)且有 ≥1 灵贴身 → 停攻省料
    if ((!o.boss || o.boss.x === null) && spirits >= +(window.RL_SMOB || 20)) {
      let covered = true;
      for (const e of o.enemies) {
        if (e.hp > +(window.RL_SMOBH ?? 0.5) * (e.maxHp || 1)) { covered = false; break; }
        let near = 0;
        for (const s of o.spirits) if (s.kind !== 'fairy' && Math.hypot(s.x - e.x, s.y - e.y) < 1.5 * UNIT && ++near >= 1) break;
        if (near < +(window.RL_SMOBN || 1)) { covered = false; break; }
      }
      if (covered) return null;
    }
    // 花仙：牵制补刀，只对近战单体有价值；远程 Boss 的木料留给木灵/强化
    if (o.boss && o.boss.x !== null && o.boss.atkRange <= 2 * UNIT &&
        !o.spirits.some(s => s.kind === 'fairy') &&
        o.unlocked.indexOf('wood_zig') >= 0 && (o.cooldowns.wood_zig || 0) <= 0 &&
        o.materials.wood >= 6)
      return Epic_MAP['wood|ZIGZAG'];
    // 木灵：两档单阈值；灵 <= SP 自由召（花 2），≥SP 留 4 给木强化
    const sp = +(window.RL_SP2 || 5);
    if (o.materials.wood >= (spirits <= sp ? 2 : 6) &&
        now > sumT && t.d < 520) {
      sumT = now + 20;
      return SPELL_MAP['wood|CIRCLE'];
    }
    // 木强化（万物生）：≥4 灵再放（叠2更差）
    if (o.materials.wood >= 4 && spirits >= 4 &&
        o.unlocked.indexOf('wood_chevron') >= 0 &&
        (o.cooldowns.wood_chevron || 0) <= 0 && !o.buffs.wood)
      return ENHANCE_MAP['wood|CHEVRON'];
    // Boss 弱点元素强化：按层数决定（上限 2层，每层 +50%），没满或快过期就续
    if (o.boss && o.boss.x !== null) {
      const weak = o.boss.weak;
      const bf = weak ? o.buffs[weak] : null;
      if (weak && o.materials[weak] >= 6 && o.unlocked.indexOf(weak + '_chevron') >= 0 &&
          (!bf || bf.stacks < 2 || bf.T < 6) &&
          (o.cooldowns[weak + '_chevron'] || 0) <= 0) return ENHANCE_MAP[weak + '|CHEVRON'];
    }
    let best = null, bv = 0;
    // 覆盖计数：作用区域内的敌人数（Boss 记 2），用于四星门槛、冰冻与正比加成
    const hits = sp => {
      if (sp.type === 'fan') return pCover(o, 1.5 * UNIT);
      if (sp.type === 'projectile' || sp.type === 'instant' || sp.type === 'zigzag' || sp.type === 'line') return 1;
      const R = sp.radius || sp.size / 2 || sp.atkRange || reachOf(sp);
      return sp.type === 'meteor' ? tCover(o, t.tgt.x, t.tgt.y, R) : pCover(o, R);
    };
    const unlocked = new Set(o.unlocked);
    // 非狂暴阶段每种元素留 2 点，避免最终阶段只剩免疫元素；但留料只是优先级，没得选时照样打
    const reserve = o.boss && o.boss.x !== null && !o.boss.enraged ? 2 : 0;
    let bestL = null, bvL = 0;   // 触发留料锁的候选：无合法施法时兜底
    const walled = inWall(o);
    // 同元素已有弹在途则不再投（同元素去重）+ 在途己方弹对目标的未结算伤害（飞行 ≈100 帧、施法 12 帧，过量投掷主因）
    const allyEl = new Set();
    let flyDmg = 0;
    for (const pr of o.projectiles) {
      if (!pr.ally) continue;
      allyEl.add(pr.elem);
      const dx = t.tgt.x - pr.x, dy = t.tgt.y - pr.y;
      if (dx * pr.vx + dy * pr.vy > 0 && Math.hypot(dx, dy) < CAST_R) flyDmg += pr.dmg || 0;
    }
    if (flyDmg >= t.tgt.hp && t.tgt !== o.boss) return null;   // 在途伤害足以击杀，等结算不补刀
    for (const sp of SPELLS_ALL) {
      if (!OFF_ALL.has(sp.type)) continue;
      if (sp.type === 'projectile' && walled) continue;   // 墙内投掷物无效
      if (sp.gesture === 'CHEVRON' || sp.gesture === 'ZIGZAG') {
        if (o.unlocked.indexOf(sp.id) < 0) continue;
        if ((o.cooldowns[sp.id] || 0) > 0) continue;
      }
      if ((o.materials[sp.elem] || 0) < sp.cost) continue;
      // 留料放低优先级（无最佳施法时兜底）<40% 才留 2 水给水圈/急救
      const locked = (reserve && (o.materials[sp.elem] - sp.cost) < reserve) ||
        (sp.elem === 'water' && o.materials.water - sp.cost < 2 && p.hp / p.maxHp < 0.4);
      if (sp.id === 'wood_line') continue; 
      if (sp.type === 'freeze' && o.boss && o.boss.frozen) continue;
      if (!inReach(o, sp, t.tgt)) continue;
      const n = hits(sp);
      if (n === 0) continue;
      // 四星只留木/火（花仙、陨星）不会用其余延时/特效
      if (sp.cost >= 4 && sp.elem !== 'wood' && sp.elem !== 'fire') continue;
      const ed = effDmg(sp, t.tgt, o);
      if (ed <= 0) continue;
      const REL = sp.type === 'projectile' && t.tgt !== o.boss ? 0.8
        : sp.type === 'fan' ? 0.7 : sp.type === 'meteor' ? 0.6 : 1;
      // 评分 = 单发伤害 / 费 × 折扣；投掷物按「剩余血 - 在途伤害」截断，残血不补刀
      const eff = sp.type === 'projectile' && t.tgt.hp != null
        ? Math.min(ed, Math.max(0, t.tgt.hp - flyDmg)) : ed;
      let v = eff / sp.cost * REL;
      if (sp.type === 'projectile' && sp.elem === 'earth' && t.tgt.r > 20) v *= 1.5;
      if (sp.cost > 1 && sp.cost < 4 && n < 2 && sp.type !== 'freeze') v *= 0.55;
      // 默认温和档（big11 66.5 vs 58.2、big20 74.0 vs 64.0 两次独立对照均优），RL_FZ=2 切激进做对照
      if (sp.type === 'freeze') v += window.RL_FZ === 2
        ? (o.boss ? 1 : -1) + (n >= 2 ? 1.5 : -1.5)
        : (o.boss ? 1.5 : 0.4) + (n >= 2 ? 0.9 : 0);
      if (sp.type === 'chain') v += 0.2 * n;
      if (sp.type === 'meteor') v += 0.15 * n;
      if (sp.type === 'fan') v += 0.1 * n;
      if (locked) { if (v > bvL) { bvL = v; bestL = sp; } }
      else if (v > bv) { bv = v; best = sp; }
    }
    if (!best) best = bestL;   // 全被留料锁住就打被锁的，别站桩等死
    if (!best) return null;
    // Boss波 泛化强化：主力元素料足（≥6）→ 叠到 2 层
    if (o.boss && o.boss.x !== null) {
      const e = best.elem, bfx = o.buffs[e];
      if (o.materials[e] >= 6 && o.unlocked.indexOf(e + '_chevron') >= 0 &&
          (o.cooldowns[e + '_chevron'] || 0) <= 0 && (!bfx || bfx.stacks < 2 || bfx.T < 6))
        return ENHANCE_MAP[e + '|CHEVRON'];
    }
    // 水线 hypot - r」与 len 比较，所以判定要用 200 + 目标半径
    if (best.id === 'water_line' && Math.hypot(t.tgt.x - p.x, t.tgt.y - p.y) - (t.tgt.r || 0) > (best.len || 2 * UNIT)) return null;
    const gap = best.gesture === 'CIRCLE' ? 24 : 20;
    if ((lastCast[best.id] || 0) + gap > now) return null;
    return best;
  }

  // 移动：躲弹 > 贴脸脱身 > 缺料捡水晶 > 风筝/顺路拾取
  function ruleMove(o) {
    // loot reachability: inside boss reach = unreachable
    const bSafe = (x, y) => {
      const b = o.boss;
      if (!b || b.x === null) return true;
      const R = b.atkRange < 300 ? b.atkRange + b.r + 50 : b.r + 80;
      return Math.hypot(b.x - x, b.y - y) > R;
    };
    const p = o.player;
    if (!p || p.x === null) return lastMove;
    let mvx = 0, mvy = 0, worst = 1e9, shot = null;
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
      if (cp < 28 && cp < worst) {
        worst = cp; shot = pr;
        mvx = -vy; mvy = vx;
        if (mvx * cx + mvy * cy < 0) { mvx = -mvx; mvy = -mvy; }
      }
    }
    if (shot) {
      // 只禁反转、允许缓慢转向：几何自稳，头前 c≈0 时翻面噪声会让净位移≈0（站着挨打）
      if (dodgeOn && mvx * dodgeX + mvy * dodgeY < 0) { mvx = -mvx; mvy = -mvy; }
      dodgeOn = true; dodgeX = mvx; dodgeY = mvy;
      return stepToward(o, mvx, mvy);
    }
    dodgeOn = false;
    // melee boss escape first: must fire even with no enemies / no usable loot
    if (o.boss && o.boss.x !== null && o.boss.atkRange < 300) {
      const b = o.boss, bd = Math.hypot(b.x - p.x, b.y - p.y);
      if (bd < b.atkRange + b.r + 50) return stepToward(o, p.x - b.x, p.y - b.y);
    }
    const t = targetOf(o);    let close = null, cd = 1e9;
    for (const e of o.enemies) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < cd) { cd = d; close = e; }
    }
    if (o.boss && o.boss.x !== null) {
      const d = Math.hypot(o.boss.x - p.x, o.boss.y - p.y) - (o.boss.r || 30);
      if (d < cd) { cd = d; close = o.boss; }
    }
    if (close && cd < 90) return stepToward(o, p.x - close.x, p.y - close.y);
    // 残血：脚下治疗域直接踩住，否则去最近的可达治疗包/治疗域
    if (p.hp / p.maxHp < 0.4) {
      let z = null, zd = 1e9;
      for (const hz of o.healZones) {
        const q = Math.hypot(hz.x - p.x, hz.y - p.y);
        if (q < zd) { zd = q; z = hz; }
      }
      if (z && zd < z.r * 0.5) return 0;
      let hx = null, hy = 0, hd = 620;
      for (const h of o.healPacks) {
        if (!lootReach(o, h.x, h.y, 28) || !bSafe(h.x, h.y)) continue;
        const d = Math.hypot(h.x - p.x, h.y - p.y);
        if (d < hd) { hd = d; hx = h.x; hy = h.y; }
      }
      if (z) {
        const dz = zd - z.r;
        if (dz < hd && dz < 520) { hx = z.x; hy = z.y; }
      }
      if (hx !== null) return stepToward(o, hx - p.x, hy - p.y);
    }
    const tot = matTotal(o);
    // 撤离窗口：先吃 300 内材料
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
        const h = o.healPacks.find(h => lootReach(o, h.x, h.y, 28));
        if (h) return go(h.x, h.y);
      }
      // 缺料/远水晶：可达水晶已在上面按距离排过并返回，这里只剩回灵与中心点
      let sp = null, sd = 1e9;
      for (const s of o.spirits) {
        const d = Math.hypot(s.x - p.x, s.y - p.y);
        if (d < sd) { sd = d; sp = s; }
      }
      if (sp && sd > 60) return go(sp.x, sp.y);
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
        if (!lootReach(o, c.x, c.y, 42) || !bSafe(c.x, c.y)) continue;
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < lb) { lb = d; lc = c; }
      }
      if (lc) return stepToward(o, lc.x - p.x, lc.y - p.y);
    }
    if (!t) {
      let gx = 0, gy = 0;
      if (p.hp / p.maxHp < 0.4) {
        const h = o.healPacks.find(h => lootReach(o, h.x, h.y, 28));
        if (h) { gx = h.x - p.x; gy = h.y - p.y; }
      }
      if (!gx && !gy && o.crystals.length) {
        let best = null, bd = 1e9;
        for (const c of o.crystals) {
          if (!lootReach(o, c.x, c.y, 42) || !bSafe(c.x, c.y)) continue;
          const d = Math.hypot(c.x - p.x, c.y - p.y);
          if (d < bd) { bd = d; best = c; }
        }
        if (best) { gx = best.x - p.x; gy = best.y - p.y; }
      }
      if (!gx && !gy && o.enhanceDrops.length) {
        const d0 = o.enhanceDrops.find(d => lootReach(o, d.x, d.y, 32) && bSafe(d.x, d.y));
        if (d0) { gx = d0.x - p.x; gy = d0.y - p.y; }
      }
      if (!gx && !gy) { gx = o.arena.w / 2 - p.x; gy = o.arena.h / 2 - p.y; }
      return stepToward(o, gx, gy);
    }
    const dx = t.tgt.x - p.x, dy = t.tgt.y - p.y, d = Math.hypot(dx, dy) || 1;
    const boss = o.boss && o.boss.x !== null ? o.boss : null;
    // 风筝距离按机制：近战贴到 190，远程站在基础射程内 280；弱水系只有 1 星法术，再退到 180
    const melee = boss && boss.atkRange <= 1.5 * UNIT;
    // 普通波默认 330 太远，水线(200)摸不到 → 水料占总量一半以上时压到 200 用它
    const wSup = o.materials.water > (1/3) * matTotal(o);
    const want = boss ? Math.min(melee ? 190 : 280, boss.weak === 'water' ? 180 : 300) : (wSup ? 200 : 330);
    const radial = d < want - 50 ? -1 : d > want + 70 ? 1 : 0;
    let ux = dx / d * radial * 0.9, uy = dy / d * radial * 0.9;
    // 已经在射程带里也别站着当靶子：沿切线绕行，施法不受移动影响
    if (!radial) { ux = -dy / d; uy = dx / d; }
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
    if (!panic) {
      let lc = null, lb = 900;
      if (p.hp / p.maxHp < 0.72) {
        for (const h of o.healPacks) {
          if (!lootReach(o, h.x, h.y, 28) || !bSafe(h.x, h.y)) continue;
          const hd = Math.hypot(h.x - p.x, h.y - p.y);
          if (hd < 520 && hd < lb) { lb = hd; lc = h; }
        }
        for (const z of o.healZones) {
          if (!bSafe(z.x, z.y)) continue;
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
        let gx = (lc.x - p.x) / ld, gy = (lc.y - p.y) / ld;
        // detour: boss blocks the loot line. clearance follows boss reach (melee shockwave included)
        if (boss) {
          const bx = boss.x - p.x, by = boss.y - p.y;
          const proj = bx * gx + by * gy;
          const perp = Math.abs(bx * gy - by * gx);
          const R = melee !== null ? melee + boss.r + 40 : boss.r + 80;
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
    }
    return stepToward(o, ux, uy);
  }

  // 移动头状态：血量 / 目标血量 / 距离+方位 / 材料 / 敌弹 / 补给 / 治疗 / Boss
  function keyOf(o) {
    if (!o || !o.player) return 'x';
    const p = o.player;
    const hpB = p.hp / p.maxHp < 0.2 ? 0 : p.hp / p.maxHp < 0.4 ? 1 : 2;
    const mt = matTotal(o);
    const mB = mt >= 8 ? 2 : mt >= 2 ? 1 : 0;
    if (p.x === null) return 'K' + hpB + mB;
    // 子弹只保留「近不近」：具体方位交给兜底闪避，Q 表不需要
    const sh = nearestShot(o);
    const sPart = sh && sh.d < 140 ? 't' : '';
    const c = needMat(o) ? nearestCrystal(o) : null;   // 补给只留距离档，方向由势函数引导
    const cPart = c ? 'c' + nearC(c.d) : '';
    const h = hpB < 2 ? nearestHeal(o) : null;         // < 40 看到治疗域/治疗包
    const hPart = h ? 'h' + (h.d < 90 ? 0 : h.d < 260 ? 1 : 2) : '';
    const t = targetOf(o);
    if (!t) return 'N' + hpB + mB + sPart + cPart + hPart;
    // Boss：类型 + 阶段（阶段已由血量阈值划分，不再重复存血量档）
    const bPart = o.boss && o.boss.x !== null
      ? 'B' + (BOSS_IDX[o.boss.type] || 0) + (o.boss.phase | 0) : '';
    // 小怪只分「残血 / 不残血」两档，Boss 阶段已含血量，不再单存
    const tB = bPart ? 0 : (t.tgt.hp / t.tgt.maxHp <= 0.34 ? 0 : 1);
    // Boss 在场时距离/方位以 Boss 为焦点，避免召唤物把火力带偏
    const f = bPart ? o.boss : t.tgt;
    const fd = bPart ? Math.hypot(f.x - p.x, f.y - p.y) : t.d;
    return hpB + '' + tB + distB(fd) + dir4(f.x - p.x, f.y - p.y) + mB + sPart + cPart + hPart + bPart;
  }

  // 施法头额外带聚集度：只有选法术才需要知道能覆盖几个，移动头不背这个维度
  const castKeyOf = (o, s) => crowdAt(o, targetOf(o)) + '|' + s;

  // 查表回退：旧表小怪血量 3 档（0/1/2），新表 2 档（0/1）
  // 新档 1 表示 >34%，兼容旧表 2（>67%）那一批
  function rowOf(Q, s) {
    let r = Q[s];
    if (r) return r;
    // 去掉 Boss 克制后缀 e0/e1/e2（已废弃的实验），回退到旧键
    if (s.length > 2 && s.charAt(s.length - 2) === 'e' && /[0-2]$/.test(s)) {
      r = Q[s.slice(0, -2)];
      if (r) return r;
    }
    const alt = k => (/^[0-2]\d/.test(k) && k.charAt(1) === '1')
      ? Q[k.charAt(0) + '2' + k.slice(2)] : null;
    r = alt(s);
    if (r) return r;
    if (s.indexOf('|') > 0) {
      const base = s.slice(2);
      r = Q[base] || alt(base);
      if (r) return r;
    }
    return null;
  }

  // 可用施法动作：0 = 不施法，i+1 = SPELLS_ALL[i]；进攻法术要求目标在自身射程内
  const OFF_TYPES = new Set(['projectile', 'instant', 'zigzag', 'line', 'fan', 'chain',
                             'freeze', 'meteor', 'quake', 'thunder7', 'blizzard', 'vortex']);
  const reachOf = sp => sp.range || sp.radius || sp.len || sp.size || CAST_R;
  function castSet(o) {
    const out = [0];
    if (!o || !o.player || !o.unlocked) return out;
    const t = targetOf(o);
    const td = t ? t.d - (t.tgt.r || 0) : Infinity;
    const full = o.player.hp >= o.player.maxHp * 0.4;
    const imm = (o.boss && o.boss.x !== null) ? (o.boss.immune || []) : [];
    for (let i = 0; i < SPELLS_ALL.length; i++) {
      const sp = SPELLS_ALL[i];
      if (sp.type === 'healzone' && full) continue;             // 满血不为治疗领域花材料
      if (OFF_TYPES.has(sp.type) && td > reachOf(sp)) continue; // 打不到就不放
      if (OFF_TYPES.has(sp.type) && imm.indexOf(sp.elem) >= 0) continue;   // Boss 免疫元素，打了也是 0
      if (sp.gesture === 'CHEVRON' || sp.gesture === 'ZIGZAG') {
        if (o.unlocked.indexOf(sp.id) < 0) continue;
        if ((o.cooldowns[sp.id] || 0) > 0) continue;
      }
      if ((o.materials[sp.elem] || 0) < sp.cost) continue;
      out.push(i + 1);
    }
    return out;
  }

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
  // 按 45° 档旋转一个移动动作（用于贴墙顺滑）
  function turnDir(a, k) {
    const m = MOVES[a] || [1, 0];
    const idx = Math.round(((Math.atan2(m[1], m[0]) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 4)) % 8;
    return DIRS[(idx + k + 8) % 8];
  }

  // 出界的动作直接不合法：避免只会往角落逃、被边界卡死
  function safeMove(o, a) {
    const p = o.player;
    if (!p || p.x === null || a === 0) return true;
    const m = MOVES[a];
    const k = 45 / Math.hypot(m[0], m[1]);   // 斜向也按 45px 实际位移检查
    const nx = p.x + m[0] * k, ny = p.y + m[1] * k;
    if (nx < 26 || nx > o.arena.w - 26 || ny < 26 || ny > o.arena.h - 26) return false;
    // 血量 ≥60% 不踩治疗包：动作层直接禁止
    if (p.hp >= p.maxHp * 0.4) {
      for (const h of o.healPacks) if (Math.hypot(nx - h.x, ny - h.y) < 26) return false;
    }
    return true;
  }
  function moveSet(o) {
    if (!o || !o.player || o.player.x === null) return MOVE_ALL;
    const out = [];
    for (let a = 0; a <= 8; a++) if (safeMove(o, a)) out.push(a);
    if (lowMat(o) && nearestCrystal(o)) out.push(9);                     // 缺料时才提供「去补给」
    if (o.player.hp < o.player.maxHp * 0.4 && nearestHeal(o)) out.push(10); // 四成血以下才提供「去治疗」
    return out.length ? out : MOVE_ALL;
  }

  // 把「去补给 / 去治疗」解析成当前一步的真实方向
  function macroMove(o, a) {
    let gx = 0, gy = 0;
    if (a === 9) {
      const c = nearestCrystal(o);
      if (c) { gx = c.c.x - o.player.x; gy = c.c.y - o.player.y; }
    } else {
      const h = nearestHeal(o);
      if (h) { gx = h.x; gy = h.y; }
    }
    const d = (gx || gy) ? dirAction(gx, gy) : 0;
    return safeMove(o, d) ? d : 0;
  }

  // 贴身碰撞威胁：小怪/树灵/Boss 本体
  function bodyThreat(o) {
    const p = o.player;
    if (p.x === null) return null;
    let best = Infinity, bx = 0, by = 0;
    const hit = (x, y, r) => {
      const dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy) - r - 16;
      if (d < best) { best = d; bx = dx; by = dy; }
    };
    for (const e of o.enemies) hit(e.x, e.y, e.r);
    for (const s of o.spirits) hit(s.x, s.y, s.r || 12);
    if (o.boss && o.boss.x !== null) hit(o.boss.x, o.boss.y, o.boss.r || 30);
    if (p.hp >= p.maxHp * 0.4) for (const h of o.healPacks) hit(h.x, h.y, 22);   // 四成血以上不踩包
    return best < 18 ? { x: bx, y: by } : null;   // 提前 18px 避让，别贴脸才躲
  }

  // 按住闪避方向 3 步：每步重新选边会导致左右往复摇摆
  let dodgeA = 0, dodgeLeft = 0;
  function heuristicMove(o) {
    const p = o.player;
    if (!p || p.x === null) return lastMove;          // 黑暗中走预计算路径
    const sh = nearestShot(o);                        // 含树精等所有敌方子弹
    if (sh && sh.d < 130) {
      if (dodgeLeft > 0 && safeMove(o, dodgeA)) { dodgeLeft--; return dodgeA; }
      const a1 = dirAction(-sh.y, sh.x), a2 = dirAction(sh.y, -sh.x);
      const ok1 = safeMove(o, a1), ok2 = safeMove(o, a2);
      let a = 0;
      if (ok1 && ok2) {
        // 两侧都可走时选更远离目标的一侧，避免随机换边
        const t = targetOf(o);
        if (t) {
          const m1 = MOVES[a1], m2 = MOVES[a2], dx = t.tgt.x - p.x, dy = t.tgt.y - p.y;
          a = (m1[0] * dx + m1[1] * dy) < (m2[0] * dx + m2[1] * dy) ? a1 : a2;
        } else a = a1;
      } else if (ok1) a = a1;
      else if (ok2) a = a2;
      if (a) { dodgeA = a; dodgeLeft = 3; return a; }
    }
    const th = bodyThreat(o);
    if (th) {
      const a = dirAction(-th.x, -th.y);
      if (safeMove(o, a)) return a;
    }
    // 场上没敌人（波次间隙）：主动去治疗/补料，避免原地转圈或被边界卡住
    const idle = !o.enemies.length && (!o.boss || o.boss.x === null);
    if (idle) {
      let gx = 0, gy = 0;
      if (p.hp / p.maxHp < 0.4) {
        const h = nearestHeal(o);
        if (h && h.d > 90) { gx = h.x; gy = h.y; }
      }
      if (!gx && !gy && lowMat(o)) {
        const c = nearestCrystal(o);
        if (c && c.d > 40) { gx = c.c.x - p.x; gy = c.c.y - p.y; }
      }
      if (gx || gy) {
        const a = dirAction(gx, gy);
        if (safeMove(o, a)) return a;
      }
    }
    if (safeMove(o, lastMove)) return lastMove;
    for (const k of [1, -1, 2, -2, 4]) {   // 顺墙切向滑，别卡在角落来回
      const a = turnDir(lastMove, k);
      if (a !== lastMove && safeMove(o, a)) return a;
    }
    return 1;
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

  function pick(Q, s, allowed, fb) {
    if (eps > 0 && Math.random() < eps) return allowed[Math.random() * allowed.length | 0];
    const row = rowOf(Q, s);
    if (!row) return fb;
    let best = fb, bv = -Infinity;
    for (const a of allowed) { const v = row[a]; if (v !== undefined && v > bv) { bv = v; best = a; } }
    return bv === -Infinity ? fb : best;
  }

  function maxQ(Q, s, allowed) {
    const row = rowOf(Q, s);
    if (!row) return 0;
    let m = -Infinity;
    for (const a of allowed) { const v = row[a]; if (v !== undefined && v > m) m = v; }
    return m === -Infinity ? 0 : m;
  }

  function update(Q, s, a, target) {
    const row = Q[s] || (Q[s] = []);
    const v = row[a] || 0;
    row[a] = v + alpha * (target - v);
  }

  // n 步回报：奖励更快传到动作上，Boss 战这类长链条收敛更快
  function learnStep(s2, sc2, move2, allowed2) {
    if (bufM.length < NSTEP) return;
    let gm = 0, gc = 0, d = 1;
    for (let i = 0; i < NSTEP; i++) { gm += d * bufM[i].r; gc += d * bufC[i].r; d *= GAMMA; }
    update(Qm, bufM[0].s, bufM[0].a, gm + d * maxQ(Qm, s2, move2));
    update(Qc, bufC[0].s, bufC[0].c, gc + d * maxQ(Qc, sc2, allowed2));
    bufM.shift(); bufC.shift();
  }

  function flushBuf() {
    for (let i = 0; i < bufM.length; i++) {
      let gm = 0, gc = 0, d = 1;
      for (let k = i; k < bufM.length; k++) { gm += d * bufM[k].r; gc += d * bufC[k].r; d *= GAMMA; }
      update(Qm, bufM[i].s, bufM[i].a, gm);
      update(Qc, bufC[i].s, bufC[i].c, gc);
      bufM.shift(); bufC.shift();
    }
    bufM = []; bufC = [];
  }

  // ---------- 函数逼近：MLP Q 网络（特征 → 64×64 → 双头） ----------
  function nnInit() {
    const r = n => { const a = new Float32Array(n), s = Math.sqrt(6 / n); for (let i = 0; i < n; i++) a[i] = (Math.random() * 2 - 1) * s; return a; };
    return { w1: r(NH * NF), b1: new Float32Array(NH),
             w2: r(NH * NH), b2: new Float32Array(NH),
             w3: r(NOU * NH), b3: new Float32Array(NOU) };
  }
  function loadNet(o) {
    const f32 = a => Float32Array.from(a);
    const n = { w1: f32(o.w1), b1: f32(o.b1), w2: f32(o.w2), b2: f32(o.b2), w3: f32(o.w3), b3: f32(o.b3) };
    if (n.w1.length !== NH * NF || n.w3.length !== NOU * NH) return nnInit();   // 结构不符则重建
    return n;
  }
  function saveNet() {
    const q = a => Array.from(a, v => Math.round(v * 1e4) / 1e4);
    return { w1: q(net.w1), b1: q(net.b1), w2: q(net.w2), b2: q(net.b2), w3: q(net.w3), b3: q(net.b3) };
  }

  // 40 维状态特征：血量/材料/威胁/目标/Boss/补给，连续化替代离散键
  function feat(o) {
    const f = new Float32Array(NF);
    if (!o || !o.player || o.player.x === null) return f;
    const p = o.player;
    let i = 0;
    f[i++] = p.hp / p.maxHp;
    f[i++] = p.shield > 0 ? 1 : 0;
    f[i++] = Math.min(1, matTotal(o) / 36);
    f[i++] = Math.min(1, minElemMat(o) / 6);
    for (const k of ELEMS) f[i++] = Math.min(1, (o.materials[k] || 0) / 12);
    const sh = nearestShot(o);
    f[i++] = sh ? Math.min(1, sh.d / 240) : 1;
    if (sh) { f[i++] = sh.x / (sh.d + 1); f[i++] = sh.y / (sh.d + 1); } else i += 2;
    const cr = needMat(o) ? nearestCrystal(o) : null;
    f[i++] = cr ? Math.min(1, cr.d / 600) : 1;
    const hl = hpLow(p) ? nearestHeal(o) : null;
    f[i++] = hl ? Math.min(1, hl.d / 600) : 1;
    f[i++] = hpLow(p) ? 1 : 0;
    const t = targetOf(o);
    f[i++] = t ? 1 : 0;
    if (t) {
      f[i++] = Math.min(1, t.d / 700);
      f[i++] = (t.tgt.x - p.x) / (t.d + 1);
      f[i++] = (t.tgt.y - p.y) / (t.d + 1);
      f[i++] = t.tgt.hp / t.tgt.maxHp;
      f[i++] = Math.min(1, crowdAt(o, t) / 3);
    } else i += 5;
    const b = o.boss && o.boss.x !== null ? o.boss : null;
    f[i++] = b ? 1 : 0;
    if (b) { f[i++] = (BOSS_IDX[b.type] || 0) / 2; f[i++] = (b.phase | 0) / 3; } else i += 2;
    f[i++] = Math.min(1, o.spirits.length / 10);
    f[i++] = Math.min(1, o.enemies.length / 10);
    const th = bodyThreat(o);
    f[i++] = th ? Math.min(1, th.d / 300) : 1;
    f[i++] = Math.min(1, (o.wave || 0) / 30);
    f[i++] = o.healZones.some(z => Math.hypot(z.x - p.x, z.y - p.y) < z.r - 20) ? 1 : 0;
    f[i++] = Math.min(1, lastMove / 10);
    f[i++] = lowMat(o) ? 1 : 0;
    f[i++] = needMat(o) ? 1 : 0;
    while (i < NF) f[i++] = 0;
    return f;
  }
  const hpLow = p => p.hp / p.maxHp < 0.4;

  function nnForward(f) {
    const h1 = new Float32Array(NH), h2 = new Float32Array(NH), out = new Float32Array(NOU);
    for (let j = 0, off = 0; j < NH; j++, off += NF) {
      let s = net.b1[j]; for (let i = 0; i < NF; i++) s += net.w1[off + i] * f[i];
      h1[j] = s > 0 ? s : 0;
    }
    for (let j = 0, off = 0; j < NH; j++, off += NH) {
      let s = net.b2[j]; for (let i = 0; i < NH; i++) s += net.w2[off + i] * h1[i];
      h2[j] = s > 0 ? s : 0;
    }
    for (let j = 0, off = 0; j < NOU; j++, off += NH) {
      let s = net.b3[j]; for (let i = 0; i < NH; i++) s += net.w3[off + i] * h2[i];
      out[j] = s;
    }
    return { h1, h2, out };
  }
  function nnPick(out, off, allowed) {
    let best = allowed[0], bv = -Infinity;
    for (const a of allowed) if (out[off + a] > bv) { bv = out[off + a]; best = a; }
    return best;
  }
  function nnMax(out, off, allowed) {
    let m = -Infinity;
    for (const a of allowed) if (out[off + a] > m) m = out[off + a];
    return m === -Infinity ? 0 : m;
  }
  // 1 步 TD：双头误差合入一次反向，误差裁剪防回报量级炸梯度
  function nnUpdate(t, ym, yc) {
    const d = new Float32Array(NOU);
    const cl = v => v > 10 ? 10 : v < -10 ? -10 : v;
    d[t.a] = cl(t.out[t.a] - ym);
    const ic = NMV + t.c;
    d[ic] = cl(t.out[ic] - yc);
    const dh2 = new Float32Array(NH);
    for (let j = 0; j < NOU; j++) {
      const g = d[j]; if (!g) continue;
      const off = j * NH;
      for (let i = 0; i < NH; i++) dh2[i] += g * net.w3[off + i];
      net.b3[j] -= NN_LR * g;
      for (let i = 0; i < NH; i++) net.w3[off + i] -= NN_LR * g * t.h2[i];
    }
    const dh1 = new Float32Array(NH);
    for (let j = 0; j < NH; j++) {
      const g = t.h2[j] > 0 ? dh2[j] : 0; if (!g) continue;
      const off = j * NH;
      for (let i = 0; i < NH; i++) dh1[i] += g * net.w2[off + i];
      net.b2[j] -= NN_LR * g;
      for (let i = 0; i < NH; i++) net.w2[off + i] -= NN_LR * g * t.h1[i];
    }
    for (let j = 0; j < NH; j++) {
      const g = t.h1[j] > 0 ? dh1[j] : 0; if (!g) continue;
      const off = j * NF;
      net.b1[j] -= NN_LR * g;
      for (let i = 0; i < NF; i++) net.w1[off + i] -= NN_LR * g * t.f[i];
    }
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
    frozen = false;
    Qm = {}; Qc = {}; steps = 0; episodes = 0; eps = 0.6; recent = [];
    bestScore = 0; bestWave = 0; epSteps = 0; curScore = 0;
    try { localStorage.removeItem(Q_KEY); } catch (err) {}
    draw();
  });

  // 倍速按钮：x1 → x2 → x4 → x8 → x1
  const spd = document.createElement('div');
  spd.style.cssText = 'position:fixed;left:8px;top:200px;z-index:70;padding:8px 18px;border-radius:10px;' +
    'background:rgba(0,0,0,.75);border:1px solid #4a4a5a;color:#cfe3ff;font:15px/1.4 "Microsoft YaHei",sans-serif;' +
    'cursor:pointer;user-select:none';
  spd.textContent = '倍速 x1';
  document.body.appendChild(spd);
  spd.addEventListener('click', () => setSpeed(speed >= 8 ? 1 : speed * 2));

  let statesCache = 0;
  function draw() {
    const states = statesCache || (statesCache = Object.keys(Qm).length);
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
      (QMODE ? ' · ε ' + eps.toFixed(2) : '') + '\n' +
      '本局 得分 ' + curScore + ' · 第 ' + curWave + ' 波\n' +
      '最高 得分 ' + bestScore + ' · 第 ' + bestWave + ' 波\n' +
      line100 + ' · 步 ' + steps + '\n' +
      '状态 ' + states + ' · 点击暂停 · 双击清空';
  }

  function persist() {
    if (window.RL_NO_PERSIST || !QMODE) return;
    try {
      localStorage.setItem(Q_KEY, JSON.stringify({ mv: Qm, ca: Qc, steps, episodes }));
    } catch (e) {}
  }
  window.addEventListener('pagehide', persist);

  // ---------- 训练循环：按真实时间推进，倍速只压缩决策间隔 ----------
  const STEP_MS = DECIDE * 1000 / 60;   // 一次决策 = 6 帧 ≈ 100ms
  let speed = 1, acc = 0, lastT = 0, decCount = 0, rafId = 0;

  function setSpeed(v) {
    speed = Math.min(8, Math.max(1, v | 0));
    spd.textContent = '倍速 x' + speed;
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
    const needK = QMODE || TEACH;
    const s = needK ? keyOf(cur) : null, sc = needK ? castKeyOf(cur, s) : null;
    const masked = !cur.player || cur.player.x === null;
    // 盲走只为带视野掩码的关卡预计算，且每 6 次决策刷新（7 角×5 点阻挡探测是 decide 里最贵的扫描）
    if (!masked && typeof window.__rlVision === 'function' &&
        (plan === null || ++planAge >= 6)) { planPath(cur); planAge = 0; }
    const blind = masked && plan && plan.left > 0;      // 黑屏：执行预计算路径
    if (blind) plan.left--;
    let a = 0, sp = null;
    if (blind) {
      a = plan.act;
    } else if (eps >= 0.99) {
      // 随机基线（评估用）：不看规则
      const ms = moveSet(cur);
      a = ms[Math.random() * ms.length | 0];
      if (a > 8) a = macroMove(cur, a);
      const cs = castSet(cur);
      const c = cs[Math.random() * cs.length | 0];
      if (c > 0) sp = SPELLS_ALL[c - 1];
    } else if (NNMODE && !TEACH) {
      const fv = feat(cur);
      const fh = nnForward(fv);
      const rawA = nnPick(fh.out, 0, moveSet(cur));
      const c = nnPick(fh.out, NMV, castSet(cur));
      nnPrev = { f: fv, h1: fh.h1, h2: fh.h2, out: fh.out, a: rawA, c };
      a = rawA > 8 ? macroMove(cur, rawA) : rawA;
      if (c > 0) sp = SPELLS_ALL[c - 1];
    } else if (QMODE) {
      // 旧 Q 表策略（RL_Q=1 才启用，用于对照）
      a = pick(Qm, s, moveSet(cur), ruleMove(cur));
      if (a > 8) a = macroMove(cur, a);
      const allowed = castSet(cur);
      const c = pick(Qc, sc, allowed, ruleCast(cur, allowed));
      if (c > 0) sp = SPELLS_ALL[c - 1];
    } else {
      a = ruleMove(cur);
      sp = chooseCast(cur);
    }
    if (sp) {
      lastCast[sp.id] = cur.frame;
      if (!QMODE) {
        // 普通波节流：boss 波不受影响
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
    if (TEACH) teachBuf.push({ s, sc, a, c: sp ? SPELLS_ALL.indexOf(sp) + 1 : 0, r, done: !!nxt.done,
                               f: NNMODE ? feat(cur) : null });
    if (!frozen && learning && NNMODE && nnPrev) {
      const f2 = nnForward(feat(nxt));
      const ym = nxt.done ? 0 : nxt.reward + GAMMA * nnMax(f2.out, 0, moveSet(nxt));
      const yc = nxt.done ? 0 : nxt.reward + GAMMA * nnMax(f2.out, NMV, castSet(nxt));
      nnUpdate(nnPrev, ym, yc);
      const run = steps - baseSteps;
      eps = Math.max(EPS_FLOOR, eps0 * Math.exp(-run / 120000));
    }
    if (!frozen && learning && QMODE) {
      const c = sp ? SPELLS_ALL.indexOf(sp) + 1 : 0;
      const s2 = keyOf(nxt), sc2 = castKeyOf(nxt, s2);
      const allowed2 = castSet(nxt);
      bufM.push({ s, a, r }); bufC.push({ s: sc, c, r });
      if (nxt.done) flushBuf(); else learnStep(s2, sc2, moveSet(nxt), allowed2);
      const run = steps - baseSteps;   // 本次运行步数，续跑不承受历史衰减
      alpha = Math.max(0.05, 0.15 / (1 + run / 250000));
      eps = Math.max(EPS_FLOOR, eps0 * Math.exp(-run / 120000));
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
    if (decCount % 300 === 0) statesCache = Object.keys(Qm).length;   // 状态数低频刷新，避免大表拖慢训练
  }

  window.__rlAgent = { get Qm() { return Qm; }, get Qc() { return Qc; }, get steps() { return steps; },
                       get nn() { return net ? saveNet() : null; },
                       // 行为克隆一步：把教师动作的双头输出推向 1（监督，不走 TD）
                       bc(f, a, c) {
                         const fv = Float32Array.from(f);
                         const fh = nnForward(fv);
                         nnUpdate({ f: fv, h1: fh.h1, h2: fh.h2, out: fh.out, a, c }, 1, 1);
                       },
                       get teach() { return teachBuf; },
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
                       setEps(v) { eps = Math.max(0, Math.min(1, +v || 0)); },
                       setLearn(on) { learning = !!on; if (!on) { bufM = []; bufC = []; } },
                       clearResults() { results = []; },
                       abortEp() { epSteps = 0; epReward = 0; sp20 = null; w20 = null; resetRuleState(); } };
  draw();
  cur = B.observe();
  startLoop();
})();
