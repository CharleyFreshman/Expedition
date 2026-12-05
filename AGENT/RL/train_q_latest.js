﻿﻿﻿﻿﻿﻿﻿﻿// 无头评估/训练：默认跑规则战术层；RL_Q=1 才训练 Q 表
// 用法：node train.js [决策步数]（默认 200000）
const fs = require('fs');
const path = require('path');
const root = __dirname;
const TARGET = process.argv[2] === undefined ? 200000 : (parseInt(process.argv[2], 10) || 0);
const OUT = process.argv[3] || 'rl_policy.js';

// 固定随机流：RL_SEED=1 可复现训练与评估，便于对比新旧策略
const SEED = +(process.env.RL_SEED || 0);
if (SEED) {
  let s = SEED | 0;
  Math.random = () => {
    s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  console.log('随机种子 ' + SEED);
}

// ---------- 最小 DOM / Canvas 桩 ----------
const noop = () => {};
const anyFn = new Proxy(function () {}, {
  get: () => anyFn, set: () => true, apply: () => anyFn,
});
const ctx2d = new Proxy({}, {
  get(t, k) { if (!(k in t)) t[k] = anyFn; return t[k]; },
  set(t, k, v) { t[k] = v; return true; },
});
const mkEl = () => ({
  style: { setProperty: noop }, dataset: {}, innerHTML: '', textContent: '', width: 1200, height: 800,
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  addEventListener: noop, removeEventListener: noop,
  appendChild: noop, removeChild: noop, before: noop, after: noop, append: noop, prepend: noop,
  closest: () => mkEl(), querySelector: () => mkEl(), querySelectorAll: () => [],
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
  getContext: () => ctx2d,
});
const cache = {};
const store = {};
globalThis.window = globalThis;
globalThis.innerWidth = 1200;
globalThis.innerHeight = 800;
globalThis.addEventListener = noop;
globalThis.removeEventListener = noop;
globalThis.matchMedia = () => ({ matches: false, addEventListener: noop });
globalThis.navigator = { maxTouchPoints: 0, userAgent: 'node' };
globalThis.location = { search: '', href: 'file:///train' };
globalThis.RL_NO_PERSIST = true;   // 训练端不做浏览器缓存序列化
globalThis.localStorage = {
  getItem: k => store[k] === undefined ? null : store[k],
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
};
// 驱动队列：rAF 带假时钟（每帧 16.7ms），setTimeout 立即执行
const queue = [];
let clock = 0;
globalThis.requestAnimationFrame = fn => { queue.push({ fn, ts: clock += 16.7 }); return queue.length; };
globalThis.cancelAnimationFrame = noop;
globalThis.setTimeout = fn => { queue.push({ fn }); return queue.length; };
globalThis.clearTimeout = noop;
globalThis.document = {
  getElementById: id => cache[id] || (cache[id] = mkEl()),
  querySelector: () => mkEl(),
  querySelectorAll: () => [],
  createElement: () => mkEl(),
  addEventListener: noop,
  body: mkEl(), head: mkEl(),
};

// ---------- 装配游戏 + 桥 + agent ----------
const SRC = process.env.RL_SRC || (fs.existsSync(path.join(root, '..', '..', 'test_thunder.html')) ? 'test_thunder.html' : 'index_v1.2.html');
const AGENT_SRC = process.env.RL_AGENT_SRC || 'rl_agent.js';   // A/B 对照：读 runs/ 下的变体，不动正式文件
const html = fs.readFileSync(path.join(root, '..', '..', SRC), 'utf8');
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const game = blocks.find(b => b.includes('const G = {'));
const overlay = blocks.find(b => b.includes('雷雨模式覆盖层'));
if (!game) throw new Error('无法从 ' + SRC + ' 提取游戏脚本');

const code = [
  blocks[0] === game ? '' : blocks[0],   // 索引页首块就是游戏本体，避免重复声明
  game,
  overlay || '',
  fs.readFileSync(path.join(root, '..', 'rl_bridge.js'), 'utf8'),
  fs.readFileSync(path.join(root, '..', AGENT_SRC), 'utf8'),
].join('\n');
// 决策数为 0：只评估已有策略；RL_WARM=1：热启动继续训练
// RL_IN 指定读入的策略文件（默认与输出同一个），续跑时可以用新文件名保留旧策略
const evalOnly = TARGET === 0;
const warm = process.env.RL_WARM === '1';
globalThis.RL_Q = process.env.RL_Q === '1';   // 只有显式开启才走 Q 表，否则用规则战术层
if (process.env.RL_SP2) globalThis.RL_SP2 = +process.env.RL_SP2;   // 木灵两档阈值（默认 5）
if (process.env.RL_SMOBH) globalThis.RL_SMOBH = +process.env.RL_SMOBH;          // 停攻残血线（默认 0.5）
if (process.env.RL_FZ != null) globalThis.RL_FZ = +process.env.RL_FZ;            // 冻结评分：默认激进，1=温和
if (process.env.RL_SMOBN) globalThis.RL_SMOBN = +process.env.RL_SMOBN;          // 停攻贴身灵数（默认 1）
if (process.env.RL_SMOB) globalThis.RL_SMOB = +process.env.RL_SMOB;             // 停攻所需木灵数（默认 20）
globalThis.RL_NN = process.env.RL_NN === '1';   // 函数逼近：40 维特征 → 小 MLP 双头，替代查表
if (globalThis.RL_NN && globalThis.RL_Q) throw new Error('RL_NN 与 RL_Q 互斥，只留一个');
const TEACH = process.env.RL_TEACH === '1';   // 模仿学习：规则层当教师采轨迹 → MC 回报初始化 Q 表
if (TEACH && globalThis.RL_Q) throw new Error('RL_TEACH 必须用规则层当教师，去掉 RL_Q=1');
if (TEACH) globalThis.RL_TEACH = true;
if (!evalOnly && !globalThis.RL_Q && !globalThis.RL_NN) console.log('规则模式：只运行策略不更新 Q 表；训练请加 RL_Q=1 或 RL_NN=1');
const IN = process.env.RL_IN || OUT;
const inPath = path.isAbsolute(IN) ? IN : path.join(root, IN);
if (evalOnly || warm) {
  if (!fs.existsSync(inPath)) throw new Error('找不到策略文件 ' + inPath);
  globalThis.RL_CONTINUE = warm;
}
new Function(((evalOnly || warm) ? fs.readFileSync(inPath, 'utf8') : '') + code)();

// ---------- 同步驱动训练 ----------
const A = globalThis.__rlAgent;
A.setSpeed(8);                   // 训练端不等人
globalThis.GameBridge.renderEnabled = false;   // 无头训练不绘制
// 权重实验：RL_WEIGHTS='{"death":-300,"time":0.5}' 覆盖默认值
if (process.env.RL_WEIGHTS) {
  Object.assign(globalThis.GameBridge.rewardWeights, JSON.parse(process.env.RL_WEIGHTS));
}

let qHead = 0;
function drive(limit) {
  const stop = A.steps + limit;
  let g = 0;
  while (A.steps < stop && qHead < queue.length && g++ < 3e7) {
    const job = queue[qHead++];
    if (job.ts === undefined) job.fn(); else job.fn(job.ts);
  }
  if (qHead > 8192) { queue.splice(0, qHead); qHead = 0; }   // 批量回收，避免每次 shift 搬整个数组
}

// ---------- 模仿学习：教师轨迹 → 多数票初始化 Q 表（种子策略） ----------
if (TEACH) {
  const N = +(process.env.RL_TEACH_N || 200);
  A.setLearn(false); A.setEps(0); A.clearResults();
  let spent = 0, stalled = 0;
  let lastLen = 0, lastSteps = 0, lastBuf = 0;
  while (A.results.length < N && spent < 15000 * N) {
    const before = A.steps;
    drive(2000);
    if (A.steps === before) break;
    spent += A.steps - before;
    if (A.results.length > lastLen) { lastLen = A.results.length; lastSteps = A.steps; lastBuf = A.teach.length; }
    else if (A.steps - lastSteps > 50000) {    // 挂死局：丢弃其轨迹尾部并强制重开，避免污染多数票
      A.teach.length = lastBuf;
      globalThis.GameBridge.reset();
      lastSteps = A.steps; lastBuf = A.teach.length; stalled++;
    }
  }
  const buf = A.teach || [];
  if (!buf.length) throw new Error('教师轨迹为空');
  const tr = A.results;
  console.log('教师局况 ' + tr.length + ' 局 · 均步 ' +
    (tr.reduce((a, r) => a + r.steps, 0) / tr.length).toFixed(0) +
    ' · 均清波 ' + (tr.reduce((a, r) => a + r.cleared, 0) / tr.length).toFixed(1) +
    ' · 均分 ' + (tr.reduce((a, r) => a + r.score, 0) / tr.length).toFixed(1) +
    (stalled ? ' · 卡死重开 ' + stalled : ''));
  // 多数票初始化：同 (键,动作) 按访问频次取主行动作定为 1（贪心 argmax 忠实克隆教师），
  // 其余动作按频次给 0.05~0.5 保留相对序供续训；MC 均值在多动作行会因状态混叠反转偏好，弃用
  const T = { mv: {}, ca: {} };
  const bump = (head, k, a) => {
    const e = head[k] || (head[k] = {});
    e[a] = (e[a] || 0) + 1;
  };
  for (let i = 0; i < buf.length; i++) {
    bump(T.mv, buf[i].s, buf[i].a);
    bump(T.ca, buf[i].sc, buf[i].c);
  }
  // NN 模式：行为克隆（监督拟合教师动作），多数票表不用
  if (globalThis.RL_NN) {
    if (!buf[0].f) throw new Error('轨迹缺特征：采集时需加 RL_NN=1');
    const EP = +(process.env.RL_BC_EP || 3);
    for (let e = 0; e < EP; e++)
      for (let i = 0; i < buf.length; i++) A.bc(buf[i].f, buf[i].a, buf[i].c);
    console.log('BC 克隆 ' + buf.length + ' 决策 × ' + EP + ' epoch 完成');
  }
  const conv = head => {
    const Q = {};
    for (const k in head) {
      const row = [];
      let nMax = 0;
      for (const a in head[k]) if (head[k][a] > nMax) nMax = head[k][a];
      for (const a in head[k]) {
        const n = head[k][a];
        row[a] = n === nMax ? 1 : Math.round((0.05 + 0.45 * n / nMax) * 1000) / 1000;
      }
      if (nMax) Q[k] = row;
    }
    return Q;
  };
  const policy = globalThis.RL_NN
    ? { nn: A.nn, steps: 0, episodes: 0, avg100: null }
    : { mv: conv(T.mv), ca: conv(T.ca), steps: 0, episodes: 0, avg100: null };
  const seed = '/* 教师模仿种子：规则层 ' + A.results.length + ' 局 · 轨迹 ' + buf.length +
    ' 决策 · ' + (globalThis.RL_NN ? '行为克隆 MLP' : '多数票初始化') + ' */\nwindow.RL_POLICY = ' + JSON.stringify(policy) + ';\n';
  const p = path.isAbsolute(OUT) ? OUT : path.join(root, OUT);
  fs.writeFileSync(p, seed);
  console.log('教师 ' + A.results.length + ' 局 · 轨迹 ' + buf.length + ' 决策 · ' +
    (globalThis.RL_NN ? 'BC 网络' : '状态 mv ' + Object.keys(policy.mv).length +
      ' / ca ' + Object.keys(policy.ca).length) +
    ' · 种子 ' + (seed.length / 1024).toFixed(0) + 'KB → ' + path.basename(p));
  console.log('下一步：' + (globalThis.RL_NN ? 'RL_NN' : 'RL_Q') + '=1 RL_WARM=1 RL_IN=' +
    path.basename(p) + ' node train.js <步数> <输出>');
  process.exit(0);
}

const t0 = Date.now();
if (!evalOnly) drive(TARGET);
const trainSec = ((Date.now() - t0) / 1000).toFixed(1);
const trainSteps = A.steps, trainEpisodes = A.episodes, trainWave = A.bestWave;
let trainBest = A.best;
// 训练期最后 100 局均分：写进策略文件，页面直接展示
const trainRes = A.results.slice(-100);
const trainAll = A.results.slice();      // 全量训练逐局数据，评估前备份
const avg100 = trainRes.length
  ? +(trainRes.reduce((a, r) => a + r.score, 0) / trainRes.length).toFixed(1) : null;

// ---------- 独立评估：贪心 vs 随机基线 ----------
const EVAL_N = +(process.env.EVAL_N || 40), EVAL_CAP = +(process.env.RL_EVAL_CAP || 60000);  // 总步数预算 = EVAL_CAP×EVAL_N；99 波长局单局 4~5 万步，默认过低会掐掉大批未完成局
const STALL = +(process.env.RL_STALL || 60000);  // 单局挂死阈值；旧值 50000 会误杀 5 万步出头的 99 胜长局，可用 RL_STALL 复现对照
function evaluate(eps) {
  A.setLearn(false);
  A.setEps(eps);
  A.clearResults();
  let spent = 0;
  let stalled = 0;
  let lastLen = 0, lastSteps = 0;
  while (A.results.length < EVAL_N) {
    const before = A.steps;
    drive(2000);
    if (A.steps === before) break;             // 队列中断，避免空转
    spent += A.steps - before;
    if (A.results.length > lastLen) { lastLen = A.results.length; lastSteps = A.steps; }
    else if (A.steps - lastSteps > STALL) {    // 超阈值视为挂死（99 波长局实测近 5 万），强制重开
      A.abortEp();                             // 丢弃挂死局的步数/奖励，否则并进下一局统计
      globalThis.GameBridge.reset();
      lastSteps = A.steps; stalled++;
    }
    if (spent > EVAL_CAP * EVAL_N) break;      // 总步数保护
  }
  if (stalled || A.results.length < EVAL_N)
    console.log('[eval] 完成 ' + A.results.length + '/' + EVAL_N + ' · 卡死重开 ' + stalled +
      ' · 花费 ' + spent + ' 步');
  const rs = A.results.slice(0, EVAL_N);
  A.setEps(0);
  return rs;
}
function avg(rs, f) { return rs.length ? (rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(1) : '-'; }
// 95% 置信区间：样本少时别把运气当提升
function ci95(rs, f) {
  const n = rs.length;
  if (n < 2) return 0;
  const xs = rs.map(f), m = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) * (b - m), 0) / (n - 1));
  return 1.96 * sd / Math.sqrt(n);
}
function fmt(name, rs) {
  return name + ' ' + rs.length + '局 · 均清波 ' + avg(rs, r => r.cleared) +
    ' ±' + ci95(rs, r => r.cleared).toFixed(2) +
    ' · 均分 ' + avg(rs, r => r.score) + ' ±' + ci95(rs, r => r.score).toFixed(1) +
    ' · 均步 ' + avg(rs, r => r.steps) + ' · 均奖励 ' + avg(rs, r => r.reward);
}
const S0 = Object.assign({}, globalThis.GameBridge.stats);
const tEval = Date.now();
const greedy = evaluate(0);
const baseline = process.env.RL_SKIP_RANDOM === '1' ? [] : evaluate(1);   // 对照实验不需要随机基线，省一半时间
if (evalOnly && greedy.length) trainBest = Math.max(...greedy.map(r => r.score));
const evalSec = ((Date.now() - tEval) / 1000).toFixed(1);
A.setLearn(true);

