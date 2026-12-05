// 快速统计：跑到第 20 波结束时的木灵数量（默认 50 局），用于定 RL_SMOB 阈值
// 用法：RL_AGENT_SRC=runs/v_1118f.js node AGENT/RL/sp20.js [局数]
const fs = require('fs');
const path = require('path');
const root = __dirname;
const N = parseInt(process.argv[2], 10) || 50;

const SEED = +(process.env.RL_SEED || 0);
if (SEED) {
  let s = SEED | 0;
  Math.random = () => {
    s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const noop = () => {};
const anyFn = new Proxy(function () {}, { get: () => anyFn, set: () => true, apply: () => anyFn });
const ctx2d = new Proxy({}, { get(t, k) { if (!(k in t)) t[k] = anyFn; return t[k]; }, set(t, k, v) { t[k] = v; return true; } });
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
globalThis.navigator = { maxTouchPoints: 0, userAgent: 'node' };
globalThis.location = { search: '', href: 'file:///sp20' };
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
  createElement: () => mkEl(), addEventListener: noop, body: mkEl(), head: mkEl(),
};

const SRC = process.env.RL_SRC || 'test_thunder.html';
const AGENT_SRC = process.env.RL_AGENT_SRC || 'rl_agent.js';
if (process.env.RL_SP2) globalThis.RL_SP2 = +process.env.RL_SP2;
if (process.env.RL_WWOOD) globalThis.RL_WWOOD = +process.env.RL_WWOOD;
if (process.env.RL_WCHEV) globalThis.RL_WCHEV = +process.env.RL_WCHEV;
const html = fs.readFileSync(path.join(root, '..', '..', SRC), 'utf8');
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const game = blocks.find(b => b.includes('const G = {'));
const overlay = blocks.find(b => b.includes('雷雨模式覆盖层'));
const code = [
  blocks[0] === game ? '' : blocks[0], game, overlay || '',
  fs.readFileSync(path.join(root, '..', 'rl_bridge.js'), 'utf8'),
  fs.readFileSync(path.join(root, '..', AGENT_SRC), 'utf8'),
  // 第22波开局即结算：留出 agent 观察第21波（记录 sp20）的时间，避免整局跑满 99 波
  'const __sp20Watch = () => { if (G.state === "PLAYING" && G.wave > 22) gameOver(); requestAnimationFrame(__sp20Watch); }; requestAnimationFrame(__sp20Watch);',
].join('\n');
new Function(code)();

const A = globalThis.__rlAgent, B = globalThis.GameBridge;
A.setSpeed(8);
globalThis.GameBridge.renderEnabled = false;
let qHead = 0;
function drive(limit) {
  const stop = A.steps + limit;
  let g = 0;
  while (A.steps < stop && qHead < queue.length && g++ < 3e7) {
    const job = queue[qHead++];
    if (job.ts === undefined) job.fn(); else job.fn(job.ts);
  }
  if (qHead > 8192) { queue.splice(0, qHead); qHead = 0; }
}

const vals = [];
let guard = 0, seen = 0, eps = 0, spent = 0, stalled = 0;
const BUDGET = +(process.env.RL_BUDGET || 0);   // 决策步预算（0=不限）
const STALL = +(process.env.RL_STALL || 20000); // 单局挂死阈值：不含新局的步数（与 train_q 同策略）
let lastLen = 0, lastSteps = 0;
while (vals.length < N && guard++ < 100000) {
  const before = A.steps;
  drive(1500);
  spent += A.steps - before;
  if (A.steps === before) break;
  if (BUDGET && spent > BUDGET) { console.log('[预算到] 已用 ' + spent + ' 步，提前结束'); break; }
  while (seen < A.results.length) {
    const r = A.results[seen++]; eps++;
    if (r.sp20 >= 0) { vals.push(r.sp20); process.stdout.write('[' + vals.length + '] wave' + r.wave + ' sp' + r.sp20 + ' wood' + r.w20 + ' steps' + r.steps + '\n'); }
  }
  if (A.results.length > lastLen) { lastLen = A.results.length; lastSteps = A.steps; }
  else if (A.steps - lastSteps > STALL) { A.abortEp(); B.reset(); lastSteps = A.steps; stalled++; }
}
const all = A.results;
const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length) : 0;
const sd = a => a.length < 2 ? 0 : Math.sqrt(a.reduce((x, y) => x + (y - avg(a)) ** 2, 0) / (a.length - 1));
const q = p => { const a = [...vals].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : '-'; };
const pos = vals.filter(v => v > 0);
console.log('有效样本 ' + vals.length + ' / 总 ' + eps + ' 局（20波前死 ' + (eps - vals.length) + ' · 挂死重开 ' + stalled + '）');
console.log('木灵数 均值 ' + avg(vals).toFixed(2) + ' ±' + sd(vals).toFixed(2) +
  ' · 中位 ' + q(0.5) + ' · p75 ' + q(0.75) + ' · p90 ' + q(0.9) +
  ' · 最小 ' + Math.min(...vals) + ' · 最大 ' + Math.max(...vals));
console.log('有灵局 ' + pos.length + ' 均值 ' + avg(pos).toFixed(1) + ' ±' + sd(pos).toFixed(1));
console.log('分布 ' + JSON.stringify(vals.reduce((h, v) => (h[v] = (h[v] || 0) + 1, h), {})));
const ws = all.filter(r => r.w20 >= 0).map(r => r.w20);
console.log('第20波木料 均值 ' + avg(ws).toFixed(2) + ' ±' + sd(ws).toFixed(2) +
  ' · 中位 ' + ([...ws].sort((a, b) => a - b)[ws.length >> 1] ?? '-') +
  ' · 为0的局 ' + ws.filter(v => v === 0).length + '/' + ws.length +
  ' · 分布 ' + JSON.stringify(ws.reduce((h, v) => (h[v] = (h[v] || 0) + 1, h), {})));

// Boss 战诊断：按死时波次看 Boss 剩血百分比（-1 = 死时场上无 Boss）
const bh = {};
for (const r of all) {
  if (r.cleared >= 20) continue;
  const k = r.cleared + 1;
  (bh[k] = bh[k] || []).push(r.bhp);
}
console.log('--- 20波前死的 Boss 剩血 ---');
for (const k of Object.keys(bh).map(Number).sort((a, b) => a - b)) {
  const a = bh[k].filter(v => v >= 0), z = bh[k].length - a.length;
  if (!a.length) { console.log('wave ' + k + ': n=' + bh[k].length + ' 全无Boss在场'); continue; }
  const bins = {'<10%': 0, '10-30%': 0, '30-60%': 0, '>60%': 0};
  for (const v of a) { if (v < 0.1) bins['<10%']++; else if (v < 0.3) bins['10-30%']++; else if (v < 0.6) bins['30-60%']++; else bins['>60%']++; }
  console.log('wave ' + k + ': n=' + bh[k].length + ' (有Boss ' + a.length + ', 无 ' + z + ') 剩血均 ' +
    (avg(a) * 100).toFixed(0) + '% · ' + JSON.stringify(bins));
}
