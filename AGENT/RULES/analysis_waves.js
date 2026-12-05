const fs=require('fs');
const lines=fs.readFileSync('/scratch/songsifan/rlbig101/big101.log','utf8');
const arms=[
 ['fy50hp_m2',74.0],
 ['fy25hp_m2',63.9],
 ['fy50hp_full',68.3],
 ['fy25hp_full',67.9],
];
for(const [name,mu] of arms){
  const re=new RegExp(name+'[\\s\\S]*?清波分布 ({.*?})','m');
  const m=lines.match(re);
  const re2=new RegExp(name+'[\\s\\S]*?过3/6/9波率 ([0-9.% /·]+)','m');
  const r2=lines.match(re2);
  if(m){
    const d=JSON.parse(m[1]);
    const total=Object.values(d).reduce((a,b)=>a+b,0);
    const early=Object.entries(d).filter(([k])=>+k<=9);
    const mid=Object.entries(d).filter(([k])=>+k>9 && +k<=27);
    const late=Object.entries(d).filter(([k])=>+k>27 && k!=='99');
    const n99=d['99']||0;
    const rest=total-n99;
    const top=Object.entries(d).filter(([k])=>k!=='99').sort((a,b)=>b[1]-a[1]).slice(0,5).map(([k,v])=>'w'+k+'×'+v);
    console.log(name+' μ='+mu+' N='+total);
    console.log('  99胜 '+n99+'('+Math.round(n99/total*100)+'%)  9败 '+early.reduce((s,[,v])=>s+v,0)+'('+Math.round(early.reduce((s,[,v])=>s+v,0)/rest*100)+'%)  10-27败 '+mid.reduce((s,[,v])=>s+v,0)+'  28-98败 '+late.reduce((s,[,v])=>s+v,0));
    console.log('  失败主峰: '+top.join(' '));
    if(r2) console.log('  过3/6/9波率: '+r2[1]);
  }
}