// 剪掉全 0 行：与「未覆盖」等价，不影响行为，只减体积
function prune(Q) {
  const out = {};
  for (const k in Q) {
    const row = Q[k];
    for (const a in row) if (row[a] !== 0) { out[k] = row; break; }
  }
  return out;
}
// Q 值保留 3 位小数：文件体积减半，策略无可见变化
function roundQ(Q) {
  for (const k in Q) { const r = Q[k]; for (const a in r) r[a] = Math.round(r[a] * 1000) / 1000; }
}
let out = '';
if (!evalOnly) {
  const policy = globalThis.RL_NN
    ? { nn: A.nn, steps: trainSteps, episodes: trainEpisodes, avg100 }
    : { mv: prune(A.Qm), ca: prune(A.Qc), steps: trainSteps, episodes: trainEpisodes, avg100 };
  if (!globalThis.RL_NN) { roundQ(policy.mv); roundQ(policy.ca); }
  out = '/* 自动生成：node train.js | 决策步 ' + trainSteps + ' · 回合 ' + trainEpisodes +
    ' · 训练近100局均分 ' + (avg100 == null ? '-' : avg100) + ' */\n' +
    'window.RL_POLICY = ' + JSON.stringify(policy) + ';\n';
}
// 覆盖前自动备份旧策略：文件名带步数，避免再丢更优版本
const outPath = path.isAbsolute(OUT) ? OUT : path.join(root, OUT);
if (!evalOnly) {
  if (fs.existsSync(outPath)) {
    const bakDir = path.join(root, 'runs');
    fs.mkdirSync(bakDir, { recursive: true });
    const bak = path.join(bakDir, 'rl_policy_' + trainSteps + '_' + Date.now() + '.js');
    fs.copyFileSync(outPath, bak);
    console.log('旧策略已备份 → runs/' + path.basename(bak));
  }
  fs.writeFileSync(outPath, out);
}

