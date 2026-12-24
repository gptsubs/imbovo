// Вход, регистрация и привязка через бота: настоящий сервер на пустой временной базе, сообщения приходят как от Telegram.
// Вместо сети Telegram — заглушка, которая складывает ответы бота. Часы сервера стоят внутри новогоднего ивента.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createPasswordReset } from '../password-reset.mjs';
import { RULES } from '../winter-rules.mjs';

const ROOT=path.join(import.meta.dirname,'..'), TOKEN='1:test', BLOCKED=403, DOWN=500;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vaigame-tg-login-')), file=path.join(dir,'shop.db');
const log=path.join(dir,'sent.txt'), mock=path.join(dir,'telegram.mjs');
fs.writeFileSync(log,'');
fs.writeFileSync(mock,`import fs from 'node:fs';
  const real=globalThis.fetch, now=Date.now, shift=Date.parse('2026-12-20T12:00:00+03:00')-now();
  Date.now=()=>now()+shift;
  globalThis.fetch=async(url,o)=>{
    if (!String(url).startsWith('https://api.telegram.org/')) return real(url,o);
    const body=JSON.parse(o.body), status=[${BLOCKED},${DOWN}].find(n=>String(n)===body.chat_id) || 200;
    fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({method:String(url).split('/').at(-1),...body})+'\\n');
    return Response.json({ok:status===200,description:'ответ заглушки',result:{message_id:1}},{status});
  };`);
const probe=net.createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const base=`http://127.0.0.1:${probe.address().port}`;
await new Promise(done=>probe.close(done));
const server=spawn(process.execPath,['--disable-warning=ExperimentalWarning','--import',pathToFileURL(mock).href,'server.js'],{cwd:ROOT,stdio:'ignore',env:{
  PATH:process.env.PATH,HOME:dir,HOST:'127.0.0.1',PORT:new URL(base).port,DB_PATH:file,PAYMENT_MODE:'test',INDEXNOW:'off',PUBLIC_URL:'https://vaigame.com',
  NY_EVENT_START:'2026-12-17T00:00:00+03:00',TELEGRAM_BOT_TOKEN:TOKEN,TELEGRAM_BOT_USERNAME:'vaigame_bot'}});
for (let i=0;!(await fetch(base+'/api/health').then(r=>r.ok,()=>false));i++) {
  assert.ok(i<100 && server.exitCode===null,'сервер не запустился');
  await new Promise(done=>setTimeout(done,100));
}
const db=new DatabaseSync(file);
test.after(async()=>{ db.close();server.kill();await once(server,'exit');fs.rmSync(dir,{recursive:true,force:true}); });

