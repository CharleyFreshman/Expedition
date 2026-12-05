// 以 index_v1.2.html 为准生成 test_dev.html（纯享开发页）
// 在 dev 版基础上补入 abyss 的光元素（不启用黑幕）：光系四法术 / 雷→光→冰 / 光子穿透
// 纯享：材料99、全法术解锁、只打 Boss、v3 Boss 表
// 用法：node make/make_dev.js
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'index_v1.2.html'), 'utf8').replace(/\r\n/g, '\n');

const patches = [
  {
    id: 'start-panel',
    find: `      <b style="color:#ff6b35">火</b> 克 <b style="color:#67f959">木</b> │
      <b style="color:#67f959">木</b> 克 <b style="color:#dfb705">土</b> │
      <b style="color:#dfb705">土</b> 克 <b style="color:#b84bf7">雷</b><br>
      <b style="color:#b84bf7">雷</b> 克 <b style="color:#ffffff">冰</b> │
      <b style="color:#ffffff">冰</b> 克 <b style="color:#38a4fc">水</b> │
      <b style="color:#65b8fc">水</b> 克 <b style="color:#ff6b35">火</b>`,
    repl: `      <b style="color:#ff6b35">火</b> 克 <b style="color:#67f959">木</b> │
      <b style="color:#67f959">木</b> 克 <b style="color:#dfb705">土</b> │
      <b style="color:#dfb705">土</b> 克 <b style="color:#b84bf7">雷</b> |
      <b style="color:#b84bf7">雷</b> 克 <b style="color:#f9fd02">光</b><br>
      <b style="color:#f9fd02">光</b> 克 <b style="color:#e6fdff">冰</b> │
      <b style="color:#e6fdff">冰</b> 克 <b style="color:#38a4fc">水</b> |
      <b style="color:#65b8fc">水</b> 克 <b style="color:#ff6b35">火</b>`,
  },
  {
    id: 'start-keys',
    find: `移动: WASD / 上下左右；施法: 鼠标绘制轨迹；<br>切换材料: 数字1~6或鼠标点击`,
    repl: `移动: WASD / 上下左右；施法: 鼠标绘制轨迹；<br>切换材料: 数字1~7或鼠标点击`,
  },
  {
    id: 'light-elem',
    find: `  ice:     { name:'冰', color:'#e6fdff', icon:'\\u2744' },`,
    repl: `  light:   { name:'光', color:'#f9fd02', icon:'💡' },
  ice:     { name:'冰', color:'#e6fdff', icon:'\\u2744' },`,
  },
  {
    id: 'elem-keys',
    find: `const ELEM_KEYS = ['fire','wood','earth','thunder','ice','water'];`,
    repl: `const ELEM_KEYS = ['fire','wood','earth','thunder','light','ice','water'];`,
  },
  {
    id: 'mat-keys',
    find: `  if (n >= 1 && n <= 6) selectMaterial(ELEM_KEYS[n-1]);`,
    repl: `  if (n >= 1 && n <= ELEM_KEYS.length) selectMaterial(ELEM_KEYS[n-1]);`,
  },
  {
    id: 'help-1',
    find: `      <b style="color:#e6fdff">冰</b> 投掷 减速 │ <b style="color:#65b8fc">水</b> 线段 近程
    </p>`,
    repl: `      <b style="color:#e6fdff">冰</b> 投掷 减速 │ <b style="color:#65b8fc">水</b> 线段 近程<br>
      <b style="color:#f9fd02">光</b> 投掷 穿透 沿途留光
    </p>`,
  },
  {
    id: 'help-2',
    find: `      <b style="color:#65b8fc">水</b> 治疗领域 持续回血
    </p>`,
    repl: `      <b style="color:#65b8fc">水</b> 治疗领域 持续回血<br>
      <b style="color:#f9fd02">光</b> 入圈即伤 照明60s
    </p>`,
  },
  {
    id: 'help-3',
    find: `      <b style="color:#e6fdff">冰</b> 增伤 强化控制 | <b style="color:#65b8fc">水</b> 增伤 治疗加成
    </p>`,
    repl: `      <b style="color:#e6fdff">冰</b> 增伤 强化控制 | <b style="color:#65b8fc">水</b> 增伤 治疗加成<br>
      <b style="color:#f9fd02">光</b> 增伤 照明延长 随身照明
    </p>`,
  },
  {
    id: 'help-4',
    find: `      <b style="color:#e6fdff">冰</b> 叠层高额爆发 │ <b style="color:#65b8fc">水</b> 持续伤害牵引
    </p>`,
    repl: `      <b style="color:#e6fdff">冰</b> 叠层高额爆发 │ <b style="color:#65b8fc">水</b> 持续伤害牵引<br>
      <b style="color:#f9fd02">光</b> 持续指向伤害
    </p>`,
  },
  {
    id: 'light-1-2',
    find: `const SPELLS = [
  // === LINE (1星) 单体法术 ===`,
    repl: `const SPELLS = [
  // 光系：1星光子（穿透） / 2星灯塔（入圈即伤，60s）
  { id:'light_line',   name:'光子',   elem:'light', gesture:'LINE',   cost:1, type:'photon', dmg:2, r:8, range:3*UNIT, lightR:0.75*UNIT, lightLife:120 },
  { id:'light_circle', name:'灯塔',   elem:'light', gesture:'CIRCLE', cost:2, type:'beacon', dmg:3, radius:1*UNIT, dur:60*60 },
  // === LINE (1星) 单体法术 ===`,
  },
  {
    id: 'light-chevron',
    find: `  { id:'ice_chevron',     name:'寒霜降',   elem:'ice',     gesture:'CHEVRON', cost:2, dur:600, cd:180, desc:'冰伤+50% 控制+50%' },`,
    repl: `  { id:'ice_chevron',     name:'寒霜降',   elem:'ice',     gesture:'CHEVRON', cost:2, dur:600, cd:180, desc:'冰伤+50% 控制+50%' },
  { id:'light_chevron',   name:'熠熠生辉', elem:'light',   gesture:'CHEVRON', cost:2, dur:600, cd:180, desc:'光伤+50% 照明+30s' },`,
  },
  {
    id: 'light-4',
    find: `  { id:'ice_zig',     name:'绝对零度',        elem:'ice',     gesture:'ZIGZAG', cost:4, cd:360, type:'blizzard', dmg:4, radius:2.5*UNIT, freezeMon:4*60, freezeBoss:4*60 },`,
    repl: `  { id:'ice_zig',     name:'绝对零度',        elem:'ice',     gesture:'ZIGZAG', cost:4, cd:360, type:'blizzard', dmg:4, radius:2.5*UNIT, freezeMon:4*60, freezeBoss:4*60 },
  { id:'light_zig',   name:'伽马射线', elem:'light', gesture:'ZIGZAG', cost:4, cd:360, type:'gamma', dmg:2, len:4*UNIT, radian:Math.PI/6, dur:300 },`,
  },
  {
    id: 'counters',
    find: `const COUNTERS = {
  fire: 'wood', wood: 'earth', earth: 'thunder',
  thunder: 'ice', ice: 'water', water: 'fire',
};`,
    repl: `const COUNTERS = {   // 火→木→土→雷→光→冰→水→火
  fire: 'wood', wood: 'earth', earth: 'thunder',
  thunder: 'light', light: 'ice', ice: 'water', water: 'fire',
};`,
  },
  {
    id: 'init-materials',
    find: `  G.materials = { fire:5, water:5, earth:5, wood:5, thunder:5, ice:5 };  // 初始材料`,
    repl: `  G.materials = { fire:5, water:5, earth:5, wood:5, thunder:5, light:5, ice:5 };  // 初始材料`,
  },
  // 光系施放入口（1/2星）
  {
    id: 'cast-light',
    find: `function castSpell(spell) {
  const p = G.player;
  if (spell.type === 'instant') {`,
    repl: `function addLightUp(x, y, r, life, col, follow) {   // 光系照明（dev 无黑幕，仅 3 星增效用）
  if (!G.lights) G.lights = [];
  G.lights.push({ x, y, r, life, maxLife: life, col: col || '255,224,130', follow: !!follow });
}
function castLight(spell) {   // 返回 true 表示已由光系接管
  const p = G.player;
  if (spell.type === 'photon') {   // 光子：穿透投掷物
    const target = findNearestEnemy(p.x, p.y, spell.range);
    const ang = target ? angle(target, p) : (p.facing || 0);
    G.projectiles.push({
      x:p.x, y:p.y, vx:Math.cos(ang)*6, vy:Math.sin(ang)*6, cost:0,
      dmg:spell.dmg, elem:'light', r:spell.r, pierce:true, life:120,
      ally:true, hitSet:new Set(), ang, lightR:spell.lightR, lightLife:spell.lightLife, trailT:0,
    });
    return true;
  }
  if (spell.type === 'beacon') {   // 灯塔：1u 圆，进入即伤 3，离开可重算，60s
    if (!G.beacons) G.beacons = [];
    G.beacons.push({ x:p.x, y:p.y, r:spell.radius, life:spell.dur, maxLife:spell.dur, inside:new Set() });
    addParticles(p.x, p.y, ELEMENTS.light.color, 25, 4, 40);
    return true;
  }
  return false;
}
function castSpell(spell) {
  const p = G.player;
  if (castLight(spell)) return true;   // 光系：光子 / 灯塔
  if (spell.type === 'instant') {`,
  },
  {
    id: 'cast-gamma',
    find: `function castEpicSpell(spell) {
  const p = G.player;`,
    repl: `function castEpicSpell(spell) {
  const p = G.player;
  if (spell.type === 'gamma') {   // 伽马射线：跟随人物转向的 15° 扇形，5s，每 0.5s 2 伤
    if (!G.gammas) G.gammas = [];
    G.gammas.push({ x:p.x, y:p.y, ang:p.facing || 0, r:spell.len, half:spell.radian/2,
                    dmg:spell.dmg, life:spell.dur });
    return true;
  }`,
  },
  {
    id: 'chevron-light',
    find: `      } else if (elem === 'thunder') { // 风驰电掣：移速+50%/层，由 move 实现
        addFloatText(G.player.x, G.player.y - G.player.r - 15, '加速', ELEMENTS.thunder.color);
      }`,
    repl: `      } else if (elem === 'thunder') { // 风驰电掣：移速+50%/层，由 move 实现
        addFloatText(G.player.x, G.player.y - G.player.r - 15, '加速', ELEMENTS.thunder.color);
      } else if (elem === 'light') {   // 熠熠生辉：所有照明 +30s，自身 1unit 光圈 30s
        for (const L of G.lights) L.life += 1800;
        for (const bc of G.beacons) bc.life += 1800;
        addLightUp(G.player.x, G.player.y, 1*UNIT, 1800, '255,245,157', true);
        addFloatText(G.player.x, G.player.y - G.player.r - 15, '照明+30s', ELEMENTS.light.color);
      }`,
  },
  // 穿透：命中不销毁（怪物按 hitSet 去重，避免逐帧重复伤害）
  {
    id: 'pierce-boss',
    find: `      } else if (G.boss && dist(pr, G.boss) < pr.r + G.boss.r) {`,
    repl: `      } else if (G.boss && !pr.hitSet.has(G.boss) && dist(pr, G.boss) < pr.r + G.boss.r) {`,
  },
  {
    id: 'pierce-boss-end',
    find: `        addProf(pr.elem);
        if (pr.split) splitEarth(pr);
        pr.life = 0;
      } else {`,
    repl: `        addProf(pr.elem);
        if (pr.split) splitEarth(pr);
        if (!pr.pierce) pr.life = 0;
      } else {`,
  },
  {
    id: 'pierce-mon',
    find: `        for (const e of G.enemies) {
          if (dist(pr, e) < pr.r + e.r) {`,
    repl: `        for (const e of G.enemies) {
          if (dist(pr, e) < pr.r + e.r && !pr.hitSet.has(e)) {`,
  },
  {
    id: 'pierce-mon-end',
    find: `            if (pr.split) splitEarth(pr);
            addProf(pr.elem);
            pr.life = 0; break;`,
    repl: `            if (pr.split) splitEarth(pr);
            addProf(pr.elem);
            if (!pr.pierce) { pr.life = 0; break; }`,
  },
];

