﻿/* PPO 环境 worker：把真实游戏逻辑拉到 Node，提供 reset / rollout
 * 观测固定 96 维；动作 = 移动 11 + 施法 (1 + 法术数)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parentPort } = require('worker_threads');
const netMod = require('./net.js');

const RL = __dirname;

// ---------- 最小 DOM / Canvas 桩 ----------
const noop = () => {};
const anyFn = new Proxy(function () {}, { get: () => anyFn, set: () => true, apply: () => anyFn });
const ctx2d = new Proxy({}, {
  get(t, k) { if (!(k in t)) t[k] = anyFn; return t[k]; },
  set(t, k, v) { t[k] = v; return true; },
});
const mkEl = () => ({
  style: { setProperty: noop }, dataset: {}, innerHTML: '', textContent: '', width: 1200, height: 800,
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  addEventListener: noop, removeEventListener: noop,
  appendChild: noop, removeChild: noop, before: noop, after: noop,
  closest: () => mkEl(), querySelector: () => mkEl(), querySelectorAll: () => [],
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
  getContext: () => ctx2d,
});
const cache = {}, store = {};
globalThis.window = globalThis;
globalThis.innerWidth = 1200;
globalThis.innerHeight = 800;
globalThis.addEventListener = noop;
globalThis.removeEventListener = noop;
globalThis.matchMedia = () => ({ matches: false, addEventListener: noop });
try { globalThis.navigator = { maxTouchPoints: 0, userAgent: 'node' }; } catch (e) {}
try { globalThis.location = { search: '', href: 'file:///env' }; } catch (e) {}
globalThis.RL_NO_PERSIST = true;
globalThis.localStorage = {
  getItem: k => store[k] === undefined ? null : store[k],
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
};
const queue = [];
let clock = 0;
globalThis.requestAnimationFrame = fn => { queue.push({ fn, ts: clock += 16.7 }); return queue.length; };
globalThis.cancelAnimationFrame = noop;
globalThis.setTimeout = fn => { queue.push({ fn }); return queue.length; };
globalThis.clearTimeout = noop;
globalThis.document = {
  getElementById: id => cache[id] || (cache[id] = mkEl()),
  querySelector: () => mkEl(), querySelectorAll: () => [],
  createElement: () => mkEl(), addEventListener: noop,
  body: mkEl(), head: mkEl(),
};

// ---------- 装配游戏 + 桥 ----------
const SRC = process.env.RL_SRC || 'test_thunder.html';
// 教师可换快照（runs/v_xxx.js），与 train_q.js 同口径
const AGENT_SRC = process.env.RL_AGENT_SRC
  ? path.join(RL, process.env.RL_AGENT_SRC) : path.join(RL, '..', 'rl_agent.js');
const html = fs.readFileSync(path.join(RL, '..', '..', SRC), 'utf8');
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const game = blocks.find(b => b.includes('const G = {'));
if (!game) throw new Error('无法从 ' + SRC + ' 提取游戏脚本');
new Function([
  blocks[0] === game ? '' : blocks[0],
  game,
  blocks.find(b => b.includes('雷雨模式覆盖层')) || '',
  fs.readFileSync(path.join(RL, '..', 'rl_bridge.js'), 'utf8'),
  // Q/NN/教师模式需要 TD 训练内核，纯规则模式不加载
  (process.env.RL_Q === '1' || process.env.RL_NN === '1' || process.env.RL_TEACH === '1')
    ? fs.readFileSync(path.join(RL, 'rl_td.js'), 'utf8') : '',
  fs.readFileSync(AGENT_SRC, 'utf8'),   // 规则层教师（RL_AGENT_SRC 可换快照）
  // 法术全集在脚本作用域内，必须在这里导出
  `globalThis.__envApi = (() => {
     const a = [];
     for (const s of SPELLS) a.push(s);
     for (const k in ENHANCE_MAP) a.push(ENHANCE_MAP[k]);
     for (const k in Epic_MAP) a.push(Epic_MAP[k]);
     return { spells: a };
   })();`,
].join('\n'))();

const B = globalThis.GameBridge;
B.renderEnabled = false;
B.setManual(true);

// ---------- 动作空间 ----------
const MOVES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const SPELLS_ALL = globalThis.__envApi.spells;
const N_MOVE = 11, N_CAST = 1 + SPELLS_ALL.length;
const DECIDE = 6;
const OFF_TYPES = new Set(['projectile', 'instant', 'zigzag', 'line', 'fan', 'chain',
                           'freeze', 'meteor', 'quake', 'thunder7', 'blizzard', 'vortex']);
const ELEMS = ['fire', 'water', 'ice', 'thunder', 'earth'];
const OBS_DIM = 96;

// ---------- 96 维观测 ----------
function obsVec(o) {
  const x = new Float64Array(OBS_DIM);
  const p = o.player || {}, W = o.arena.w || 1200, H = o.arena.h || 800;
  let k = 0;
  const put = (v, s = 1) => { x[k++] = Math.max(-3, Math.min(3, (v || 0) / s)); };
  put(p.x, W); put(p.y, H); put(p.vx, 300); put(p.vy, 300);
  put(p.hp / (p.maxHp || 1));
  put(p.shield / (p.maxHp || 1));
  put(p.frozen ? 1 : 0); put(p.rooted ? 1 : 0);
  let mt = 0;
  for (const e of ELEMS) { const v = o.materials[e] || 0; mt += v; put(v, 16); }
  put(mt, 32);
  for (const e of ELEMS) put(o.selectedMat === e ? 1 : 0);
  const cds = o.cooldowns || {};
  for (const g of ['LINE', 'CIRCLE', 'CHEVRON', 'ZIGZAG']) {
    let v = 0, c = 0;
    for (const id in cds) if (id.endsWith(g)) { v += cds[id]; c++; }
    put(c ? v / c : 0, 60);
  }
  put(o.enemies.length, 8);
  const dst = o.enemies
    .map(e => ({ e, d: Math.hypot(e.x - (p.x || 0), e.y - (p.y || 0)) }))
    .sort((a, b) => a.d - b.d).slice(0, 4);
  for (let i = 0; i < 4; i++) {
    const e = dst[i] ? dst[i].e : null;
    if (!e) { for (let j = 0; j < 7; j++) x[k++] = 0; continue; }
    put(e.x - (p.x || 0), 600); put(e.y - (p.y || 0), 600);
    put(e.hp / (e.maxHp || 1)); put(e.r, 40); put(e.vx, 300); put(e.vy, 300);
    put(e.elite ? 1 : 0);
  }
  const shots = o.projectiles.filter(pr => !pr.ally)
    .map(pr => ({ pr, d: Math.hypot(pr.x - (p.x || 0), pr.y - (p.y || 0)) }))
    .sort((a, b) => a.d - b.d).slice(0, 4);
  put(shots.length, 8);
  for (let i = 0; i < 4; i++) {
    const s = shots[i] ? shots[i].pr : null;
    if (!s) { for (let j = 0; j < 5; j++) x[k++] = 0; continue; }
    put(s.x - (p.x || 0), 400); put(s.y - (p.y || 0), 400);
    put(s.vx, 400); put(s.vy, 400);
    put(Math.hypot(s.x - (p.x || 0), s.y - (p.y || 0)) < 130 ? 1 : 0);
  }
  const b = o.boss;
  const BT = ['fairy', 'golem', 'evilSpirit'];
  for (const t of BT) put(b && b.type === t ? 1 : 0);
  if (b && b.x !== null) {
    put(b.x - (p.x || 0), 600); put(b.y - (p.y || 0), 600);
    put(b.hp / (b.maxHp || 1)); put(b.phase, 3);
    put(Math.hypot(b.x - (p.x || 0), b.y - (p.y || 0)), 800);
  } else for (let j = 0; j < 5; j++) x[k++] = 0;

  const low = ELEMS.slice().sort((a, c2) => (o.materials[a] || 0) - (o.materials[c2] || 0))[0];
  let cr = null, cd = Infinity;
  for (const c2 of o.crystals) {
    const d = Math.hypot(c2.x - (p.x || 0), c2.y - (p.y || 0));
    if (d < cd) { cd = d; cr = c2; }
  }
  if (cr) { put(cr.x - (p.x || 0), 600); put(cr.y - (p.y || 0), 600); put(cd, 800); put(cr.elem === low ? 1 : 0); }
  else for (let j = 0; j < 4; j++) x[k++] = 0;

  let hp2 = null, hd = Infinity;
  const allHeal = [...o.healPacks, ...o.healZones];
  for (const h of allHeal) {
    const d = Math.hypot(h.x - (p.x || 0), h.y - (p.y || 0));
    if (d < hd) { hd = d; hp2 = h; }
  }
  if (hp2) { put(hp2.x - (p.x || 0), 600); put(hp2.y - (p.y || 0), 600); } else { x[k++] = 0; x[k++] = 0; }
  let z = null, zd = Infinity;
  for (const h of o.healZones) {
    const d = Math.hypot(h.x - (p.x || 0), h.y - (p.y || 0)) - h.r;
    if (d < zd) { zd = d; z = h; }
  }
  if (z) { put(z.x - (p.x || 0), 600); put(z.y - (p.y || 0), 600); put(zd < 0 ? 1 : 0); }
  else { x[k++] = 0; x[k++] = 0; x[k++] = 0; }

  put(o.wave, 10); put(o.boss ? 1 : 0); put(o.waveCD, 300); put(o.evac ? 1 : 0);
  put(o.spirits.length, 4);
  let sp = null, sd = Infinity;
  for (const s of o.spirits) {
    const d = Math.hypot(s.x - (p.x || 0), s.y - (p.y || 0));
    if (d < sd) { sd = d; sp = s; }
  }
  put(sp ? (sp.x - (p.x || 0)) : 0, 600);
  put(sp ? (sp.y - (p.y || 0)) : 0, 600);
  return x;
}

function castMask(o) {
  const m = new Uint8Array(N_CAST);
  m[0] = 1;
  if (!o || !o.player) return m;
  const p = o.player;
  for (let i = 0; i < SPELLS_ALL.length; i++) {
    const sp = SPELLS_ALL[i];
    if ((o.materials[sp.elem] || 0) < sp.cost) continue;
    if (sp.gesture === 'CHEVRON' || sp.gesture === 'ZIGZAG') {
      if (o.unlocked.indexOf(sp.id) < 0) continue;
      if ((o.cooldowns[sp.id] || 0) > 0) continue;
    }
    if (sp.type === 'healzone' && p.hp >= p.maxHp - 2) continue;
    m[i + 1] = 1;
  }
  return m;
}

// ---------- 教师先验（只做早期引导，λ 退火到 0） ----------
const DIRS = [1, 5, 3, 7, 2, 8, 4, 6];   // 角度 0,45,… 对应的 MOVES 索引
function dirIndex(dx, dy) {
  const a = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
  return DIRS[Math.round(a / (Math.PI / 4)) % 8];
}
function nearest(o, list, px, py) {
  let best = null, bd = Infinity;
  for (const it of list) {
    const d = Math.hypot(it.x - px, it.y - py);
    if (d < bd) { bd = d; best = it; }
  }
  return best ? { it: best, d: bd } : null;
}

function teacherAct(o) {
  // 优先用完整规则层（rl_agent.js 的 ruleMove/chooseCast），退化时才用内置简版
  const A = globalThis.__rlAgent;
  if (A && A.ruleAct) {
    try {
      const r = A.ruleAct(o);
      if (r && r.am >= 0 && r.am <= 8) return { am: r.am, ac: Math.max(0, r.ac | 0) };
    } catch (e) {}
  }
  const p = o.player;
  if (!p || p.x === null) return { am: 0, ac: 0 };
  let am = 0;
  // 闪避最近敌弹
  let bd = Infinity, bs = null;
  for (const pr of o.projectiles) {
    if (pr.ally) continue;
    const d = Math.hypot(pr.x - p.x, pr.y - p.y);
    if (d < bd) { bd = d; bs = pr; }
  }
  const matOf = e => o.materials[e] || 0;
  const ELEMS2 = ['fire', 'water', 'ice', 'thunder', 'earth', 'wood'];
  const low = ELEMS2.slice().sort((a, b) => matOf(a) - matOf(b))[0];

  if (p.hp / p.maxHp < 0.4) {
    const h = nearest(o, [...o.healZones, ...o.healPacks], p.x, p.y);
    if (h) am = dirIndex(h.it.x - p.x, h.it.y - p.y);
  } else if (matOf(low) <= 2) {
    const c = nearest(o, o.crystals, p.x, p.y);
    if (c) am = dirIndex(c.it.x - p.x, c.it.y - p.y);
  } else if (bs && bd < 120) {
    am = dirIndex(-(bs.vy), bs.vx);   // 垂直弹道
  } else {
    const t = nearest(o, o.enemies, p.x, p.y);
    if (t) {
      if (t.d < 170) am = dirIndex(p.x - t.it.x, p.y - t.it.y);
      else if (t.d > 280) am = dirIndex(t.it.x - p.x, t.it.y - p.y);
    }
  }
  // 施法：射程内性价比最高的进攻法术
  let ac = 0, bestScore = 0;
  if (o.enemies.length) {
    const t = nearest(o, o.enemies, p.x, p.y);
    for (let i = 0; i < SPELLS_ALL.length; i++) {
      const sp = SPELLS_ALL[i];
      if (!OFF_TYPES.has(sp.type)) continue;
      if (matOf(sp.elem) < sp.cost) continue;
      if (sp.gesture === 'CHEVRON' || sp.gesture === 'ZIGZAG') {
        if (o.unlocked.indexOf(sp.id) < 0 || (o.cooldowns[sp.id] || 0) > 0) continue;
      }
      const reach = sp.range || sp.radius || sp.len || 300;
      if (t.d - (t.it.r || 0) > reach) continue;
      const sc = (sp.dmg || 1) / sp.cost;
      if (sc > bestScore) { bestScore = sc; ac = i + 1; }
    }
  }
  return { am, ac };
}

function resolveMove(o, a) {
  const p = o.player;
  if (a <= 8) return MOVES[a];
  if (!p || p.x === null) return MOVES[0];
  let tx = 0, ty = 0;
  if (a === 9) {
    let c = null, d = Infinity;
    for (const k of o.crystals) { const dd = Math.hypot(k.x - p.x, k.y - p.y); if (dd < d) { d = dd; c = k; } }
    if (c) { tx = c.x - p.x; ty = c.y - p.y; }
  } else {
    let best = null, d = Infinity;
    for (const h of [...o.healPacks, ...o.healZones]) {
      const dd = Math.hypot(h.x - p.x, h.y - p.y);
      if (dd < d) { d = dd; best = h; }
    }
    if (best) { tx = best.x - p.x; ty = best.y - p.y; }
  }
  if (!tx && !ty) return MOVES[0];
  const len = Math.hypot(tx, ty);
  return [tx / len, ty / len];
}

let lastObs = null;
let epReward = 0, epSteps = 0, epScore = 0, epWave = 0, episodes = 0;

function reset() {
  const o = B.reset();
  lastObs = o; epReward = 0; epSteps = 0; epScore = o.score; epWave = o.wave;
  return o;
}

function rollout(n, net, rng) {
  const obs = new Float64Array(n * OBS_DIM);
  const actM = new Int32Array(n), actC = new Int32Array(n);
  const logpM = new Float64Array(n), logpC = new Float64Array(n), val = new Float64Array(n);
  const rew = new Float64Array(n), done = new Uint8Array(n);
  const tM = new Int32Array(n), tC = new Int32Array(n);
  const mcs = new Uint8Array(n * N_CAST);   // 采样时的施法掩码，更新时必须复用
  let o = lastObs || reset();
  for (let i = 0; i < n; i++) {
    if (o.done) {
      episodes++;
      o = reset();
    }
    const x = obsVec(o);
    obs.set(x, i * OBS_DIM);
    const mc = castMask(o);
    mcs.set(mc, i * N_CAST);
    const s = netMod.sample(net, x, null, mc, rng);
    const ta = teacherAct(o);   // 与策略同一状态
    const move = resolveMove(o, s.am);
    const act = { move };
    if (s.ac > 0) {
      const sp = SPELLS_ALL[s.ac - 1];
      act.mat = sp.elem;
      act.cast = sp.gesture;
    }
    B.act(act);
    o = B.step(DECIDE);
    const r = o.reward || 0;
    rew[i] = r; epReward += r; epSteps++;
    actM[i] = s.am; actC[i] = s.ac;
    logpM[i] = s.logpM; logpC[i] = s.logpC; val[i] = s.v;
    tM[i] = ta.am; tC[i] = ta.ac;
    if (o.done) {
      done[i] = 1;
      epScore = Math.max(epScore, o.score);
      epWave = Math.max(epWave, o.wave);
    }
  }
  lastObs = o;
  return { obs, actM, actC, logpM, logpC, val, rew, done, tM, tC, mcs };
}

// 贪心评估：每局从 reset 开始，跑到结束或步数上限
function evalRun(nGames, net, cap, rng) {
  const runs = [];
  for (let g = 0; g < nGames; g++) {
    let o = reset(), steps = 0;
    while (!o.done && steps < cap) {
      const x = obsVec(o), mc = castMask(o);
      const s = netMod.argmax(net, x, mc);
      const move = resolveMove(o, s.am);
      const act = { move };
      if (s.ac > 0) { const sp = SPELLS_ALL[s.ac - 1]; act.mat = sp.elem; act.cast = sp.gesture; }
      B.act(act);
      o = B.step(DECIDE);
      steps++;
    }
    runs.push({ score: o.score, wave: o.wave, cleared: Math.max(0, o.wave - 1), steps });
  }
  lastObs = null;
  return runs;
}

module.exports = { OBS_DIM, N_MOVE, N_CAST, DECIDE, SPELLS_ALL, MOVES, obsVec, castMask, reset, rollout, evalRun, teacherAct, resolveMove, B };

// 作为 worker 运行时：接收主线程指令
if (parentPort) {
  let net = null, rng = Math.random;
  const seed = (s) => { let a = s >>> 0; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; };
  reset();
  parentPort.on('message', msg => {
    if (msg.cmd === 'init') {
      rng = seed(msg.seed || 1);
      net = netMod.makeNet(OBS_DIM, msg.h || 128, N_MOVE, N_CAST, rng);
      parentPort.postMessage({ type: 'ready', nCast: N_CAST, nMove: N_MOVE, obsDim: OBS_DIM });
    } else if (msg.cmd === 'rollout') {
      netMod.unpack(net, new Float64Array(msg.w));
      const out = rollout(msg.n, net, rng);
      parentPort.postMessage({ type: 'batch', ...out, episodes, epReward });
      epReward = 0;
    } else if (msg.cmd === 'eval') {
      netMod.unpack(net, new Float64Array(msg.w));
      parentPort.postMessage({ runs: evalRun(msg.n || 10, net, msg.cap || 40000, rng) });
    }
  });
}