const CHROME='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
let net4=0;
// Браузер со своими cookie и своим адресом. phone:false — компьютер: на экране QR-код, поэтому сайт переспрашивает.
function browser() {
  const jar=new Map(), ip='10.0.0.'+(++net4);
  const ask=async(url,body)=>{
    const r=await fetch(base+'/api/'+url,{method:body?'POST':'GET',body:body && JSON.stringify(body),headers:{'Content-Type':'application/json','X-Vaigame':'1',
      'X-Forwarded-For':ip,'User-Agent':CHROME,Cookie:[...jar].map(c=>c.join('=')).join('; ')}});
    ask.set=r.headers.getSetCookie();
    for (const c of ask.set) { const [k,v]=c.split(';')[0].split('=');v ? jar.set(k,v) : jar.delete(k); }
    return {status:r.status,...await r.json()};
  };
  return Object.assign(ask,{jar,
    link:async(link=false,phone=true)=>(await ask('auth/telegram/bot',{link,phone})).start,
    check:(start,agree)=>ask('auth/telegram/bot/check',{start,agree}),
    user:async()=>(await ask('me')).user});
}
async function buyer(name) {
  const b=browser();
  await b('auth/enter',{email:name+'@example.test',password:'надёжный-пароль',create:true,consent:true});
  return b;
}
const sent=()=>fs.readFileSync(log,'utf8').split('\n').filter(Boolean).map(s=>JSON.parse(s));
const secret=createHmac('sha256',TOKEN).update('vaigame-tg-webhook').digest('hex').slice(0,48);
// Сообщение боту либо нажатие кнопки под его ответом. Возвращаем код для Telegram и ответы бота.
async function say(more,from=555,{chat={id:from,type:'private'},key=secret,name='Гость'}={}) {
  const before=sent().length, who={id:from,first_name:name,username:'nick'+from}, message={message_id:before+1,date:1,chat};
  const r=await fetch(base+'/api/telegram/webhook',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':key},
    body:JSON.stringify({update_id:before,...(more.press ? {callback_query:{id:'q'+before,from:who,message,data:more.press}} : {message:{...message,from:who,...more}})})});
  return {status:r.status,replies:sent().slice(before).filter(m=>m.method!=='answerCallbackQuery')};
}
const start=(s,from,opt)=>say({text:'/start '+s},from,opt);
const last=r=>r.replies.at(-1);
// Нажать кнопку под ответом бота. Под вопросом их две: «Да» и «Это не я», под подтверждением одна: «Это был не я».
const press=(r,from,n=0)=>say({press:last(r).reply_markup.inline_keyboard[n][0].callback_data},from);
const confirm=async(s,from)=>press(await start(s,from),from);
const count=(table,where='1')=>db.prepare(`SELECT count(*) n FROM ${table} WHERE ${where}`).get().n;
const ownerOf=tg=>db.prepare("SELECT user_id FROM identities WHERE provider='telegram' AND subject=?").get(String(tg))?.user_id;
// Весь путь: ссылка с сайта, «Старт», «Да» в боте, ответ сайту. При привязке и на компьютере человек говорит «Да» ещё и на сайте.
async function enter(tg,b=browser(),link=false,phone=true) {
  const s=await b.link(link,phone), done=await confirm(s,tg), ticket=[...b.jar], r=await b.check(s,link || !phone || undefined);
  // Тот же браузер спрашивает ещё раз, будто не получил ответ.
  return {b,s,done,r,repeat:agree=>{ b.jar.clear();for (const [k,v] of ticket) b.jar.set(k,v);return b.check(s,agree); }};
}
const order=uid=>db.prepare(`INSERT INTO orders(id,user_id,game_id,title,account,amount)
  VALUES(?,?,'pubg','60 UC','1',99)`).run('VG-T'+uid,uid);

test('«Старт» и «Создать профиль» в боте: человек вошёл, ивент открыт',async()=>{
  const b=browser(), users=count('users'), link=await b('auth/telegram/bot',{link:false,phone:true}), s=link.start;
  assert.match(link.url,/^https:\/\/t\.me\/vaigame_bot\?start=in_[\w-]{24}$/);
  assert.equal(link.app,'tg://resolve?domain=vaigame_bot&start='+s);
  assert.match(b.set.find(c=>c.startsWith('vg_tg=')),/^vg_tg=[\w-]{32}; Path=\/api\/auth\/telegram; HttpOnly; (Secure; )?SameSite=Strict; Max-Age=3600/);
  assert.deepEqual(await b.check(s),{status:200,state:'wait',open:false});

  const asked=await start(s);
  assert.equal(asked.replies.length,1);
  assert.match(last(asked).text,/Регистрация на vaigame\.com\n\nУстройство: Chrome.*Windows.*Нажмите «Создать профиль».*ссылку вам прислали, нажмите «Это не я».*входили по почте\?/s);
  assert.deepEqual(last(asked).reply_markup.inline_keyboard.map(([x])=>x.text),['Создать профиль','Это не я']);
  assert.deepEqual(await b.check(s),{status:200,state:'wait',open:true});
  assert.match(last(await press(asked,556)).text,/Ссылка устарела/);
  assert.deepEqual([(await b.check(s)).state,count('users'),await b.user()],['wait',users,null]);

  const done=last(await press(asked));
  assert.equal(done.method,'editMessageText');
  assert.match(done.text,/^✅ Готово, вход подтверждён\.\n\nНовогодний ивент уже открыт\.\n\nВернитесь в браузер/);
  assert.equal(done.reply_markup.inline_keyboard[0][0].text,'Это был не я');
  const r=await b.check(s);
  assert.deepEqual([r.state,r.user.name,r.user.isNew,count('users')],['ok','Гость',true,users+1]);
  assert.equal(r.user.session,undefined); // номер сеанса наружу не выходит
  assert.equal((await b.user()).id,ownerOf(555));

  const ny=await b('winter');
  assert.deepEqual([ny.ready,ny.tg,ny.linked,count('ny_members')],[true,false,true,0]);
  assert.match((await b('winter',{action:'day',day:ny.day,token:'day-token-0001'})).error,/примите правила/);
  assert.equal((await b('winter',{action:'join',accept:RULES,token:'join-token-0001'})).status,200);
  assert.equal((await b('winter',{action:'day',day:ny.day,token:'day-token-0002'})).status,200);

  assert.equal(count('support_threads'),0);
});