const recent = A.recent || [];
const rAvg = recent.length ? (recent.reduce((a, b) => a + b, 0) / recent.length).toFixed(1) : '-';
console.log('来源 ' + SRC + ' · 训练 ' + trainSec + 's · 决策 ' + trainSteps + ' · 回合 ' + trainEpisodes +
  ' · 最高分 ' + trainBest + ' · 最高到达波 ' + trainWave + ' · 最高清波 ' + A.bestCleared +
  ' · 近' + recent.length + '局均奖励 ' + rAvg + ' · 训练近100局均分 ' + (avg100 == null ? '-' : avg100));
console.log('状态 ' + Object.keys(A.Qm).length + '/' + Object.keys(A.Qc).length +
  ' · 策略 ' + (evalOnly ? '未改写' : (out.length / 1024).toFixed(0) + 'KB') + ' · 评估 ' + evalSec + 's');
console.log(fmt('贪心', greedy));
console.log(fmt('随机基线', baseline));
const S1 = globalThis.GameBridge.stats;
console.log('评估行为 施法 ' + (S1.cast - S0.cast) + ' · 落空 ' + (S1.miss - S0.miss) +
  ' · 多目标次数 ' + (S1.multi - S0.multi));

// 原始逐局数据落盘，均值/分布都能复算
const runDir = path.join(root, 'runs');
fs.mkdirSync(runDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) +
  (process.env.RL_TAG ? '_' + process.env.RL_TAG : '');   // 并行 A/B 时避免同名覆盖
