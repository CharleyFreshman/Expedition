// big110 页面派生：从 index_v1.2 生成两份评测页（不动原页）
// test_index_cur.html        = 原样（散射开，当前波表）
// test_index_noscatter.html  = 仅 scatter: true -> false
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'index_v1.2.html'), 'utf8');

fs.writeFileSync(path.join(root, 'test_index_cur.html'), src);

const N = src.split('scatter: true').length - 1;
if (N !== 2) throw new Error('scatter: true 命中 ' + N + ' 次，预期 2');
const off = src.replace(/scatter: true/g, 'scatter: false');
if (/scatter: true/.test(off)) throw new Error('替换残留');

fs.writeFileSync(path.join(root, 'test_index_noscatter.html'), off);
console.log('ok  test_index_cur.html（散射开）');
console.log('ok  test_index_noscatter.html  替换', N, '处 scatter: true -> false');
