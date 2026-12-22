// Одно окно «Вход или регистрация»: настоящий сервер на пустой временной базе, без ключей и внешних сервисов.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT=path.join(import.meta.dirname,'..');
const probe=net.createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const port=probe.address().port;
await new Promise(done=>probe.close(done));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vaigame-auth-')), file=path.join(dir,'shop.db');
const server=spawn(process.execPath,['--disable-warning=ExperimentalWarning','server.js'],{cwd:ROOT,stdio:'ignore',env:{
  PATH:process.env.PATH,HOME:dir,HOST:'127.0.0.1',PORT:String(port),DB_PATH:file,PAYMENT_MODE:'test',INDEXNOW:'off',
  GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test'}});
const base=`http://127.0.0.1:${port}`;
for (let i=0;;i++) {
  if (await fetch(base+'/api/health').then(r=>r.ok,()=>false)) break;
  assert.ok(i<100 && server.exitCode===null,'сервер не запустился');
  await new Promise(done=>setTimeout(done,100));
}
const db=new DatabaseSync(file);
test.after(async()=>{ db.close();server.kill();await once(server,'exit');fs.rmSync(dir,{recursive:true,force:true}); });

// Лимит — 10 попыток в минуту с одного адреса, поэтому у каждого запроса свой IP, если тест не проверяет сам лимит.
let addr=0;
async function post(action,body,{ip=`192.0.2.${++addr}`,cookie=''}={}) {
  const r=await fetch(`${base}/api/auth/${action}`,{method:'POST',body:JSON.stringify(body),
    headers:{'Content-Type':'application/json','X-Vaigame':'1','X-Forwarded-For':ip,Cookie:cookie}});
  return {status:r.status,...await r.json(),sid:(r.headers.getSetCookie().find(c=>c.startsWith('sid=')) || '').split(';')[0]};
}
const row=email=>db.prepare('SELECT * FROM users WHERE email=?').get(email);
const total=()=>db.prepare('SELECT COUNT(*) n FROM users').get().n;
const PASS='надёжный-пароль', fresh={create:true,consent:true};

test('Новый покупатель: аккаунт с введённым паролем, вход сразу, сохранены согласие и рекламный переход',async()=>{
  const src=encodeURIComponent(JSON.stringify({utm_source:'yandex',yclid:'1234567890',land:'/roblox'}));
  const r=await post('enter?pay=1',{email:'  New@Example.RU ',password:PASS,...fresh},{cookie:'vg_src='+src});
  assert.equal(r.status,200);
  assert.equal(r.user.isNew,true);
  assert.equal(r.user.email,'new@example.ru');
  assert.match(r.user.name,/^Игрок \d{4}$/);
  const u=row('new@example.ru');
  assert.ok(u.consent_at);
  assert.equal(JSON.parse(u.src).yclid,'1234567890');
  assert.ok(!u.pass_hash.includes(PASS));
  const me=await fetch(base+'/api/me',{headers:{Cookie:r.sid}}).then(x=>x.json());
  assert.equal(me.user.id,u.id);
});

test('Знакомая почта: верный пароль — вход, неверный — ошибка без второго аккаунта и смены пароля',async()=>{
  const {id,pass_hash}=row('new@example.ru'), n=total();
  const good=await post('enter',{email:'NEW@example.ru',password:PASS,...fresh});
  assert.equal(good.status,200);
  assert.equal(good.user.id,id);
  assert.equal(good.user.isNew,undefined);
  const bad=await post('enter',{email:'new@example.ru',password:'другой-пароль',...fresh});
  assert.equal(bad.status,401);
  assert.equal(bad.code,'PASSWORD');
  assert.match(bad.error,/^Неверный пароль\. Аккаунт с этой почтой уже есть\. .*поддержку/);
  assert.equal(bad.sid,'');
  assert.equal(total(),n);
  assert.equal(row('new@example.ru').pass_hash,pass_hash);
});

test('Ошибки в форме называют поле и ничего не создают',async()=>{
  const n=total();
  for (const [body,status,code] of [
    [{email:'kirill_pro',password:PASS,...fresh},400,'EMAIL'],
    [{email:'+79990000000',password:PASS,...fresh},400,'EMAIL'],
    [{},400,'EMAIL'],
    [{email:'one@example.ru',password:'',...fresh},400,'PASSWORD'],
    [{email:'one@example.ru',password:'1234567',...fresh},400,'PASSWORD'],
    [{email:'one@example.ru',password:PASS,consent:true},404,'NO_ACCOUNT'],
  ]) {
    const r=await post('enter',body);
    assert.deepEqual([r.status,r.code,r.sid],[status,code,''],JSON.stringify(body));
    assert.ok(r.error);
  }
  const r=await post('enter',{email:'one@example.ru',password:PASS,create:true});
  assert.equal(r.status,400);
  assert.match(r.error,/согласие/);
  assert.equal(total(),n);
});

test('Аккаунт из соцсети и заблокированный: понятный ответ, входа нет',async()=>{
  const add=db.prepare("INSERT INTO users(email,name,consent_at) VALUES (?,?,datetime('now'))");
  const id=Number(add.run('google@example.ru','G').lastInsertRowid);
  db.prepare("INSERT INTO identities(provider,subject,user_id) VALUES ('google','g1',?)").run(id);
  add.run('empty@example.ru','E');
  const social=await post('enter',{email:'google@example.ru',password:PASS,...fresh});
  assert.equal(social.status,409);
  assert.match(social.error,/через Google/);
  assert.equal(row('google@example.ru').pass_hash,null);
  const empty=await post('enter',{email:'empty@example.ru',password:PASS,...fresh});
  assert.equal(empty.status,409);
  assert.match(empty.error,/поддержку/);
  await post('enter',{email:'banned@example.ru',password:PASS,...fresh});
  db.prepare("UPDATE users SET is_banned=1 WHERE email='banned@example.ru'").run();
  const banned=await post('enter',{email:'banned@example.ru',password:PASS,...fresh});
  assert.deepEqual([banned.status,banned.sid],[403,'']);
});

test('Забытый пароль: владельцу Gmail подсказываем вход через Google',async()=>{
  await post('enter',{email:'shopper@gmail.com',password:PASS,...fresh});
  assert.match((await post('enter',{email:'shopper@gmail.com',password:'не-тот-пароль'})).error,/«Google»/);
});

test('Подбор пароля: восемь ошибок закрывают вход и в новом, и в прежнем окне. Пустой пароль не считается',async()=>{
  const email='target@example.ru';
  await post('enter',{email,password:PASS,...fresh});
  for (let i=0;i<9;i++) assert.equal((await post('enter',{email,password:''})).status,400);
  for (let i=0;i<8;i++) assert.equal((await post(i%2 ? 'login' : 'enter',{email,password:'мимо-мимо'})).status,401);
  assert.equal((await post('enter',{email,password:PASS})).status,429);
  assert.equal((await post('login',{email,password:PASS})).status,429);
});

test('Не больше десяти попыток в минуту с одного адреса',async()=>{
  const ip='198.51.100.7';
  for (let i=0;i<10;i++) assert.equal((await post('enter',{email:'нет'},{ip})).status,400);
  assert.equal((await post('enter',{email:'limit@example.ru',password:PASS,...fresh},{ip})).status,429);
  assert.equal(row('limit@example.ru'),undefined);
});

test('Страницы, открытые до обновления, входят и регистрируют прежними запросами',async()=>{
  const reg={name:'Старое окно',email:'old@example.ru',password:PASS,consent:true};
  const r=await post('register',reg);
  assert.deepEqual([r.status,r.user.name],[200,'Старое окно']);
  assert.ok(r.sid);
  assert.equal((await post('register',reg)).status,409);
  assert.equal((await post('login',{email:'old@example.ru',password:PASS})).user.id,r.user.id);
  const bad=await post('login',{email:'nobody@example.ru',password:PASS});
  assert.deepEqual([bad.status,bad.error],[401,'Неверный email или пароль.']);
});
