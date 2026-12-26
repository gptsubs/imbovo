// Первый экран без ожидания: цены и данные витрины — в самой странице. Настоящий сервер на пустой временной базе.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { createStorefront, withBoot } from '../storefront.mjs';

const ROOT=path.join(import.meta.dirname,'..');
const probe=net.createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const port=probe.address().port;
await new Promise(done=>probe.close(done));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vaigame-front-')), file=path.join(dir,'shop.db');
const server=spawn(process.execPath,['--disable-warning=ExperimentalWarning','server.js'],{cwd:ROOT,stdio:'ignore',env:{
  PATH:process.env.PATH,HOME:dir,HOST:'127.0.0.1',PORT:String(port),DB_PATH:file,PAYMENT_MODE:'test',INDEXNOW:'off'}});
const base=`http://127.0.0.1:${port}`;
for (let i=0;;i++) {
  if (await fetch(base+'/api/health').then(r=>r.ok,()=>false)) break;
  assert.ok(i<100 && server.exitCode===null,'сервер не запустился');
  await new Promise(done=>setTimeout(done,100));
}
const db=new DatabaseSync(file);
test.after(async()=>{ db.close();server.kill();await once(server,'exit');fs.rmSync(dir,{recursive:true,force:true}); });

const PHONE='Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36';
const page=(url,{cookie='',ua='Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}={})=>fetch(base+url,{headers:{Cookie:cookie,'User-Agent':ua}}).then(r=>r.text());
const json=url=>fetch(base+url).then(r=>r.json());
const boot=html=>JSON.parse(html.match(/<script type="application\/json" id="boot">(.*?)<\/script>/s)[1]);
const view=html=>html.slice(html.indexOf('<div id="view-game">'),html.indexOf('<section class="sec seo"'));
const cards=html=>[...html.matchAll(/<button type="button" class="po-card([^"]*)" data-id="([^"]+)"[^>]*?( data-po-rest hidden)?>/g)].map(m=>({on:/\bon\b/.test(m[1]),id:m[2],rest:!!m[3]}));

function gptSubsPlacements(html){
  return [...html.matchAll(/<a\b[^>]*\bhref="(https:\/\/gptsubs\.com[^"]*)"[^>]*>/g)].map(([tag,href])=>{
    const url=new URL(href.replaceAll('&amp;','&'));
    assert.equal(url.origin,'https://gptsubs.com');
    assert.match(tag,/target="_blank"/);
    assert.match(tag,/rel="noopener"/);
    const placement=url.searchParams.get('utm_content');
    assert.deepEqual([...url.searchParams].sort(),[
      ['utm_campaign','ai_subscriptions'],['utm_content',placement],['utm_medium','referral'],['utm_source','vaigame']
    ]);
    return placement;
  });
}