test('Второй вход открывает тот же профиль, бот показывает его имя и часть почты',async()=>{
  const ann=await buyer('annabelle'), id=(await ann.user()).id;
  // Имя придумывает покупатель: в чате оно в одну строку и не становится ссылкой.
  db.prepare('UPDATE users SET name=? WHERE id=?').run('Приз тут:\n\nt.me/evil_bot '+'🎁'.repeat(40),id);
  assert.deepEqual((await enter(601,ann,true)).r,{status:200,state:'ok',event:true});
  assert.equal(ownerOf(601),id);
  const b=browser(), s=await b.link(), asked=await start(s,601), {text,entities:[mark]}=last(asked);
  assert.doesNotMatch(text,/входили по почте/);
  assert.match(text,/^🔐 Вход на vaigame\.com/);assert.equal(mark.type,'code');
  assert.match(text.slice(mark.offset,mark.offset+mark.length),/^Приз тут: t\.me\/evil_bot 🎁+ \(an•••@example\.test\)$/u);
  assert.doesNotMatch(text,/annabelle@/);
  await press(asked,601);
  assert.equal((await b.check(s)).user.id,id);
});

test('Чужой браузер, чужой Telegram и поддельные сообщения входа не дают',async()=>{
  const {b:owner}=await enter(611), uid=(await owner.user()).id;
  const b=browser(), other=browser(), s=await b.link(), other_s=await other.link();
  // Без секрета Telegram, из группы и от чужого имени команда ничего не меняет.
  assert.equal((await start(s,611,{key:'0'.repeat(48)})).status,403);
  for (const chat of [{id:-100,type:'supergroup'},{id:777,type:'private'}]) assert.deepEqual((await start(s,611,{chat})).replies,[]);
  assert.equal((await b.check(s)).open,false);
  // Пока вход не подтверждён, спрашиваем последнего, кто нажал «Старт». Первый уже ничего не подтвердит.
  const first=await start(s,613);await start(s,612);
  assert.match(last(await press(first,613)).text,/Ссылка устарела/);
  assert.equal((await b.check(s)).state,'wait');
  const mine=await start(s,611);
  assert.match(last(mine).text,/^🔐 Вход/);
  await press(mine,611);
  assert.match(last(await start(s,612)).text,/Ссылка устарела/);
  // Ссылку подсмотрели: ни другой браузер, ни браузер без cookie по ней не войдут.
  assert.deepEqual(await other.check(s),{status:200,state:'old'});
  assert.match((await browser().check(s)).text,/cookie/);
  assert.deepEqual([await other.user(),await b.user()],[null,null]);
  assert.equal((await b.check(s)).user.id,uid);
  assert.equal((await other.check(other_s)).state,'wait');
  // Ссылок и меток браузера в базе нет, только их отпечатки.
  const saved=JSON.stringify(db.prepare('SELECT * FROM tg_logins').all());
  assert(!saved.includes(other_s.slice(3)) && !saved.includes(other.jar.get('vg_tg')));
  for (const bad of [undefined,'','in_',{},'in_'+'a'.repeat(24)]) assert.equal((await b.check(bad)).status,200);
});

