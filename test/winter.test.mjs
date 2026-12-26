import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { winterPage } from '../winter-page.mjs';
import { createWinter } from '../winter.mjs';
import { IT, SHOP, CAP, KEYS, DAY, END, BONUS_END, RULES, INITIAL, TIERS, distribution, roll } from '../winter-rules.mjs';
import { planPurchase } from '../supplier-history.mjs';

const games = JSON.parse(readFileSync(new URL('../public/catalog.json',import.meta.url))).games;
const start = '2026-12-17T00:00:00+03:00', origin = Date.parse(start);
const buyer = { id:1 }, admin = { id:7, isAdmin:true };

function fixture(settings={}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,created_at TEXT,ref_by INTEGER,is_banned INTEGER DEFAULT 0,is_admin INTEGER DEFAULT 0);
    CREATE TABLE identities(user_id INTEGER,provider TEXT,subject TEXT);
    CREATE TABLE orders(id TEXT PRIMARY KEY,user_id INTEGER,game_id TEXT,package_id TEXT,title TEXT,account TEXT,account_data TEXT,
      amount INTEGER,status TEXT,pay_method TEXT,payment_id TEXT,pay_fee INTEGER,sup_status TEXT,code TEXT,sup_order_id TEXT,sup_cost_rub REAL,sup_cost_usd REAL,updated_at TEXT);
    CREATE TABLE order_adjustments(order_id TEXT PRIMARY KEY,amount INTEGER,state TEXT);
    CREATE TABLE reviews(id INTEGER PRIMARY KEY,order_id TEXT UNIQUE);
    CREATE TABLE user_seen(user_id INTEGER,kind TEXT,val TEXT);
    INSERT INTO users(id,name,created_at) VALUES(1,'Иван','2026-10-17'),(7,'Админ','2026-10-17');
    INSERT INTO identities VALUES(1,'telegram','111');
  `);
  const inTx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const r=fn(); db.exec('COMMIT'); return r; } catch(e) { db.exec('ROLLBACK'); throw e; }
  };
  let now = origin;
  const make = () => createWinter({ db, inTx, start, clock:()=>now, ...settings, getGame:id=>games.find(g=>g.id===id),
    httpError:(status,message,code)=>Object.assign(new Error(message), { status,code }) });
  const w = make();
  const act = (b,u=buyer) => w.perform(u,{token:randomUUID(),...b});
  const state = (u=buyer)=>w.state(u);
  const join = u=>act({action:'join',accept:RULES},u);
  const buy = (sum, options={})=>{
    const { user=1,game='pubg',status='done',fee=0,payment='balance',paid=now,bonus=0 }=options;
    const id = randomUUID();
    db.prepare(`INSERT INTO orders(id,user_id,game_id,amount,status,payment_id,ny_paid_at,pay_fee,ny_bonus)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id,user,game,sum+fee,status,payment,paid,fee,bonus);
    return id;
  };
  const open = (params={})=>{
    const {fair,pool,revision} = state();
    return act({action:'open',hash:fair.hash,nonce:fair.n+1,odds:pool.odds,revision,...params});
  };
  const fund = left=>{
    const {revision,pool} = state();
    w.manage(admin,{action:'fund',revision,before:pool.left,left});
  };
  const set = n => { now=n; };
  const choose = (item,contact) => act({action:'choose',gift:state().pending.id,item,contact});
  return { db,w,inTx,make,act,join,buy,open,fund,choose,state,set };
}

test('Вступление требует Telegram и принятия правил, один профиль, один Telegram, без админов',()=>{
  const { db,w,join,act,state }=fixture();
  assert.equal(state().tg,false);
  assert.throws(()=>act({action:'join'}),/правил/);
  assert.throws(()=>join(admin),/недоступно/);
  db.exec("DELETE FROM identities");
  assert.throws(()=>join(),/привяжите/);
  db.exec("INSERT INTO identities VALUES(1,'telegram','111'),(2,'telegram','111')");
  join();
  assert.throws(()=>join({id:2}),/уже участвует/);
  assert.throws(()=>join(),/уже участвует/);
  assert(w.locked(1));
  assert.equal(w.paidAt('test-VG-TEST'),null);
  assert.equal(w.paidAt('manual-7'),null);
  assert.equal(w.paidAt('bonus-abc'),null);
  assert.equal(w.paidAt('balance'),origin);
  assert.throws(()=>act({action:'shop',item:'key'}),/покупка/);
});

test('Суммируются полные сотни без комиссии, Steam, тестовых, ручных и возвращённых заказов',()=>{
  const {db,buy,join,act,state,w}=fixture();
  buy(170,{fee:6}); buy(130,{bonus:100}); buy(1000,{game:'steam'}); buy(999,{status:'paid'});
  buy(2000,{payment:'test-1'});buy(999,{payment:'manual-5'});buy(999,{paid:origin-1});buy(999,{paid:END});
  buy(0,{bonus:400}); join();
  assert.deepEqual([state().paid,state().pts,state().keys],[300,150,3]);
  assert.throws(()=>act({action:'task',task:'first'}));
  const order=buy(2500,{fee:100});
  for (const task of ['first','c500','c2500','week1']) act({action:'task',task});
  assert.equal(state().keys,30);assert.equal(state().pts,1950);
  assert.throws(()=>act({action:'task',task:'first'}));
  w.manage(admin,{action:'partial',order,value:1,note:'возврат 1 ₽'});
  assert.equal(state().pts,1500);
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(order);
  assert.deepEqual([state().keys,state().pts],[3,200]);
});

test('Календарь по Москве, восстановление пропусков, серии на 7 и 14 дней по одному разу',()=>{
  const {join,buy,state,act,set}=fixture();
  set(origin+DAY);join();buy(1500);
  assert.throws(()=>act({action:'day',day:1}));
  assert.throws(()=>act({action:'day',day:3}));
  for(let d=2;d<=15;d++) {
    set(origin+(d-1)*DAY);
    if (![3,5,7].includes(d)) act({action:'day',day:d});
  }
  for(const d of [3,5,7]) act({action:'day',day:d});
  set(origin+16*DAY);
  assert.throws(()=>act({action:'day',day:16}),/восстановление/);
  assert.throws(()=>act({action:'day',day:7}),/уже/);
  assert.equal(state().best,14);assert.equal(state().rest,3);
  assert.equal(state().pts,750+13*15+30);
  act({action:'task',task:'s7'}); assert.equal(state().keys,14);
  act({action:'task',task:'s14'});assert.equal(state().keys,17);
  assert.throws(()=>act({action:'task',task:'s14'}),/уже получена/);
  assert.throws(()=>act({action:'task',task:'s7'}),/уже получена/);
  assert.equal(state().wallet.amount,0);
  assert.throws(()=>act({action:'super',item:'b200'}));
});

test('Оценки, друг, месяцы и недели пересчитываются без повторной выдачи',()=>{
  const {db,join,buy,act,set,state}=fixture();
  join();
  db.exec("INSERT INTO users(id,name,created_at,ref_by) VALUES(2,'Друг','2026-12-19',1);INSERT INTO identities VALUES (2,'telegram','222')");
  const a=buy(125); buy(200,{ game:'genshin' });
  set(origin+15*DAY);join({id:2});const f=buy(300,{user:2});
  const b=buy(50,{game:'mlbb'}); db.prepare('INSERT INTO reviews(order_id) VALUES(?),(?)').run(a,b);
  for (const task of ['friend','review','games','trees','ny','week3']) act({action:'task',task});
  assert.equal(state().keys,7);assert.equal(state().pts,700);
  db.prepare("UPDATE orders SET status='refunded' WHERE id IN (?,?)").run(b,f);
  assert.equal(state().keys,3); assert.equal(state().pts,250);
  assert.equal(state().friends,0);
});

