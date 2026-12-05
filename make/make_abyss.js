// 以 index_v1.2.html 为准生成 test_abyss.html（冥河关卡）
// 全黑+灯光 / 元素 雷-光-冰 / 光系四法术 / 浮光蝣 / Boss 奈落之影（替换深渊魔像）
// 用法：node make/make_abyss.js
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
      <b style="color:#65b8fc">水</b> 克 <b style="color:#ff6b35">火</b><br>
      <span style="color:#888">全图漆黑，照明只来自光法术与浮光蝣</span>`,
  },
  {
    id: 'start-keys',
    find: `移动: WASD / 上下左右；施法: 鼠标绘制轨迹；<br>切换材料: 数字1~6或鼠标点击`,
    repl: `移动: WASD / 上下左右；施法: 鼠标绘制轨迹；<br>切换材料: 数字1~7或鼠标点击`,
  },
  {
    id: 'light-elem',
    find: `  ice:     { name:'冰', color:'#e6fdff', icon:'\\u2744' },`,
    repl: `  ice:     { name:'冰', color:'#e6fdff', icon:'\\u2744' },
  light:   { name:'光', color:'#f9fd02', icon:'💡' },`,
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
    find: `      <b style="color:#dfb705">土</b> 增伤 护盾加固 | <b style="color:#b84bf7">雷</b> 增伤 加量加速<br>
      <b style="color:#e6fdff">冰</b> 增伤 强化控制 | <b style="color:#65b8fc">水</b> 增伤 治疗加成
    </p>`,
    repl: `      <b style="color:#dfb705">土</b> 增伤 护盾加固 | <b style="color:#b84bf7">雷</b> 增伤 加量加速<br>
      <b style="color:#e6fdff">冰</b> 增伤 强化控制 | <b style="color:#65b8fc">水</b> 增伤 治疗加成<br>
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
    id: 'default-mat',
    find: `  selectedMat: 'fire',`,
    repl: `  selectedMat: 'thunder',`,
  },
  {
    id: 'light-1-2',
    find: `const SPELLS = [
  // === LINE (1星) 单体法术 ===`,
    repl: `const SPELLS = [
  // 光系：1星光子（穿透+照明拖尾） / 2星灯塔（进入即伤，60s）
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
  { id:'light_zig',  name:'伽马射线',  elem:'light',  gesture:'ZIGZAG', cost:4, cd:360, type:'gamma',   dmg:2, len:4*UNIT, radian:Math.PI/6, dur:300 },`,
  },
  {
    id: 'init-materials',
    find: `  G.materials = { fire:5, water:5, earth:5, wood:5, thunder:5, ice:5 };  // 初始材料`,
    repl: `  G.materials = { thunder:5, light:5, ice:5, fire:5, wood:5, earth:5, water:5 };  // 深渊：光与原有六系并存`,
  },
  {
    id: 'wave-ignore-glimmer',
    find: `  } else if (G.enemies.length === 0) {
    waveComplete();
  }`,
    repl: `  } else if (G.enemies.every(e => e.type === 'glimmer')) {   // 浮光蝣不算清波条件
    waveComplete();
  }`,
  },
  {
    id: 'glowbug',
    find: `  iceshard:{ name:'雪怪',    elem:'ice',     hp:4, spd:1.0, dmg:3, r:16, drop:'ice',     ai:'charge'  },`,
    repl: `  iceshard:{ name:'雪怪',    elem:'ice',     hp:4, spd:1.0, dmg:3, r:16, drop:'ice',     ai:'charge'  },
  glimmer: { name:'浮光蝣',   elem:'light',   hp:2, spd:1.2, dmg:2, r:11, drop:'light',   ai:'flee'   },`,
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
    id: 'boss-abyss',
    find: `  golem: {
    name: '深渊魔像', hp: 60, spd: 0.75, dmg: 8, r: 40, atkCD: 80, atkRange:6*UNIT,
    phases: [
      { hpPct: 1.0,  weak: 'ice',  elemMode: 'water',   resist: 'fire',  phaseName: '水', immune: '',  summon: 'slime',   summonCD: 360, spdMult: 1.0 },
      { hpPct: 0.65,  weak: 'thunder',  elemMode: 'ice',   resist: 'water', phaseName: '冰', immune: '', summon: 'iceshard', summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.30, weak: '',   resist: '',  phaseName: '狂暴',   elemMode: ['water', 'ice'],    immune: ['fire', 'water'], summon: 'bat',   summonCD: 240, spdMult: 1.5, scatter: false },
    ],
  },`,
    repl: `  golem: {   // 奈落之影：数值复制深渊魔像，属性 水→冰→光
    name: '奈落之影', hp: 60, spd: 0.75, dmg: 8, r: 40, atkCD: 80, atkRange:6*UNIT,
    phases: [
      { hpPct: 1.0,  weak: 'ice',  elemMode: 'water',   resist: 'fire',  phaseName: '水', immune: '',  summon: 'slime',   summonCD: 360, spdMult: 1.0 },
      { hpPct: 0.65,  weak: 'light',  elemMode: 'ice',   resist: 'water', phaseName: '冰', immune: '', summon: 'iceshard', summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.30, weak: '',   resist: '',  phaseName: '光',   elemMode: ['ice', 'light'],    immune: ['fire', 'water'], summon: 'bat',   summonCD: 240, spdMult: 1.5, scatter: false },
    ],
  },`,
  },
  {
    id: 'no-light-crystal',
    find: `  const dropElem = pick(ELEM_KEYS);`,
    repl: `  const dropElem = pick(ELEM_KEYS.filter(k => k !== 'light'));   // 光水晶只由浮光蝣产出`,
  },
  {
    id: 'light-drop',
    find: `function onEnemyDeath(e) {
  const t = ENEMY_TYPES[e.type];
  G.score += t.hp;`,
    repl: `function onEnemyDeath(e) {
  const t = ENEMY_TYPES[e.type];
  if (t.drop === 'light') G.crystals.push({ x:e.x, y:e.y, elem:'light', r:10, pulse:0 });   // 必掉
  G.score += t.hp;`,
  },
  {
    id: 'flee-ai',
    find: `    } else if (t.ai === 'swarm') {  // 蜂群波浪`,
    repl: `    } else if (t.ai === 'flee') {  // 浮光蝣：不锁敌，2unit 内反向逃逸，否则游荡
      let threat = null, td = 2*UNIT;
      for (const c of G.treeSpirits.concat([p])) {
        const dd = dist(e, c);
        if (dd < td) { td = dd; threat = c; }
      }
      if (threat) {
        const a = Math.atan2(e.y-threat.y, e.x-threat.x);
        e.vx = lerp(e.vx, Math.cos(a)*spd*1.5, 0.2);
        e.vy = lerp(e.vy, Math.sin(a)*spd*1.5, 0.2);
      } else {
        e.wanderA = (e.wanderA || rand(0, TAU)) + rand(-0.15, 0.15);
        e.vx = lerp(e.vx, Math.cos(e.wanderA)*spd*0.5, 0.05);
        e.vy = lerp(e.vy, Math.sin(e.wanderA)*spd*0.5, 0.05);
      }
      e.facing = Math.atan2(e.vy, e.vx) || 0;
    } else if (t.ai === 'swarm') {  // 蜂群波浪`,
  },
  {
    id: 'boss-shape',
    find: `  } else if (b.type === 'golem') {
    ctx.fillStyle = 'rgba(200,200,255,0.5)';
    for (const a of [Math.PI*0.25, Math.PI*0.75, Math.PI*1.25, Math.PI*1.75]) {
      ctx.beginPath();
      ctx.moveTo(Math.cos(a)*b.r*0.6, Math.sin(a)*b.r*0.6);
      ctx.lineTo(Math.cos(a)*b.r*1.2, Math.sin(a)*b.r*1.2 - 8);
      ctx.lineTo(Math.cos(a)*b.r*0.6 + Math.cos(a+0.5)*8, Math.sin(a)*b.r*0.6 + Math.sin(a+0.5)*8);
      ctx.fill();
    }
  }`,
    repl: `  } else if (b.type === 'golem') {   // 奈落之影：暗影触手 + 深渊核
    ctx.strokeStyle = 'rgba(18,10,28,0.92)';
    ctx.lineWidth = 6; ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const a = i/6*TAU + Math.sin(G.time*0.02 + i)*0.25;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a)*b.r*0.5, Math.sin(a)*b.r*0.5);
      ctx.quadraticCurveTo(Math.cos(a+0.35)*b.r*1.1, Math.sin(a+0.35)*b.r*1.1,
                           Math.cos(a+0.1)*b.r*1.5, Math.sin(a+0.1)*b.r*1.5);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,240,180,0.8)';
    ctx.beginPath(); ctx.arc(0, 0, b.r*0.32, 0, TAU); ctx.fill();
  }`,
  },
  // 光系施放入口（1/2星）
  {
    id: 'cast-light',
    find: `function castSpell(spell) {
  const p = G.player;
  if (spell.type === 'instant') {`,
    repl: `function addLightUp(x, y, r, life, col, follow) {   // 光系照明（深渊）
  if (!G.lights) G.lights = [];
  G.lights.push({ x, y, r, life, maxLife: life, col: col || '255,224,130', follow: !!follow });
}
function castLight(spell) {   // 返回 true 表示已由光系接管
  const p = G.player;
  if (spell.type === 'photon') {   // 光子：穿透投掷物，沿途留 0.75u 照明
    const target = findNearestEnemy(p.x, p.y, spell.range);
    const ang = angle(target, p);
    G.projectiles.push({
      x:p.x, y:p.y, vx:Math.cos(ang)*6, vy:Math.sin(ang)*6, cost:spell.cost || 0,
      dmg:spell.dmg, elem:'light', r:spell.r, pierce:true, life:spell.lightLife,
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
  // 光系施放入口（4星）
  {
    id: 'cast-gamma',
    find: `function castEpicSpell(spell) {
  const p = G.player;`,
    repl: `function castEpicSpell(spell) {
  const p = G.player;
  if (spell.type === 'gamma') {   // 伽马射线：随人物转向的 15° 扇形，5s，每 0.5s 2 伤
    G.gammas.push({ x:p.x, y:p.y, ang:p.facing, r:spell.len, half:spell.radian/2,
                    dmg:spell.dmg, life:spell.dur, tickT:0, follow:true });
    return true;
  }`,
  },
  // 3星：照明物 +30s，自身生成 1unit 光圈 30s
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
  // 穿透：命中不销毁
  {
    id: 'pierce-cond',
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
  if (!out.includes(p.find)) throw new Error('找不到锚点: ' + p.id);
  out = out.replace(p.find, p.repl);
}

// 深渊覆盖层：光系系统 + 全黑遮罩 + 浮光蝣刷新
const overlay = `
<script>
/* 深渊覆盖层：由 make/make_abyss.js 生成，勿手改 */
(() => {
  // 开局说明
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.style.textAlign = 'center';
  panel.innerHTML = '<h3>冥河</h3><p>全图漆黑，照明来自光法术与浮光蝣。</p>';
  document.getElementById('start-btn').closest('.panel').before(panel);

  const LIGHT_CENTER_R = 1 * UNIT;
  const LIGHT_BUG_R = 0.5 * UNIT;
  const GLOW_RATIO = 1.6;    // 渐变半径 = 光圈 × 1.6，外侧留 20% 余光
  const EDGE_ALPHA = 0.8;

  G.lights = [];    // {x,y,r,life}
  G.beacons = [];   // 灯塔
  G.gammas = [];    // 伽马射线
  G.glimmerT = 0;

  function inCone(g, t) {
    const dx = t.x - g.x, dy = t.y - g.y;
    const d = Math.hypot(dx, dy);
    if (d > g.r + t.r) return false;
    let da = Math.atan2(dy, dx) - g.ang;
    while (da > Math.PI) da -= TAU;
    while (da < -Math.PI) da += TAU;
    return Math.abs(da) < g.half + Math.atan2(t.r, Math.max(1, d));
  }

  function updateAbyss() {
    // 光子拖尾照明
    for (const pr of G.projectiles) {
      if (!pr.lightR) continue;
      if ((pr.trailT = (pr.trailT || 0) + 1) % 8 === 0) addLightUp(pr.x, pr.y, pr.lightR, pr.lightLife, '255,224,130');
    }
    // 照明衰减（follow 的跟随玩家）
    for (let i = G.lights.length-1; i >= 0; i--) {
      const L = G.lights[i];
      if (L.follow && G.player) { L.x = G.player.x; L.y = G.player.y; }
      if (--L.life <= 0) G.lights.splice(i, 1);
    }
    // 灯塔：进入即伤，离开可重算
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
    // 伽马射线：每个敌人各自 0.5s 结算一次（扫到即结算，不等全局节拍）
    for (let i = G.gammas.length-1; i >= 0; i--) {
      const g = G.gammas[i];
      if (--g.life <= 0) { G.gammas.splice(i, 1); continue; }
      g.x = G.player.x; g.y = G.player.y; g.ang = G.player.facing;   // 跟随人物转向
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
    // 浮光蝣：每 12s 一只，上限 5
    let n = 0;
    for (const e of G.enemies) if (e.type === 'glimmer') n++;
    if (++G.glimmerT >= 720 && n < 5) { G.glimmerT = 0; spawnEnemy('glimmer'); }
  }

  let dcv = null, dctx = null;
  function darkSurface() {
    if (!dcv || dcv.width !== W || dcv.height !== H) {
      dcv = document.createElement('canvas');
      dcv.width = W; dcv.height = H;
      dctx = dcv.getContext('2d');
    }
    return dctx;
  }

  function lightSources() {
    const lights = [{ x: W/2, y: H/2, r: LIGHT_CENTER_R, life: 1, col: '255,213,79' }];
    for (const e of G.enemies) if (e.type === 'glimmer') lights.push({ x: e.x, y: e.y, r: LIGHT_BUG_R, life: 1, col: '255,248,196' });
    for (const L of G.lights) lights.push(L);
    for (const bc of G.beacons) {
      if (bc.life < 300 && Math.floor((300 - bc.life) / 30) % 2) continue;   // 熄灭前 5s 每秒闪 1 次，共 5 次
      lights.push({ x: bc.x, y: bc.y, r: bc.r, life: 1, col: '179,229,252' });
    }
    return lights;
  }

  function drawDark() {
    const d = darkSurface();
    d.globalCompositeOperation = 'source-over';
    d.clearRect(0, 0, W, H);
    d.fillStyle = 'rgba(3,4,9,0.97)';
    d.fillRect(0, 0, W, H);
    d.globalCompositeOperation = 'destination-out';
    for (const L of lightSources()) {
      const R = L.r * GLOW_RATIO;
      const g = d.createRadialGradient(L.x, L.y, 0, L.x, L.y, R);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(L.r / R, 'rgba(0,0,0,1)');
      g.addColorStop(Math.min(1, L.r / R + 0.04), 'rgba(0,0,0,' + EDGE_ALPHA + ')');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g;
      d.beginPath(); d.arc(L.x, L.y, R, 0, TAU); d.fill();
    }
    d.globalCompositeOperation = 'source-over';
    ctx.drawImage(dcv, 0, 0);
  }

  // 地面光斑：铺在场景之下，人物不被光染色
  function drawFloorLight() {
    for (const L of lightSources()) {
      const R = L.r * GLOW_RATIO;
      const col = L.col || '255,244,200';
      const g = ctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, R);
      g.addColorStop(0, 'rgba(' + col + ',0.60)');
      g.addColorStop(L.r / R, 'rgba(' + col + ',0.34)');
      g.addColorStop(1, 'rgba(' + col + ',0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(L.x, L.y, R, 0, TAU); ctx.fill();
    }
    const cg = ctx.createRadialGradient(W/2, H/2, 0, W/2, H/2, 30);
    cg.addColorStop(0, 'rgba(255,244,200,0.95)');
    cg.addColorStop(1, 'rgba(255,213,79,0)');
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.arc(W/2, H/2, 30, 0, TAU); ctx.fill();
  }

  // 灯塔：平面图标，不做立体、不挡视野（范围由地面光斑体现）
  function drawBeacons() {
    for (const bc of G.beacons) {
      const blink = bc.life < 300 && Math.floor((300 - bc.life) / 30) % 2;   // 5s 内闪 5 次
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

  // 渲染分层与午夜一致：角色层在黑幕下，水晶/特效/投射物在黑幕上
  render = function () {
    const sx = G.shake > 0.5 ? (Math.random()-0.5)*G.shake : 0;
    const sy = G.shake > 0.5 ? (Math.random()-0.5)*G.shake : 0;
    ctx.fillStyle = '#03040a';
    ctx.fillRect(0, 0, W, H);
    drawGrid(sx, sy);
    ctx.save(); ctx.translate(sx, sy);
    if (G.state === 'PLAYING' && !G.paused) drawFloorLight();
    drawHiddenLayer();
    ctx.restore();
    if (G.state === 'PLAYING' && !G.paused) drawDark();
    ctx.save(); ctx.translate(sx, sy);
    drawVisibleLayer();
    drawBeacons();
    drawGamma();
    drawPlayer();   // 角色永远显示（黑幕之上）
    ctx.restore();
    updateHUD();
  };

  const _update = update;
  update = function () {
    _update();
    if (G.state !== 'PLAYING' || G.paused) return;
    updateAbyss();
  };

  const _startGame = startGame;
  startGame = function () {
    _startGame();
    G.lights.length = 0; G.beacons.length = 0; G.gammas.length = 0;
    G.glimmerT = 660;   // 开局 1s 后出第一只浮光蝣
    showFeedback('冥河 · 孤灯', ELEMENTS.light.color);
  };
})();
</script>
`;

out = out
  .replace('<body>', "<body>\n<script>window.GAME_NS='abyss_';</script>")
  .replace('</body>', overlay + '</body>');

// 标题
{
  const h1 = '<h1>魔法轨迹 · V1.2 Lite</h1>';
  if (!out.includes(h1)) throw new Error('index_v1.2 标题已变，请同步 make_abyss.js');
  out = out
    .replace('<title>魔法轨迹 · V1.2 Lite</title>', '<title>魔法轨迹 · 冥河</title>')
    .replace(h1, '<h1>魔法轨迹 · 冥河</h1>')
    .replace('<p class="subtitle">MAHO TRACE</p>', '<p class="subtitle">MAHO TRACE · ABYSS</p>');
}

fs.writeFileSync(path.join(root, 'test_abyss.html'), out);
console.log('test_abyss.html 已生成');