test('Ссылка живёт 15 минут, повтор ответа не оставляет лишних сеансов',async()=>{
  const b=browser(), s=await b.link();
  db.exec('UPDATE tg_logins SET expires=1');
  assert.match(last(await start(s,621)).text,/Ссылка устарела/);
  assert.equal((await b.check(s)).state,'old');
  // Подтвердили, но в браузер вернулись слишком поздно.
  const slow=browser(), l=await slow.link();
  await confirm(l,622);
  db.exec('UPDATE tg_logins SET expires=1');
  assert.deepEqual([(await slow.check(l)).state,await slow.user(),ownerOf(622)],['old',null,undefined]);
  // Ответ сайта не дошёл: браузер спросит ещё раз со старыми cookie.
  const c=await enter(621), uid=c.r.user.id;
  assert.equal((await c.repeat()).user.id,uid);
  assert.equal(count('sessions','user_id='+uid),1);
  // Хозяин завершил этот сеанс сам. По той же ссылке он не вернётся.
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(uid);
  assert.deepEqual([(await c.repeat()).state,await c.b.user()],['old',null]);
});

test('«Это не я» закрывает вход, «Это был не я» выгоняет постороннего и убирает добавленные им входы',async()=>{
  const {b:owner}=await enter(631), uid=(await owner.user()).id, victim=browser(), s=await victim.link();
  const no=await press(await start(s,631),631,1);
  assert.match(last(no).text,/^Отменено\./);assert.equal(last(no).reply_markup,undefined);
  assert.match((await victim.check(s)).text,/Вход отменили/);

  // Человек подтвердил вход по чужой ссылке. Посторонний вошёл, привязал свой Google и задал пароль.
  const {b:thief,done,repeat}=await enter(631);
  assert.equal((await thief.user()).id,uid);
  db.prepare("INSERT INTO identities(provider,subject,user_id,created_at) VALUES('google','evil',?,'2026-12-20 09:00:30'),('steam','mine',?,'2026-12-01 10:00:00')").run(uid,uid);
  db.prepare("UPDATE users SET email='evil@example.test',email_verified=1,pass_hash='x' WHERE id=?").run(uid);
  assert.equal((await repeat()).user.id,uid);
  assert.match(last(await press(done,632)).text,/Ссылка устарела/);
  assert.equal((await thief.user()).id,uid);
  assert.match(last(await press(done,631)).text,/Вход отменён\. Профиль закрыт на всех устройствах, способы входа, добавленные после этого, убраны/);
  assert.deepEqual([await thief.user(),await owner.user(),count('sessions','user_id='+uid)],[null,null,0]);
  assert.deepEqual(db.prepare('SELECT provider FROM identities WHERE user_id=? ORDER BY provider').all(uid).map(i=>i.provider),['steam','telegram']);
  assert.deepEqual({...db.prepare('SELECT email,email_verified,pass_hash FROM users WHERE id=?').get(uid)},{email:null,email_verified:0,pass_hash:null});
  assert.match(last(await press(done,631)).text,/Уже отменено/);
  assert.equal((await enter(631)).r.user.id,uid);
  db.exec('DELETE FROM tg_logins');
  assert.match(last(await press(done,631)).text,/Прошло больше суток.*мы поможем/);
  // У профиля почта и пароль были до входа: их отмена не трогает.
  const old=await buyer('gleb');
  assert.equal((await enter(662,old,true)).r.state,'ok');
  await press((await enter(662)).done,662);
  assert.equal(await old.user(),null);
  assert.equal((await old('auth/enter',{email:'gleb@example.test',password:'надёжный-пароль'})).status,200);
  // Передумал, пока сайт ещё не забрал вход: браузер постороннего остаётся ни с чем.
  const fast=browser(), f=await fast.link();
  await press(await confirm(f,631),631);
  assert.equal((await fast.check(f)).state,'no');assert.equal(await fast.user(),null);
});

test('Отвязанный от профиля Telegram кнопкой «Это был не я» назад не вернуть',async()=>{
  // К профилю однажды привязали чужой Telegram, с ним и вошли. Хозяин отвязал его и привязал свой.
  const eva=await buyer('eva'), uid=(await eva.user()).id;
  await enter(663,eva,true);
  const {b:thief,done,repeat}=await enter(663);
  assert.equal((await thief.user()).id,uid);
  assert.equal((await eva('me/identities/telegram/unlink',{})).status,200);
  assert.equal((await enter(664,eva,true)).r.state,'ok');
  const sessions=count('sessions','user_id='+uid);
  assert.match(last(await press(done,663)).text,/больше не привязан к профилю.*Напишите сюда/s);
  assert.deepEqual([ownerOf(663),ownerOf(664),(await eva.user()).id,count('sessions','user_id='+uid)],[undefined,uid,uid,sessions]);
  // Нового профиля и нового сеанса по той же ссылке не получить.
  assert.deepEqual([(await repeat()).state,ownerOf(663)],['old',undefined]);
});