let out = src;
for (const p of patches) {
  const n = out.split(p.find).length - 1;
  if (n !== 1) throw new Error(`锚点 ${p.id} 命中 ${n} 处，应为 1`);
  out = out.replace(p.find, p.repl);
}

// v3 Boss 表（纯享口径）：妖精/魔像狂暴散射，树灵不散射
const V3_BOSS = `const BOSS_TYPES = { // 木冰同时免疫+散射=无敌; 狂暴免疫属性不能克制召唤物
  evilFairy: {
    name: '堕落妖精', hp: 60, spd: 1.2, dmg: 6, r: 25, atkCD: 60, atkRange:6*UNIT,
    phases: [
      { hpPct: 1.0,  weak: 'earth',  elemMode: 'thunder', resist: 'ice',   phaseName: '雷',    immune: '',   summon: 'bat', summonCD: 360, spdMult: 1.0 },
      { hpPct: 0.60, weak: 'wood',   elemMode: 'earth', resist: 'thunder',  phaseName: '土',    immune: '',   summon: 'tree',     summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.20, weak: '',  resist: '',   phaseName: '狂暴',     elemMode: ['thunder', 'earth'],    immune: ['ice', 'thunder'],   summon: 'wolf',  summonCD: 240, spdMult: 1.5, scatter: true },
    ],
  },
  golem: {
    name: '深渊魔像', hp: 60, spd: 0.75, dmg: 8, r: 40, atkCD: 80, atkRange:6*UNIT,
    phases: [
      { hpPct: 1.0,  weak: 'ice',  elemMode: 'water',   resist: 'fire',  phaseName: '水', immune: '',  summon: 'slime',   summonCD: 360, spdMult: 1.0 },
      { hpPct: 0.65,  weak: 'thunder',  elemMode: 'ice',   resist: 'water', phaseName: '冰', immune: '', summon: 'iceshard', summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.30, weak: '',   resist: '',  phaseName: '狂暴',   elemMode: ['water', 'ice'],    immune: ['fire', 'water'], summon: 'bat',   summonCD: 240, spdMult: 1.5, scatter: true },
    ],
  },
  evilSpirit:{
    name: '腐化树灵', hp: 60, spd: 1, dmg: 10, r: 30, atkCD: 100, atkRange:1*UNIT,
    phases: [
      { hpPct: 1.0,  weak: 'fire', elemMode: 'wood',  resist: 'earth', phaseName: '木',  immune: '', summon: 'wolf', summonCD: 360, spdMult: 1.0 },
      { hpPct: 0.70, weak: 'water',  elemMode: 'fire',   resist: 'wood',  phaseName: '火', immune: '',  summon: 'firebug',    summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.40, weak: '',   resist: '',  phaseName: '狂暴',   elemMode: ['wood', 'fire'],    immune: ['earth', 'wood'], summon: 'tree',   summonCD: 240, spdMult: 1.5 , scatter: false },
    ],
  }
};`;
{
  const s = out.indexOf('const BOSS_TYPES = {');
  const e = out.indexOf('\n};', s);
  if (s < 0 || e < 0) throw new Error('找不到 BOSS_TYPES');
  out = out.slice(0, s) + V3_BOSS + out.slice(e + 3);
}

