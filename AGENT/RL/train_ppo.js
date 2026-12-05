/* PPO 训练：N 个 worker 各自跑一份游戏实例，主线程聚合更新
 * 用法：node ppo/train_ppo.js 200        # 轮数
 * 环境变量：N_ENV ROLLOUT H LR EVAL_EVERY EVAL_N SAVE
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const netMod = require('./net.js');

const ROUNDS = process.argv[2] !== undefined && Number.isFinite(parseInt(process.argv[2], 10)) ? parseInt(process.argv[2], 10) : 100;
const N_ENV = +(process.env.N_ENV || Math.max(1, Math.min(8, os.cpus().length - 1)));
const ROLLOUT = +(process.env.ROLLOUT || 512);
const H = +(process.env.H || 128);
const LR = +(process.env.LR || 3e-4);
const EPOCHS = +(process.env.EPOCHS || 4);
const MB = +(process.env.MB || 256);
const EVAL_EVERY = +(process.env.EVAL_EVERY || 5);
const EVAL_N = +(process.env.EVAL_N || 20);
const SAVE = process.env.SAVE || 'rl_ppo_policy.js';
const SAVE_EVERY = +(process.env.SAVE_EVERY || 0);   // 每 N 轮落盘，防墙钟杀作业丢训练
const TEACH = +(process.env.TEACH || 0.5);     // 教师交叉熵初始权重
const ANNEAL = +(process.env.ANNEAL || 40);    // 多少轮退火到 0
const GAMMA = 0.99, LAMBDA = 0.95, CLIP = 0.2, VF = 0.5;
const ENT = +(process.env.ENT || 0.01);
const CW = +(process.env.CW || 1);   // 教师施法样本权重（1=不加权；施法样本占比极低时调高）

const OBS_DIM = 96, N_MOVE = 11;

let seed = 20261117;
const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

let net = null, adam = null, N_CAST = 0;

// ---------- 奖励归一化 ----------
let rMean = 0, rVar = 1, rN = 0;
function normReward(r) {
  rN++;
  const d = r - rMean;
  rMean += d / rN;
  rVar += d * (r - rMean);
  const sd = Math.sqrt(rVar / Math.max(1, rN)) + 1e-6;
  return Math.max(-5, Math.min(5, (r - rMean) / sd));
}

// ---------- worker ----------
const workers = [];
function spawn(i) {
  return new Promise(res => {
    const w = new Worker(path.join(__dirname, 'env.js'), { env: process.env });
    w.once('message', m => {
      if (m.type === 'ready') res({ w, nCast: m.nCast, obsDim: m.obsDim, nMove: m.nMove });
    });
    w.once('error', e => { console.error('worker 错误', e); process.exit(1); });
    w.postMessage({ cmd: 'init', seed: 1000 + i * 7919, h: H });
  });
}
// 存成可直接被页面 <script> 加载的形式
function saveNet() {
  const out = { obsDim: OBS_DIM, h: H, nMove: N_MOVE, nCast: N_CAST, w: Array.from(netMod.pack(net)) };
  const p = path.isAbsolute(SAVE) ? SAVE : path.join(__dirname, SAVE);
  fs.writeFileSync(p, 'window.PPO_POLICY = ' + JSON.stringify(out) + ';\n');
  return p;
}

const cmd = (w, msg) => new Promise(res => {
  w.once('message', res);
  w.postMessage(msg);
});

function gae(batch) {
  const { rew, val, done } = batch;
  const n = rew.length;
  const adv = new Float64Array(n), ret = new Float64Array(n);
  let last = 0;
  for (let i = n - 1; i >= 0; i--) {
    const nextV = done[i] ? 0 : (i + 1 < n ? val[i + 1] : (batch.lastV || 0));
    const delta = rew[i] + GAMMA * nextV - val[i];
    last = delta + GAMMA * LAMBDA * (done[i] ? 0 : last);
    adv[i] = last; ret[i] = adv[i] + val[i];
  }
  return { adv, ret };
}

function update(batches, advAll, lam) {
  // 合并样本
  let total = 0;
  for (const b of batches) total += b.rew.length;
  const xs = new Float64Array(total * OBS_DIM);
  const am = new Int32Array(total), ac = new Int32Array(total);
  const lm = new Float64Array(total), lc = new Float64Array(total);
  const adv = new Float64Array(total), ret = new Float64Array(total);
  const tm = new Int32Array(total), tc = new Int32Array(total);
  const mcAll = new Uint8Array(total * N_CAST);
  let o = 0;
  for (let bi = 0; bi < batches.length; bi++) {
    const b = batches[bi], g = advAll[bi];
    xs.set(b.obs, o * OBS_DIM);
    for (let i = 0; i < b.rew.length; i++) {
      am[o + i] = b.actM[i]; ac[o + i] = b.actC[i];
      lm[o + i] = b.logpM[i]; lc[o + i] = b.logpC[i];
      adv[o + i] = g.adv[i]; ret[o + i] = g.ret[i];
      tm[o + i] = b.tM ? b.tM[i] : -1; tc[o + i] = b.tC ? b.tC[i] : -1;
    }
    if (b.mcs) mcAll.set(b.mcs, o * N_CAST);
    o += b.rew.length;
  }
  // 优势标准化
  let mu = 0;
  for (let i = 0; i < total; i++) mu += adv[i];
  mu /= total;
  let sd = 0;
  for (let i = 0; i < total; i++) sd += (adv[i] - mu) ** 2;
  sd = Math.sqrt(sd / total) + 1e-8;
  for (let i = 0; i < total; i++) adv[i] = (adv[i] - mu) / sd;

  const idx = new Int32Array(total);
  for (let i = 0; i < total; i++) idx[i] = i;
  const cfg = { clip: CLIP, ent: ENT, vf: VF, cwCast: CW };
  for (let ep = 0; ep < EPOCHS; ep++) {
    for (let i = total - 1; i > 0; i--) {
      const j = Math.random() * (i + 1) | 0;
      const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
    }
    for (let s = 0; s < total; s += MB) {
      const g = netMod.zeroGrad(net);
      const end = Math.min(total, s + MB);
      for (let k = s; k < end; k++) {
        const i = idx[k];
        const x = xs.subarray(i * OBS_DIM, (i + 1) * OBS_DIM);
        const maskC = mcAll.subarray(i * N_CAST, (i + 1) * N_CAST);   // 与采样时同一掩码
        netMod.accumulate(net, x, am[i], ac[i], lm[i], lc[i], adv[i], ret[i], null, maskC, cfg, g, tm[i], tc[i], lam);
      }
      const inv = 1 / (end - s);
      for (const k in g) for (let j = 0; j < g[k].length; j++) g[k][j] *= inv;
      netMod.adamStep(net, g, adam, LR, 5);
    }
  }
}

async function main() {
  const first = await spawn(0);
  N_CAST = first.nCast;
  net = netMod.makeNet(OBS_DIM, H, N_MOVE, N_CAST, rng);
  adam = netMod.makeAdam(net);
  if (process.env.LOAD) {
    const lf = path.isAbsolute(process.env.LOAD) ? process.env.LOAD : path.join(__dirname, process.env.LOAD);
    const raw = fs.readFileSync(lf, 'utf8');
    const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    if (j.h !== H || j.nCast !== N_CAST) throw new Error('维度不一致：' + j.h + '/' + j.nCast);
    netMod.unpack(net, new Float64Array(j.w));
    console.log('续训权重 ' + j.w.length + ' 参数 ← ' + process.env.LOAD);
  }
  // 只评估：ROUNDS<=0 时不训练，直接跑 EVAL_N 局
  if (ROUNDS <= 0) {
    const res = await cmd(first.w, { cmd: 'eval', w: Array.from(netMod.pack(net)), n: EVAL_N, cap: 40000 });
    const runs = res.runs || [];
    const cl = runs.map(x => x.cleared).sort((a, b) => a - b);
    const avg = cl.reduce((a, b) => a + b, 0) / (cl.length || 1);
    console.log('评估 ' + cl.length + ' 局 · 均清波 ' + avg.toFixed(1) + ' ±' +
      (Math.sqrt(cl.reduce((a, b) => a + (b - avg) ** 2, 0) / (cl.length || 1)) * 1.96 / Math.sqrt(cl.length || 1)).toFixed(1) +
      ' · 中位 ' + (cl[cl.length >> 1] || 0) +
      ' · 过3 ' + (runs.filter(x => x.cleared >= 3).length * 100 / (runs.length || 1)).toFixed(0) + '%' +
      ' · 过6 ' + (runs.filter(x => x.cleared >= 6).length * 100 / (runs.length || 1)).toFixed(0) + '%' +
      ' · 99胜 ' + cl.filter(x => x >= 99).length + '/' + cl.length);
    process.exit(0);
  }
  workers.push(first.w);
  for (let i = 1; i < N_ENV; i++) workers.push((await spawn(i)).w);
  console.log('PPO · envs ' + N_ENV + ' · rollout ' + ROLLOUT + ' · H ' + H + ' · obs ' + OBS_DIM + ' · cast ' + N_CAST);
  const t0 = Date.now();
  let steps = 0;

  for (let r = 1; r <= ROUNDS; r++) {
    const w = netMod.pack(net);
    const arr = Array.from(w);
    const batches = await Promise.all(workers.map(wk => cmd(wk, { cmd: 'rollout', w: arr, n: ROLLOUT })));
    for (const b of batches) {
      for (let i = 0; i < b.rew.length; i++) b.rew[i] = normReward(b.rew[i]);
    }
    const advAll = batches.map(gae);
    // 教师权重线性退火：前 ANNEAL 轮从 TEACH 降到 0
    const lam = TEACH * Math.max(0, 1 - r / ANNEAL);
    update(batches, advAll, lam);
    steps += N_ENV * ROLLOUT;

    if (r % 1 === 0) {
      const rm = batches.reduce((a, b) => a + b.rew.reduce((x, y) => x + y, 0), 0) / N_ENV;
      const sec = (Date.now() - t0) / 1000;
      console.log('轮 ' + r + ' · 步 ' + steps + ' · ' + (steps / sec).toFixed(0) + ' 步/秒 · 均归一奖励 ' +
        (rm / ROLLOUT).toFixed(3) + ' · 用时 ' + sec.toFixed(0) + 's');
    }
    if (SAVE_EVERY && r % SAVE_EVERY === 0) saveNet();
    if (r % EVAL_EVERY === 0) {
      const res = await cmd(workers[0], { cmd: 'eval', w: Array.from(netMod.pack(net)), n: EVAL_N, cap: 40000 });
      const arr2 = res.runs || [];
      const cleared = arr2.map(x => x.cleared).sort((a, b) => a - b);
      const med = cleared.length ? cleared[cleared.length >> 1] : 0;
      const avg = cleared.length ? (cleared.reduce((a, b) => a + b, 0) / cleared.length).toFixed(1) : '-';
      const p3 = arr2.length ? (arr2.filter(x => x.cleared >= 3).length * 100 / arr2.length).toFixed(0) + '%' : '-';
      const p6 = arr2.length ? (arr2.filter(x => x.cleared >= 6).length * 100 / arr2.length).toFixed(0) + '%' : '-';
      console.log('  评估 ' + arr2.length + ' 局 · 均清波 ' + avg + ' · 中位 ' + med + ' · 过3 ' + p3 + ' · 过6 ' + p6);
    }
  }

  const p = saveNet();
  console.log('已保存 ' + p + ' · 总步 ' + steps + ' · 用时 ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
  for (const w2 of workers) w2.terminate();
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
