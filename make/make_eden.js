// 以 index_v1.2.html 为准生成 test_eden.html：原样复制 + 追加测试覆盖层
// 测试版功能：材料99 / 全星级解锁 / 只打Boss（波次+3）/ 击杀Boss不升等级
// 用法：node make/make_eden.js（或双击 同步开发者.bat）
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');

const src = fs.readFileSync(path.join(root, 'index_v1.2.html'), 'utf8');
if (!src.includes('</body>')) throw new Error('index_v1.2.html 缺少 </body>');

// 只放测试专用内容；游戏逻辑/视觉一律以 index 为准
const overlay = `
<script>
/* 测试版覆盖层：由 make/make_eden.js 生成，勿手改 */
(() => {
  // 开局说明
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.style.textAlign = 'center';
  panel.innerHTML = '<h3>伊甸</h3><p>法术全解锁 开局99材料 </p>';
  document.getElementById('start-btn').closest('.panel').before(panel);

  // 开局：材料99、全星级解锁、直接进 Boss 关（血量不变，仍为 createPlayer 的 100/100）
  const _startGame = startGame;
  startGame = function () {
    _startGame();
    G.materials = { fire:99, water:99, earth:99, wood:99, thunder:99, ice:99 };
    updateMaterialUI();
    G.enhanceUnlocked = ENHANCE_SPELLS.map(s => s.id).concat(Epic_SPELLS.map(s => s.id));
    G.enhanceDropped = G.enhanceUnlocked.slice();
    startNextWave();
    showFeedback('伊甸：全法术解锁 · Boss伊甸版', '#4fc3f7');
  };

  // 伊甸版：只有Boss波，每次波次 +BOSS_INTERVAL（3、6、9…）
  const _startNextWave = startNextWave;
  startNextWave = function () {
    G.wave = (Math.floor(G.wave / BOSS_INTERVAL) + 1) * BOSS_INTERVAL - 1;  // 原函数内部会 ++
    _startNextWave();
  };

  // 测试关：击杀Boss不提升冒险等级；撤离间隔 20s → 10s
  const _onBossDeath = onBossDeath;
  onBossDeath = function () {
    const lv = G.adventureLevel;
    _onBossDeath();
    G.adventureLevel = lv;   // 原函数自增后回退
    saveAdventureLevel();    // 覆盖已写入localStorage的值
    G.waveCD = 600;          // 10s 后刷下一波，撤离窗口同步缩短
    showFeedback('Boss被击败，可提前撤离！', '#4fc3f7');   // 覆盖"等级提升"提示
  };
})();
</script>
`;

// v3 Boss 表（伊甸 dev 专用固定口径）：魔像狂暴不散射、树灵狂暴不散射、属性微调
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
      { hpPct: 0.70, weak: 'water',  elemMode: 'fire',   resist: 'wood',  phaseName: '火', immune: '', summon: 'firebug',    summonCD: 300, spdMult: 1.2 },
      { hpPct: 0.40, weak: '',   resist: '',  phaseName: '狂暴',   elemMode: ['wood', 'fire'],    immune: ['earth', 'wood'], summon: 'tree',   summonCD: 240, spdMult: 1.5 , scatter: false },
    ],
  }
};`;

// 存档命名空间：必须在游戏脚本之前执行，与主版本隔离
let out = src
  .replace('<body>', "<body>\n<script>window.GAME_NS='test_';</script>")
  .replace('</body>', overlay + '</body>');

// 自己的标题：静态写进 HTML，别留 index_v1.2 的
{
  const h1 = '<h1>魔法轨迹 · V1.2 Lite</h1>';
  if (!out.includes(h1)) throw new Error('index_v1.2 的标题已变，请同步 make_eden.js');
  out = out
    .replace('<title>魔法轨迹 · V1.2 Lite</title>', '<title>魔法轨迹 · 伊甸</title>')
    .replace(h1, '<h1>魔法轨迹 · 伊甸</h1>')
    .replace('<p class="subtitle">MAHO TRACE</p>', '<p class="subtitle">MAHO TRACE · HEAVEN</p>');
}

// v3 表固定替换（dev 伊甸口径），生成物与手改版一致
{
  const s = out.indexOf('const BOSS_TYPES = {');
  const e = out.indexOf('\n};', s);
  if (s < 0 || e < 0) throw new Error('index_v1.2 里找不到 BOSS_TYPES');
  out = out.slice(0, s) + V3_BOSS + out.slice(e + 3);
}
fs.writeFileSync(path.join(root, 'test_eden.html'), out);
console.log('test_eden.html 已生成');