test('Честный подарок. Хеш до открытия, проверка после ротации, повтор и разные пользователи',()=>{
  const {db,w,join,buy,state,open,act,make}=fixture();join();
  const order=buy(500); const token=randomUUID();
  const f=state().fair, secret=db.prepare('SELECT secret FROM ny_pairs').get().secret;
  assert.equal(f.hash,createHash('sha256').update(secret).digest('hex'));
  for(const data of [state(),w.dashboard(),w.summary(buyer),w.state(null)]) assert(!JSON.stringify(data).includes(secret));
  const expected=parseInt(createHmac('sha256',secret).update(f.cs+':1').digest('hex').slice(0,8),16)%10000;
  const params={token,roll:9999,tier:'d6',force:true};
  const result=open(params);
  const again=act({action:'open',hash:f.hash,nonce:1,odds:TIERS.map(t=>t.p),revision:1,...params});
  assert.equal(again.repeat,true);assert.equal(again.roll,expected);
  assert.equal(result.roll,expected); assert.equal(state().keys,0); assert.throws(()=>open());
  assert.equal(make().state(buyer).pending.id,result.gift);
  assert.throws(()=>act({action:'shop',item:'key'}),/Сначала/);
  assert.throws(()=>act({action:'reveal',hash:f.hash,nonce:1},{id:2}));
  act({action:'reveal',hash:f.hash,nonce:1,client:'mySeed'});
  assert.equal(state().fair.history[0].seed,secret); assert.notEqual(state().fair.hash,f.hash);
  assert.equal(state().fair.cs,'mySeed');assert.equal(state().fair.n,0);
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(order);
  assert.equal(state().keys,-5);assert.equal(state().pending.id,result.gift);
});

test('Распределение и исчерпание фонда, изменение остатка и пауза сохраняют резерв',()=>{
  const {w,state,buy,join,open,act,choose,fund,make}=fixture();
  join();buy(2000);
  assert.equal(INITIAL.reduce((a,b)=>a+b),273);
  assert.deepEqual(distribution([1,1,1,1,0,0]).odds,[60,24,10,6,0,0]);
  const old=state();fund([1,0,0,0,0,0]);
  assert.throws(()=>open({revision:old.revision,odds:old.pool.odds}),/изменились/);
  assert.equal(state().keys,20);open();
  assert.equal(state().pool.left[0],0);
  assert.throws(()=>w.manage(admin,{action:'fund',left:INITIAL,before:[1,0,0,0,0,0],revision:state().revision}));
  fund([5,2,1,0,0,0]); assert.equal(state().pool.total[0],6);
  w.manage(admin,{action:'pause',revision:state().revision,note:'Проверяем выдачу'});
  assert.equal(make().state(buyer).paused,true);
  assert.equal(w.paidAt('balance'),null);
  choose('b50');assert.equal(state().wallet.amount,50);
  assert.throws(()=>open(),/приостановлена/);
  assert.throws(()=>act({action:'task',task:'first'}));
  w.manage(admin,{action:'resume',revision:state().revision});
  fund([0,0,0,0,0,0]);assert.throws(()=>open(),/разобраны/);
  assert.equal(state().keys,15);assert.equal(state().changes.length,5);
});

test('Приз в покупках виден только владельцу, без данных получателя, с уточнением и причиной возврата',()=>{
  const {w,state,buy,join,open,choose,fund}=fixture();join();buy(1000);
  fund([0,0,0,1,0,0]);open();
  choose('st250',{account:'private_login'});
  const a=state().won[0];
  assert.deepEqual(w.purchaseClaims(2),[]);
  const [card]=w.purchaseClaims(1);
  assert.equal(card.state,'review');
  assert.equal(card.id,a.id);
  assert.equal(card.delivery,'topup');
  assert(!JSON.stringify(card).includes('private_login'));
  assert(!('contact' in card) && !('reviewer' in card));
  const note='Уточните логин в поддержке';
  w.manage(admin,{action:'hold',id:a.id,updated:a.updated,note});
  assert.deepEqual(w.purchaseClaims(1),[{...card,state:'hold',note}]);
  w.manage(admin,{action:'return',id:a.id,updated:state().won[0].updated,note:'Выберите другой товар'});
  assert.deepEqual(w.purchaseClaims(1),[{...card,state:'returned',note:'Выберите другой товар'}]);
  assert.equal(state().pending.id,card.giftId);
});

test('Составной приз на проверке резервирует лимит, после одобрения создаёт ровно два заказа',()=>{
  const {w,db,state,buy,join,open,choose,fund}=fixture();join();buy(1000);
  fund([0,0,1,0,0,0]);open();
  assert.throws(()=>choose('b1000'));
  choose('r200');
  const a=w.dashboard().prizes[0];
  assert.equal(a.price,258);assert.equal(state().wonV,258);
  assert.equal(a.state,'review');assert.equal(w.dispatch().length,0);
  assert.equal(w.purchaseClaims(1).length,1);
  assert.equal(w.purchaseClaims(1)[0].quantity,2);
  const body={action:'approve',id:a.id,updated:a.updated};
  w.manage(admin,body);assert.throws(()=>w.manage(admin,body));
  assert.deepEqual(w.purchaseClaims(1),[]);
  assert.equal(w.dispatch().length,2);assert.equal(w.dispatch().length,0);
  const orders=db.prepare('SELECT * FROM orders WHERE ny_award=?').all(a.id);
  assert(orders.every(o=>o.package_id==='r100' && o.amount===0 && o.ny_budget===129 && o.ny_paid_at===null));
  assert.equal(state().paid,1000);
  assert.throws(()=>w.manage(admin,{...body,action:'return',note:'Проба'}));
  db.prepare("UPDATE orders SET status='canceled' WHERE ny_award=?").run(a.id);
  const current=w.dashboard().prizes[0];
  w.manage(admin,{action:'return',id:a.id,updated:current.updated,note:'Нет в наличии'});
  assert.deepEqual(w.purchaseClaims(1),[]);
  assert.equal(state().wonV,0);assert.equal(state().pending.tier,'d3');
});

test('Лимит 2500 ₽. Подарок, остаток бонусами, освобождение резерва и запрет дальнейшего обмена',()=>{
  const {w,state,join,buy,open,choose,fund,act}=fixture();join();buy(12000);
  fund([0,0,0,0,0,4]);
  for(let n=0;n<2;n++){
    open();choose('b1000');
    const a=state().won[0]; w.manage(admin,{action:'approve',id:a.id,updated:a.updated});
  }
  open(); assert.throws(()=>choose('b1000'),/дороже/);
  choose('rest');const a=state().won[0];
  assert.equal(a.price,500);assert.equal(state().wonV,CAP);assert.equal(state().pool.left[5],2);
  assert.throws(()=>open(),/Лимит/);
  assert.throws(()=>act({action:'shop',item:'key'}),/Лимит/);
  w.manage(admin,{action:'approve',id:a.id,updated:a.updated});
  assert.equal(state().wallet.amount,CAP);
});