const dump = (name, rs) => fs.writeFileSync(
  path.join(runDir, stamp + '_' + name + '.jsonl'),
  rs.map(r => JSON.stringify(r)).join('\n') + (rs.length ? '\n' : ''));
if (!evalOnly) dump('train', trainAll);
dump('greedy', greedy);
dump('random', baseline);
console.log('原始逐局数据 → runs/' + stamp + '_*.jsonl');
// 稳定性：只看均值会被个别长局拉高，补清波分布与中位数
function dist(rs) {
  const h = {};
  for (const r of rs) h[r.cleared] = (h[r.cleared] || 0) + 1;
  const arr = rs.map(r => r.cleared).sort((a, b) => a - b);
  const med = arr.length ? arr[arr.length >> 1] : '-';
  const rate = k => rs.length ? (rs.filter(r => r.cleared >= k).length * 100 / rs.length).toFixed(0) + '%' : '-';
  return '清波分布 ' + JSON.stringify(h) + ' · 中位 ' + med +
    ' · 过3/6/9波率 ' + rate(3) + ' / ' + rate(6) + ' / ' + rate(9);
}
if (greedy.length > 6) console.log('贪心 ' + dist(greedy));

// ---------- 训练记录写入 README ----------
const logFile = path.join(root, 'README.md');
const HEAD = '## 训练记录', LAYOUT =
  '| 时间 | 贪心均清波 | 贪心均分 | 随机均清波 | 随机均分 | 最高完成波 | 最高分 | 回合 | 决策 | 策略 |\n' +
  '|---|---|---|---|---|---|---|---|---|---|\n';