test('Ссылки на GPT Subs сохраняют источник Vaigame и различают место перехода',async()=>{
  assert.deepEqual(gptSubsPlacements(await page('/')),[
    'header_menu','hero_banner','subscriptions_cta','subscriptions_chatgpt','subscriptions_claude','subscriptions_gemini','footer'
  ]);
  const game=await page('/roblox');
  assert.deepEqual(gptSubsPlacements(game.match(/<header class="top"[\s\S]*?<\/header>/)[0]),['header_menu']);
  assert.deepEqual(gptSubsPlacements(game.match(/<footer>[\s\S]*?<\/footer>/)[0]),['footer']);
  assert.deepEqual(gptSubsPlacements(fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8')),['search_suggestion']);
});

test('GPT Subs открывается в новой вкладке и не входит в число игр в каталоге',()=>{
  const none=()=>null,document={getElementById:none,querySelector:none,addEventListener:none};
  const ctx=vm.createContext({window:{},document});
  for (const file of ['rank.js','po.js']) vm.runInContext(fs.readFileSync(path.join(ROOT,'public',file),'utf8'),ctx);
  const {PO}=ctx.window, home={};
  PO.prepare([{id:'roblox',name:'Roblox',icon:'roblox.webp'},{id:'hidden',hidden:true}]);
  PO.home(home);
  const [promo,...games]=home.innerHTML.match(/<a\b[^>]*>[\s\S]*?<\/a>/g);
  assert.deepEqual(gptSubsPlacements(promo),['catalog_banner']);
  assert.match(promo,/>gptsubs\.com</);
  for (const icon of ['chatgpt.webp','claude.webp','gemini.svg']) assert.ok(promo.includes('assets/games/'+icon));
  assert.equal(games.length,1);
  assert.match(games[0],/href="#\/game\/roblox"/);
  assert.match(home.innerHTML,/<span class="po-plus">1<\/span>/);
});

test('Страница игры приходит с товарами и ценами, выбран товар из ссылки',async()=>{
  const {games}=await json('/api/catalog'), g=games.find(x=>x.id==='roblox');
  const html=view(await page('/roblox')), list=cards(html);
  assert.deepEqual(list.map(c=>c.id).sort(),g.packages.map(p=>p.id).sort());
  for (const p of g.packages) assert.ok(html.includes(`<span class="po-pr">${p.price.toLocaleString('ru-RU')}\u00a0₽</span>`),p.title);
  assert.equal(list.filter(c=>c.on).length,1);
  const last=g.packages.at(-1).id;
  assert.deepEqual(cards(view(await page('/roblox?p='+last))).filter(c=>c.on).map(c=>c.id),[last]);
  // Товара по ссылке больше нет — не подменяем его другим.
  const gone=view(await page('/roblox?p=no-such'));
  assert.equal(cards(gone).filter(c=>c.on).length,0);
  assert.match(gone,/id="gMissing">Товар по этой ссылке больше недоступен/);
});

test('На телефоне сразу видно 6 карточек, на компьютере — 12',async()=>{
  const {games}=await json('/api/catalog'), g=games.find(x=>x.packages.length>14);
  const path=JSON.parse((await page('/')).match(/data-game-paths="([^"]*)"/)[1].replace(/&quot;/g,'"'))[g.id];
  const shown=async ua=>cards(view(await page(path,{ua}))).filter(c=>!c.rest).length;
  assert.equal(await shown(PHONE),6);
  assert.equal(await shown('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'),12);
});

test('Товары через вход в аккаунт — отдельной вкладкой, а если вход нужен всем, вкладки обычные',()=>{
  const front=createStorefront(new URL('../public/',import.meta.url)), catalog=JSON.parse(fs.readFileSync(path.join(ROOT,'public/catalog.json'),'utf8'));
  const tabs=id=>[...front.game(catalog,id).matchAll(/data-po-tab="[^"]*">([^<]+) <span>(\d+)/g)].map(m=>m[1]+' '+m[2]);
  assert.deepEqual(tabs('genshin'),['Все товары 19','Кристаллы 6','Подписки 1','Через вход в аккаунт 12']);
  assert.deepEqual(tabs('arknights-endfield'),['Все товары 16','Ориджеметрий 7','Наборы 7','Пропуски 2']);
});

test('Данные витрины в странице — те же, что отдаёт API; гость — только без сеанса',async()=>{
  for (const url of ['/','/roblox']) {
    const b=boot(await page(url));
    assert.deepEqual(b.catalog,await json('/api/catalog'));
    assert.deepEqual(b.config,await json('/api/config'));
    assert.deepEqual(b.providers,await json('/api/auth/providers'));
    assert.deepEqual(b.me,{user:null});
    assert.ok(Math.abs(Date.now()-b.at)<60e3);
  }
  const {id}=db.prepare("INSERT INTO users (email,name,consent_at) VALUES ('buyer@example.ru','Покупатель',datetime('now')) RETURNING id").get();
  assert.ok(id);
  // Есть cookie сеанса — кто это, страница не решает и личных данных не содержит: браузер спросит /api/me сам.
  const html=await page('/roblox',{cookie:'sid=whatever'});
  assert.equal('me' in boot(html),false);
  assert.doesNotMatch(html,/buyer@example\.ru|Покупатель/);
});

test('Текст из каталога не закрывает тег с данными и не попадает в разметку',()=>{
  const html=withBoot('<main></main><script src="metrika.js?v=1"></script>',{name:'</script><img src=x onerror=alert(1)> $& $1'});
  assert.equal(html.match(/<script/g).length,2);
  assert.equal(boot(html).name,'</script><img src=x onerror=alert(1)> $& $1');
  const front=createStorefront(new URL('../public/',import.meta.url));
  const g={id:'x',name:'<b>Игра</b>',cur:'Монеты',cat:'c',icon:'i.png',field:{label:'ID "игрока"',placeholder:'<1>'},packages:[{id:'p"1',title:'<i>100</i> монет',price:1500}]};
  const out=front.game({categories:[{id:'c',name:'Игры'}],games:[g]},'x');
  assert.doesNotMatch(out,/<b>Игра|<i>100|"игрока"|data-id="p"1"/);
  assert.match(out,/&lt;i&gt;100&lt;\/i&gt; монет/);
  assert.match(out,/1\u00a0500\u00a0₽/);
  // Каталог при этом не меняется: порядок товаров — дело витрины.
  assert.deepEqual(g.packages.map(p=>p.id),['p"1']);
});

test('Не получилось нарисовать — страница игры всё равно открывается с заголовком',async()=>{
  const {error}=console;
  console.error=()=>{};
  try { assert.equal(createStorefront(new URL('../public/',import.meta.url)).game({categories:[],games:[]},'no-such'),null); }
  finally { console.error=error; }
  const {renderLanding}=await import('../seo.mjs');
  const game={id:'x',name:'Игра',cur:'Монеты',cat:'c',icon:'i.png',field:{label:'ID'},packages:[{id:'a',title:'100 монет',price:10}]};
  const shell=fs.readFileSync(path.join(ROOT,'public/index.html'),'utf8');
  assert.match(renderLanding(shell,{catalog:{categories:[{id:'c',name:'Игры'}],games:[game]},game,base,view:null}),/<div id="view-game"><nav class="crumbs">[\s\S]*?<h1>Игра<\/h1>/);
});

test('Файлы с версией в адресе и шрифты браузер хранит год, остальные перепроверяет без скачивания',async()=>{
  const html=await page('/roblox'), css=html.match(/href="(styles\.css\?v=[^"]+)"/)[1];
  const get=(url,tag)=>fetch(base+url,{headers:tag ? {'If-None-Match':tag} : {}});
  const fresh=await get('/'+css);
  assert.match(fresh.headers.get('cache-control'),/max-age=31536000, immutable/);
  const text=await fresh.text();
  for (const m of text.matchAll(/url\((fonts\/[^)]+)\)/g)) {
    const font=await get('/'+m[1]);
    assert.equal(font.status,200,m[1]);
    assert.equal(font.headers.get('content-type'),'font/woff2');
    assert.match(font.headers.get('cache-control'),/immutable/);
  }
  // Неизвестная версия — обычный час: старая страница не закрепит за своим адресом новый файл.
  assert.match((await get('/styles.css?v=old')).headers.get('cache-control'),/max-age=3600/);
  const icon=await get('/assets/icon.svg'), tag=icon.headers.get('etag');
  assert.match(icon.headers.get('cache-control'),/max-age=3600/);
  for (const t of [tag,'W/'+tag]) assert.equal((await get('/assets/icon.svg',t)).status,304);
  assert.equal((await get('/assets/icon.svg','"other"')).status,200);
  assert.doesNotMatch(html+text,/fonts\.g(oogleapis|static)/);
});