test('Привязка: без «Да» на сайте чужой Telegram к профилю не попадёт',async()=>{
  assert.equal((await browser()('auth/telegram/bot',{link:true})).status,401);
  const bob=await buyer('bob'), id=(await bob.user()).id, s=await bob.link(true);
  // QR-код увидел посторонний и подтвердил привязку своим Telegram. Хозяин профиля узнаёт об этом на сайте.
  const asked=await start(s,649);
  assert.match(last(asked).text,/^🔗 Привязка Telegram.*bo•••@example\.test.*Нажмите «Да, это мой профиль»/s);
  assert.match(last(await press(asked,649)).text,/Остался один шаг\. Вернитесь в браузер и нажмите «Да, привязать»/);
  const ask={status:200,state:'ask',name:'Гость',nick:'nick649'};
  for (const agree of [undefined,null,1,'true']) assert.deepEqual(await bob.check(s,agree),ask);
  assert.equal((await browser().check(s,true)).status,401);
  assert.equal((await (await buyer('fox')).check(s,true)).state,'no');
  assert.equal(ownerOf(649),undefined);
  assert.match((await bob.check(s,false)).text,/Telegram не привязан\. Вашу ссылку или код открыл кто-то другой/);
  assert.equal((await bob.check(s,true)).state,'no');
  assert.match(last(await press(asked,649)).text,/Уже отменено/);
  assert.equal(ownerOf(649),undefined);

  // Свой Telegram. Если ответ сайта не дошёл, повтор ничего не меняет, даже когда ссылка уже устарела.
  const {s:own,done,r}=await enter(641,bob,true), linked={status:200,state:'ok',event:true};
  assert.deepEqual([r,ownerOf(641)],[linked,id]);
  assert.equal((await bob('winter')).ready,true);
  assert.equal((await bob('auth/telegram/bot',{link:true})).status,409);
  assert.match(last(await start(own,641)).text,/✅ Готово, Telegram привязан\.\n\nПрофиль: .*bo•••@example\.test/);

  const cat=await buyer('cat'), c=await cat.link(true), busy=await start(c,641);
  assert.match(last(busy).text,/уже привязан к другому профилю.*bo•••@example\.test/s);
  assert.match((await cat.check(c,true)).text,/уже привязан к другому профилю/);
  assert.deepEqual([ownerOf(641),(await cat('winter')).ready],[id,false]);

  assert.match(last(await press(done,641)).text,/Отменено\. Telegram не привязан к профилю/);
  assert.deepEqual([ownerOf(641),(await bob('winter')).ready],[undefined,false]);
  // Пока ждали ответа, в этом браузере вошёл другой человек: привязка к его профилю не относится.
  const again=await bob.link(true), wrong=await confirm(again,641);
  await bob('auth/logout',{});
  assert.equal((await bob.check(again,true)).status,401);
  await bob('auth/enter',{email:'cat@example.test',password:'надёжный-пароль'});
  assert.equal((await bob.check(again,true)).state,'old');
  assert.equal(ownerOf(641),undefined);
  // Передумал в боте раньше, чем нажал «Да» на сайте.
  await press(wrong,641);
  await bob('auth/enter',{email:'bob@example.test',password:'надёжный-пароль'});
  const late=await bob.link(true);
  await press(await confirm(late,641),641);
  assert.deepEqual([(await bob.check(late,true)).text,ownerOf(641)],['Привязку отменили в Telegram.',undefined]);
  // Подтвердил в боте, а на сайт вернулся слишком поздно.
  const slow=await bob.link(true);
  await confirm(slow,641);
  db.exec('UPDATE tg_logins SET expires=1');
  assert.deepEqual([(await bob.check(slow,true)).state,ownerOf(641)],['old',undefined]);
});

