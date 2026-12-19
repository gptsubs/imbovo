// Копируем только ответы открытой витрины. Пользователи, заказы, секреты и
// остатки кодов не читаются. Снимок заменяется одним rename после проверки.
import fs from 'node:fs';
import path from 'node:path';
const base=path.resolve(process.env.LAB_DATA || '/var/lib/vaigame-test');
const read=async pathname=>{
  const r=await fetch('http://127.0.0.1:3020'+pathname,{headers:{Host:'vaigame.com'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if (!r.ok) throw Error(pathname+' '+r.status);
  return r;
};
const catalog=await (await read('/api/catalog')).json();
const cfg=await (await read('/api/config')).json();
if (!catalog.games?.length || !Array.isArray(cfg.payFees)) throw Error('Empty catalog');
const fees=cfg.payFees.map(({method,fee})=>({method,fee}));
const icons={};
for(const g of catalog.games){
  if (!/^\/?game-icons\/[a-z\d-]+\.(?:png|webp|jpg)$/.test(g.iconUrl||'')) continue;
  const name='/'+g.iconUrl.replace(/^\//,'');
  icons[name]=Buffer.from(await (await read(name)).arrayBuffer()).toString('base64');
}
const ref=cfg.ref && {pct:cfg.ref.pct,discPct:cfg.ref.discPct,discMax:cfg.ref.discMax,gamesOff:cfg.ref.gamesOff};
const file=path.join(base,'storefront.json');
const json=JSON.stringify({catalog,fees,ref,icons,at:Date.now()});
fs.writeFileSync(file+'.new',json,{mode:0o600});
fs.renameSync(file+'.new',file);
console.log('Публичный каталог',catalog.games.length,'игр,',Object.keys(icons).length,'своих иконок');
