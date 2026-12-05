// 以 index_v1.2.html 为准生成主界面 index.html：原样式 + 原开始界面，把「开始冒险/继续游戏」换成四菱形选择
// 用法：node make/make_menu.js
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');

const src = fs.readFileSync(path.join(root, 'index_v1.2.html'), 'utf8');

// 1. 样式整块复用
const st = src.indexOf('<style>'), se = src.indexOf('</style>');
if (st < 0 || se < 0) throw new Error('index_v1.2.html 缺少 <style>');
const style = src.slice(st + 7, se);

// 2. 开始界面整块复用
const g0 = src.indexOf('<div id="start-screen"');
const g1 = src.indexOf('<div id="gameover-screen"');
if (g0 < 0 || g1 < 0) throw new Error('找不到开始界面区块');
let startScreen = src.slice(g0, g1);

// 3. 四模式菱形界面
const panelRe = /<div class="panel" style="text-align:center;">\s*<div id="adv-display"[\s\S]*?id="continue-btn"[^>]*>[^<]*<\/button>\s*<\/div>\s*<a class="home-link"[^>]*>[^<]*<\/a>/;
if (!panelRe.test(startScreen)) throw new Error('找不到开始按钮面板');
const picker = `<div class="mode-picker">
    <a class="mode up" href="test_eden.html"><i></i><b>伊甸</b></a>
    <a class="mode left" href="index_v1.2.html"><i></i><b>经典</b></a>
    <a class="mode right" href="test_night.html"><i></i><b>惊魂</b></a>
    <a class="mode down" href="test_abyss.html"><i></i><b>冥河</b></a>
  </div>`;
startScreen = startScreen.replace(panelRe, picker);

// 主界面用自己的标题、副标题，去掉子页面的模式描述
const TITLE = '魔法轨迹 · V1.3 Luna';
startScreen = startScreen.replace(/<h1>[^<]*<\/h1>/, `<h1>${TITLE}</h1>`);
startScreen = startScreen.replace(/<p class="subtitle">[^<]*<\/p>/, '<p class="subtitle">MAHO TRACE</p>');
startScreen = startScreen.replace(/\s*<p class="mode-desc">[^<]*<\/p>/, '');

// 3.5 去掉「1星法术」及其后的法术说明，主界面只留元素克制/操控/手势
{
  const s = startScreen.indexOf('<h3>1星法术');
  const m = /\s*<\/div>\s*<\/div>/.exec(s < 0 ? '' : startScreen.slice(s));
  if (s < 0 || !m) throw new Error('找不到法术说明区块');
  startScreen = startScreen.slice(0, s) + startScreen.slice(s + m.index);
}

// 4. 菱形样式：奇幻宽衬线加粗发光，格子略大于对角线留一点缝，矮横屏压一档保证四个都装下
const extra = `
/* 内容超出一屏时不要居中裁掉顶部：用 auto 外边距实现「够高就居中，不够就滚动」 */
#start-screen{justify-content:flex-start}
#start-screen::before,#start-screen::after{content:'';margin:auto}
/* 整体缩小 15%：只缩内容，不缩滚动容器 */
#start-screen>*{zoom:.85}
/* ===== 四模式界面板 ===== */
.mode-picker{--dia:clamp(44px,min(22vh,24vw),132px);display:grid;
  grid-template-columns:repeat(3,calc(var(--dia)*1.03));
  grid-template-rows:repeat(3,calc(var(--dia)*1.03));
  place-items:center;margin:0 auto;padding:calc(var(--dia)*.22);user-select:none}
.mode{position:relative;width:var(--dia);height:var(--dia);display:grid;place-items:center;text-decoration:none}
/* 菱形符石：内层符文框 + 呼吸光晕 + 中心冷光 */
.mode i{position:absolute;inset:0;transform:rotate(45deg);border-radius:14px;
  border:1px solid rgba(150,225,255,.5);
  background:radial-gradient(circle at 50% 40%,rgba(79,195,247,.34),rgba(26,52,96,.85) 58%,rgba(8,14,28,.96));
  box-shadow:0 0 16px rgba(79,195,247,.32),inset 0 0 22px rgba(79,195,247,.26),0 0 0 6px rgba(79,195,247,.05);
  animation:modeAura 4.2s ease-in-out infinite;transition:border-color .18s}
.mode i::after{content:'';position:absolute;inset:7px;border-radius:9px;border:1px solid rgba(79,195,247,.22)}
@keyframes modeAura{
  0%,100%{box-shadow:0 0 12px rgba(79,195,247,.24),inset 0 0 18px rgba(79,195,247,.18),0 0 0 6px rgba(79,195,247,.04)}
  50%    {box-shadow:0 0 26px rgba(79,195,247,.55),inset 0 0 26px rgba(79,195,247,.34),0 0 0 9px rgba(79,195,247,.08)}
}
.mode b{position:relative;font-family:'Cinzel','Optima','Palatino Linotype','Microsoft YaHei',sans-serif;
  font-weight:800;font-size:calc(var(--dia)*.27);letter-spacing:4px;color:#f2fcff;
  text-shadow:0 0 6px #4fc3f7,0 0 16px rgba(79,195,247,.9),0 0 34px rgba(79,195,247,.55);transition:all .18s}
.mode:hover i{border-color:#bfefff;
  background:radial-gradient(circle at 50% 40%,rgba(120,220,255,.5),rgba(38,78,132,.9) 58%,rgba(10,18,34,.98));
  box-shadow:0 0 34px #4fc3f7,inset 0 0 30px rgba(79,195,247,.45),0 0 0 10px rgba(79,195,247,.12)}
.mode:hover b{color:#fff;text-shadow:0 0 8px #fff,0 0 22px #4fc3f7,0 0 40px #4fc3f7}
.mode.up{grid-area:1/2}.mode.left{grid-area:2/1}.mode.right{grid-area:2/3}.mode.down{grid-area:3/2}
@media (orientation:landscape) and (max-height:520px){
  .mode-picker{--dia:clamp(44px,min(20vh,24vw),100px);margin:0 auto}
  .mode b{font-size:calc(var(--dia)*.28);letter-spacing:3px}
}
/* 去掉法术表后说明偏小，放大到与其他模式页一致 */
#start-screen .panel{padding:16px 26px;max-width:520px}
#start-screen .panel h3{font-size:clamp(15px,2.4vh,19px);margin-bottom:8px}
#start-screen .panel p{font-size:clamp(14px,2.2vh,17px);line-height:1.95}
`;

// 5. 组装：不加载任何游戏脚本，只保留界面与移动端适配
const out = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>${TITLE}</title>
<style>${style}${extra}</style>
</head>
<body>
${startScreen.trim()}
<script>
/* 主界面：只做模式选择，点击后进入对应页面自己显示「开始冒险 / 继续游戏」 */
(() => {
  const IS_MOBILE = (matchMedia('(hover:none) and (pointer:coarse)').matches) ||
    (navigator.maxTouchPoints > 0 && innerWidth < 1024) ||
    ('ontouchstart' in window && innerWidth < 1024);
  if (IS_MOBILE) document.documentElement.classList.add('is-mobile');
  const pc = document.getElementById('ctrl-pc'), mb = document.getElementById('ctrl-mobile');
  if (pc) pc.style.display = IS_MOBILE ? 'none' : '';
  if (mb) mb.style.display = IS_MOBILE ? '' : 'none';
})();
</script>
</body>
</html>
`;

fs.writeFileSync(path.join(root, 'index.html'), out);
console.log('index.html 已生成');