// 开发覆盖层：光系运行/绘制 + 纯享测试面板
const overlay = `
<script>
/* 纯享覆盖层：由 make/make_dev.js 生成，勿手改 */
(() => {
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.style.textAlign = 'center';
  panel.innerHTML = '<h3>纯享</h3><p>全法术解锁 · 材料99 · 只打Boss · 光系已并入</p>';
  document.getElementById('start-btn').closest('.panel').before(panel);

  G.lights = []; G.beacons = []; G.gammas = [];

  function inCone(g, t) {
    const dx = t.x - g.x, dy = t.y - g.y;
    const d = Math.hypot(dx, dy);
    if (d > g.r + t.r) return false;
    let da = Math.atan2(dy, dx) - g.ang;
    while (da > Math.PI) da -= TAU;
    while (da < -Math.PI) da += TAU;
    return Math.abs(da) < g.half + Math.atan2(t.r, Math.max(1, d));
  }

  function updateLightSystems() {
    for (const pr of G.projectiles) {   // 光子拖尾照明
      if (!pr.lightR) continue;
      if ((pr.trailT = (pr.trailT || 0) + 1) % 8 === 0) addLightUp(pr.x, pr.y, pr.lightR, pr.lightLife);
    }
    for (let i = G.lights.length-1; i >= 0; i--) {
      const L = G.lights[i];
      if (L.follow && G.player) { L.x = G.player.x; L.y = G.player.y; }
      if (--L.life <= 0) G.lights.splice(i, 1);
    }
    const buff = getBuff('light');
    for (let i = G.beacons.length-1; i >= 0; i--) {
      const bc = G.beacons[i];
      bc.life--;
      for (const e of G.enemies) {
        const inside = dist(e, bc) < bc.r + e.r;
        if (inside && !bc.inside.has(e)) { bc.inside.add(e); damageEnemy(e, 3 * buff, 'light'); }
        else if (!inside) bc.inside.delete(e);
      }
      if (G.boss) {
        const inside = dist(G.boss, bc) < bc.r + G.boss.r;
        if (inside && !bc.inside.has(G.boss)) { bc.inside.add(G.boss); damageBoss(3 * buff, 'light'); }
        else if (!inside) bc.inside.delete(G.boss);
      }
      if (bc.life <= 0) G.beacons.splice(i, 1);
    }
    for (let i = G.gammas.length-1; i >= 0; i--) {
      const g = G.gammas[i];
      if (--g.life <= 0) { G.gammas.splice(i, 1); continue; }
      g.x = G.player.x; g.y = G.player.y; g.ang = G.player.facing || 0;
      if (!g.hit) g.hit = new Map();
      const fresh = (t) => {
        const last = g.hit.get(t);
        if (last !== undefined && G.time - last < 30) return false;
        g.hit.set(t, G.time);
        return true;
      };
      for (const e of G.enemies) if (inCone(g, e) && fresh(e)) damageEnemy(e, g.dmg * buff, 'light');
      if (G.boss && inCone(g, G.boss) && fresh(G.boss)) damageBoss(g.dmg * buff, 'light');
    }
  }

  function drawBeacons() {
    for (const bc of G.beacons) {
      const blink = bc.life < 300 && Math.floor((300 - bc.life) / 30) % 2;
      ctx.save();
      ctx.translate(bc.x, bc.y);
      ctx.globalAlpha = blink ? 0.35 : 1;
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 16);
      g.addColorStop(0, 'rgba(255,244,190,0.85)');
      g.addColorStop(1, 'rgba(255,213,79,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, 16, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff6c8';
      ctx.save();
      ctx.rotate(G.time * 0.02);
      ctx.beginPath();
      ctx.moveTo(0, -6); ctx.lineTo(3.5, 0); ctx.lineTo(0, 6); ctx.lineTo(-3.5, 0);
      ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.restore();
    }
  }

  function drawGamma() {
    for (const g of G.gammas) {
      const grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.r);
      grad.addColorStop(0, 'rgba(255,246,200,0.55)');
      grad.addColorStop(1, 'rgba(255,213,79,0.05)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(g.x, g.y);
      ctx.arc(g.x, g.y, g.r, g.ang - g.half, g.ang + g.half);
      ctx.closePath(); ctx.fill();
    }
  }

  const _update = update;
  update = function () {
    _update();
    if (G.state !== 'PLAYING' || G.paused) return;
    updateLightSystems();
  };

  const _render = render;
  render = function () {
    _render();
    if (G.state !== 'PLAYING') return;
    const sx = G.shake > 0.5 ? (Math.random()-0.5)*G.shake : 0;
    const sy = G.shake > 0.5 ? (Math.random()-0.5)*G.shake : 0;
    ctx.save(); ctx.translate(sx, sy);
    drawBeacons(); drawGamma();
    ctx.restore();
  };

  // 纯享：材料99、全法术解锁、直接进 Boss 关
  const _startGame = startGame;
  startGame = function () {
    _startGame();
    G.materials = { fire:99, water:99, earth:99, wood:99, thunder:99, light:99, ice:99 };
    G.lights = []; G.beacons = []; G.gammas = [];
    updateMaterialUI();
    G.enhanceUnlocked = ENHANCE_SPELLS.map(s => s.id).concat(Epic_SPELLS.map(s => s.id));
    G.enhanceDropped = G.enhanceUnlocked.slice();
    startNextWave();
    showFeedback('纯享：全法术解锁 · Boss纯享版', '#4fc3f7');
  };

  const _startNextWave = startNextWave;
  startNextWave = function () {
    G.wave = (Math.floor(G.wave / BOSS_INTERVAL) + 1) * BOSS_INTERVAL - 1;
    _startNextWave();
  };

  // 击杀 Boss 不升冒险等级；撤离间隔 20s → 10s
  const _onBossDeath = onBossDeath;
  onBossDeath = function () {
    const lv = G.adventureLevel;
    _onBossDeath();
    G.adventureLevel = lv;
    saveAdventureLevel();
    G.waveCD = 600;
    showFeedback('Boss被击败，可提前撤离！', '#4fc3f7');
  };

  // 测试面板
  const style = document.createElement('style');
  style.textContent =
    '#test-panel{position:fixed;left:8px;bottom:64px;z-index:60;display:flex;gap:4px;align-items:center;flex-wrap:wrap;' +
    'font-size:11px;color:#888;background:rgba(0,0,0,.45);padding:4px 6px;border:1px solid #333;border-radius:8px}' +
    '#test-panel button{padding:4px 8px;margin:0;font-size:12px;background:rgba(255,255,255,.08);' +
    'border:1px solid #555;border-radius:5px;color:#ddd}' +
    '#test-panel button:hover{background:rgba(79,195,247,.25)}';
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.id = 'test-panel';
  bar.innerHTML =
    '<button data-boss="evilFairy">妖精</button>' +
    '<button data-boss="golem">魔物</button>' +
    '<button data-boss="evilSpirit">树灵</button>' +
    '<button data-act="mats">材料99</button>' +
    '<button data-act="clear">清场</button>';
  document.body.appendChild(bar);

  bar.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      if (G.state !== 'PLAYING') return;
      if (btn.dataset.boss) {
        G.enemies = []; G.boss = null; G.projectiles = []; G.epicZones = []; G.pendingCasts = [];
        spawnBoss(btn.dataset.boss);
        G.waveActive = true; G.spawnQueue = [];
        document.getElementById('wave-tag').textContent = '测试Boss';
        showFeedback('测试：' + BOSS_TYPES[btn.dataset.boss].name, '#f44336');
      } else if (btn.dataset.act === 'mats') {
        ELEM_KEYS.forEach(k => G.materials[k] = 99);
        updateMaterialUI();
        showFeedback('材料已补满', '#4fc3f7');
      } else if (btn.dataset.act === 'clear') {
        G.enemies = []; G.boss = null; G.projectiles = [];
        showFeedback('已清场', '#888');
      }
    });
  });
})();
</script>
`;

out = out
  .replace('<body>', "<body>\n<script>window.GAME_NS='test_';</script>")
  .replace('</body>', overlay + '</body>');

// 标题
{
  const h1 = '<h1>魔法轨迹 · V1.2 Lite</h1>';
  if (!out.includes(h1)) throw new Error('index_v1.2 标题已变，请同步 make_dev.js');
  out = out
    .replace('<title>魔法轨迹 · V1.2 Lite</title>', '<title>魔法轨迹 · 纯享</title>')
    .replace(h1, '<h1>魔法轨迹 · 纯享</h1>')
    .replace('<p class="subtitle">MAHO TRACE</p>', '<p class="subtitle">MAHO TRACE · EDEN</p>');
}

fs.writeFileSync(path.join(root, 'test_dev.html'), out);
console.log('test_dev.html 已生成 (v3)');
