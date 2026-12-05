// 以 index_v1.2.html 为准生成 test_night.html：原样复制 + 午夜覆盖层
// 午夜模式：6秒一周期，前4秒暗→亮→暗，最后2秒全黑（只藏角色与敌人，其余可见）
// 用法：node make/make_night.js
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');

const src = fs.readFileSync(path.join(root, 'index_v1.2.html'), 'utf8');
if (!src.includes('</body>')) throw new Error('index_v1.2.html 缺少 </body>');

const overlay = `
<script>
/* 午夜模式覆盖层：由 make/make_night.js 生成，勿手改 */
(() => {
  // 开局说明
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.style.textAlign = 'center';
  panel.innerHTML = '<h3>午夜</h3><p>4 秒明 2 秒暗，角色与敌人不可见。</p>';
  document.getElementById('start-btn').closest('.panel').before(panel);

  // 全黑时保留血条、波次、材料框、Buff、法术名，只隐藏冒险信息
  const style = document.createElement('style');
  style.textContent = 'body.midnight-dark #adv-info{visibility:hidden!important}';
  document.head.appendChild(style);

  // 6s = 360 帧；前t秒亮度 sin 曲线（暗→亮→暗），后6-t秒全黑
  const CYCLE = 360;
  let cycleStart = 0, darkOn = false;

  const _startGame = startGame;
  startGame = function () { _startGame(); cycleStart = G.time; };
  const _loadGame = loadGame;
  loadGame = function () { const ok = _loadGame(); if (ok) cycleStart = G.time; return ok; };

  // 当前亮度：0=全黑 1=全亮；撤离与暂停界面全亮
  const litOf = () => {
    if (G.state !== 'PLAYING' || G.evacPoint) return 1;
    const t = ((G.time - cycleStart) % CYCLE) / 60;
    return t < 4 ? Math.sin(Math.PI * t / 4) : 0;
  };
  window.__midnightLit = litOf;
  // RL 视角：全黑时用户看不见角色/敌人，接口按此掩码（桥由 ?rl=1 动态加载）
  // Buff 与波次信息是 DOM/HUD，始终可见，不掩码
  // 玩家是否处于守护之墙内（与投掷物被阻挡同一判定）
  const inWall = () => !!(G.player && G.player.hp > 0 && hitWall(G.player.x, G.player.y));

  window.__rlVision = function () {
    if (litOf() >= 0.2) return null;   // 亮度低于 0.2 就掩码，模拟人眼暗适应极限
    return { entities: false, playerPos: inWall(), bossPos: false, enemyShots: false, hudAdv: false };
  };

  // 冒险等级不参与：Boss 击杀后回退等级与存档，测试不受历史存档影响
  const _onBossDeath = onBossDeath;
  onBossDeath = function () {
    const lv = G.adventureLevel;
    _onBossDeath();
    G.adventureLevel = lv;
    saveAdventureLevel();
  };

  // 挂到 index 的 renderVeil 钩子：隐藏层之后铺黑，可见层由 index 自动画在黑幕之上
  renderVeil = function () {
    const lit = litOf();
    const dark = lit < 0.08;
    if (lit < 1) {
      ctx.fillStyle = 'rgba(2,5,12,' + (1 - lit) + ')';
      ctx.fillRect(0, 0, W, H);
    }
    if (dark && inWall()) drawPlayer();   // 墙内守护：全黑也可看见自己
    if (dark !== darkOn) {
      darkOn = dark;
      document.body.classList.toggle('midnight-dark', dark);
    }
  };
})();
</script>
`;

// v2 修改表（午夜训练口径固定）：妖精狂暴散射，魔像狂暴不散射
const V2_BOSS = `const BOSS_TYPES = { // 木冰同时免疫+散射=无敌; 狂暴免疫属性不能克制召唤物
  evilFairy: {
    name: '堕落妖精', hp: 60, spd: 1.2, dmg: 6, r: 25, atkCD: 60, atkRange:6*UNIT,
    phases: [
      { hpPct: 1.0,  weak: 'earth',  elemMode: 'thunder', resist: 'ice',   phaseName: '雷',    immune: '',   summon: 'bat', summonCD: 360, spdMult: 1.0 },
      { hpPct: 0.60, weak: 'wood',   elemMode: 'earth', resist: 'thunder',  phaseName: '土',    immune: '',   summon: 'wolf',     summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.20, weak: '',  resist: '',   phaseName: '狂暴',   elemMode: ['thunder', 'earth'],  immune: ['ice', 'thunder'],  summon: 'iceshard',  summonCD: 240, spdMult: 1.5, scatter: true },
    ],
  },
  golem: {
    name: '深渊魔像', hp: 60, spd: 0.75, dmg: 8, r: 40, atkCD: 80, atkRange:6*UNIT,
    phases: [
      { hpPct: 1.0,  weak: 'ice',  elemMode: 'water',   resist: 'fire',  phaseName: '水', immune: '',  summon: 'slime',   summonCD: 360, spdMult: 1.0 },
      { hpPct: 0.65,  weak: 'thunder',  elemMode: 'ice',   resist: 'water', phaseName: '冰', immune: '', summon: 'iceshard', summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.30, weak: '',   resist: '',  phaseName: '狂暴',   elemMode: ['water', 'ice'],    immune: ['fire', 'water'], summon: 'bat',   summonCD: 240, spdMult: 1.5, scatter: false },
    ],
  },
  evilSpirit:{
    name: '腐化树灵', hp: 60, spd: 1, dmg: 10, r: 30, atkCD: 100, atkRange:1*UNIT,
    phases: [
      { hpPct: 1.0,  weak: 'fire',  elemMode: 'wood',  resist: 'earth', phaseName: '木',  immune: '', summon: 'tree', summonCD: 360, spdMult: 1.0 },
      { hpPct: 0.70, weak: 'water',  elemMode: 'fire',   resist: 'wood',  phaseName: '火', immune: '',  summon: 'firebug',    summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.40, weak: '',   resist: '',  phaseName: '狂暴',   elemMode: ['wood', 'fire'],    immune: ['earth', 'wood'], summon: 'wolf',   summonCD: 240, spdMult: 1.5 , scatter: false },
    ],
  }
};`;

// 存档命名空间：必须在游戏脚本之前执行，否则存档键已定
let out = src
  .replace('<body>', "<body>\n<script>window.GAME_NS='midnight_';</script>")
  .replace('</body>', overlay + '</body>');

{
  const h1 = '<h1>魔法轨迹 · V1.2 Lite</h1>';
  if (!out.includes(h1)) throw new Error('index_v1.2 的标题已变，请同步 make_night.js');
  out = out
    .replace('<title>魔法轨迹 · V1.2 Lite</title>', '<title>魔法轨迹 · 午夜</title>')
    .replace(h1, '<h1>魔法轨迹 · 午夜</h1>')
    .replace('<p class="subtitle">MAHO TRACE</p>', '<p class="subtitle">MAHO TRACE · MIDNIGHT</p>');
}

const legacy = process.argv.includes('--legacy');
{
  const table = legacy ? LEGACY_BOSS : V2_BOSS;
  const s = out.indexOf('const BOSS_TYPES = {');
  const e = out.indexOf('\n};', s);
  if (s < 0 || e < 0) throw new Error('index_v1.2 里找不到 BOSS_TYPES');
  out = out.slice(0, s) + table + out.slice(e + 3);
}
fs.writeFileSync(path.join(root, 'test_night.html'), out);
console.log('test_night.html 已生成（' + (legacy ? '旧 Boss 表' : 'v2 修改表') + '）');