test('Бонусный кошелёк. Атомарное списание, отмена, повторный возврат и истечение',()=>{
  const {db,w,state,join,buy,open,choose,fund,inTx,set}=fixture();join();buy(1000);fund([5,0,0,0,0,0]);open();choose('b50');
  const o=buy(25,{bonus:50,status:'pending'});
  assert.throws(()=>inTx(()=>w.bonus.spend(1,o,51)));assert.equal(state().wallet.amount,50);
  inTx(()=>w.bonus.spend(1,o,50));assert.equal(w.bonus.balance(1).amount,0);
  db.prepare("UPDATE orders SET status='canceled' WHERE id=?").run(o);
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(o);
  assert.equal(w.bonus.balance(1).amount,50);
  assert.throws(()=>db.prepare("UPDATE orders SET status='done' WHERE id=?").run(o));
  set(BONUS_END+10*DAY);assert.equal(w.bonus.balance(1).amount,0);
});

test('Окончание акции автоматически закрывает открытый подарок один раз',()=>{
  const {w,state,set,join,buy,open,fund}=fixture();join();buy(2000);fund([3,0,0,0,0,0]);open();
  set(END);w.expire();w.expire();assert.equal(state().wallet.amount,50);
  assert.equal(state().pending,null);assert.throws(()=>open(),/завершён/);
  assert.equal(w.paidAt('balance'),null);
});

test('Расчёт цены учитывает только бюджет конкретного бесплатного заказа',()=>{
  const offer={quotes:[{sid:'a',cmpUsd:1,costRub:80,payable:true}],suppliers:['a'],feePct:0,amount:0,maxLossPct:0};
  assert.equal(planPurchase(offer).go.length,0);
  assert.equal(planPurchase({...offer,sponsored:79}).go.length,0);
  assert.equal(planPurchase({...offer,sponsored:80}).go.length,1);
  assert.equal(planPurchase({...offer,amount:50,sponsored:30}).go.length,1);
  // Приз «100 ₽ в Steam»: закупка может выйти за бюджет не больше чем на четверть.
  assert.equal(planPurchase({...offer,sponsored:64,overrun:16}).go.length,1);
  assert.equal(planPurchase({...offer,sponsored:63,overrun:15.75}).go.length,0);
});

test('100 тысяч контрольных чисел соответствуют опубликованным диапазонам',()=>{
  const buckets=[0,0,0,0,0,0];
  const {ranges}=distribution(INITIAL);
  for (let i=1;i<=100000;i++) {
    const n=roll('1'.repeat(64),'vaigame-test',i);
    buckets[ranges.find(r=>n<=r.to).tier]++;
  }
  for (const [i,t] of TIERS.entries()) {
    const p=t.p/100;
    assert(Math.abs(buckets[i]-p*100000)<5*Math.sqrt(p*(1-p)*100000));
    for (const id of t.items) assert(IT[id].v>0);
  }
});

test('Доставка после 10 января даёт 72 часа на обмен только затронутым участникам',()=>{
  const {db,state,join,buy,set,act,w}=fixture();
  join();
  db.exec(`INSERT INTO users(id,name,created_at,ref_by) VALUES(2,'Друг','2026-12-19',1),(3,'Другой','2026-12-21',NULL);
    INSERT INTO identities VALUES(2,'telegram','222'),(3,'telegram','333')`);
  set(END-60000);
  join({id:2});join({id:3});
  const f=buy(300,{user:2,status:'processing'});
  set(END+DAY);
  assert.equal(state().canClaim,false);
  db.prepare("UPDATE orders SET status='done',updated_at=datetime(?,'unixepoch') WHERE id=?").run((END+DAY)/1000,f);
  assert.equal(state({id:2}).claimEnd,END+4*DAY);
  assert.equal(state({id:3}).claimEnd,END);
  assert.equal(state().claimEnd,END+4*DAY);
  assert.equal(state({id:2}).orders[0].day,state().days);
  assert.equal(w.paidAt('balance'),null);
  act({action:'task',task:'friend'});assert.equal(state().keys,2);
  set(END+4*DAY);
  assert.equal(state().canClaim,false);
  assert.throws(()=>w.manage(admin,{action:'pause',revision:state().revision}));
});

test('Пауза через полночь, пропущенные дни бесплатно, срок обмена без продления покупок',()=>{
  const {w,state,join,buy,set,act}=fixture();
  join();buy(100);
  set(END-DAY-1);
  w.manage(admin,{action:'pause',revision:state().revision,note:'Проверяем'});
  assert.equal(w.paidAt('balance'),null);
  set(END+DAY);
  w.manage(admin,{action:'resume',revision:state().revision});
  const s=state(); assert.equal(s.active,false);assert.equal(s.canClaim,true);
  assert.deepEqual(s.freeDays,[s.days-1,s.days]);assert.equal(s.claimEnd,END+4*DAY);
  for (const day of s.freeDays) act({action:'day',day});
  assert.equal(state().rest,0); assert.equal(state().keys,1); assert.equal(state().pts,80);
  assert.equal(w.paidAt('balance'),null);
});

