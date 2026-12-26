import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as wait} from 'node:timers/promises';
import {createAccess} from '../lab/access.mjs';
import {activeOrigin,permanent,temporary} from '../lab/origins.mjs';

const origin='https://test.vaigame.com', store='https://vaigame.com';

function sessionDb(file=':memory:') {
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,adm_until INTEGER);
    INSERT OR IGNORE INTO sessions VALUES('synthetic',90000000)`);
  return db;
}

test('Вход в тестовый магазин требует 2FA, одноразового пропуска и действующей сессии',async t=>{
  const db=sessionDb();
  t.after(()=>db.close());
  let now=1000,admin=false,active=true;
  let destination=origin;
  const access=createAccess({db,resolveOrigin:()=>destination,store,now:()=>now,
    currentUser:()=>({isAdmin:true,sess:{adm:admin,hash:'synthetic'}}),
    valid:h=>active && h==='synthetic' && 38,read:req=>req.body,cookies:req=>req.cookies});
  async function send(url,{body='',cookie='',from=store,to=origin}={}) {
    const headers={},req={headers:{origin:from,host:new URL(url.startsWith('/api/admin')?store:to).host},
      method:body?'POST':'GET',body,cookies:{'__Host-buyer-test':cookie}};
    const res={headers,setHeader(k,v){headers[k]=v;},writeHead(s,h){this.status=s;Object.assign(headers,h);},end(text){this.text=text;}};
    await access(req,res,url);
    return res;
  }
  const enter='/api/buyer-test/enter',check='/api/buyer-test/check',start='/api/admin/buyer-test';
  assert.equal((await send(start)).status,303);
  admin=true;
  const ticket=async()=>'ticket='+(await send(start)).text.match(/name="ticket" value="([^"]+)"/)[1];
  const expired=await ticket();
  now+=46000;
  assert.equal((await send(enter,{body:expired})).headers['Set-Cookie'],undefined);
  const body=await ticket();
  assert.equal((await send(enter,{body,from:origin})).status,403);
  const response=await send(enter,{body});
  const header=response.headers['Set-Cookie'];
  assert.match(header,/^__Host-buyer-test=.+; Path=\/; HttpOnly; Secure; SameSite=Strict/);
  const cookie=header.split(';')[0].split('=')[1];
  assert.equal((await send(enter,{body})).headers['Set-Cookie'],undefined);
  assert.equal((await send(check)).status,401);
  assert.equal((await send(check,{cookie})).headers['X-Buyer-Owner'],'38');
  active=false;
  assert.equal((await send(check,{cookie})).status,401);
  active=true;
  assert.equal((await send(check,{cookie})).status,401);
  destination=null;
  assert.equal((await send(start)).status,503);
  destination=temporary;
  const form=await send(start);
  assert.ok(form.text.includes('action="'+temporary+'/__enter"'));
  assert.ok(form.headers['Content-Security-Policy'].includes('form-action '+temporary+';'));
  const temp=await send(enter,{body:await ticket(),to:temporary});
  const creds={cookie:temp.headers['Set-Cookie'].split(';')[0].split('=')[1],to:temporary};
  assert.equal((await send(check,creds)).status,204);
  assert.equal((await send(check,{cookie:creds.cookie})).status,401);
  const inFlight=await ticket();
  destination=permanent;
  assert.equal((await send(check,creds)).status,401);
  assert.equal((await send(check,{cookie:creds.cookie})).status,401);
  assert.equal((await send(enter,{body:inFlight})).headers['Set-Cookie'],undefined);
  assert.ok((await send(start)).text.includes('action="'+permanent+'/__enter"'));
});

test('Перезапуск сохраняет только действующий допуск к стенду до выхода, новой 2FA или истечения срока',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vg-access-'));
  const file=path.join(dir,'store.db');
  let db,access,now=1000;
  t.after(()=>{db?.close();fs.rmSync(dir,{recursive:true,force:true});});
  const restart=()=>{
    db?.close();
    db=sessionDb(file);
    access=createAccess({db,store,now:()=>now,resolveOrigin:()=>origin,
      currentUser:()=>({isAdmin:true,sess:{adm:true,hash:'synthetic'}}),
      valid:(hash,req)=>hash==='synthetic' && req.sameNetwork && 38,read:req=>req.body,cookies:req=>req.cookies});
  };
  async function send(action,cookie,body,sameNetwork=true) {
    const start=action==='start',headers={};
    const req={method:body?'POST':'GET',body,sameNetwork,cookies:{'__Host-buyer-test':cookie},
      headers:{host:new URL(start?store:origin).host,origin:action==='exit'?origin:store}};
    const res={headers,setHeader(k,v){headers[k]=v;},writeHead(s,h){this.status=s;Object.assign(headers,h);},end(text){this.text=text;}};
    await access(req,res,start?'/api/admin/buyer-test':'/api/buyer-test/'+action);
    return res;
  }
  const enter=async()=>{
    const ticket=(await send('start')).text.match(/name="ticket" value="([^"]+)"/)[1];
    const res=await send('enter',null,'ticket='+ticket);
    return res.headers['Set-Cookie'].split(';')[0].split('=')[1];
  };
  restart();
  const first=await enter();
  assert(!JSON.stringify(db.prepare('SELECT * FROM buyer_test_access').all()).includes(first));
  restart();
  assert.equal((await send('check',first)).headers['X-Buyer-Owner'],'38');
  assert.equal((await send('exit',first,'{}')).status,204);
  restart();
  assert.equal((await send('check',first)).status,401);
  const changed=await enter();
  restart();
  assert.equal((await send('check',changed,null,false)).status,401);
  assert.equal((await send('check',changed)).status,401);
  const locked=await enter();
  db.exec('UPDATE sessions SET adm_until=0; UPDATE sessions SET adm_until=89000000');
  restart();
  assert.equal((await send('check',locked)).status,401);
  const last=await enter();
  now+=12*3600e3;
  restart();
  assert.equal((await send('check',last)).status,401);
  await enter();
  db.exec('DELETE FROM sessions');
  assert.equal(db.prepare('SELECT count(*) n FROM buyer_test_access').get().n,0);
});

test('Временный вход доступен до проверки HTTPS основного тестового домена',()=>{
  assert.equal(activeOrigin(()=>false),null);
  assert.equal(activeOrigin(file=>file.endsWith('/vaigame-test-temporary')),temporary);
  assert.equal(activeOrigin(()=>true),permanent);
  assert.equal(activeOrigin(file=>file.endsWith('/vaigame-test.ready')),permanent);
});

async function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vg-lab-'));
  const socketPath=path.join(dir,'shop.sock');
  const catalog=JSON.parse(fs.readFileSync(new URL('../public/catalog.json',import.meta.url)));
  fs.writeFileSync(path.join(dir,'storefront.json'),JSON.stringify({
    catalog,icons:{},at:Date.now(),fees:[{method:'SBP',fee:4}],
    ref:{pct:5,discPct:5,discMax:200,gamesOff:['steam']}
  }));
  const gateway=fork(new URL('../lab/gateway.mjs',import.meta.url),[],{
    execArgv:[],env:{LAB_DATA:dir,LAB_RUN:dir}});
  t.after(async()=>{
    if (gateway.exitCode===null && !gateway.signalCode) {
      const closed=once(gateway,'exit');gateway.kill();await closed;
    }
    fs.rmSync(dir,{recursive:true,force:true});
  });
  // Файл сокета появляется раньше, чем магазин начинает отвечать.
  const answers=()=>new Promise(done=>{ const s=net.connect(socketPath,()=>{ s.destroy();done(true); }).on('error',()=>done(false)); });
  let up=false;
  for (let i=0;i<400 && !(up=await answers());i++) await wait(25);
  assert.ok(up,'магазин не запустился');
  return uid=>{
    const jar=new Map();
    return (url,body,more={})=>new Promise((resolve,reject)=>{
      const data=body?JSON.stringify(body):'';
      const req=http.request({socketPath,path:url,method:body?'POST':'GET',agent:false,headers:{
        host:'test.vaigame.com','x-buyer-owner':uid,'x-vaigame':'1',origin,
        'content-type':'application/json','content-length':Buffer.byteLength(data),
        cookie:[...jar].map(x=>x.join('=')).join('; '),...more}},res=>{
        for (const c of res.headers['set-cookie']||[]) {
          const [k,v]=c.split(';')[0].split('=');jar.set(k,v);
        }
        const chunks=[];
        res.on('data',d=>chunks.push(d));res.on('end',()=>{
          let b=Buffer.concat(chunks).toString();
          try { b=JSON.parse(b); } catch {}
          if (res.statusCode>=400) reject(Error(res.statusCode+' '+url+' '+b.error));
          else resolve(b);
        });
      });
      req.on('error',reject);req.end(data);
    });
  };
}
const lab='/api/lab', me='/api/me',reset='/api/lab/reset';
const setting=(delivery='auto',decline=false,delay=0)=>({action:'settings',delivery,decline,delay});

test('В шапке одна ссылка на главную и одна на профиль с покупками на всех страницах магазина',async t=>{
  const api=await fixture(t),read=api(37);
  for (const url of ['/','/genshin-impact','/new-year']) {
    const page=await read(url);
    const header=page.match(/<header class="top"[^>]*>[\s\S]*?<\/header>/)?.[0];
    assert.ok(header,url);
    assert.doesNotMatch(page,/id="(?:side|meBtn|openMenu|scrim|collapse)"/);
    assert.equal(page.match(/data-nav="home"/g)?.length,1);
    assert.equal(page.match(/data-nav="account"/g)?.length,1);
    assert.equal(header.match(/href="(?:\/|#\/)"/g)?.length,1);
    assert.equal(header.match(/href="\/?#\/account"/g)?.length,1);
    assert.match(header,/<a class="brand"[^>]+data-nav="home"/);
    assert.match(header,/id="userBtn"[^>]+data-nav="account"/);
    assert.match(header,/href="\/#games" data-scroll="games"/);
    for (const id of ['q','cartBtn','ordersDot','balBtn','moreNav','adminLink']) {
      assert.equal(header.split(`id="${id}"`).length,2,`${url} #${id}`);
    }
    assert.match(header,/data-chat-link/);
    assert.match(header,/href="\/#faq" data-scroll="faq"/);
  }
});

