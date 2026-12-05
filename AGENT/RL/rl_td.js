/* TD 训练内核：Q 表（?rl_q=1）+ 函数逼近双头（?rl_nn=1）+ 教师轨迹
 * 由 rl_bridge.js / train_q.js 在 RL_Q / RL_NN / RL_TEACH 时先于 rl_agent.js 加载
 * 规则层用 RL_TD.init(deps) 注入观测/移动原语，本文件不反向依赖 agent 内部变量
 */
(() => {
  if (window.RL_TD) return;

  const NSTEP = 3, Q_KEY = 'rl_td_q_v2';
  const NF = 40, NH = 64;
  const NN_LR = +(window.RL_NN_LR || 0.002);
  const ELEMS = ['fire', 'water', 'earth', 'wood', 'thunder', 'ice'];
  const OFF_TYPES = new Set(['projectile', 'instant', 'zigzag', 'line', 'fan', 'chain',
                             'freeze', 'meteor', 'quake', 'thunder7', 'blizzard', 'vortex']);

  // 依赖注入项，init 时赋值
  let MOVES, DIRS, MOVE_ALL, SPELLS_ALL, GAMMA, CAST_R;
  let safeMove, targetOf, nearestShot, nearestCrystal, nearestHeal;
  let needMat, lowMat, minElemMat, matTotal, crowdAt, dirAction, getLastMove;
  const BOSS_IDX = { fairy: 0, golem: 1, evilSpirit: 2 };

  let NMV = 0, NCA = 0, NOU = 0;
  let Qm = {}, Qc = {}, net = null, nnPrev = null;   // nnPrev：本步前向缓存，供 1 步 TD 反向
  let alpha = 0.15, eps = 0.6, baseSteps = 0, eps0 = 0.6, EPS_FLOOR = 0.03;
  let frozen = false, loaded = false;
  let bufM = [], bufC = [], teachBuf = [];

  const dir4 = (dx, dy) => Math.round(((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 2)) % 4;
  const distB = d => d < 100 ? 0 : d < 240 ? 1 : d < 420 ? 2 : 3;
  const nearC = d => d < 120 ? 0 : d < 320 ? 1 : 2;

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

  // 查表回退：旧表 3 档，新表 2 档（>34% 兼容旧表 >67%）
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
  function castSet(o) {
    const out = [0];
    if (!o || !o.player || !o.unlocked) return out;
    const t = targetOf(o);
    const td = t ? t.d - (t.tgt.r || 0) : Infinity;
    const full = o.player.hp >= o.player.maxHp * 0.4;
    const imm = (o.boss && o.boss.x !== null) ? (o.boss.immune || []) : [];
    for (let i = 0; i < SPELLS_ALL.length; i++) {
      const sp = SPELLS_ALL[i];
      if (sp.type === 'healzone' && full) continue;             // 血多不治疗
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
  const reachOf = sp => sp.range || sp.radius || sp.len || sp.size || CAST_R;

  // 按 45° 档旋转一个移动动作（用于贴墙顺滑）
  function turnDir(a, k) {
    const m = MOVES[a] || [1, 0];
    const idx = Math.round(((Math.atan2(m[1], m[0]) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 4)) % 8;
    return DIRS[(idx + k + 8) % 8];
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
    if (p.hp >= p.maxHp * 0.4) for (const h of o.healPacks) hit(h.x, h.y, 40);
    return best < 18 ? { x: bx, y: by } : null;   // 提前 18px 避让，别贴脸才躲
  }

  // 按住闪避方向 3 步：每步重新选边会导致左右往复摇摆
  let dodgeA = 0, dodgeLeft = 0;
  function heuristicMove(o) {
    const p = o.player;
    if (!p || p.x === null) return getLastMove();     // 黑暗中走预计算路径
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
    if (safeMove(o, getLastMove())) return getLastMove();
    for (const k of [1, -1, 2, -2, 4]) {   // 顺墙切向滑，别卡在角落来回
      const a = turnDir(getLastMove(), k);
      if (a !== getLastMove() && safeMove(o, a)) return a;
    }
    return 1;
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

  const hpLow = p => p.hp / p.maxHp < 0.4;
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
    f[i++] = Math.min(1, getLastMove() / 10);
    f[i++] = lowMat(o) ? 1 : 0;
    f[i++] = needMat(o) ? 1 : 0;
    while (i < NF) f[i++] = 0;
    return f;
  }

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

  // ---------- 策略动作 ----------
  // 随机基线（评估用）：不看规则
  function randomAct(o) {
    const ms = moveSet(o);
    let a = ms[Math.random() * ms.length | 0];
    if (a > 8) a = macroMove(o, a);
    const cs = castSet(o);
    const c = cs[Math.random() * cs.length | 0];
    return { a, sp: c > 0 ? SPELLS_ALL[c - 1] : null };
  }
  function actNN(o) {
    const fv = feat(o);
    const fh = nnForward(fv);
    const rawA = nnPick(fh.out, 0, moveSet(o));
    const c = nnPick(fh.out, NMV, castSet(o));
    nnPrev = { f: fv, h1: fh.h1, h2: fh.h2, out: fh.out, a: rawA, c };
    return { a: rawA > 8 ? macroMove(o, rawA) : rawA, sp: c > 0 ? SPELLS_ALL[c - 1] : null };
  }
  // 旧 Q 表策略（RL_Q=1 才启用，用于对照）
  function actQ(o, s, sc, fbMove, fbCast) {
    let a = pick(Qm, s, moveSet(o), fbMove);
    if (a > 8) a = macroMove(o, a);
    const c = pick(Qc, sc, castSet(o), fbCast);
    return { a, sp: c > 0 ? SPELLS_ALL[c - 1] : null };
  }

  // ---------- 学习 ----------
  function learnNN(nxt, steps) {
    if (!nnPrev) return;
    const f2 = nnForward(feat(nxt));
    const ym = nxt.done ? 0 : nxt.reward + GAMMA * nnMax(f2.out, 0, moveSet(nxt));
    const yc = nxt.done ? 0 : nxt.reward + GAMMA * nnMax(f2.out, NMV, castSet(nxt));
    nnUpdate(nnPrev, ym, yc);
    const run = steps - baseSteps;
    eps = Math.max(EPS_FLOOR, eps0 * Math.exp(-run / 120000));
  }
  function learnQ(s, sc, a, c, r, nxt, steps) {
    const s2 = keyOf(nxt), sc2 = castKeyOf(nxt, s2);
    const allowed2 = castSet(nxt);
    bufM.push({ s, a, r }); bufC.push({ s: sc, c, r });
    if (nxt.done) flushBuf(); else learnStep(s2, sc2, moveSet(nxt), allowed2);
    const run = steps - baseSteps;   // 本次运行步数，续跑不承受历史衰减
    alpha = Math.max(0.05, 0.15 / (1 + run / 250000));
    eps = Math.max(EPS_FLOOR, eps0 * Math.exp(-run / 120000));
  }

  function persist(steps, episodes) {
    try {
      localStorage.setItem(Q_KEY, JSON.stringify({ mv: Qm, ca: Qc, steps, episodes }));
    } catch (e) {}
  }

  function reset() {
    frozen = false;
    Qm = {}; Qc = {}; eps = 0.6;
    try { localStorage.removeItem(Q_KEY); } catch (err) {}
  }

  // 载入策略（Q 表或 NN 权重）并初始化探索/学习率，返回累计步数与回合数
  function init(deps) {
    MOVES = deps.MOVES; DIRS = deps.DIRS; MOVE_ALL = deps.MOVE_ALL; SPELLS_ALL = deps.SPELLS_ALL;
    GAMMA = deps.GAMMA; CAST_R = deps.CAST_R;
    safeMove = deps.safeMove; targetOf = deps.targetOf; nearestShot = deps.nearestShot;
    nearestCrystal = deps.nearestCrystal; nearestHeal = deps.nearestHeal;
    needMat = deps.needMat; lowMat = deps.lowMat; minElemMat = deps.minElemMat;
    matTotal = deps.matTotal; crowdAt = deps.crowdAt; dirAction = deps.dirAction;
    getLastMove = deps.getLastMove;
    NMV = MOVE_ALL.length; NCA = SPELLS_ALL.length + 1; NOU = NMV + NCA;

    const QMODE = !!deps.qmode, NNMODE = !!deps.nnmode, WARM = !!deps.warm;
    let steps = 0, episodes = 0;
    // 策略来源：本地训练结果 rl_policy.js 优先，其次浏览器缓存
    // RL_CONTINUE=1：载入策略后继续训练（热启动），否则只读推理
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
    baseSteps = steps;
    eps0 = loaded ? (WARM ? 0.25 : 0.03) : 0.6;
    eps = frozen ? 0 : eps0;
    EPS_FLOOR = frozen ? 0 : loaded ? 0.02 : 0.03;
    return { steps, episodes };
  }

  window.RL_TD = {
    init,
    state(o) { const s = keyOf(o); return { s, sc: castKeyOf(o, s) }; },
    eps() { return eps; },
    frozen() { return frozen; },
    stateCount() { return Object.keys(Qm).length; },
    get qm() { return Qm; },
    get qc() { return Qc; },
    get nn() { return net ? saveNet() : null; },
    get teachBuf() { return teachBuf; },
    randomAct, actNN, actQ, learnNN, learnQ, feat,
    teach(e) { teachBuf.push(e); },
    // 行为克隆一步：把教师动作的双头输出推向 1（监督，不走 TD）
    bc(f, a, c) {
      const fv = Float32Array.from(f);
      const fh = nnForward(fv);
      nnUpdate({ f: fv, h1: fh.h1, h2: fh.h2, out: fh.out, a, c }, 1, 1);
    },
    persist,
    reset,
    setEps(v) { eps = Math.max(0, Math.min(1, +v || 0)); },
    clearBuf() { bufM = []; bufC = []; },
  };
})();
