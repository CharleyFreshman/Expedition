/* 两层 MLP 双头（移动/施法）+ 价值，手写前向反向与 Adam，无外部依赖
 * 形态固定：obsDim -> H -> H -> {nM, nC, 1}
 */
'use strict';

function zeros(n) { return new Float64Array(n); }
function randn(n, rng, scale) {
  const a = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    a[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * scale;
  }
  return a;
}

function makeNet(dIn, dH, nM, nC, rng) {
  return {
    dIn, dH, nM, nC,
    W1: randn(dH * dIn, rng, Math.sqrt(2 / dIn)), b1: zeros(dH),
    W2: randn(dH * dH, rng, Math.sqrt(2 / dH)), b2: zeros(dH),
    Wm: randn(nM * dH, rng, Math.sqrt(1 / dH)), bm: zeros(nM),
    Wc: randn(nC * dH, rng, Math.sqrt(1 / dH)), bc: zeros(nC),
    Wv: randn(dH, rng, Math.sqrt(1 / dH)), bv: zeros(1),
  };
}

const PARAM_KEYS = ['W1', 'b1', 'W2', 'b2', 'Wm', 'bm', 'Wc', 'bc', 'Wv', 'bv'];

function pack(n) {
  let len = 0;
  for (const k of PARAM_KEYS) len += n[k].length;
  const out = new Float64Array(len);
  let o = 0;
  for (const k of PARAM_KEYS) { out.set(n[k], o); o += n[k].length; }
  return out;
}
function unpack(n, arr) {
  let o = 0;
  for (const k of PARAM_KEYS) { n[k].set(arr.subarray(o, o + n[k].length)); o += n[k].length; }
  return n;
}

// 前向：返回缓存用于反向
function forward(n, x) {
  const dH = n.dH, dIn = n.dIn;
  const h1 = new Float64Array(dH), h2 = new Float64Array(dH);
  for (let j = 0; j < dH; j++) {
    let s = n.b1[j];
    const off = j * dIn;
    for (let i = 0; i < dIn; i++) s += n.W1[off + i] * x[i];
    h1[j] = s > 0 ? s : 0;
  }
  for (let j = 0; j < dH; j++) {
    let s = n.b2[j];
    const off = j * dH;
    for (let i = 0; i < dH; i++) s += n.W2[off + i] * h1[i];
    h2[j] = s > 0 ? s : 0;
  }
  const zm = new Float64Array(n.nM), zc = new Float64Array(n.nC);
  for (let j = 0; j < n.nM; j++) {
    let s = n.bm[j]; const off = j * dH;
    for (let i = 0; i < dH; i++) s += n.Wm[off + i] * h2[i];
    zm[j] = s;
  }
  for (let j = 0; j < n.nC; j++) {
    let s = n.bc[j]; const off = j * dH;
    for (let i = 0; i < dH; i++) s += n.Wc[off + i] * h2[i];
    zc[j] = s;
  }
  let v = n.bv[0];
  for (let i = 0; i < dH; i++) v += n.Wv[i] * h2[i];
  return { x, h1, h2, zm, zc, v };
}

function softmax(z, mask) {
  const n = z.length, p = new Float64Array(n);
  let mx = -Infinity;
  for (let i = 0; i < n; i++) { const v = mask && !mask[i] ? -1e9 : z[i]; if (v > mx) mx = v; }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = mask && !mask[i] ? -1e9 : z[i];
    p[i] = Math.exp(v - mx); sum += p[i];
  }
  for (let i = 0; i < n; i++) p[i] /= sum;
  return p;
}

function sampleP(p, rng) {
  let r = rng(), acc = 0;
  for (let i = 0; i < p.length; i++) { acc += p[i]; if (r <= acc) return i; }
  return p.length - 1;
}

// 采样一个动作对；返回 logp 与 value
function sample(n, x, maskM, maskC, rng) {
  const f = forward(n, x);
  const pm = softmax(f.zm, maskM), pc = softmax(f.zc, maskC);
  const am = sampleP(pm, rng), ac = sampleP(pc, rng);
  return { am, ac, logpM: Math.log(pm[am] + 1e-12), logpC: Math.log(pc[ac] + 1e-12), v: f.v };
}

// 贪心动作（评估用）
function argmax(n, x, maskC) {
  const f = forward(n, x);
  let am = 0, bm = -Infinity;
  for (let i = 0; i < n.nM; i++) if (f.zm[i] > bm) { bm = f.zm[i]; am = i; }
  let ac = 0, bc = -Infinity;
  for (let i = 0; i < n.nC; i++) if ((!maskC || maskC[i]) && f.zc[i] > bc) { bc = f.zc[i]; ac = i; }
  return { am, ac };
}

const STATE_KEYS = PARAM_KEYS.slice();
function makeAdam(n) {
  const m = {}, v = {};
  for (const k of STATE_KEYS) { m[k] = zeros(n[k].length); v[k] = zeros(n[k].length); }
  return { m, v, t: 0 };
}

