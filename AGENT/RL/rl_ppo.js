/* PPO 页面推理：加载 rl_ppo_policy.js 的权重，每 6 帧决策一次
 * 观测/动作定义必须与 ppo/env.js 保持一致（96 维、11 移动、1+法术数 施法）
 * 用法：test_rl.html?policy=ppo
 */
(() => {
  const B = window.GameBridge;
  const P = window.PPO_POLICY;
  if (!B || B.__ppo) return;
  if (!P) { console.warn('缺少 rl_ppo_policy.js（先跑 train_ppo.js），PPO 面板未启动'); return; }
  B.__ppo = true;

  // ---------- 权重 ----------
  const dIn = P.obsDim, dH = P.h, nM = P.nMove, nC = P.nCast;
  const w = Float64Array.from(P.w);
  let off = 0;
  const take = n => { const a = w.subarray(off, off + n); off += n; return a; };
  const W1 = take(dH * dIn), b1 = take(dH);
  const W2 = take(dH * dH), b2 = take(dH);
  const Wm = take(nM * dH), bm = take(nM);
  const Wc = take(nC * dH), bc = take(nC);
  const Wv = take(dH), bv = take(1);

  function argmax(x) {
    const h1 = new Float64Array(dH), h2 = new Float64Array(dH);
    for (let j = 0; j < dH; j++) {
      let s = b1[j]; const o = j * dIn;
      for (let i = 0; i < dIn; i++) s += W1[o + i] * x[i];
      h1[j] = s > 0 ? s : 0;
    }
    for (let j = 0; j < dH; j++) {
      let s = b2[j]; const o = j * dH;
      for (let i = 0; i < dH; i++) s += W2[o + i] * h1[i];
      h2[j] = s > 0 ? s : 0;
    }
    let am = 0, vm = -Infinity;
    for (let j = 0; j < nM; j++) {
      let s = bm[j]; const o = j * dH;
      for (let i = 0; i < dH; i++) s += Wm[o + i] * h2[i];
      if (s > vm) { vm = s; am = j; }
    }
    return { am, h2 };
  }
  function pickCast(h2, mask, bcv) {
    let ac = 0, vc = -Infinity;
    for (let j = 0; j < nC; j++) {
      if (!mask[j]) continue;
      let s = bc[j]; const o = j * dH;
      for (let i = 0; i < dH; i++) s += Wc[o + i] * h2[i];
      if (s > vc) { vc = s; ac = j; }
    }
    return ac;
  }

  // ---------- 动作空间 ----------
  const MOVES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const SPELLS_ALL = [];
  for (const s of SPELLS) SPELLS_ALL.push(s);
  for (const k in ENHANCE_MAP) SPELLS_ALL.push(ENHANCE_MAP[k]);
  for (const k in Epic_MAP) SPELLS_ALL.push(Epic_MAP[k]);
  const ELEMS = ['fire', 'water', 'ice', 'thunder', 'earth'];
  const OBS_DIM = 96;

  function obsVec(o) {
    const x = new Float64Array(OBS_DIM);
    const p = o.player || {}, W = o.arena.w || 1200, H = o.arena.h || 800;
    let k = 0;
    const put = (v, s = 1) => { x[k++] = Math.max(-3, Math.min(3, (v || 0) / s)); };
    put(p.x, W); put(p.y, H); put(p.vx, 300); put(p.vy, 300);
    put(p.hp / (p.maxHp || 1)); put(p.shield / (p.maxHp || 1));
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
    const dst = o.enemies.map(e => ({ e, d: Math.hypot(e.x - (p.x || 0), e.y - (p.y || 0)) }))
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
    const b = o.boss, BT = ['fairy', 'golem', 'evilSpirit'];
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
    for (const h of [...o.healPacks, ...o.healZones]) {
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
    const m = new Uint8Array(nC);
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

  // ---------- 控制：与规则层同款 面板(点击暂停) + 倍速 + 前100局历史平均 ----------
  const STEP_MS = 100;
  let speed = 1, running = true, acc = 0, lastT = 0, pendingReset = false, decCount = 0;
  let cur = null, curScore = 0, curWave = 0, bestScore = 0, bestWave = 0;
  const scoreWin = [], waveWin = [];

  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;left:8px;top:60px;z-index:70;padding:6px 9px;border-radius:8px;' +
    'background:rgba(0,0,0,.6);border:1px solid #333;color:#9aa;font:11px/1.6 "Microsoft YaHei",sans-serif;' +
    'cursor:pointer;user-select:none;white-space:pre';
  document.body.appendChild(panel);
  const avg = a => a.length ? Math.round(a.reduce((s, v) => s + v, 0) / a.length) : '—';
  function draw() {
    panel.textContent =
      'PPO 推理 ' + (running ? '●' : '❚❚') + '\n' +
      '本局 得分 ' + curScore + ' · ' + curWave + ' 波\n' +
      '最高 得分 ' + bestScore + ' · ' + bestWave + ' 波\n' +
      '前100局 均分 ' + avg(scoreWin) + ' · 均波 ' + avg(waveWin) + '\n' +
      '点击暂停';
  }
  panel.addEventListener('click', () => { running = !running; acc = 0; lastT = 0; draw(); });
  draw();

  const spd = document.createElement('div');
  spd.style.cssText = 'position:fixed;left:8px;top:200px;z-index:70;padding:8px 18px;border-radius:10px;' +
    'background:rgba(0,0,0,.75);border:1px solid #4a4a5a;color:#cfe3ff;font:15px/1.4 "Microsoft YaHei",sans-serif;' +
    'cursor:pointer;user-select:none';
  spd.textContent = '倍速 x1';
  document.body.appendChild(spd);
  spd.addEventListener('click', () => {
    speed = speed >= 8 ? 1 : speed * 2;
    spd.textContent = '倍速 x' + speed;
    acc = 0; lastT = 0;
  });

  // ---------- 主循环：每 6 帧决策一次，速度由倍速控制（manual 模式自驱，同规则层） ----------
  const cache = new Float64Array(dIn);
  function endGame(o) {
    curScore = o.score; curWave = o.wave;
    if (o.score > bestScore) bestScore = o.score;
    if (o.wave > bestWave) bestWave = o.wave;
    scoreWin.push(o.score); if (scoreWin.length > 100) scoreWin.shift();
    waveWin.push(o.wave); if (waveWin.length > 100) waveWin.shift();
    draw();
    pendingReset = true;
    setTimeout(() => { B.reset(); cur = null; pendingReset = false; acc = 0; lastT = 0; }, 260 / speed);
  }
  function frame(ts) {
    if (window.__rlPolicy && window.__rlPolicy !== 'ppo') { lastT = ts; acc = 0; requestAnimationFrame(frame); return; }
    if (!lastT) lastT = ts;
    let dt = ts - lastT; lastT = ts;
    if (dt > 250) dt = 250;                  // 切后台回来不补帧
    acc += running ? dt * speed : 0;
    while (acc >= STEP_MS) {
      acc -= STEP_MS;
      if (!running || pendingReset) break;
      if (!cur) cur = B.observe();
      if (cur.done) { endGame(cur); break; }
      if (cur.player && cur.player.x !== null) {
        const x = obsVec(cur);
        cache.set(x);                        // 每决策重建一次，不必每帧
        const { am, h2 } = argmax(cache);
        const ac = pickCast(h2, castMask(cur));
        const act = { move: resolveMove(cur, am) };
        if (ac > 0) { const sp = SPELLS_ALL[ac - 1]; act.mat = sp.elem; act.cast = sp.gesture; }
        B.act(act);
      }
      cur = B.run(6, speed);                 // 每 speed 帧刷一次画面，x1 即 60fps
      curScore = cur.score; curWave = cur.wave;
      if (decCount++ % 5 === 0) draw();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  console.log('[ppo] 已加载 ' + P.steps + ' 步权重，观测 ' + dIn + ' 维');
})();