test('Публичная страница и баннер зависят от дат, паузы и остатков. Правила читаются без входа',()=>{
  const shell=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  assert.equal(winterPage(shell,{enabled:false}),shell);
  const {w,state,set,fund}=fixture();
  const home=()=>winterPage(shell,w.summary(null));
  const page=()=>winterPage(shell,w.summary(null),true);
  set(origin-1); assert.match(home(),/id="nyPromo" hidden/);
  set(origin); assert.match(home(),/id="hero" hidden/);
  assert.match(home(),/id="nyGo" href="\/new-year"/);
  assert.match(page(),/href="\/" data-nav="home"/);
  assert.equal(page().match(/class="brand" href="\/"/g)?.length,1);
  assert.doesNotMatch(page(),/href="#\/"/);
  assert.match(page(),/href="\/#games" data-scroll="games"/);
  assert.match(page(),/href="\/#faq" data-scroll="faq"/);
  for (const html of [home(),page()]) {
    const header=html.match(/<header class="top"[^>]*>[\s\S]*?<\/header>/)[0];
    assert.equal(header.match(/href="\/new-year"/g)?.length,1);
    assert.match(header,/<a href="\/new-year" data-nav="winter"[^>]*>[^]*?<span [^>]+id="nyPoints"[^>]*>[^]*?<\/span>\s*<\/a>/);
  }
  assert.doesNotMatch(home(),/ny-brief|promo-info|Организатор, правила, количество и получение призов/);
  assert.doesNotMatch(page(),/id="(?:limitInfo|nyStatus)"|class="terms-links"/);
  assert.match(page(),/id="nyNotice" hidden role="status"/);
  const gifts=page().split('id="tp-chest"')[1].split('id="mainBtn"')[0];
  assert.ok(gifts.includes(`id="giftKeys">${KEYS}</span>&nbsp;снежинок`));
  assert.ok(page().includes(`Подарок за ${KEYS}&nbsp;снежинок`));
  assert.equal(state().days,25);
  assert.match(page(),/У подарков и товаров за баллы общий фонд/);
  assert.match(page(),/За 14 дней подряд получите ещё 3 снежинки/);
  assert.doesNotMatch(page(),/суперприз|Проверяем призы от|1(?:&nbsp;|\s)500(?:&nbsp;|\s)₽/i);
  const steps=page().split('class="evh-steps"')[1].split('</ol>')[0];
  assert.equal(steps.match(/<li>/g).length,2);
  for (const section of ['cal','tasks','shop','chest']) assert(steps.includes('data-tabgo="'+section+'"'));
  assert.match(page(),/17 декабря 2026 года, 00:00:00/);
  assert.match(page(),/17\.12–23\.12, 24\.12–30\.12, 31\.12–06\.01, 07\.01–10\.01/);
  assert.doesNotMatch(page(),/\{\{|демо-режим ивента|пример участника|сбросить ивент/i);
  assert.doesNotMatch(home(),/id="view-winter"/);
  assert.equal((page().match(/<h1>/g)||[]).length,1);
  const ids=[...page().matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(ids.filter((id,i)=>ids.indexOf(id)!==i),[]);
  for (const id of ['rules','organizer','fund','delivery','tax','help','privacy','nyFaq']) assert(ids.includes(id));
  for (const match of page().matchAll(/<use href="#(.*?)"/g)) assert(ids.includes(match[1]),match[1]);
  fund([0,0,0,0,0,0]);assert.match(home(),/Свободные подарки закончились/);
  w.manage(admin,{action:'pause',revision:state().revision,note:'<input autofocus>'});
  assert.match(home(),/Новые оплаты не участвуют/);
  assert.doesNotMatch(page(),/<input autofocus>/);
  set(END);assert.doesNotMatch(home(),/id="nyPromo"|id="hero" hidden/);
  assert.match(page(),/id="rules"/);
});

test('Служебное предупреждение о закупке скрыто от участников, спорная выдача ожидает решения',()=>{
  const why='Служебная деталь поставщика';
  const {state,w,join,act,buy,db}=fixture({availability:it=>it===IT.r50 ? why : null});
  join();buy(1500);
  assert.deepEqual(state().delayed,['r50']);
  assert(!JSON.stringify(state()).includes(why));
  assert.equal(w.dashboard().warnings.r50,why);
  const a=act({action:'shop',item:'r50',contact:{account:'person@example.com'}});
  assert(a.review);
  assert.equal(db.prepare('SELECT count(*) n FROM orders WHERE ny_award IS NOT NULL').get().n,0);
  const p=w.dashboard().prizes[0];
  w.manage(admin,{action:'return',id:p.id,updated:p.updated,note:'Повторите выбор.'});
  assert.equal(state().pts,750);assert.equal(state().wonV,0);
});

test('Отложенный выбор доступен после перезапуска, чужой Telegram и чужая заявка недоступны',()=>{
  const {db,buy,join,fund,open,state,make,act}=fixture();
  join();buy(500);fund([1,0,0,0,0,0]);open();
  const w=make();
  assert.equal(w.state(buyer).pending.id,state().pending.id);
  db.exec("INSERT INTO users(id,name,created_at) VALUES(2,'Второй','2026-12-19');INSERT INTO identities VALUES (2,'telegram','222')");
  join({id:2});
  const claim={action:'choose',item:'b50',gift:state().pending.id};
  assert.throws(()=>act(claim,{id:2}));
  assert.equal(state({id:2}).wallet.amount,0);
  db.exec("UPDATE identities SET subject='333' WHERE user_id=1");
  assert.throws(()=>act(claim),/Telegram/);
  db.exec("UPDATE identities SET subject='111' WHERE user_id=1");
  act(claim);assert.equal(state().wallet.amount,50);
  assert.equal(state().pool.left[0],0);
});

test('Переходы между уровнями при любой комбинации исчерпания, нулевой фонд блокирует открытие',()=>{
  for (let mask=0;mask<64;mask++) {
    const left=TIERS.map((_,i)=>(mask>>i)&1);
    const {odds,ranges}=distribution(left);
    assert.equal(Math.round(100*odds.reduce((a,b)=>a+b,0)),mask?10000:0);
    for(const [i,t] of ranges.entries()) {
      if (!mask) { assert.equal(t.tier,-1);continue; }
      assert.equal(left[t.tier],1);
      if (left[i]) assert.equal(t.tier,i);
      if (!left[i] && i>=4 && left[3]) assert.equal(t.tier,3);
      if (!left[i]) assert.equal(odds[i],0);
    }
  }
});

test('Отмена неоплаченного заказа освобождает исходные части без продления срока, возврат оплаты зачисляется один раз',()=>{
  const {w,db,join,buy,set,inTx}=fixture();
  join();
  w.bonus.grant(1,1,25);
  set(BONUS_END-DAY);w.bonus.grant(1,2,70);
  const old=w.bonus.balance(1);
  assert.deepEqual(old,{amount:95,expires:BONUS_END,expiring:25});
  const cancel=buy(60,{bonus:65,status:'pending'});
  inTx(()=>w.bonus.spend(1,cancel,65));
  assert.equal(w.bonus.balance(1).amount,30);
  db.prepare("UPDATE orders SET status='canceled' WHERE id=?").run(cancel);
  assert.deepEqual(w.bonus.balance(1),old);
  assert.equal(db.prepare('SELECT count(*) n FROM ny_credits').get().n,2);
  const paid=buy(60,{bonus:35,status:'paid'});
  inTx(()=>w.bonus.spend(1,paid,35));
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(paid);
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(paid);
  assert.equal(w.bonus.balance(1).amount,95);
  assert.equal(db.prepare('SELECT count(*) n FROM ny_credits').get().n,3);
  set(BONUS_END+12*DAY);assert.equal(w.summary(null).keepWallet,false);
  w.bonus.grant(1,3,200);
  assert.equal(w.summary(null).keepWallet,true);
});

test('Оформление переключается независимо от паузы, фонда и незавершённых открытий',()=>{
  const {w,state,set,join,buy,open,make}=fixture();
  const shell=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const home=()=>winterPage(shell,w.summary(null));
  const style=(mode,before=state().style)=>w.manage(admin,{action:'style',mode,before});
  set(origin-1);
  assert.equal(w.summary(null).festive,false);
  set(origin);
  assert.equal(w.dashboard().style,'auto');
  assert.match(home(),/id="holidayStyle"[^>]+media="screen"/);
  join(); buy(500);
  const old=state();
  style('classic');
  assert.equal(make().summary(null).festive,false);
  assert.equal(state().active,true);
  assert.equal(w.dashboard().style,'classic');
  assert.match(home(),/id="holidayStyle"[^>]+media="not all"/);
  assert.match(home(),/id="nyPromo">/);
  assert.throws(()=>style('holiday','auto'),/уже изменили/);
  assert.throws(()=>style('blue'),/вариант/);
  assert.deepEqual(state().pool,old.pool);
  assert.equal(state().revision,old.revision);
  assert.deepEqual(state().changes,old.changes);
  open({revision:old.revision,hash:old.fair.hash,nonce:old.fair.n+1,odds:old.pool.odds});
  const gift=state().pending;
  assert.ok(gift);
  w.manage(admin,{action:'pause',revision:state().revision});
  style('auto');
  assert.equal(w.summary(null).festive,true);
  assert.equal(state().paused,true);
  assert.deepEqual(state().pending,gift);
  set(END-1); assert.equal(state().festive,true);
  set(END); assert.equal(state().festive,false);
  assert.doesNotMatch(home(),/id="nyPromo"/);
  style('holiday'); assert.equal(make().summary(null).festive,true);
  assert.equal(state().active,false);
  style('auto'); assert.equal(state().festive,false);
});

test('Пороги одной оплаты складывают только выданные позиции этой корзины и отзываются за возвраты',()=>{
  const {db,join,buy,act,state}=fixture(); join();
  const add=(price,opts={},cart='VC-1')=>{
    const id=buy(price,opts);
    db.prepare('UPDATE orders SET cart_id=? WHERE id=?').run(cart,id);
    return id;
  };
  add(180,{fee:34}); add(120,{game:'genshin'},'VC-2'); buy(200);
  add(3400,{game:'steam'}); add(0,{bonus:500});
  const b=add(120,{status:'processing',game:'mlbb',bonus:70});
  assert.equal(state().paid,500); assert.equal(state().levels.first,0);
  db.prepare("UPDATE orders SET status='done' WHERE id=?").run(b);
  assert.equal(state().levels.first,1); assert.equal(state().levels.c500,0);
  assert.equal(state().levels.games,1);
  act({action:'task',task:'first'}); assert.equal(state().keys,8);
  const c=add(200); add(1000); add(1000);
  assert.equal(state().levels.c2500,1);
  act({action:'task',task:'c500'}); act({action:'task',task:'c2500'});
  const before=state().pts;
  db.prepare('UPDATE orders SET ny_returned=1 WHERE id=?').run(c);
  assert.equal(state().levels.c2500,0); assert.equal(state().pts,before-400);
  db.prepare("UPDATE orders SET status='refunded' WHERE cart_id=? AND amount>=1000").run('VC-1');
  assert.equal(state().levels.c500,0);
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(c);
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(b);
  assert.equal(state().keys,5); assert.equal(state().levels.first,0);
});

test('Для приглашения важна первая общая оплата, в том числе при выдаче её части после конца акции',()=>{
  const {db,join,buy,set,state}=fixture(); join();
  db.exec("INSERT INTO users(id,name,created_at,ref_by) VALUES(2,'Друг','2026-12-19',1);INSERT INTO identities VALUES (2,'telegram','222')");
  set(END-60000);join({id:2});
  const a=buy(145,{user:2,fee:10}), b=buy(155,{user:2,status:'processing'});
  db.prepare("UPDATE orders SET cart_id='VC-A' WHERE id IN (?,?)").run(a,b);
  buy(800,{user:2}); assert.equal(state().friends,0);
  set(END+DAY);
  db.prepare("UPDATE orders SET status='done',updated_at=datetime(?,'unixepoch') WHERE id=?").run((END+DAY)/1000,b);
  assert.equal(state().friends,1); assert.equal(state().claimEnd,END+4*DAY);
  db.prepare('UPDATE orders SET ny_returned=1 WHERE id=?').run(a);
  assert.equal(state().friends,0);
});

function otherBuyer(db,id=2) {
  db.prepare("INSERT INTO users(id,name,created_at) VALUES(?,'Участник','2026-12-17')").run(id);
  db.prepare("INSERT INTO identities VALUES(?,'telegram',?)").run(id,String(111*id));
  return {id};
}
const visit = (ip,dev) => ({ip,dev});
const joinAt = (w,user,ctx) => w.perform(user,{action:'join',accept:RULES,token:randomUUID()},ctx);

test('Обмен доступен с 300 ₽ в сумме, даже если на руках уже есть снежинки и баллы',()=>{
  const {db,w,join,act,buy,state,open,set}=fixture();
  join(); act({action:'task',task:'tg'});
  for(let d=1;d<=25;d++){
    set(origin+(d-1)*DAY);
    act({action:'day',day:d});
  }
  act({action:'task',task:'s7'});
  for(let i=2;i<=6;i++){
    const u=otherBuyer(db,i);
    db.prepare('UPDATE users SET ref_by=1 WHERE id=?').run(i);
    join(u);buy(300,{user:i});
  }
  act({action:'task',task:'friend'});
  assert.deepEqual([state().pts,state().keys],[505,12]);
  const key=()=>act({action:'shop',item:'key'});
  const product=()=>act({action:'shop',item:'ml35',contact:{account:'123456789',extra:{zone:'1234'}}});
  assert.throws(key,/300 ₽/);
  buy(100,{fee:6});buy(199,{bonus:120});buy(300,{status:'paid'});buy(600,{game:'steam'});
  assert.deepEqual([state().paid,state().pts,state().keys],[299,605,14]);
  for(const f of [open,key,product,()=>act({action:'super',item:'b200'})])assert.throws(f,/Осталось 1 ₽/);
  assert.equal(w.dashboard().opened,0);assert.equal(w.dashboard().prizes.length,0);
  const last=buy(1);
  assert.equal(w.summary(buyer).paid,300);
  assert.equal(state().levels.first,0);
  key();assert.equal(state().keys,16);
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(last);
  assert.throws(open,/Осталось 1 ₽/);
  buy(1);open();assert(state().pending);
});

test('Уведомление и страница до привязки Telegram показывают только выполненные покупки, без вступления',()=>{
  const {w,db,buy,state,join}=fixture();
  db.exec('DELETE FROM identities');
  buy(500,{game:'steam'});buy(999,{payment:'test-123'});buy(500,{payment:'manual-1'});
  buy(500,{status:'pending'});buy(300,{status:'refunded'});buy(99,{user:7});
  buy(500,{paid:origin-1});buy(500,{paid:END});buy(0,{bonus:500});
  assert.equal(state().preview,undefined);
  const one=buy(75,{fee:26}), two=buy(641,{status:'processing'});
  assert.deepEqual(w.summary(buyer).purchaseIds,[one]);
  assert.deepEqual(state().preview,{keys:0,points:0});
  db.prepare("UPDATE orders SET status='done' WHERE id=?").run(two);
  const page=state(), s=w.summary(buyer);
  assert.equal(page.linked,false);assert.equal(page.tg,false);
  assert.equal(page.paid,716); assert.deepEqual(page.preview,{keys:7,points:350});
  assert.deepEqual(s.preview,page.preview); assert.deepEqual(s.purchaseIds,[one,two]);
  assert(!page.orders && !page.fair && !page.pts && !s.joined);
  assert.equal(w.dashboard().people.length,0);
  assert.throws(()=>join(),/привяжите/);
  db.exec("INSERT INTO identities VALUES(1,'telegram','111')");
  for (const enter of [()=>{},join]) {
    enter();
    assert.equal(state().preview,undefined);assert.equal(w.summary(buyer).preview,undefined);
    assert.deepEqual([state().keys,state().pts,w.summary(buyer).keys],[7,350,7]);
  }
  assert.equal(w.dashboard().people.length,1);
});

test('Привязанный Telegram сразу открывает ивент, правила принимают вместе с первой наградой',()=>{
  const {w,db,buy,state,act,join,set}=fixture();
  const flags=u=>{ const a=w.state(u),b=w.summary(u);return [a.ready,a.tg,b.ready,b.joined].map(Boolean); };
  const open=[true,false,true,false], shut=[false,false,false,false], day=state().day;
  buy(300);
  assert.deepEqual(flags(buyer),open);
  // До первой награды страница показывает накопленное, но ничего не записывает.
  const seen=state();
  assert.deepEqual([seen.keys,seen.pts,seen.freeDays.length],[3,150,0]);
  assert(!seen.fair && !seen.won && !db.prepare('SELECT 1 FROM ny_members').get() && !db.prepare('SELECT 1 FROM ny_pairs').get());
  assert.throws(()=>act({action:'day',day}),/примите правила/);
  assert.throws(()=>act({action:'task',task:'tg'}),/примите правила/);
  db.exec('DELETE FROM identities');
  assert.deepEqual(flags(buyer),shut);
  assert.throws(()=>act({action:'day',day}),/привяжите Telegram/);
  // Администратору и заблокированному ивент не открываем.
  db.exec("INSERT INTO users(id,name) VALUES(2,'Второй');INSERT INTO identities VALUES(1,'telegram','111'),(7,'telegram','777'),(2,'telegram','222')");
  assert.deepEqual([flags(admin),flags({id:1,isBanned:true}),flags(null)],[shut,shut,shut]);
  w.manage(admin,{action:'pause',revision:state().revision});
  assert.deepEqual(flags(buyer),shut);
  w.manage(admin,{action:'resume',revision:state().revision});
  join();
  assert.deepEqual(flags(buyer),[false,true,false,true]);
  assert(state().fair);
  act({action:'day',day});act({action:'task',task:'tg'});
  // Второй аккаунт того же человека закрывается, даже если правила он ещё не принимал.
  assert.deepEqual(flags({id:2}),open);
  db.exec("INSERT INTO ny_matches(user_id,earlier,reason,at) VALUES(2,1,'both',1)");
  assert.deepEqual(flags({id:2}),shut);
  db.exec('DELETE FROM ny_matches');
  set(END);
  assert.deepEqual(flags({id:2}),shut);
});

test('Предварительные награды пересчитываются при возврате и скрыты вне акции и для посторонних',()=>{
  const {w,db,buy,state,set}=fixture();
  db.exec('DELETE FROM identities');
  const id=buy(149,{fee:8});
  db.prepare("INSERT INTO order_adjustments VALUES(?,60,'paid')").run(id);
  assert.deepEqual(state().preview,{keys:2,points:100});
  db.prepare('UPDATE orders SET ny_returned=10 WHERE id=?').run(id);
  assert.deepEqual(w.summary(buyer).preview,{keys:1,points:50});
  for (const u of [null,admin,{id:1,isBanned:true}]) {
    assert.equal(w.state(u).preview,undefined);assert.equal(w.summary(u).purchaseIds,undefined);
  }
  w.manage(admin,{action:'pause',revision:state().revision});
  assert.equal(state().preview,undefined);assert.equal(w.summary(buyer).purchaseIds,undefined);
  w.manage(admin,{action:'resume',revision:state().revision});
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(id);
  assert.equal(state().preview,undefined);assert.deepEqual(w.summary(buyer).purchaseIds,[]);
  buy(500);set(END);
  assert.equal(state().preview,undefined);assert.equal(w.summary(buyer).purchaseIds,undefined);
});

test('Прогресс для корзины до вступления совпадает с зачётом покупок после него',()=>{
  const {w,buy,join,state}=fixture();
  buy(180,{fee:9});buy(1500,{game:'steam'});buy(500,{status:'paid'});
  assert.equal(w.summary(buyer).paid,180);
  buy(120);
  const before=w.summary(buyer);
  assert.equal(before.paid,300);assert.equal(before.thresholds.first,0);
  assert(!before.joined);
  join();
  assert.equal(state().paid,before.paid);
  assert.deepEqual(w.summary(buyer).thresholds,before.thresholds);
});

test('Праздничная корзина на 300 ₽ без приглашений даёт два открытия с обменом и один товар за баллы',()=>{
  const {db,join,buy,act,set,state,fund,open,choose}=fixture();
  join();
  for (let d=1;d<=25;d++) {
    set(origin+(d-1)*DAY);
    act({action:'day',day:d});
    if (d===15) for (const n of [61,239]) {
      const id=buy(n,{game:'mlbb'});
      db.prepare("UPDATE orders SET cart_id='cart' WHERE id=?").run(id);
      db.prepare("INSERT INTO reviews(order_id) VALUES(?)").run(id);
    }
  }
  for (const [task,n] of Object.entries(state().levels)) if (n) act({action:'task',task});
  const p=state();
  assert.deepEqual([p.paid,p.friends,p.pts,p.keys],[300,0,905,12]);
  fund([4,0,0,0,0,0]);
  act({action:'shop',item:'key'});
  act({action:'shop',item:'ml35',contact:{account:'123456789',extra:{zone:'1234'}}});
  for (let i=0;i<2;i++) {open();choose('b50');}
  assert.equal(state().pts,55);assert.equal(state().keys,3);
  assert.equal(state().pool.left[0],1);assert.throws(open,/снежин/);
});

test('Одно совпадение переводит на проверку приз, двойное закрывает второй аккаунт, первый сохраняет доступ',()=>{
  const {db,w,make,buy,state,open,fund}=fixture();
  const second=otherBuyer(db),third=otherBuyer(db,3),fourth=otherBuyer(db,4);
  const context=visit('192.0.2.1','first-browser');
  joinAt(w,buyer,context);
  assert.equal(w.state(second,context).blocked,true);
  buy(500,{user:second.id});
  assert.equal(state(second).preview,undefined);assert.equal(w.summary(second).purchaseIds,undefined);
  assert.throws(()=>joinAt(w,second,visit('192.0.2.2','second-browser')),/нескольких аккаунтов/);
  assert.equal(make().state(second).blocked,true);
  assert(!w.state(buyer,context).blocked && !state().manualReview);
  assert.equal(w.dashboard().duplicates.length,1);
  assert.throws(()=>joinAt(w,fourth,context),/нескольких аккаунтов/);
  assert(make().state(fourth).blocked);
  const pub=JSON.stringify(state(second));
  assert(!pub.includes('first-browser')&&!pub.includes('192.0.2.1')&&!pub.includes('earlier'));
  w.manage(admin,{action:'allowAccount',uid:2,note:'Проверены разные участники'});
  joinAt(w,second,context);
  assert(!state(second).blocked && state(second).manualReview);
  joinAt(w,third,visit(context.ip,'another-browser'));
  assert(!state(third).blocked && state(third).manualReview);
  buy(1500,{user:3});
  const result=w.perform(third,{action:'shop',item:'r50',contact:{account:'qa@example.com'},token:randomUUID()});
  assert(result.review);
  assert.equal(w.dispatch().length,0);
  assert(w.state(third,context).blocked);
  const a=w.dashboard().prizes[0];
  assert.throws(()=>w.manage(admin,{action:'approve',id:a.id,updated:a.updated}),/совпадение/);
  buy(500);fund([1,0,0,0,0,0]);open();assert(state().pending);
});

test('Метка браузера без общего IP, отдельные посещения и разные участники не дают ложной двойной блокировки',()=>{
  const {db,w,buy,act,open,fund,choose,state}=fixture();
  const u2=otherBuyer(db),u3=otherBuyer(db,3);
  const a=visit('192.0.2.1','aaa'),b=visit('192.0.2.2','bbb'),c=visit('192.0.2.2','aaa');
  joinAt(w,u2,a);w.state(u2,b);
  joinAt(w,buyer,c);
  assert(state().manualReview && !state().blocked);
  joinAt(w,u3,visit('192.0.2.7','bbb'));
  assert(state(u3).manualReview && !state(u3).blocked);
  assert(!w.state(u2,c).blocked && !state(u2).manualReview);
  buy(1200);fund([1,0,0,0,0,0]);
  assert(!act({action:'shop',item:'key'}).review);
  open();
  assert(choose('b50').review);assert.equal(state().wallet.amount,0);
  const a1=w.dashboard().prizes[0];w.manage(admin,{action:'approve',id:a1.id,updated:a1.updated});
  assert.equal(state().wallet.amount,50);
});

test('Одинаковые логины Steam без учёта регистра сверяются между аккаунтами, повтор у себя допустим',()=>{
  const {db,w,buy,act,join,state}=fixture();
  const second=otherBuyer(db);
  join();join(second);buy(5000);buy(2500,{user:2});
  const pack=(u,account)=>act({action:'shop',item:'st100',contact:{account}},u);
  assert(!pack(buyer,'Test_123').review);
  assert(!pack(buyer,'test_123').review);
  assert(pack(second,' TEST_123 ').review);
  assert.equal(w.dashboard().prizes[0].sameRecipient,1);
  assert.equal(w.dispatch().length,2);
  assert(!JSON.stringify(state(second)).includes('sameRecipient'));
});

test('Коды выдаются владельцу заказа. Почта из старой формы не сохраняется и не связывает разных участников',()=>{
  const {db,w,buy,act,join}=fixture(), second=otherBuyer(db);
  for (const u of [buyer,second]) {
    join(u);buy(1500,{user:u.id});
    const result=act({action:'shop',item:'r50',contact:{account:'unused@example.org'}},u);
    assert(!result.review);
    const order=db.prepare('SELECT * FROM orders WHERE ny_award=?').get(result.award);
    assert.equal(order.user_id,u.id);
    assert.match(order.account,/Код в «Моих покупках»/);
    assert.deepEqual(JSON.parse(order.account_data),{delivery:'code'});
  }
  assert.equal(db.prepare('SELECT count(*) n FROM ny_recipients').get().n,0);
  assert(!db.prepare("SELECT 1 FROM ny_awards WHERE contact LIKE '%unused%'").get());
  assert.equal(w.dispatch().length,2);
});

test('Fortnite Crew закрывает подарок до проверки. Одобрение создаёт единственный заказ на активацию',()=>{
  const {db,w,join,buy,fund,open,act,state,make}=fixture();
  join();buy(1000);fund([0,0,0,2,0,0]);open();
  const gift=state().pending.id;
  const request={action:'choose',gift,item:'crew',token:randomUUID()};
  const result=act(request);
  assert(result.review);
  assert.equal(state().pending,null);
  assert.equal(make().state(buyer).pending,null);
  assert.equal(state().pool.left[3],1);
  assert.equal(state().keys,5);
  assert.equal(act(request).repeat,true);
  assert.throws(()=>act({action:'choose',gift,item:'b200'}),/открытый подарок/);
  assert.equal(state().won.length,1);
  assert.equal(w.dispatch().length,0);
  const a=w.dashboard().prizes[0];
  assert.equal(a.contact,'Активация через Epic Games');
  w.manage(admin,{action:'approve',id:a.id,updated:a.updated});
  const [id]=w.dispatch();
  const order=db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  assert.equal(order.game_id,'fortnite');assert.equal(order.package_id,'crew1m');
  assert.equal(order.amount,0);assert.equal(order.user_id,buyer.id);
  assert.deepEqual(JSON.parse(order.account_data),{delivery:'activation'});
  assert.equal(state().won[0].orders.length,1);
  assert.equal(state().pending,null);
  assert.equal(state().wonV,269);
});

test('Одинаковые UID на разных серверах не совпадают. При одинаковом сервере приз попадает в очередь',()=>{
  const {db,buy,act,join}=fixture();const second=otherBuyer(db);
  join();join(second);buy(2400);buy(2400,{user:2});
  const item=(u,zone)=>act({action:'shop',item:'ml35',contact:{account:'123456789',extra:{zone}}},u);
  assert(!item(buyer,'1234').review);assert(!item(second,'2345').review);
  assert(item(second,'1234').review);
});

test('Автовыбор после срока не обходит ручную проверку при совпадении сети',()=>{
  const {db,w,buy,open,fund,state,set}=fixture();const second=otherBuyer(db);
  joinAt(w,second,visit('192.0.2.1','a'));joinAt(w,buyer,visit('192.0.2.1','b'));
  buy(500);fund([2,0,0,0,0,0]);open();set(END);w.expire();
  assert.equal(state().wallet.amount,0);assert.equal(w.dashboard().prizes[0].state,'review');
});

test('Бюджет считает резерв открытия, оба заказа составного приза, баллы, курс и фактическую закупку без дублирования',()=>{
  const {db,w,join,buy,fund,open,choose,act,state}=fixture({quote:it=>{assert(it.gameId,'у бонуса закупки нет');return it.packageId==='r100'?88.71:it===IT.r50?46.49:null;},rate:()=>80});
  join();buy(2500);fund([0,0,1,0,0,0]);
  const check=()=>w.dashboard().budget;
  assert.equal(check().limit,30000);assert.equal(check().total,0);
  assert(!('budget' in state()));
  open();
  assert.equal(check().by.open,177.42);
  choose('r200',{account:'hello@example.com'});
  assert.equal(check().by.open,0);assert.equal(check().by.gift,177.42);
  assert.equal(check().actual,0);
  const a=w.dashboard().prizes[0];w.manage(admin,{action:'approve',id:a.id,updated:a.updated});
  const [id,id2]=w.dispatch();
  db.prepare("UPDATE orders SET status='done',sup_status='completed',sup_cost_rub=90.21,sup_cost_usd=1 WHERE id=?").run(id);
  assert.equal(check().total,178.92);assert.equal(check().actual,90.21);assert.equal(check().reserved,88.71);
  db.prepare("UPDATE orders SET status='done',sup_status='completed',sup_cost_usd=1 WHERE id=?").run(id2);
  assert.equal(check().total,170.21);assert.equal(check().reserved,0);
  fund([1,0,0,0,0,0]);
  act({action:'shop',item:'r50',contact:{account:'hello@example.com'}});
  assert.equal(check().by.shop,46.49);assert.equal(check().total,216.7);
  assert.equal(check().actual,170.21);
});

test('Выданные бонусы учитываются один раз, включая резерв платежа, отмену, возврат, истечение и два уровня подарков',()=>{
  const {db,w,join,buy,fund,open,choose,act,inTx,set}=fixture();
  join();buy(1500);fund([1,0,0,0,0,0]);open();choose('b50');
  const budget=()=>w.dashboard().budget;
  assert.equal(budget().total,50);assert.equal(budget().by.open,0);
  fund([0,0,0,1,0,0]);open();choose('b200');
  assert.equal(budget().by.bonus,250);
  const o=buy(10,{bonus:50,status:'pending'});
  inTx(()=>w.bonus.spend(1,o,50));
  assert.equal(budget().total,250);assert.equal(budget().reserved,250);
  db.prepare("UPDATE orders SET status='canceled' WHERE id=?").run(o);
  assert.equal(budget().total,250);
  const o2=buy(10,{bonus:150,status:'paid'});
  inTx(()=>w.bonus.spend(1,o2,150));
  assert.equal(budget().actual,150);assert.equal(budget().reserved,100);
  db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(o2);
  assert.equal(budget().actual,0);assert.equal(budget().total,250);
  set(BONUS_END+10*DAY);assert.equal(budget().total,0);
});

test('Баллы и открытие используют один запас. Повтор, проверка, отмена и повторная выдача',()=>{
  const {w,join,buy,act,make,fund,state}=fixture({quote:()=>260.1});
  join();buy(8000);fund([0,0,0,1,0,0]);
  const req={action:'shop',item:'r300',contact:{account:'test@example.com'},token:randomUUID()};
  const result=act(req);
  assert(result.review);
  assert.equal(w.summary(buyer).remaining,0);
  assert.equal(make().state(buyer).pool.exchanged[3],1);
  assert.equal(act(req).repeat,true);
  assert.equal(state().pts,300);
  const a=w.dashboard().prizes[0];assert.equal(w.dashboard().budget.by.shop,260.1);
  w.manage(admin,{action:'hold',id:a.id,updated:a.updated,note:'Проверяем'});
  assert.equal(w.summary(buyer).remaining,0);
  const held=w.dashboard().prizes[0];
  const cancel={action:'return',id:a.id,updated:held.updated,note:'Замена'};
  w.manage(admin,cancel);assert.throws(()=>w.manage(admin,cancel));
  assert.equal(w.dashboard().budget.total,0);
  assert.equal(state().pts,4000);assert.equal(state().pool.left[3],1);
  act({...req,token:randomUUID()});
  const next=w.dashboard().prizes[0];
  w.manage(admin,{action:'approve',id:next.id,updated:next.updated});
  assert.equal(w.summary(buyer).remaining,0);
  assert.equal(state().pool.exchanged[3],1);
});

test('14 дней без покупок дают пять снежинок. Открытие требует 300 ₽. Старый приз недоступен',()=>{
  const {w,join,buy,open,act,set,state,make}=fixture();join();
  const claim=task=>act({action:'task',task});
  for(let d=1;d<=14;d++){
    set(origin+(d-1)*DAY);
    act({action:'day',day:d});
    if (d===6) assert.throws(()=>claim('s7'));
    if (d===7) {claim('s7');assert.equal(state().keys,2);}
    if (d===13) assert.throws(()=>claim('s14'));
  }
  const body={action:'task',task:'s14',token:randomUUID()};
  act(body);assert(act(body).repeat);
  assert.throws(()=>claim('s14'));
  const current=make().state(buyer);
  assert.equal(current.keys,5);assert(current.s14 && current.s7);
  assert.deepEqual(current.pool.left,INITIAL);assert.equal(w.dashboard().budget.total,0);
  assert(!('super' in current));assert.throws(open,/300 ₽/);
  buy(300);open();assert.equal(state().keys,3);
  assert.equal(w.summary(buyer).remaining,272);
});

test('Соответствие магазину есть у всех 16 товаров. Снежинка сама по себе не занимает приз',()=>{
  const {join,act,buy,state}=fixture();join();buy(500);
  assert.equal(SHOP.length,17);
  for(const p of SHOP){
    if (p.id==='key') {assert.equal(p.tier,undefined);continue;}
    const match=TIERS.findIndex(t=>t.items.includes(p.id));
    assert.equal(p.tier,match<0 ? {st100:1,ffw:2,wdp:2}[p.id] : match);
    assert.ok(TIERS[p.tier]);
  }
  act({action:'shop',item:'key'});assert.equal(state().keys,6);
  assert.deepEqual(state().pool.left,INITIAL);
});

test('Каждый из 16 обменов списывает ровно одно место своего уровня и не меняет историю открытий',()=>{
  for (const item of SHOP.filter(p=>p.id!=='key')) {
    const {w,join,act,buy,state}=fixture();
    join();buy(11000);
    const profile=['roblox','fortnite'].includes(IT[item.id].gameId);
    const contact=profile ? undefined : {account:'123456789',extra:{zone:'1234',server:'europe'}};
    if (!profile) assert.throws(()=>act({action:'shop',item:item.id,delivery:'code',contact:{account:''}}));
    assert.deepEqual(state().pool.left,INITIAL);
    act({action:'shop',item:item.id,contact});
    const after=state();
    assert.equal(after.pts,5500-item.price);
    assert.deepEqual(after.pool.left,INITIAL.map((v,i)=>v-Number(i===item.tier)),item.id);
    assert.equal(after.fair.n,0);
    assert.equal(w.dashboard().opened,0);assert.equal(w.summary(buyer).remaining,272);
  }
});

test('Последний код за баллы меняет шансы. Устаревший запрос не списывает снежинки и баллы',()=>{
  const {db,w,join,act,fund,buy,state,open,choose}=fixture();
  const u=otherBuyer(db);join();join(u);buy(3000);buy(4000,{user:u.id});
  fund([1,1,0,0,0,0]);
  const before=state(),gift={action:'open',hash:before.fair.hash,nonce:before.fair.n+1,odds:before.pool.odds,revision:before.revision};
  const item={action:'shop',item:'r50',contact:{account:'a@example.org'}};
  act(item,u);assert.equal(w.summary(u).remaining,1);
  assert.deepEqual(state().pool.odds,[0,100,0,0,0,0]);
  assert.throws(()=>act(gift),/Условия/);
  assert.throws(()=>act({...item,tier:1}),e=>e.code==='WINTER_SOLD_OUT');
  assert.equal(state().pts,before.pts);assert.equal(state().keys,before.keys);
  assert.throws(()=>w.manage(admin,{action:'fund',revision:before.revision,before:before.pool.left,left:INITIAL}),/остатки изменились/);
  open();assert.equal(state().pending.tier,'d2');
  assert.equal(w.summary(buyer).remaining,0);
  assert.throws(()=>act({action:'shop',item:'c60'},u),/закончились/);
  assert.throws(()=>act({action:'shop',item:'key'},u),/закончились/);
  choose('b80');assert.equal(state().wallet.amount,80);
  assert.deepEqual(state().pool.left,[0,0,0,0,0,0]);
  fund([2,0,0,0,0,0]);
  assert.deepEqual(state().pool.total,[3,1,0,0,0,0]);
  act(item);assert.equal(state().pool.left[0],1);
});

test('Сигналы 50/75/90% переживают рестарт, не дублируются и не раскрывают данные покупателей',async()=>{
  const log=[], {w,join,make,db}=fixture({sendNotice:async text=>log.push(text)});
  join();
  const add=amount=>db.prepare("INSERT INTO ny_credits(user_id,source,amount,remaining,issued,expires) VALUES(1,?,?,?,?,?)")
    .run(randomUUID(),amount,amount,origin,BONUS_END);
  add(14999);await w.notifyBudget();assert.equal(log.length,0);
  add(1);await Promise.all([w.notifyBudget(),w.notifyBudget()]);
  assert.equal(log.length,1);assert.match(log[0],/50%/);
  const another=make();await another.notifyBudget();assert.equal(log.length,1);
  add(7500);await another.notifyBudget();assert.match(log[1],/75%/);
  add(4500);await another.notifyBudget();assert.match(log[2],/90%/);
  assert.equal(log.length,3);assert(!log.join('').includes('Иван'));
  assert(another.dashboard().budget.alerts.every(a=>a.sent===origin));
  add(4000);await another.notifyBudget();assert.equal(log.length,3);
  assert.equal(another.dashboard().budget.total,31000);
});

test('Один сигнал на скачок через несколько порогов, повтор после недоступности Telegram',async()=>{
  const log=[];let offline=true;
  const {w,make,join,set}=fixture({sendNotice:async text=>{if(offline)throw Error('offline');log.push(text)}});
  join();w.bonus.grant(1,333,30000);
  await assert.rejects(w.notifyBudget(),/offline/);
  assert(w.dashboard().budget.alerts.every(a=>a.created && !a.sent));
  offline=false;await w.notifyBudget();assert.equal(log.length,0);
  set(origin+121000);await make().notifyBudget();
  assert.equal(log.length,1);assert.match(log[0],/50%, 75%, 90%/);
  await w.notifyBudget();assert.equal(log.length,1);
});