test('Ссылки витрины ведут на страницы игр, выбор пакета не создаёт вторую страницу для поиска',async t=>{
  const api=await fixture(t),read=api(37);
  const home=await read('/');
  assert.match(home,/href="\/genshin-impact"/);
  assert.match(home,/href="\/roblox"/);
  assert.match(home,/href="\/steam"/);
  assert.doesNotMatch(home,/href="#\/game\//);
  const paths=JSON.parse(home.match(/data-game-paths="([^"]+)"/)[1].replaceAll('&quot;','"'));
  assert.equal(paths.genshin,'/genshin-impact');
  assert.equal(paths.pubg,'/pubg-mobile');
  assert.equal(paths.hsr,'/honkai-star-rail');
  for (const suffix of ['', '?p=c330', '?p=welkin&utm_source=example']) {
    const game=await read(paths.genshin+suffix);
    assert.match(game,/data-landing="genshin"/);
    assert.deepEqual(game.match(/<link rel="canonical"[^>]+>/g),[`<link rel="canonical" href="${origin}/genshin-impact">`]);
    assert.match(game,/330 кристаллов/);
    assert.match(game,/href="\/" data-nav="home"/);
    assert.match(game,/href="\/#games" data-scroll="games"/);
    assert.match(game,/href="\/#\/cart"/);
    assert.match(game,/href="\/#\/account" data-nav="account"/);
    assert.doesNotMatch(game,/href="#\/game\//);
  }
});

test('Смена домена сохраняет заказы и баланс, проверяет Origin и обновляет ссылки',async t=>{
  const api=await fixture(t),first=api(91);
  const headers={host:new URL(temporary).host,origin:temporary};
  const interim=(url,body)=>first(url,body,headers);
  await assert.rejects(first(me,null,{host:'vaigame.com:8443'}),/403/);
  await assert.rejects(first(lab,{action:'balance',value:1},{...headers,origin}),/403/);
  await interim(me);
  await interim(lab,{action:'profile',key:'member'});
  await interim(lab,{action:'balance',value:2999});
  assert.equal(new URL((await interim('/api/ref')).link).origin,temporary);
  const before=await interim(lab);
  const next=api(91);
  assert.equal((await next(me)).user.balance,2999);
  assert.equal(new URL((await next('/api/ref')).link).origin,permanent);
  const after=await next(lab);
  assert.equal(after.profile,'member');
  assert.equal(after.points,before.points);
  assert.deepEqual(after.orders,before.orders);
  await assert.rejects(next(lab,{action:'balance',value:0},{origin:temporary}),/403/);
});

test('Отдельное хранилище, сохранение при повторном входе и сброс только своей копии',async t=>{
  const api=await fixture(t),a=api(21),b=api(22);
  await assert.rejects(api('')('/'),/403/);
  await assert.rejects(a('/admin.html'),/404/);
  await assert.rejects(a('/api/admin/orders'),/404/);
  await assert.rejects(a('/api/payments/cispay',{}),/404/);
  await assert.rejects(a(lab,{action:'profile',key:'member'},{origin:store}),/403/);
  const page=await a('/');
  assert.match(page,/lab-scope/);
  assert.ok(page.indexOf('api.js?')<page.indexOf('/lab.js') && page.indexOf('/lab.js')<page.indexOf('app.js?'));
  assert.equal((await a(me)).user.isAdmin,false);
  await b(me);
  await b(lab,{action:'balance',value:9876});
  await a(lab,{action:'profile',key:'history'});
  assert.equal((await a(lab)).paid,716);
  await a(lab,{action:'balance',value:45});
  assert.equal((await api(21)(me)).user.balance,45);
  await a(lab,{action:'profile',key:'guest'});
  assert.equal((await a(me)).user,null);
  await a(lab,{action:'profile',key:'history'});
  assert.equal((await a(lab)).balance,45);
  await assert.rejects(a(reset,{}),/400/);
  await a(reset,{},{'x-confirm-reset':'reset-my-test-store'});
  assert.equal((await a(me)).user.balance,10000);
  assert.notEqual((await a('/')).match(/lab-scope" content="([^"]+)/)[1],page.match(/lab-scope" content="([^"]+)/)[1]);
  assert.equal((await a(lab)).orders.length,0);
  assert.equal((await b(lab)).balance,9876);
});

test('Покупки в копии магазина, отказ оплаты, сбой поставщика, возврат, тестовый код и корзина',async t=>{
  const a=(await fixture(t))(41);
  await a(me);
  const sku={gameId:'pubg',packageId:'u60',account:'5432112345'};
  const create='/api/orders',bal={...sku,payMethod:'BALANCE'};
  await a(lab,setting('auto',true));
  await assert.rejects(a(create,bal),/отклонил/);
  assert.equal((await a(lab)).balance,10000);
  await a(lab,setting('error'));
  const {order}=await a(create,bal);
  assert.equal((await a(lab)).orders[0].state,'error');
  await a(lab,{action:'order',id:order.id,step:'refund'});
  assert.equal((await a(lab)).balance,10000);
  await assert.rejects(a(lab,{action:'order',id:order.id,step:'refund'}),/400/);
  await a(lab,setting('manual'));
  const online=await a(create,{...sku,payMethod:'SBP'});
  const id=online.order.id;
  assert.equal((await a(create+'/'+id+'/pay',{})).order.status,'processing');
  await a(lab,{action:'order',step:'done',id});
  assert.equal((await a(lab)).paid,order.amount);
  const topup=await a('/api/balance/topup',{amount:200,payMethod:'SBP'});
  assert.equal(topup.balance,10200);
  assert.equal((await a(lab)).paid,order.amount);
  await a(lab,setting());
  const code=await a(create,{gameId:'roblox',packageId:'r50',account:'qa@test.invalid',payMethod:'BALANCE'});
  assert.equal(code.order.hasCode,true);
  const reveal=create+'/'+code.order.id+'/reveal';
  await assert.rejects(a(reveal,{}),/400/);
  assert.match((await a(reveal,{confirm:true})).order.code,/^TEST-/);
  const cart={items:[{...sku,quantity:2}],payMethod:'BALANCE',reqKey:randomUUID()};
  const q=await a('/api/cart/quote',cart);
  const c=await a('/api/cart/checkout',{...cart,quote:q.quote,expectedTotal:q.total});
  assert.equal(c.orders.length,2);
  assert.equal((await a(lab)).balance,10200-code.order.amount-q.total);
  assert.equal((await a(lab)).paid,order.amount+code.order.amount+q.total);
  await a(lab,{action:'friend',amount:500});
  assert.equal((await a('/api/ref')).stats.buyers,1);
});

test('Пополнение через вход в аккаунт: введённое не хранится, отказ поставщика просит данные ещё раз',async t=>{
  const a=(await fixture(t))(43);
  await a(me);
  const buy={gameId:'genshin',packageId:'login60',account:'712345678',payMethod:'BALANCE'},give={action:'start',login:'any@mail.test',password:'lab-secret-1'};
  await a(lab,setting('error'));
  const {order}=await a('/api/orders',buy),act='/api/orders/'+order.id+'/act';
  assert.deepEqual([order.act.kind,order.act.state,order.act.service],['login','wait','HoYoverse']);
  assert.match(order.act.warn,/^Это тест/);
  const refused=(await a(act,give)).order.act;
  assert.equal(refused.state,'wait');
  assert.match(refused.error,/Проверьте почту и пароль/);
  await a(lab,setting('manual'));
  assert.equal((await a(act,give)).order.act.state,'queued');
  await assert.rejects(a(act,give),/400/);
  await a(lab,{action:'order',step:'done',id:order.id});
  const done=(await a('/api/orders')).orders.find(o=>o.id===order.id);
  assert.deepEqual([done.status,done.act.state],['done','done']);
  assert.doesNotMatch(JSON.stringify([await a('/api/orders'),await a(lab)]),/lab-secret|any@mail/);
});

test('Календарь, выбор уровня, выдача бонуса после проверки и отдельный сброс акции',async t=>{
  const a=(await fixture(t))(52);
  await a(me);
  await a(lab,{action:'date',date:'2026-12-31'});
  await a(lab,{action:'profile',key:'member'});
  const winter='/api/winter';
  const act=body=>a(winter,{token:randomUUID(),...body});
  const {day,pts}=await a(winter);
  await act({action:'day',day});
  assert.equal((await a(lab)).points,pts+30);
  await a(lab,{action:'event',keys:12,points:800,level:'d6'});
  await a(lab,{action:'profile',key:'history'});
  assert.equal((await a(lab)).level,'');
  await a(lab,{action:'profile',key:'member'});
  const {fair,pool,revision}=await a(winter);
  const {state}=await act({action:'open',hash:fair.hash,nonce:fair.n+1,odds:pool.odds,revision});
  assert.equal(state.pending.tier,'d6');
  assert.equal((await a(lab)).level,'');
  await act({action:'choose',gift:state.pending.id,item:'b1000'});
  const [review]=(await a(lab)).review;
  const [bonus]=(await a('/api/orders')).winterClaims;
  assert.equal(bonus.state,'review');
  assert.equal(bonus.delivery,'bonus');
  assert.equal(bonus.giftId,state.pending.id);
  await a(lab,{action:'approve',id:review.id});
  assert.equal((await a(winter)).wallet.amount,1000);
  const history=await a('/api/orders');
  assert.deepEqual(history.winterClaims,[{...bonus,state:'issued'}]);
  assert(!history.orders.some(o=>o.winterPrize===review.id));
  await a(lab,{action:'forgetEvent',confirm:true});
  assert.deepEqual((await a('/api/orders')).winterClaims,[]);
  const after=await a(lab);
  assert.equal(after.paid,0);
  assert.equal(after.orders.length,2);
  assert.equal(after.joined,false);
  assert.equal(after.points,0);
});

test('Призы в профиле. Код Roblox, ключ Minecraft и активация Crew из подарков и обмена',async t=>{
  const a=(await fixture(t))(53), winter='/api/winter';
  await a(me);
  await a(lab,{action:'profile',key:'member'});
  await a(lab,setting());
  const act=body=>a(winter,{token:randomUUID(),...body});
  const claim=async(item,level,price=0)=>{
    await a(lab,{action:'event',keys:10,points:3000,level});
    let request={action:'shop',item};
    if (level) {
      const {fair,pool,revision}=await a(winter);
      const {state}=await act({action:'open',hash:fair.hash,nonce:fair.n+1,odds:pool.odds,revision});
      request={action:'choose',gift:state.pending.id,item};
    }
    const {result,state}=await act(request);
    assert.equal(state.pending,null);
    assert.equal(state.pts,3000-price);
    assert.equal(state.keys,level?5:10);
    assert.equal(state.won[0].item,item);
    if (level) await assert.rejects(act(request),/409/);
    if (item!=='r50') {
      assert.equal(result.review,true);
      assert.equal(state.won[0].orders.length,0);
      const history=await a('/api/orders');
      assert(!history.orders.some(o=>o.winterPrize===result.award));
      assert.equal(history.winterClaims.length,1);
      const [card]=history.winterClaims;
      assert.equal(card.id,result.award);
      assert.equal(card.state,'review');
      assert.equal(card.giftId,request.gift || null);
      assert.equal(card.points,price);
      assert.equal(card.delivery,item==='crew'?'activation':'code');
      assert(card.title.includes(state.items[item].t));
      const review=(await a(lab)).review.find(x=>x.id===result.award);
      assert.equal(review.title,state.items[item].t);
      await a(lab,{action:'approve',id:result.award});
    }
    const after=await a(winter);
    assert.equal(after.pending,null);
    assert.equal(after.won[0].orders.length,1);
    const history=await a('/api/orders');
    assert.deepEqual(history.winterClaims,[]);
    const orders=history.orders.filter(o=>o.winterPrize===result.award);
    assert.equal(orders.length,1);
    assert.equal(orders[0].amount,0);
    assert(!orders[0].account.includes('@'));
    return orders[0];
  };
  for (const [item,tier,points] of [['r50','d1'],['r50','',700],['mc','d6']]) {
    const order=await claim(item,tier,points);
    assert.equal(order.hasCode,true);
    assert(!order.act && !order.code);
    const url='/api/orders/'+order.id+'/reveal';
    const {order:revealed}=await a(url,{confirm:true});
    assert.match(revealed.code,/^TEST-/);
  }
  for (const [tier,points] of [['d4'],['',2700]]) {
    const order=await claim('crew',tier,points);
    assert.equal(order.act.kind,'fortnite');
    assert.equal(order.act.state,'confirm');
    assert.equal(order.hasCode,false);
    const url='/api/orders/'+order.id+'/act';
    const {order:done}=await a(url,{action:'confirm'});
    assert.equal(done.status,'done');
    assert.equal(done.act.state,'done');
    await assert.rejects(a(url,{action:'confirm'}),/400/);
  }
  assert.equal((await a(lab)).balance,10000);
});

test('Привязка тестового Telegram и повторный вход сохраняют покупки того же профиля',async t=>{
  const a=(await fixture(t))(53);
  await a(me);
  await a(lab,{action:'profile',key:'history'});
  const uid=(await a(me)).user.id;
  const open=async link=>(await a('/api/auth/telegram/bot',{link,phone:true})).start;
  const check=(start,agree)=>a('/api/auth/telegram/bot/check',{start,agree});
  const bot=body=>a(lab,{action:'bot',...body}), chat=async()=>(await a(lab)).bot;
  const mine=await open(true);
  await assert.rejects(bot({start:'in_'+'a'.repeat(23)}),/Откройте бота с сайта/);
  await bot({start:mine,as:''});
  const {id,rows}=(await chat()).log[1];
  assert.deepEqual(rows.flat().map(k=>k.text),['Да, это мой профиль','Это не я']);
  await assert.rejects(bot({press:rows[0][0].callback_data,id:id+1}),/уже нет/);
  await bot({press:rows[0][0].callback_data,id});
  assert.equal((await check(mine)).state,'ask');
  assert.equal((await check(mine,true)).state,'ok');
  assert.equal((await a(lab)).linked,true);
  await a(lab,{action:'help',message:'Срок выдачи?'});
  await a(lab,{action:'friend',amount:300});
  await a('/api/auth/logout',{});
  assert.equal((await a(me)).user,null);
  const {people,last}=await chat(), back=await open(false);
  assert(people.some(x=>x.id===last));
  await bot({start:back,as:last});
  const [,ask]=(await chat()).log;
  assert.match(ask.text,/Вход на vaigame\.com.*Нажмите «Да, войти»/s);
  await bot({press:ask.rows[0][0].callback_data,id:ask.id});
  assert.equal((await check(back)).state,'ok');
  assert.equal((await a(me)).user.id,uid);
  await assert.rejects(a('/api/auth/telegram/start'),/Провайдер недоступен/);
  assert.equal((await a(lab)).paid,716);
  assert.deepEqual((await a(lab)).help,[{msg:'Срок выдачи?'}]);
});

test('После сброса акции старые заказы не попадают в новую выдачу и не заменяют активацию',async t=>{
  const a=(await fixture(t))(54), winter='/api/winter';
  await a(me);
  await a(lab,{action:'profile',key:'member'});
  await a(lab,setting());
  const shop=item=>a(winter,{token:randomUUID(),action:'shop',item});
  await a(lab,{action:'event',keys:0,points:700,level:''});
  const first=(await shop('r50')).result.award;
  await a(lab,{action:'forgetEvent',confirm:true});
  await a(lab,{action:'join'});
  await a(lab,{action:'sample',amount:300});
  await a(lab,{action:'event',keys:0,points:2700,level:''});
  const {result,state}=await shop('crew');
  assert.equal(state.won[0].orders.length,0);
  assert.notEqual(result.award,first);
  await a(lab,{action:'approve',id:result.award});
  const [prize]=(await a(winter)).won;
  assert.equal(prize.orders.length,1);
  const purchases=(await a('/api/orders')).orders;
  assert(purchases.find(o=>o.winterPrize===first).hasCode);
  assert.equal(purchases.find(o=>o.id===prize.orders[0].id).act.kind,'fortnite');
});