// 插到训练记录表格最后一行之后（表格不在文件末尾，不能直接追加到文件尾）
function logRow(md, row) {
  const at = md.indexOf(HEAD);
  if (at < 0) return md + '\n' + HEAD + '\n\n' + LAYOUT + row;
  const lines = md.split('\n');
  let sec = -1, lastTbl = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf(HEAD) === 0) { sec = i; continue; }
    if (sec < 0) continue;
    if (lines[i].indexOf('## ') === 0) break;
    if (lines[i].charAt(0) === '|') lastTbl = i;
  }
  if (lastTbl < 0) lines.splice(sec + 1, 0, '', LAYOUT.trimEnd(), row);
  else lines.splice(lastTbl + 1, 0, row);
  return lines.join('\n');
}
if ((!evalOnly && !process.argv[3]) || process.env.RL_LOG === '1') {
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  const stamp = p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  const gw = +avg(greedy, r => r.cleared), bw = +avg(baseline, r => r.cleared);
  const row = '| ' + stamp + ' | ' + gw + ' | ' + avg(greedy, r => r.score) + ' | ' + bw + ' | ' +
    avg(baseline, r => r.score) + ' | ' + A.bestCleared + ' | ' + trainBest + ' | ' +
    trainEpisodes + ' | ' + (trainSteps / 1e4).toFixed(0) + '万 | ' + (out.length / 1024).toFixed(0) + 'KB |';
  fs.writeFileSync(logFile, logRow(fs.readFileSync(logFile, 'utf8'), row));
  console.log('已写入训练记录到 README.md（已清波=到达波-1）');
}