test('Ответ о привязке потерялся: повтор не спрашивает второй раз, «Нет» отвязывает',async()=>{
  const kim=await buyer('kim'), {b,s,r,repeat}=await enter(645,kim,true);
  assert.equal((await b.check(s)).state,'ok'); // страница обновилась раньше, чем обработала ответ
  db.exec('UPDATE tg_logins SET expires=1');
  assert.deepEqual([r.state,await repeat()],['ok',{status:200,state:'ok',event:true}]);
  assert.match((await repeat(false)).text,/Telegram не привязан/);
  assert.equal(ownerOf(645),undefined);
});

test('Вход с компьютера: посторонний увидел код, но без «Да» на сайте в его профиль не попасть',async()=>{
  const {b:stranger}=await enter(691), his=(await stranger.user()).id;
  const b=browser(), s=await b.link(false,null), users=count('users'), sessions=count('sessions');
  assert.match(last(await confirm(s,691)).text,/Остался один шаг\. Вернитесь в браузер и нажмите «Да, войти»/);
  for (const agree of [undefined,null,'да']) assert.deepEqual(await b.check(s,agree),{status:200,state:'ask',name:'Гость',nick:'nick691'});
  assert.match((await b.check(s,false)).text,/Вход отменён\. Вашу ссылку или код открыл кто-то другой/);
  assert.deepEqual([(await b.check(s,true)).state,await b.user(),count('users'),count('sessions')],['no',null,users,sessions]);
  // Свой Telegram. Ответ на «Да» потерялся: второй раз не спрашиваем и лишнего сеанса не оставляем.
  const own=await enter(692,b,false,false), uid=ownerOf(692);
  assert.deepEqual([own.r.state,own.r.user.id,(await own.repeat()).user.id,count('sessions','user_id='+uid)],['ok',uid,uid,1]);
  assert.notEqual(uid,his);
  assert.match(last(await start(own.s,692)).text,/✅ Готово, вход подтверждён/);
  // Ответил «Да», но связь пропала, и он передумал: вход закрыт.
  const c=await enter(692,browser(),false,false);
  assert.equal((await c.repeat(false)).state,'no');assert.equal(await c.b.user(),null);
});

test('Подтверждённый, но ещё не выполненный вход отменяют смена пароля, выход на других устройствах и отвязка',async()=>{
  const mails=[], shift=Date.parse('2026-12-20T12:00:00+03:00')-Date.now();
  const resets=createPasswordReset({db,now:()=>Date.now()+shift,httpError:(status,text)=>Object.assign(Error(text),{status}),mailer:{on:true,send:async m=>mails.push(m)}});
  const ira=await buyer('ira'), id=(await ira.user()).id, email='ira@example.test';
  await enter(695,ira,true);
  const other=browser(), his=await other.link(); // чужой вход не трогаем
  await confirm(his,696);
  const steps=[()=>ira('me/sessions/end-others',{}),
    async()=>{ await resets.request({id,email},'10.9.9.9');return ira('auth/reset',{email,code:mails[0].subject.match(/\d{6}/)[0],password:'другой-пароль'}); },
    ()=>ira('me/identities/telegram/unlink',{})];
  for (const step of steps) {
    const b=browser(), s=await b.link();
    await confirm(s,695);
    assert.equal((await step()).status,200);
    assert.deepEqual([(await b.check(s)).text,await b.user()],['Вход отменили на сайте.',null]);
  }
  assert.equal(ownerOf(695),undefined);
  assert.equal((await other.check(his)).state,'ok');
});