function adamStep(n, g, opt, lr, clip) {
  opt.t++;
  const b1 = 0.9, b2 = 0.999, eps = 1e-8;
  const c1 = 1 - Math.pow(b1, opt.t), c2 = 1 - Math.pow(b2, opt.t);
  for (const k of STATE_KEYS) {
    const p = n[k], gk = g[k], mk = opt.m[k], vk = opt.v[k];
    for (let i = 0; i < p.length; i++) {
      let gi = gk[i];
      if (clip) { if (gi > clip) gi = clip; else if (gi < -clip) gi = -clip; }
      mk[i] = b1 * mk[i] + (1 - b1) * gi;
      vk[i] = b2 * vk[i] + (1 - b2) * gi * gi;
      p[i] -= lr * (mk[i] / c1) / (Math.sqrt(vk[i] / c2) + eps);
    }
  }
}

// 单样本反向：给定目标优势 adv、旧 logp、回报 ret，累加梯度
function accumulate(n, x, am, ac, logpM0, logpC0, adv, ret, maskM, maskC, cfg, g, tm, tc, lam) {
  const f = forward(n, x);
  const pm = softmax(f.zm, maskM), pc = softmax(f.zc, maskC);
  const logpM = Math.log(pm[am] + 1e-12), logpC = Math.log(pc[ac] + 1e-12);
  const rM = Math.exp(logpM - logpM0), rC = Math.exp(logpC - logpC0);
  const eps = cfg.clip || 0.2;
  const clipM = (adv > 0 && rM > 1 + eps) || (adv < 0 && rM < 1 - eps);
  const clipC = (adv > 0 && rC > 1 + eps) || (adv < 0 && rC < 1 - eps);

  const dH = n.dH;
  const dzm = new Float64Array(n.nM), dzc = new Float64Array(n.nC);
  let Hm = 0, Hc = 0;
  for (let i = 0; i < n.nM; i++) if (pm[i] > 1e-12) Hm -= pm[i] * Math.log(pm[i]);
  for (let i = 0; i < n.nC; i++) if (pc[i] > 1e-12) Hc -= pc[i] * Math.log(pc[i]);

  for (let j = 0; j < n.nM; j++) {
    let d = clipM ? 0 : -adv * rM * ((j === am ? 1 : 0) - pm[j]);
    d += (cfg.ent || 0) * pm[j] * (Math.log(pm[j] + 1e-12) + Hm);
    dzm[j] = d;
  }
  for (let j = 0; j < n.nC; j++) {
    let d = clipC ? 0 : -adv * rC * ((j === ac ? 1 : 0) - pc[j]);
    d += (cfg.ent || 0) * pc[j] * (Math.log(pc[j] + 1e-12) + Hc);
    dzc[j] = d;
  }
  // 教师先验：交叉熵项，λ 退火到 0
  if (lam > 0) {
    if (tm >= 0) for (let j = 0; j < n.nM; j++) dzm[j] += -lam * ((j === tm ? 1 : 0) - pm[j]);
    // 施法动作极度不平衡（约九成样本是"不放"），给教师施法样本加权重，否则学成永不放
    const wc = tc > 0 ? (cfg.cwCast || 1) : 1;
    if (tc >= 0) for (let j = 0; j < n.nC; j++) dzc[j] += -lam * wc * ((j === tc ? 1 : 0) - pc[j]);
  }

  const c1 = cfg.vf || 0.5;
  const dv = c1 * (f.v - ret);

  const dh2 = new Float64Array(dH);
  for (let j = 0; j < n.nM; j++) {
    g.bm[j] += dzm[j];
    const off = j * dH;
    for (let i = 0; i < dH; i++) { g.Wm[off + i] += dzm[j] * f.h2[i]; dh2[i] += n.Wm[off + i] * dzm[j]; }
  }
  for (let j = 0; j < n.nC; j++) {
    g.bc[j] += dzc[j];
    const off = j * dH;
    for (let i = 0; i < dH; i++) { g.Wc[off + i] += dzc[j] * f.h2[i]; dh2[i] += n.Wc[off + i] * dzc[j]; }
  }
  g.bv[0] += dv;
  for (let i = 0; i < dH; i++) { g.Wv[i] += dv * f.h2[i]; dh2[i] += n.Wv[i] * dv; }

  const d2 = new Float64Array(dH);
  for (let j = 0; j < dH; j++) if (f.h2[j] > 0) d2[j] = dh2[j];
  const dh1 = new Float64Array(dH);
  for (let j = 0; j < dH; j++) {
    g.b2[j] += d2[j];
    const off = j * dH;
    for (let i = 0; i < dH; i++) { g.W2[off + i] += d2[j] * f.h1[i]; dh1[i] += n.W2[off + i] * d2[j]; }
  }
  const d1 = new Float64Array(dH);
  for (let j = 0; j < dH; j++) if (f.h1[j] > 0) d1[j] = dh1[j];
  const dIn = n.dIn;
  for (let j = 0; j < dH; j++) {
    g.b1[j] += d1[j];
    const off = j * dIn;
    for (let i = 0; i < dIn; i++) g.W1[off + i] += d1[j] * x[i];
  }
  return { logpM, logpC, v: f.v };
}

function zeroGrad(n) {
  const g = {};
  for (const k of STATE_KEYS) g[k] = zeros(n[k].length);
  return g;
}

module.exports = { makeNet, pack, unpack, forward, sample, argmax, makeAdam, adamStep, accumulate, zeroGrad, PARAM_KEYS };
