// «Забыли пароль?»: настоящий сервер на пустой временной базе, вместо Resend — заглушка, которая складывает письма.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT=path.join(import.meta.dirname,'..');
const mails=[];
let answer=null; // чем ответит Resend: null — принял письмо
const resend=http.createServer(async(req,res)=>{
  let raw='';
  for await (const c of req) raw+=c;
  mails.push({...JSON.parse(raw),path:req.url,auth:req.headers.authorization,idem:req.headers['idempotency-key'],ok:!answer});
  res.writeHead(answer?.status || 200,{'Content-Type':'application/json'});
  res.end(JSON.stringify(answer?.body || {id:'mail-'+mails.length}));
}).listen(0,'127.0.0.1');
await once(resend,'listening');

async function start(env) {
  const probe=net.createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(done=>probe.close(done));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vaigame-reset-')), file=path.join(dir,'shop.db');
  const proc=spawn(process.execPath,['--disable-warning=ExperimentalWarning','server.js'],{cwd:ROOT,stdio:'ignore',env:{
    PATH:process.env.PATH,HOME:dir,HOST:'127.0.0.1',PORT:String(port),DB_PATH:file,PAYMENT_MODE:'test',INDEXNOW:'off',
    GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',...env}});
  const base=`http://127.0.0.1:${port}`;
  for (let i=0;;i++) {
    if (await fetch(base+'/api/health').then(r=>r.ok,()=>false)) break;
    assert.ok(i<100 && proc.exitCode===null,'сервер не запустился');
    await new Promise(done=>setTimeout(done,100));
  }
  const db=new DatabaseSync(file);
  return {base,db,stop:async()=>{ db.close();proc.kill();await once(proc,'exit');fs.rmSync(dir,{recursive:true,force:true}); }};
}
const shop=await start({RESEND_API_KEY:'re_test',RESEND_API_URL:`http://127.0.0.1:${resend.address().port}`});
const {db}=shop;
test.after(async()=>{ await shop.stop();resend.close(); });

// У каждого запроса свой IP, если тест не проверяет лимиты по адресу.
let addr=0;
const nextIp=()=>`10.0.${addr>>8}.${addr++ & 255}`;
async function post(action,body,{ip=nextIp(),cookie='',base=shop.base}={}) {
  const r=await fetch(`${base}/api/auth/${action}`,{method:'POST',body:JSON.stringify(body),
    headers:{'Content-Type':'application/json','X-Vaigame':'1','X-Forwarded-For':ip,Cookie:cookie}});
  return {status:r.status,...await r.json(),sid:(r.headers.getSetCookie().find(c=>c.startsWith('sid=')) || '').split(';')[0]};
}
const row=email=>db.prepare('SELECT * FROM users WHERE email=?').get(email);
const me=sid=>fetch(shop.base+'/api/me',{headers:{Cookie:sid}}).then(r=>r.json()).then(r=>r.user);
const events=id=>db.prepare('SELECT event FROM security_log WHERE user_id=? ORDER BY id').all(id).map(r=>r.event);
const later=(email,ms)=>db.prepare('UPDATE password_codes SET at=at-? WHERE user_id=?').run(ms,row(email).id);
const OLD='прежний-пароль', NEW='новый-пароль', MIN=60e3;
const signUp=async email=>(await post('enter',{email,password:OLD,create:true,consent:true})).sid;
const codeOf=mail=>mail.subject.match(/\d{6}/)[0];
async function getCode(email) {
  const n=mails.length, r=await post('forgot',{email});
  assert.deepEqual([r.status,r.sent,mails.length],[200,true,n+1]);
  return codeOf(mails.at(-1));
}

test('Код приходит на почту аккаунта, с ним сохраняется новый пароль и сразу открыт вход',async()=>{
  const sid=await signUp('buyer@example.ru'), {id}=row('buyer@example.ru');
  assert.equal((await me(sid)).id,id);
  const asked=await post('forgot?pay=1',{email:' Buyer@Example.ru '});
  assert.deepEqual([asked.status,asked.sent,asked.wait,asked.sid],[200,true,60,'']);
  const mail=mails.at(-1), code=codeOf(mail);
  assert.deepEqual([mail.path,mail.auth,mail.to,mail.from],['/emails','Bearer re_test',['buyer@example.ru'],'Vaigame <support@vaigame.com>']);
  assert.ok(mail.text.includes(code) && mail.html.includes(code) && mail.idem);
  assert.ok(!JSON.stringify(asked).includes(code),'код не должен попасть в ответ сервера');
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM password_codes').all()).includes(code),'в базе только хеш');

  const r=await post('reset?pay=1',{email:'BUYER@example.ru',code:`${code.slice(0,3)} ${code.slice(3)}`,password:NEW});
  assert.deepEqual([r.status,r.user.id],[200,id]);
  assert.equal((await me(r.sid)).id,id);
  assert.equal(await me(sid),null,'прежние сеансы завершены');
  assert.equal(row('buyer@example.ru').email_verified,1);
  assert.equal((await post('enter',{email:'buyer@example.ru',password:OLD})).status,401);
  assert.equal((await post('enter',{email:'buyer@example.ru',password:NEW})).status,200);
  assert.ok(events(id).includes('pw_reset'));
  // Второй раз тот же код не работает.
  const again=await post('reset',{email:'buyer@example.ru',code,password:'третий-пароль'});
  assert.deepEqual([again.status,again.code,again.sid],[400,'CODE','']);
});

test('Чужая и ошибочная почта: понятный ответ, письмо не уходит',async()=>{
  const n=mails.length;
  await signUp('trick<victim@example.ru>');
  for (const [email,status] of [['nobody@example.ru',404],['ник',400],['',400],['trick<victim@example.ru>',400]]) {
    const r=await post('forgot',{email});
    assert.deepEqual([r.status,r.code],[status,'EMAIL'],email);
  }
  assert.equal(mails.length,n);
  const r=await post('reset',{email:'nobody@example.ru',code:'123456',password:NEW});
  assert.deepEqual([r.status,r.code,r.sid],[400,'CODE','']);
});

test('Неверный код: пять попыток, потом не подходит и верный. Опечатка в длине попытку не тратит',async()=>{
  const email='tries@example.ru';
  await signUp(email);
  const code=await getCode(email), bad=code==='000000' ? '111111' : '000000', {pass_hash}=row(email);
  assert.match((await post('reset',{email,code:'12345',password:NEW})).error,/6 цифр/);
  for (const left of [4,3,2,1]) assert.match((await post('reset',{email,code:bad,password:NEW})).error,new RegExp(`Осталось попыток: ${left}\\.`));
  assert.match((await post('reset',{email,code:bad,password:NEW})).error,/попытки закончились/);
  const late=await post('reset',{email,code,password:NEW});
  assert.deepEqual([late.status,late.sid],[400,'']);
  assert.match(late.error,/не действует/);
  assert.equal(row(email).pass_hash,pass_hash);
  // Новый код можно попросить сразу, минуту не ждём.
  assert.equal((await post('reset',{email,code:await getCode(email),password:NEW})).status,200);
});

test('Короткий пароль не сжигает код, старый код не действует',async()=>{
  const email='short@example.ru';
  await signUp(email);
  const code=await getCode(email);
  const short=await post('reset',{email,code,password:'1234567'});
  assert.deepEqual([short.status,short.code],[400,'PASSWORD']);
  later(email,14*MIN);
  assert.equal((await post('reset',{email,code,password:'1234567'})).code,'PASSWORD','через 14 минут код ещё живой');
  later(email,1.1*MIN);
  assert.match((await post('reset',{email,code,password:NEW})).error,/не действует/);
});

test('Повторная просьба: в течение минуты второе письмо не уходит, потом подходит код из любого письма',async()=>{
  const email='again@example.ru';
  await signUp(email);
  const [a,b]=await Promise.all([post('forgot',{email}),post('forgot',{email})]);
  assert.deepEqual([a.status,b.status,[a.sent,b.sent].filter(Boolean).length],[200,200,1]);
  const first=codeOf(mails.at(-1)), n=mails.length;
  const soon=await post('forgot',{email});
  assert.ok(soon.sent===false && soon.wait>50 && soon.wait<=60);
  assert.equal(mails.length,n);
  later(email,MIN);
  const second=await getCode(email);
  assert.equal((await post('reset',{email,code:first,password:NEW})).status,200);
  assert.equal((await post('reset',{email,code:second,password:OLD})).status,second===first ? 200 : 400,'после смены пароля остальные коды не действуют');
});

test('Лимиты писем: аккаунт, адрес, весь сайт за сутки',async()=>{
  const email='limit@example.ru';
  await signUp(email);
  for (let i=0;i<4;i++) { await getCode(email); later(email,MIN); }
  // Письма кончились, но код из последнего ещё действует: окно с вводом кода открыть можно.
  const n=mails.length, kept=await post('forgot',{email});
  assert.deepEqual([kept.status,kept.sent,kept.wait,mails.length],[200,false,60,n]);
  assert.match(kept.note,/несколько писем/);
  later(email,16*MIN);
  const none=await post('forgot',{email});
  assert.deepEqual([none.status,none.code],[429,'LIMIT']);
  later(email,44*MIN);
  for (let i=0;i<4;i++) { await getCode(email); later(email,MIN); }
  later(email,60*MIN);
  assert.equal((await post('forgot',{email})).status,429,'не больше восьми в сутки');

  const ip='198.51.100.9', add=db.prepare("INSERT INTO password_codes(user_id,salt,hash,ip,at) VALUES (?,'s','h',?,?)");
  await signUp('ip@example.ru');
  for (let i=0;i<10;i++) add.run(row('buyer@example.ru').id,ip,Date.now()-10*MIN);
  assert.equal((await post('forgot',{email:'ip@example.ru'},{ip})).status,429);
  await getCode('ip@example.ru');

  await signUp('site@example.ru');
  for (let i=0;i<90;i++) add.run(row('buyer@example.ru').id,'x',Date.now()-120*MIN);
  const full=await post('forgot',{email:'site@example.ru'});
  assert.deepEqual([full.status,full.code],[503,'MAIL']);
  db.prepare("DELETE FROM password_codes WHERE hash='h'").run();
  await getCode('site@example.ru');
});

test('Не больше шести просьб в минуту с одного адреса',async()=>{
  const ip='198.51.100.20';
  for (let i=0;i<6;i++) assert.equal((await post('forgot',{email:'нет'},{ip})).status,400);
  assert.equal((await post('forgot',{email:'нет'},{ip})).status,429);
});

test('Письмо не ушло: ошибка без подробностей, просить снова можно сразу',async()=>{
  const email='down@example.ru';
  await signUp(email);
  let n=mails.length;
  answer={status:403,body:{name:'validation_error',message:'secret details down@example.ru'}};
  const refused=await post('forgot',{email});
  assert.deepEqual([refused.status,refused.code,mails.length],[502,'MAIL',n+1]);
  assert.ok(!/secret|Resend/.test(refused.error));
  assert.equal((await post('reset',{email,code:codeOf(mails.at(-1)),password:NEW})).status,400,'отказ: такого письма не будет');
  // Сбой самого Resend: одна повторная попытка тем же письмом. Если оно всё же дойдёт, код сработает.
  n=mails.length; answer={status:500,body:{name:'application_error'}};
  assert.equal((await post('forgot',{email})).status,502);
  assert.equal(mails.length,n+2);
  assert.deepEqual([mails.at(-1).idem,mails.at(-1).subject],[mails.at(-2).idem,mails.at(-2).subject]);
  const maybe=codeOf(mails.at(-1));
  answer=null;
  await getCode(email);
  assert.equal((await post('reset',{email,code:maybe,password:NEW})).status,200);
});

test('Аккаунт из соцсети задаёт первый пароль, заблокированный — нет',async()=>{
  const id=Number(db.prepare("INSERT INTO users(email,name,consent_at,email_verified) VALUES ('google@example.ru','G',datetime('now'),1)").run().lastInsertRowid);
  db.prepare("INSERT INTO identities(provider,subject,user_id) VALUES ('google','g1',?)").run(id);
  const hint=await post('enter',{email:'google@example.ru',password:NEW});
  assert.deepEqual([hint.status,hint.code],[409,'NO_PASSWORD']);
  assert.match(hint.error,/через Google.*коду из письма/);
  assert.equal((await post('reset',{email:'google@example.ru',code:await getCode('google@example.ru'),password:NEW})).user.id,id);
  assert.equal((await post('enter',{email:'google@example.ru',password:NEW})).status,200);

  const email='banned@example.ru';
  await signUp(email);
  const code=await getCode(email);
  db.prepare("UPDATE users SET is_banned=1, ban_reason='обман' WHERE email=?").run(email);
  const blocked=await post('reset',{email,code,password:NEW});
  assert.deepEqual([blocked.status,blocked.sid],[403,'']);
  later(email,2*MIN);
  const n=mails.length;
  assert.match((await post('forgot',{email})).error,/заблокирован: обман/);
  assert.equal(mails.length,n);
});

test('Почту раньше не подтверждали: показываем, какие входы привязаны к аккаунту',async()=>{
  const email='linked@example.ru';
  await signUp(email);
  db.prepare("INSERT INTO identities(provider,subject,user_id) VALUES ('telegram','t1',?),('steam','s1',?)").run(row(email).id,row(email).id);
  assert.deepEqual((await post('reset',{email,code:await getCode(email),password:NEW})).logins.sort(),['Steam','Telegram']);
  later(email,MIN);
  assert.deepEqual((await post('reset',{email,code:await getCode(email),password:NEW})).logins,[],'почта уже подтверждена');
});

test('Восемь неверных паролей закрыли вход: код из письма открывает его',async()=>{
  const email='locked@example.ru';
  await signUp(email);
  for (let i=0;i<8;i++) assert.match((await post('enter',{email,password:'мимо-мимо'})).error,/Пришлём код\.$/);
  assert.equal((await post('enter',{email,password:OLD})).status,429);
  assert.equal((await post('reset',{email,code:await getCode(email),password:NEW})).status,200);
  assert.equal((await post('enter',{email,password:NEW})).status,200);
});

test('Админ: новый пароль не открывает админку и отзывает доверенные браузеры',async()=>{
  const email='admin@example.ru', sid=await signUp(email), {id}=row(email);
  db.prepare("UPDATE users SET is_admin=1, totp_secret='JBSWY3DPEHPK3PXP', totp_on_at=datetime('now') WHERE id=?").run(id);
  const hash=db.prepare('SELECT token_hash FROM sessions WHERE user_id=?').get(id).token_hash;
  db.prepare("INSERT INTO admin_devices(session_hash,proof_hash,expires) VALUES (?,'x',?)").run(hash,Date.now()+1e9);
  const r=await post('reset',{email,code:await getCode(email),password:NEW});
  assert.equal(r.user.isAdmin,true);
  const list=await fetch(shop.base+'/api/admin/users',{headers:{Cookie:r.sid}});
  assert.deepEqual([list.status,(await list.json()).code],[403,'ADMIN_2FA']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM admin_devices').get().n,0);
  assert.equal(await me(sid),null);
  assert.ok(events(id).includes('admin.pw_reset'));
  assert.ok(db.prepare("SELECT 1 FROM admin_log WHERE action='security.admin.pw_reset'").get());
});

test('Подсказки: владельцу Gmail предлагаем и код, и Google. Сайт знает, что почта работает',async()=>{
  await signUp('shopper@gmail.com');
  assert.match((await post('enter',{email:'shopper@gmail.com',password:'не-тот-пароль'})).error,/Пришлём код\. Или войдите через Google/);
  assert.equal((await fetch(shop.base+'/api/auth/providers').then(r=>r.json())).mail,true);
});

test('Запрос с чужого сайта (без заголовка магазина) отклоняется',async()=>{
  for (const action of ['forgot','reset']) {
    const r=await fetch(`${shop.base}/api/auth/${action}`,{method:'POST',body:JSON.stringify({email:'buyer@example.ru'}),headers:{'Content-Type':'application/json'}});
    assert.equal(r.status,403);
  }
});

test('Без ключа Resend восстановления нет, подсказки прежние',async()=>{
  const off=await start({});
  try {
    assert.equal((await fetch(off.base+'/api/auth/providers').then(r=>r.json())).mail,false);
    await post('enter',{email:'a@example.ru',password:OLD,create:true,consent:true},off);
    assert.equal((await post('forgot',{email:'a@example.ru'},off)).status,404);
    assert.equal((await post('reset',{email:'a@example.ru',code:'123456',password:NEW},off)).status,400);
    assert.match((await post('enter',{email:'a@example.ru',password:'не-тот-пароль'},off)).error,/Напишите в поддержку\.$/);
  } finally { await off.stop(); }
});