test('Случайно созданный пустой профиль отдаёт Telegram настоящему, непустой — нет',async()=>{
  // Человек с почтой вошёл через Telegram и получил второй профиль.
  const {b:extra}=await enter(671), spare=ownerOf(671), kate=await buyer('kate'), id=(await kate.user()).id;
  assert.equal((await enter(671,kate,true)).r.state,'ok');
  assert.deepEqual([ownerOf(671),await extra.user(),count('users','id='+spare)],[id,null,1]);
  // В другом профиле уже что-то есть: покупка, деньги, почта, второй способ входа, приглашения или переписка. Там он и останется.
  const used=[uid=>order(uid),uid=>db.prepare('UPDATE users SET balance=1 WHERE id=?').run(uid),
    uid=>db.prepare('UPDATE users SET email=? WHERE id=?').run(uid+'@example.test',uid),uid=>db.prepare('UPDATE users SET is_banned=1 WHERE id=?').run(uid),
    uid=>db.prepare("INSERT INTO identities(provider,subject,user_id) VALUES('steam',?,?)").run('s'+uid,uid),
    uid=>db.prepare('UPDATE users SET ref_by=? WHERE id=?').run(uid,id),uid=>db.prepare('UPDATE users SET ref_blogger=1 WHERE id=?').run(uid),
    uid=>db.prepare('UPDATE users SET ref_balance=1 WHERE id=?').run(uid),
    uid=>db.prepare("INSERT INTO ref_clicks(user_id,day,n) VALUES(?,'2026-12-20',1)").run(uid),
    uid=>db.prepare('INSERT INTO support_threads(chat_id) VALUES(?)').run('web:u:'+uid)];
  const leo=await buyer('leo');
  for (const [i,fill] of used.entries()) {
    const tg=700+i;
    await enter(tg);
    const uid=ownerOf(tg), s=await leo.link(true);
    fill(uid);
    assert.match(last(await start(s,tg)).text,/уже привязан к другому профилю/);
    assert.equal((await leo.check(s,true)).state,'no');
    assert.equal(ownerOf(tg),uid);
  }
  // Профиль перестал быть пустым уже после вопроса в боте.
  await enter(679);
  const uid=ownerOf(679), s=await leo.link(true);
  await confirm(s,679);
  order(uid);
  assert.match((await leo.check(s,true)).text,/уже привязан к другому профилю/);
  assert.deepEqual([ownerOf(679),count('sessions','user_id='+uid)],[uid,1]);
});

test('Кнопки под устаревшим вопросом ничего не меняют, обычные сообщения идут в поддержку',async()=>{
  const b=browser(), s=await b.link(), asked=await start(s,682), before=count('support_threads');
  db.exec('UPDATE tg_logins SET expires=1');
  for (const n of [0,1]) assert.match(last(await press(asked,682,n)).text,/Ссылка устарела/);
  assert.equal(count('support_threads'),before);
  await say({text:'Где мой заказ?'},682);
  assert.equal(count('support_threads'),before+1);
});

test('Участника ивента из бота не отвязать, заблокированный покупатель не войдёт',async()=>{
  const dan=await buyer('dan'), {done}=await enter(651,dan,true);
  await dan('winter',{action:'join',accept:RULES,token:'join-token-0001'});
  assert.match(last(await press(done,651)).text,/закреплён за вашим участием.*Напишите сюда/s);
  assert.equal(ownerOf(651),(await dan.user()).id);
  db.prepare("UPDATE users SET is_banned=1,ban_reason='обман' WHERE id=?").run(ownerOf(651));
  const {b,r}=await enter(651);
  assert.deepEqual([r.state,await b.user()],['no',null]);assert.match(r.text,/заблокирован: обман/);
});

test('Бот заблокирован или Telegram не отвечает: повтор команды ничего не портит',async()=>{
  for (const [chat,code] of [[BLOCKED,200],[DOWN,500]]) {
    const b=browser(), s=await b.link();
    // 500 просит Telegram повторить команду или нажатие.
    let asked;
    for (let i=0;i<2;i++) assert.equal((asked=await start(s,chat)).status,code);
    for (let i=0;i<2;i++) assert.equal((await press(asked,chat)).status,code);
    assert.equal((await b.check(s)).state,'ok');
    assert.equal(count('sessions','user_id='+ownerOf(chat)),1);
  }
});

test('Команда без ссылки подсказывает, как войти. Обращения и частые запросы по-прежнему под контролем',async()=>{
  const plain=async(from,text='/start')=>last(await say({text},from));
  assert.match((await plain(888)).text,/Хотите войти на сайт через Telegram\? Нажмите там кнопку «Telegram»/);
  assert.doesNotMatch((await plain(555)).text,/Хотите войти/);
  const order=await plain(888,'/start order_VG-ABCDEF12');
  assert.match(order.text,/VG-ABCDEF12/);assert.doesNotMatch(order.text,/Хотите войти/);
  const b=browser(), codes=[];
  for (let i=0;i<32;i++) codes.push((await b('auth/telegram/bot',{link:false})).status);
  assert.deepEqual([codes.filter(c=>c===200).length,codes.at(-1)],[30,429]);
});
