/* 强化学习数据桥（模式无关）：页面带 ?rl=1 时由 index 动态加载，派生关卡自动继承
 * 观测 window.GameBridge.observe() / 动作 act({move:[dx,dy],mat,cast}) / 同步步进 step(n)
 * 视角掩码：页面自定义 window.__rlVision() 返回不可见项，桥按它裁剪观测
 * 远程流：加 ?bridge=ws://127.0.0.1:8765（可选 &every=10 限制推送频率）
 * 服务端下发：{"cmd":"step","n":4} | {"cmd":"reset"} | {"move":[0,1],"mat":"fire","cast":"CIRCLE"}
 */
(() => {
  const B = window.GameBridge = { version: '1.2', manual: false, mask: null };
  B.stats = { cast: 0, miss: 0, multi: 0 };   // 训练诊断：施法/落空/多目标次数
  const CASTS = ['LINE', 'CIRCLE', 'CHEVRON', 'ZIGZAG'];
  const r2 = v => Math.round(v * 100) / 100;
  let lastM = null;

  // 手动步进：接管 update，RAF 只渲染不推进
  const _update = update;
  update = function () { if (!B.manual) _update(); };

  // 无头评估：游戏自带 RAF 每帧都 render，renderEnabled=false 时整段跳过（省 10%+ 时间）
  const _drawAll = render;
  render = function () { if (B.renderEnabled) _drawAll(); };

  // 进攻型法术：1.5 秒内没造成任何伤害即判未命中
  const OFFENSIVE = new Set(['projectile', 'instant', 'flash', 'line', 'fan', 'chain',
                             'freeze', 'meteor', 'quake', 'zigzag', 'blizzard', 'vortex']);
  const matSum = () => { let t = 0; for (const k in G.materials) t += G.materials[k]; return t; };
  let pendCasts = [];   // 每次进攻施法单独立案：{t 截止帧, born 施法帧, hit 是否命中}
  const _cast = tryCastSpell;
  tryCastSpell = function (g) {
    const key = G.selectedMat + '|' + g;
    const sp = g === 'CHEVRON' ? ENHANCE_MAP[key] : g === 'ZIGZAG' ? Epic_MAP[key] : SPELL_MAP[key];
    const before = matSum();
    _cast(g);
    if (sp && OFFENSIVE.has(sp.type) && matSum() < before) {
      // 投掷物/一星线 1s 内必须命中；其他进攻法术仍给 1.5s（分裂出的碎石不单独立案）
      const win = sp.type === 'projectile' ? 60 : 90;
      pendCasts.push({ t: G.time + win, born: G.time, hit: false });
      B.stats.cast++;
    }
  };

  const immList = v => Array.isArray(v) ? v : (v ? [v] : []);

  // 命中事件：按实际伤害结算，不用敌人血量总和差分
  // 波次刷新/敌人消失/Boss 切换都会让总血量跳变，差分会把它们误算成伤害
  const dmgEvt = { total: 0, boss: 0, at: [] };
  const hitSet = new Set();   // 同窗口内掉血的不同目标，用于 AoE 加成
  const _applyDamage = applyDamage;
  applyDamage = function (t, baseDmg, elem, isBoss) {
    const before = t.hp;
    _applyDamage(t, baseDmg, elem, isBoss);
    const d = Math.max(0, before) - Math.max(0, t.hp);   // 溢出伤害不算有效伤害
    if (d > 0) {
      dmgEvt.total += d;
      if (isBoss) dmgEvt.boss += d;
      dmgEvt.at.push(G.time);
      hitSet.add(t);
    }
  };

  function snapshot() {
    const p = G.player;
    const obs = {
      frame: G.time,
      state: G.state,
      done: G.state !== 'PLAYING',
      masked: false,
      dark: false,
      arena: { w: W, h: H },
      score: G.score,
      kills: G.kills,
      wave: G.wave,
      waveActive: !!G.waveActive,
      waveCD: G.waveCD | 0,
      adventureLevel: G.adventureLevel,
      player: p ? {
        x: r2(p.x), y: r2(p.y), vx: r2(p.vx), vy: r2(p.vy), facing: r2(p.facing),
        hp: r2(p.hp), maxHp: p.maxHp, shield: r2(p.shield || 0),
        frozen: p.freezeT > 0, rooted: p.rootT > 0,
      } : null,
      enemies: G.enemies.map((e, i) => ({
        id: i, type: e.type, x: r2(e.x), y: r2(e.y), vx: r2(e.vx), vy: r2(e.vy),
        hp: r2(e.hp), maxHp: e.maxHp, r: e.r, dmg: e.dmg,
        frozen: e.freezeT > 0, rooted: e.rootT > 0, slow: e.slowStacks | 0,
        elite: !!(ENEMY_TYPES[e.type] || {}).elite,
      })),
      boss: G.boss ? {
        type: G.boss.type, x: r2(G.boss.x), y: r2(G.boss.y),
        hp: r2(G.boss.hp), maxHp: G.boss.maxHp, r: G.boss.r,
        phase: G.boss.phaseNO, phaseName: G.boss.phaseName,
        weak: immList(G.boss.weak), resist: immList(G.boss.resist), immune: immList(G.boss.immune),
        elemMode: immList(G.boss.elemMode), atkRange: G.boss.atkRange,
        enraged: G.boss.phaseNO === BOSS_TYPES[G.boss.type].phases.length - 1,
        frozen: G.boss.freezeT > 0, rooted: G.boss.rootT > 0,
      } : null,
      materials: Object.assign({}, G.materials),
      selectedMat: G.selectedMat,
      unlocked: (G.enhanceUnlocked || []).slice(),
      cooldowns: Object.assign({}, G.spellCDs),
      buffs: ELEM_KEYS.reduce((o, k) => {
        const b = G.buffs[k];
        if (b && b.stacks.length) o[k] = { stacks: b.stacks.length, T: Math.max(...b.stacks) };
        return o;
      }, {}),
      crystals: G.crystals.map(c => ({ x: r2(c.x), y: r2(c.y), elem: c.elem })),
      healPacks: G.healPacks.map(c => ({ x: r2(c.x), y: r2(c.y) })),
      enhanceDrops: G.enhanceDrops.map(d => ({ x: r2(d.x), y: r2(d.y), spellId: d.spellId, elem: d.elem })),
      evac: G.evacPoint ? { x: r2(G.evacPoint.x), y: r2(G.evacPoint.y), r: G.evacPoint.r } : null,
      walls: G.walls.map(w => ({ x: r2(w.x), y: r2(w.y), size: w.size, hp: r2(w.hp), maxHp: r2(w.maxHp) })),
      healZones: G.healZones.map(z => ({ x: r2(z.x), y: r2(z.y), r: z.r, life: z.life | 0 })),
      spirits: G.treeSpirits.map(s => ({ x: r2(s.x), y: r2(s.y), hp: r2(s.hp), r: s.r, kind: s.kind || 'spirit' })),
      epicZones: G.epicZones.map(z => ({ kind: z.kind, x: r2(z.x), y: r2(z.y), life: z.life | 0 })),
      projectiles: G.projectiles.map(pr => ({
        ally: !!pr.ally, x: r2(pr.x), y: r2(pr.y), vx: r2(pr.vx), vy: r2(pr.vy),
        r: pr.r, elem: pr.elem, dmg: pr.dmg,
      })),
    };
    addReward(obs);
    applyVision(obs);          // 用户视角掩码
    if (B.mask) B.mask(obs);   // 外部追加掩码，不参与奖励计算
    return obs;
  }

  // 关卡自定义可见性：未定义=全可见；返回 false 的项被裁掉
  function applyVision(obs) {
    const v = typeof window.__rlVision === 'function' ? window.__rlVision() : null;
    if (!v) return;
    obs.dark = true; obs.masked = true;
    if (v.playerPos === false && obs.player) {
      const p = obs.player;
      obs.player = { x: null, y: null, hp: p.hp, maxHp: p.maxHp, shield: p.shield };
    }
    if (v.entities === false) { obs.enemies = []; obs.spirits = []; }
    if (v.bossPos === false && obs.boss) {
      const b = obs.boss;
      obs.boss = { x: null, y: null, type: b.type, hp: b.hp, maxHp: b.maxHp,
                   phase: b.phase, phaseName: b.phaseName, enraged: b.enraged, immune: b.immune };
    }
    if (v.enemyShots === false) obs.projectiles = obs.projectiles.filter(pr => pr.ally);
    if (v.hudAdv === false) obs.adventureLevel = null;
  }

  // 即时奖励：伤害(命中)/击杀/波次/材料/掉血/时间/终局
  // score 是击杀怪物的生命值，materials至少为damage两倍，因为投掷物1cost能打2伤。
  // 拾取材料(+16)是消耗(-8)的两倍：捡了就是赚，但施法也不至于完全不敢花
  B.rewardWeights = { dmgMon: 4, dmgBoss: 8, kills: 16, matGain: 16, matLoss: 8, miss: 16,
                      heal: 2, hpLoss: 2, spiritGain: 2, spiritLoss: 1, multi: 16,
                      wave: 200, bossWave: 400, time: 2, death: -2400, evac: 50 };
  function addReward(obs) {
    const w = B.rewardWeights;
    let mats = 0;
    for (const k in obs.materials) mats += obs.materials[k];
    let spSum = 0;
    for (const s of obs.spirits) spSum += Math.max(0, s.hp || 0);
    const m = {
      kills: obs.kills, wave: obs.wave, mats, spSum,
      hp: obs.player ? obs.player.hp : 0, done: obs.done, frame: obs.frame,
    };
    const parts = {};
    let r = 0;
    if (lastM) {
      parts.damage = dmgEvt.total * w.dmgMon;   // 实际伤害事件累计（含木灵/召唤物）
      parts.boss = dmgEvt.boss * w.dmgBoss;     // Boss 伤害额外加权，引导集火
      parts.kills = (m.kills - lastM.kills) * w.kills;                  // 击杀额外加成
      // Boss 波给双倍：过 Boss 波是主要目标
      const bossNow = !!(obs.boss && obs.boss.x !== null && obs.boss.hp > 0);
      parts.wave = (m.wave - lastM.wave) * (bossNow ? (w.bossWave || w.wave * 2) : w.wave);
      const dm = m.mats - lastM.mats;                                   // 拾取权重高于消耗
      parts.materials = dm >= 0 ? dm * w.matGain : dm * w.matLoss;
      parts.hp = -Math.max(0, lastM.hp - m.hp) * w.hpLoss + Math.max(0, m.hp - lastM.hp) * w.heal;
      parts.spirit = -Math.max(0, lastM.spSum - m.spSum) * w.spiritLoss   // 木灵掉血
                   + Math.max(0, m.spSum - lastM.spSum) * w.spiritGain;   // 木灵成长/治愈
      parts.time = -w.time * Math.max(0, m.frame - lastM.frame) / 60;
      // 命中归因：每个伤害事件归给「施法时刻不晚于它、且最近的未结算法术」
      // 召唤物与持续伤害也更可能来自刚放的法术，避免错误强化很早的那一发
      if (pendCasts.length) {
        for (const et of dmgEvt.at) {
          let pick = null;
          for (const p of pendCasts) {
            if (!p.hit && p.born <= et && (!pick || p.born > pick.born)) pick = p;
          }
          if (pick) pick.hit = true;
        }
        let miss = 0;
        const keep = [];
        for (const p of pendCasts) {
          if (p.hit) continue;
          if (G.time > p.t) miss++; else keep.push(p);
        }
        pendCasts = keep;
        if (miss) { parts.miss = -w.miss * miss; B.stats.miss += miss; }
      }
      if (obs.done && !lastM.done) {
        parts.done = (obs.player && obs.player.hp > 0) ? w.evac : w.death;
      }
      // 一次结算打到多个目标：范围法术的额外收益
      if (hitSet.size > 1) {
        parts.multi = (hitSet.size - 1) * w.multi;
        B.stats.multi += hitSet.size - 1;
      }
      r = Object.values(parts).reduce((a, b) => a + b, 0);
    }
    hitSet.clear();
    dmgEvt.total = 0; dmgEvt.boss = 0; dmgEvt.at.length = 0;
    lastM = m;
    obs.reward = r2(r);
    obs.rewardParts = parts;
  }

  B.observe = () => snapshot();
  B.json = () => JSON.stringify(snapshot());
  B.setMask = fn => { B.mask = typeof fn === 'function' ? fn : null; };

  B.act = function (a) {
    if (!a || G.state !== 'PLAYING' || G.paused) return;
    if (a.move) {
      let dx = +a.move[0] || 0, dy = +a.move[1] || 0;
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
      if (dx || dy) { G.joy.active = true; G.joy.dx = dx * 55; G.joy.dy = dy * 55; }
      else { G.joy.active = false; G.joy.dx = 0; G.joy.dy = 0; }
    }
    if (a.mat && G.materials[a.mat] !== undefined) selectMaterial(a.mat);
    if (a.cast) {
      const t = String(a.cast).toUpperCase();
      if (CASTS.includes(t)) tryCastSpell(t);
    }
  };

  B.setManual = function (on) {
    B.manual = !!on;
    G.joy.active = false; G.joy.dx = 0; G.joy.dy = 0;
  };

  // 手动推进 n 帧；drawEvery=k 表示每 k 帧刷一次画面（1=每帧，0=不刷）
  B.renderEnabled = true;
  B.run = function (n = 1, drawEvery = 1) {
    if (!B.manual) B.setManual(true);
    const draw = B.renderEnabled && drawEvery > 0;
    for (let i = 0; i < n; i++) {
      _update();
      if (G.state !== 'PLAYING') { if (draw) render(); break; }
      if (draw && (i % drawEvery === 0 || i === n - 1)) render();
    }
    return snapshot();
  };

  // 手动推进 n 帧；draw=false 时批训练不刷新画面
  B.step = function (n = 1, draw = true) {
    if (!B.manual) B.setManual(true);
    for (let i = 0; i < n; i++) {
      _update();
      if (G.state !== 'PLAYING') break;
    }
    if (draw) render();
    return snapshot();
  };

  B.reset = function () {
    startGame();
    lastM = null;
    pendCasts = [];
    G.joy.active = false; G.joy.dx = 0; G.joy.dy = 0;
    return snapshot();
  };

  // 默认自动开局，?autostart=0 关闭
  if (new URLSearchParams(location.search).get('autostart') !== '0') startGame();

  // WebSocket 流：页面推观测，服务端推动作/步进
  const params = new URLSearchParams(location.search);
  if (params.get('agent') === '1') {
    // 只加载一份策略，避免两套同时驱动游戏帧；默认规则，?policy=ppo 走 PPO
    const ppo = params.get('policy') === 'ppo';
    window.__rlPolicy = ppo ? 'ppo' : 'rule';
    const load = (src, next) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = s.onerror = next || (() => {});
      document.body.appendChild(s);
    };
    if (ppo) load('AGENT/RL/rl_ppo_policy.js', () => load('AGENT/RL/rl_ppo.js'));
    else if (window.RL_Q || window.RL_NN || window.RL_TEACH || /[?&]rl_(q|nn)=1/.test(location.search))
      load('AGENT/RL/rl_td.js', () => load('AGENT/rl_agent.js'));   // Q/NN/教师模式先加载 TD 内核
    else load('AGENT/rl_agent.js');
  }
  const wsUrl = params.get('bridge');
  if (wsUrl) {
    const every = Math.max(1, Number(params.get('every')) || 1);
    const _draw = render;
    let sock = null, frames = 0;

    const connect = () => {
      try { sock = new WebSocket(wsUrl); } catch (e) { setTimeout(connect, 1000); return; }
      sock.onopen = () => { B.ws = true; sock.send(JSON.stringify({ type: 'hello', version: B.version, arena: { w: W, h: H } })); };
      sock.onclose = () => { B.ws = false; setTimeout(connect, 1000); };
      sock.onmessage = ev => {
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.cmd === 'reset') B.reset();
        else if (m.cmd === 'step') B.step(m.n || 1);
        else if (m.cmd === 'manual') B.setManual(m.on);
        else B.act(m.action || m);
      };
    };
    connect();

    render = function () {
      _draw();
      if (sock && sock.readyState === 1 && (frames++ % every === 0)) {
        sock.send(JSON.stringify({ type: 'obs', obs: snapshot() }));
      }
    };
  }
})();
