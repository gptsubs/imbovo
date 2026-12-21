import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createSupport, ALBUM_DELAY } from '../support.mjs';
import { expandLinks, textChunks } from '../support-telegram.mjs';
import { SUPPORT_LIMIT, SUPPORT_CHUNK, serveSupportFile, imageType } from '../support-media.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function fixture(operator = '900', uploadDir) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tg_users(chat_id TEXT PRIMARY KEY,active_order_id TEXT,awaiting_support INTEGER,updated_at TEXT);
    CREATE TABLE identities(provider TEXT,subject TEXT,user_id INTEGER);
    CREATE TABLE orders(id TEXT,user_id INTEGER,status TEXT,title TEXT);
    CREATE TABLE users(id INTEGER,name TEXT);
    INSERT INTO tg_users VALUES ('11','VG-ABCDEF01',1,'2026-01-01'),('900',NULL,1,'2026-01-01');
    INSERT INTO identities VALUES ('telegram','11',1);
    INSERT INTO orders VALUES ('VG-ABCDEF01',1,'done','Покупка');
    INSERT INTO users VALUES (1,'Клиент');
  `);
  const sent = [];
  const inTx = fn => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const make = async (method, body) => ({ message_id: sent.push({ method, ...body }) });
  const start = (tgCall = make, chat = operator) => createSupport({ db, inTx, tgCall, operator: chat, uploadDir,
    adminChat: '', httpError: (status, msg) => Object.assign(new Error(msg), { status }) });
  return { db, sent, start, app: start() };
}
function msg(id, n, text, replyTo) {
  return { chat: { id, type: 'private' }, message_id: n, from: { id, first_name: 'Тест' }, text,
    reply_to_message: replyTo ? { message_id: replyTo } : undefined };
}

test('Вход в поддержку не является сообщением. Дубли и посторонние ответы не уходят клиенту', async () => {
  const { app, sent } = fixture();
  const list = q => app.list(new URLSearchParams({ q })).threads;
  assert.equal(app.count(), 0);
  assert.equal(list('VG-ABCDEF01').length, 1);
  assert.equal(list('')[0].verified, 1);
  app.receive(msg(11, 1, 'Здравствуйте'));
  app.receive(msg(11, 1, 'Здравствуйте'));
  app.receive(msg(22, 1, 'VG-ABCDEF01'));
  await app.flush();
  assert.equal(sent.length, 2);
  assert.equal(app.count(), 2);
  assert.equal(list('ЗДРАВСТВУЙТЕ')[0].verified, 1);
  assert.match(sent[1].text, /владелец не подтверждён/);
  assert.equal(app.receive(msg(900, 2, 'Ответ', 555)), 'unlinked');
  app.receive(msg(900, 3, 'Ответ на первое', 1));
  app.receive(msg(900, 3, 'Ответ на первое', 1));
  await app.flush();
  assert.deepEqual(sent.map(s => s.chat_id), ['900', '900', '11']);
  assert.equal(app.count(), 1);
  assert.equal(app.history(1).messages.at(-1).side, 'operator');
});

test('Бот знает получателя по заголовку, вложению и длинному сообщению', async () => {
  const { app, sent } = fixture();
  app.receive({ ...msg(11, 1), photo: [{ file_id: 'photo-id' }], caption: 'Скриншот' });
  app.receive(msg(22, 2, 'а'.repeat(4096)));
  await app.flush();
  assert.equal(sent[1].method, 'sendPhoto');
  assert.equal(sent[1].caption, 'Скриншот');
  assert.equal(sent[3].text.length, 4096);
  assert(!JSON.stringify(app.history(1)).includes('photo-id'));
  for (let i = 1; i <= 4; i++) app.receive(msg(900, i + 10, 'Ответ', i));
  await app.flush();
  assert.deepEqual(sent.slice(4).map(s => s.chat_id), ['11', '11', '22', '22']);
});

test('История и очередь переживают отсутствие чата, сетевой сбой и перезапуск', async () => {
  const { app, db, sent, start } = fixture('');
  app.receive(msg(11, 8, 'Первое'));
  app.receive(msg(11, 9, 'Второе'));
  await app.flush();
  assert.equal(sent.length, 0);
  assert.equal(app.history(1).messages.length, 2);
  await start(async () => { throw new Error('offline'); }, '900').flush();
  assert.equal(db.prepare('SELECT sum(attempts) n FROM support_messages').get().n, 1);
  db.exec('UPDATE support_messages SET retry_at=0');
  await start(undefined, '900').flush();
  assert.equal(sent.length, 2);
  assert.match(sent[0].text, /Первое/);
  assert.match(sent[1].text, /Второе/);
  await start(undefined, '900').flush();
  assert.equal(sent.length, 2);
});

test('Закрытие, повторное обращение и защита от устаревшего ответа админа', async () => {
  const { app, sent } = fixture();
  app.receive(msg(11, 1, 'Вопрос'));
  app.action(1, { action: 'close', closed: false, lastId: 1 });
  assert.equal(app.count(), 0);
  app.receive(msg(11, 2, 'Дополнение'));
  assert.equal(app.count(), 1);
  const reply = { action: 'reply', text: 'Уточняем', closed: false, lastId: 2 };
  app.action(1, reply);
  assert.throws(() => app.action(1, reply), { status: 409 });
  await app.flush();
  assert.equal(sent.at(-1).chat_id, '11');
  assert.equal(app.count(), 0);
});

function albumPart(chat, n, group='a', caption='', replyTo) {
  return {...msg(chat,n,undefined,replyTo), media_group_id:group, caption,
    photo:[{file_id:'small-'+n,width:320,height:180},{file_id:'photo-'+n,width:1280,height:720}]};
}

function telegram() {
  const calls=[];
  let id=100;
  const tg=async (method, body)=>{
    const call={method,body};
    calls.push(call);
    if (method==='answerCallbackQuery') return true;
    const multi=method==='sendMediaGroup';
    const media=multi ? body instanceof FormData ? JSON.parse(body.get('media')) : body.media
      : [{type:method==='sendPhoto'?'photo':method==='sendDocument'?'document':'text'}];
    const messages=media.map(({type})=>{
      const message={message_id:++id};
      if (type==='photo') message.photo=[{file_id:'sent-photo-'+id,width:1280,height:720}];
      if (type==='document') message.document={file_id:'sent-doc-'+id};
      return message;
    });
    call.ids=messages.map(m=>m.message_id);
    return multi ? messages : messages[0];
  };
  return {calls,tg};
}
const settle = async (db,app) => {
  db.prepare('UPDATE support_album_buffer SET received=received-?').run(ALBUM_DELAY+1);
  await app.flush();
};

test('Группа из четырёх фото записывается один раз, с одной карточкой, в исходном порядке и после перезапуска', async()=>{
  const {db,start}=fixture();
  const {tg,calls}=telegram();
  const app=start(tg);
  assert.equal(app.receive(albumPart(11,14)),'customer');
  assert.equal(app.receive(albumPart(11,11,'a','Скриншоты VG-ABCD1234')),'album');
  assert.equal(app.receive(albumPart(11,14)),undefined);
  app.receive(albumPart(11,13));
  app.receive(albumPart(11,12));
  await app.flush();
  assert.equal(calls.length,0);
  const resumed=start(tg);
  await settle(db,resumed);
  assert.deepEqual(calls.map(x=>x.method),['sendMessage','sendMediaGroup']);
  assert.deepEqual(calls[1].body.media.map(x=>x.media),['photo-11','photo-12','photo-13','photo-14']);
  assert.equal(calls[1].body.media[0].caption,'Скриншоты VG-ABCD1234');
  assert.equal(calls[0].body.reply_markup.inline_keyboard[0][0].text,'Ответить');
  assert.equal(resumed.count(),1);
  const [thread]=resumed.list(new URLSearchParams({filter:'waiting'})).threads;
  assert.equal(thread.order_id,'VG-ABCD1234');
  assert.equal(thread.file_count,4);
  const h=resumed.history(thread.id);
  assert.equal(h.messages.length,1);
  const m=h.messages[0];
  assert.equal(m.delivery,'sent');
  assert.equal(m.files.length,4);
  assert.ok(m.files.every(x=>x.preview));
  assert.doesNotMatch(JSON.stringify(h), /photo-1|small-1|file_id/);
  assert.equal(resumed.fileOf(m.id,m.files[2].id).file_id,'photo-13');
  assert.equal(resumed.fileOf(999,m.files[2].id),undefined);
  assert.equal(resumed.receive(albumPart(11,13)),undefined);
  for (const [i,id] of [...calls[0].ids,...calls[1].ids].entries())
    assert.equal(resumed.receive(msg(900,200+i,'Приняли',id)),'operator');
  await resumed.flush();
  assert.equal(calls.filter(c=>c.body.chat_id==='11').length,5);
  assert.equal(resumed.count(),0);
});

test('Одинаковые media_group_id в разных чатах не смешиваются. Запоздалое фото не дублирует старые', async()=>{
  const {db,start}=fixture();
  const {tg,calls}=telegram();
  const app=start(tg);
  for(const chat of [11,22]) for(const i of [1,2]) app.receive(albumPart(chat,i));
  await settle(db,app);
  assert.equal(app.count(),2);
  assert.equal(calls.filter(c=>c.method==='sendMediaGroup').length,2);
  assert.equal(app.receive(albumPart(11,3)),'album');
  await settle(db,app);
  assert.equal(calls.length,5);
  assert.equal(calls.at(-1).method,'sendPhoto');
  assert.equal(calls.at(-1).body.photo,'photo-3');
  assert.equal(app.history(1).messages.length,1);
  assert.equal(app.history(1).messages[0].files.length,3);
  assert.equal(app.history(2).messages[0].files.length,2);
});

test('Кнопка «Ответить» и ForceReply адресуют ответ нужному клиенту, чужое нажатие ничего не вызывает', async()=>{
  const {db,start}=fixture();
  const {tg,calls}=telegram();
  const app=start(tg);
  app.receive(msg(11,1,'Вопрос 1'));
  app.receive(msg(22,1,'Вопрос 2'));
  await app.flush();
  const button=n=>({id:'cb'+n,from:{id:900},message:msg(900,calls[n].ids[0],'Уведомление'),
    data:calls[n].body.reply_markup.inline_keyboard[0][0].callback_data});
  assert.equal(await app.answerButton({data:'ord:fake'}),false);
  await app.answerButton({...button(0),from:{id:901}});
  await app.answerButton({...button(0),message:msg(20,101)});
  await app.answerButton({...button(0),data:button(1).data});
  assert.equal(calls.filter(x=>x.method==='sendMessage').length,2);
  await app.answerButton(button(0));
  const prompt1=calls.at(-1);
  assert.equal(prompt1.body.reply_markup.force_reply,true);
  await app.answerButton(button(1));
  const prompt2=calls.at(-1);
  const next=start(tg);
  assert.equal(next.receive(msg(900,301,'Без адресата')),'unlinked');
  assert.equal(next.receive(msg(900,302,'Второму',prompt2.ids[0])),'operator');
  // Telegram не всегда проставляет reply_to_message на всех элементах.
  next.receive(albumPart(900,304,'reply'));
  next.receive(albumPart(900,303,'reply','Первому',prompt1.ids[0]));
  await settle(db,next);
  const replies=calls.filter(c=>c.body.chat_id && c.body.chat_id!=='900');
  assert.equal(replies.length,2);
  assert.equal(replies[0].body.chat_id,'22');
  assert.match(replies[0].body.text,/Второму/);
  assert.equal(replies[1].body.chat_id,'11');
  assert.equal(replies[1].body.media.length,2);
  assert.match(replies[1].body.media[0].caption,/Первому/);
  assert.equal(next.history(1).messages.at(-1).side,'operator');
  assert.equal(await next.replyCommand(msg(11,500,'/reply 2')),false);
  assert.equal(await next.replyCommand(msg(900,501,'/reply 1')),true);
  assert.equal(calls.at(-1).body.reply_markup.force_reply,true);
  assert.match(calls.at(-1).body.text,/№1/);
  assert.equal(next.receive(msg(900,502,'Ещё ответ',calls.at(-1).ids[0])),'operator');
  await next.flush();
  assert.equal(calls.at(-1).body.chat_id,'11');
});

test('Несвязанный или противоречивый альбом оператора не уходит ни одному клиенту',async()=>{
  const {db,start}=fixture();
  const {tg,calls}=telegram();
  const app=start(tg);
  for (const id of [11,22]) app.receive(msg(id,1,'Здравствуйте'));
  await app.flush();
  app.receive(albumPart(900,10,'unlinked'));
  app.receive(albumPart(900,11,'unlinked'));
  app.receive(albumPart(900,12,'mixed','',calls[0].ids[0]));
  app.receive(albumPart(900,13,'mixed','',calls[1].ids[0]));
  db.exec('UPDATE support_album_buffer SET received=0');
  await app.flush();
  assert.ok(calls.every(r=>r.body.chat_id==='900'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM support_messages').get().n,2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM support_album_buffer').get().n,0);
});

test('Скрытые ссылки раскрываются в тексте и подписи. Смещения учитывают эмодзи и несколько ссылок',async()=>{
  const {app,sent}=fixture();
  const text='😊 привет и ещё', entities=[
    {type:'text_link', offset:12, length:3, url:'https://example.net/example'},
    {type:'text_link', offset:3, length:6, url:'https://example.org'},
    {type:'bold',offset:0,length:3},
  ];
  const expected='😊 привет(https://example.org) и ещё(https://example.net/example)';
  assert.equal(expandLinks(text,entities),expected);
  assert.equal(expandLinks('клик',[{type:'text_link',offset:0,length:4,url:'javascript:alert(1)'}]),'клик');
  assert.equal(expandLinks('клик',[{type:'text_link',offset:0,length:88,url:'https://x.test'}]),'клик');
  app.receive({...msg(11,1,text),entities});
  await app.flush();
  app.receive({...msg(900,2,undefined,1),photo:[{file_id:'attachment'}],caption:text,caption_entities:entities});
  await app.flush();
  assert.equal(app.history(1).messages[0].text,expected);
  assert.equal(sent[0].text.endsWith(expected),true);
  assert.equal(sent.at(-1).caption.endsWith(expected),true);
  const long='а'.repeat(4095)+'👋'+'с'.repeat(4050);
  const parts=textChunks(long);
  assert.equal(parts.join(''),long);
  assert.ok(parts.every(t=>t.isWellFormed() && t.length<=4096));
});

const picture = Buffer.from('89504e470d0a1a0a00000000','hex');
function withUploads(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vaigame-help-'));
  const f=fixture('900',dir), {app,db}=f;
  t.after(()=>{db.close(); fs.rmSync(dir,{recursive:true,force:true});});
  const ticket=app.list(new URLSearchParams()).threads[0].id;
  const actor='admin:session-1';
  const create=(size,name='снимок.png')=>app.uploads.start(ticket,actor,{name,size}).token;
  const upload=(bytes=picture,name)=>{
    const token=create(bytes.length,name);
    for(let i=0;i<bytes.length;i+=SUPPORT_CHUNK) {
      const part=bytes.subarray(i,i+SUPPORT_CHUNK);
      assert.equal(app.uploads.append(ticket,actor,token,i,part).received,i+part.length);
    }
    return token;
  };
  const reply=(uploads,opts={})=>app.action(ticket,{lastId:0,closed:false,action:'reply',uploads,...opts},actor);
  return {...f,dir,ticket,actor,create,upload,reply};
}

test('Вложения доступны только в своём диалоге и сеансе. Проверка размера, смещения, повтора и откат при ошибке',t=>{
  const {app,db,dir,ticket,actor,create,upload,reply}=withUploads(t);
  const b=Buffer.from('abc');
  const token=create(3), other=app.visit('22','',{}).id;
  const append=(key,offset,data=b.subarray(0,1))=>app.uploads.append(ticket,actor,key,offset,data);
  assert.throws(()=>create(0),{status:400});
  assert.throws(()=>create(SUPPORT_LIMIT+1),{status:400});
  assert.throws(()=>append('../bad',0),{status:400});
  assert.throws(()=>append(token,0,Buffer.alloc(SUPPORT_CHUNK+1)),{status:400});
  assert.throws(()=>append(token,0,Buffer.alloc(4)),{status:400});
  assert.throws(()=>app.uploads.append(other,actor,token,0,b),{status:409});
  assert.throws(()=>app.uploads.append(ticket,'admin:other',token,0,b),{status:409});
  append(token,0);
  assert.throws(()=>append(token,0),{status:409});
  assert.throws(()=>append(token,2),{status:409});
  const ready=upload();
  assert.throws(()=>reply([ready,token]),{status:409});
  assert.throws(()=>reply([ready,ready]),{status:400});
  assert.throws(()=>reply(Array.from({length:11},()=>upload())),{status:400});
  assert.throws(()=>reply([ready,create(SUPPORT_LIMIT)]),{status:413});
  assert.throws(()=>reply([ready],{text:'x'.repeat(4001)}),{status:400});
  assert.throws(()=>reply([ready],{lastId:999}),{status:409});
  assert.throws(()=>app.action(other,{lastId:0,closed:false,action:'reply',uploads:[ready]},actor),{status:409});
  assert.equal(app.history(ticket).messages.length,0);
  append(token,1,b.subarray(1));
  const {id}=reply([ready,token]);
  assert.throws(()=>reply([ready],{lastId:id}),{status:409});
  assert.throws(()=>append(token,0),{status:409});
  db.exec('UPDATE support_uploads SET created=0');
  app.uploads.cleanup();
  assert.deepEqual(fs.readdirSync(dir).sort(),[ready,token].sort());
  assert.equal(app.history(ticket).messages[0].files.length,2);
});

test('Отправка двух скриншотов через multipart, повтор после перезапуска, приватность истории и очистка',async t=>{
  const {app,db,dir,ticket,upload,reply,start}=withUploads(t);
  const big=Buffer.concat([picture,Buffer.alloc(1100000,7)]);
  const first=upload(big,'Снимок 1.png'), second=upload();
  const {id}=reply([first,second],{text:'Здравствуйте'});
  assert.equal(app.fileOf(id).local_key,first);
  await start(async()=>{throw new Error('offline');}).flush();
  assert.equal(fs.readdirSync(dir).length,2);
  assert.equal(app.history(ticket).messages[0].delivery,'queued');
  db.exec('UPDATE support_messages SET retry_at=0');
  const {tg,calls}=telegram();
  const after=start(tg);
  await after.flush();
  assert.deepEqual(calls.map(x=>x.method),['sendMediaGroup']);
  const {body,ids}=calls[0];
  assert.ok(body instanceof FormData);
  assert.equal(body.get('chat_id'),'11');
  assert.equal(body.get('file0').name,'Снимок 1.png');
  assert.deepEqual(Buffer.from(await body.get('file0').arrayBuffer()),big);
  const items=JSON.parse(body.get('media'));
  assert.equal(items[0].type,'photo');
  assert.match(items[0].caption,/Поддержка Vaigame.*\n\nЗдравствуйте/);
  assert.deepEqual(items[1],{type:'photo',media:'attach://file1'});
  const hist=after.history(ticket);
  assert.equal(hist.messages.length,1);
  assert.equal(hist.messages[0].delivery,'sent');
  assert.ok(hist.messages[0].files.every(x=>x.preview && x.available));
  assert.doesNotMatch(JSON.stringify(hist),new RegExp('sent-photo|'+first+'|'+second+'|local_key|session-1'));
  assert.equal(after.fileOf(id).file_id,'sent-photo-'+ids[0]);
  assert.deepEqual(fs.readdirSync(dir),[]);
  assert.equal(db.prepare('SELECT count(*) n FROM support_uploads').get().n,0);
  after.visit('11','',{});
  assert.equal(after.receive(msg(11,222,'Ответ на второй снимок',ids[1])),'customer');
  assert.equal(after.history(ticket).messages.length,2);
});

test('Документы, отправка без сжатия, длинная подпись и повтор без дублирования текста',async t=>{
  const {upload,reply,start,db,ticket}=withUploads(t);
  const {tg,calls}=telegram();
  const a=upload(), b=upload(Buffer.from('%PDF-1.6'), '../отчёт\r\n.pdf');
  const text='А'.repeat(1040);
  const {id}=reply([a,b],{text});
  await start(async(method,body)=>{
    if(method==='sendMediaGroup') throw new Error('offline');
    return tg(method,body);
  }).flush();
  db.exec('UPDATE support_messages SET retry_at=0');
  const app=start(tg);
  await app.flush();
  assert.deepEqual(calls.map(x=>x.method),['sendMessage','sendMessage','sendMediaGroup']);
  assert.equal(calls[1].body.text,text);
  const group=calls[2].body;
  assert.ok(JSON.parse(group.get('media')).every(f=>f.type==='document'&&!f.caption));
  assert.equal(group.get('file0').type,'image/png');
  assert.doesNotMatch(group.get('file1').name,/[/\r\n]/);
  assert.deepEqual(app.history(ticket).messages[0].files.map(x=>x.preview),[true,false]);
  reply([upload()],{asFiles:true,lastId:id});
  await app.flush();
  assert.equal(calls.at(-1).method,'sendDocument');
  assert.equal(calls.at(-1).body.get('document').name,'снимок.png');
});

test('Только явный отказ Telegram обработать снимок вызывает отправку документом',async t=>{
  const {upload,reply,start,ticket}=withUploads(t);
  const {tg,calls}=telegram();
  reply([upload()]);
  const app=start(async (method,body)=>{
    if (method==='sendPhoto') throw Object.assign(new Error('PHOTO_INVALID_DIMENSIONS'),{tgStatus:400});
    return tg(method,body);
  });
  await app.flush();
  assert.deepEqual(calls.map(x=>x.method),['sendDocument']);
  assert.equal(app.history(ticket).messages[0].files[0].type,'document');
});

test('Безопасный просмотр только растровых изображений, запрет HTML под видом фото и скачивание с именем файла',async t=>{
  const {app,upload,reply,ticket}=withUploads(t);
  const {id}=reply([upload(),upload(Buffer.from('<html><script>1</script>'),'ответ.png')]);
  const [a,b]=app.history(ticket).messages[0].files;
  const file=app.fileOf(id,b.id);
  const res={writeHead(status,headers){this.status=status;this.headers=headers;},end(bytes){this.bytes=bytes;}};
  const serve=(f,mode)=>serveSupportFile({file:f,mode,res,uploads:app.uploads,httpError:(status,msg)=>Object.assign(new Error(msg),{status})});
  await assert.rejects(serve(file,'preview'),{status:415});
  await assert.rejects(serve(null,'thumb'),{status:404});
  await serve(file);
  assert.equal(res.headers['Content-Type'],'application/octet-stream');
  assert.match(res.headers['Content-Disposition'],/^attachment;.*filename\*=UTF-8''%/);
  assert.equal(res.headers['X-Content-Type-Options'],'nosniff');
  await serve(app.fileOf(id,a.id),'preview');
  assert.equal(res.headers['Content-Type'],'image/png');
  assert.equal(res.headers['Cache-Control'],'private, no-store');
  assert.equal(imageType(res.bytes),'image/png');
  assert.deepEqual(res.bytes,picture);
  assert.equal(imageType(Buffer.from('<svg onload="bad"></svg>')),null);
  assert.equal(imageType(Buffer.from([255,216,255])),'image/jpeg');
});

test('Пояснение сразу после альбома дожидается фотографий, соседние одиночные фото не объединяются',async()=>{
  const {db,start}=fixture();
  const {tg,calls}=telegram();
  const app=start(tg);
  app.receive(albumPart(11,10,'bundle','Снимки'));
  app.receive(albumPart(11,11,'bundle'));
  assert.equal(app.receive(msg(11,12,'Это второй шаг')),'customer');
  assert.equal(app.receive(msg(11,12,'Это второй шаг')),undefined);
  await app.flush();
  assert.equal(calls.length,0);
  const resumed=start(tg);
  await settle(db,resumed);
  assert.deepEqual(calls.map(x=>x.method),['sendMessage','sendMediaGroup','sendMessage']);
  assert.match(calls[2].body.text,/второй шаг/);
  const standalone=n=>({...msg(11,n),photo:[{file_id:'single'+n}]});
  resumed.receive(standalone(13));
  resumed.receive(standalone(14));
  assert.equal(resumed.receive(standalone(13)),undefined);
  assert.deepEqual(resumed.history(1).messages.map(m=>m.files.length),[2,0,1,1]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM support_media WHERE source_chat='11'").get().n,4);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM support_album_buffer').get().n,0);
});

test('Старая группа сохраняет каждое вложение и привязки для ответа. Повторный запуск ничего не дублирует',async()=>{
  const {db,start,sent}=fixture();
  // Схема до появления альбомов. Одна строка на каждый уже отправленный снимок.
  db.exec(`DROP TABLE support_media; DROP TABLE support_prompts; DROP TABLE support_album_buffer;
    DROP TABLE support_text_parts; DROP INDEX support_album_key;
    ALTER TABLE support_messages DROP COLUMN album_key;
    ALTER TABLE support_messages DROP COLUMN folded_into;`);
  const put=db.prepare(`INSERT INTO support_messages
    (thread_id,side,source_chat,source_id,type,text,file_id,dest_chat,header_id,sent_id,delivery,created_at)
    VALUES(1,'customer','11',?,'photo',?,?,'900',?,?,'sent','2026-12-17 01:02:03')`);
  for (const n of [1,2,3,4,5,8]) put.run(n,n===1?'Фото':n===5?'Другое фото':'','old'+n,n+30,n+50);
  start();
  const app=start();
  await app.flush();
  assert.equal(sent.length,0);
  assert.equal(db.prepare('SELECT count(*) n FROM support_messages').get().n,6);
  assert.deepEqual(app.history(1).messages.map(m=>m.files.length),[4,1,1]);
  assert.equal(app.fileOf(3).file_id,'old3');
  assert.equal(app.fileOf(1,app.history(1).messages[0].files[2].id).file_id,'old3');
  assert.equal(app.receive(albumPart(11,3)),undefined);
  assert.equal(app.receive(msg(900,1,'Вижу',33)),'operator');
  assert.equal(app.receive(msg(900,2,'И это тоже',54)),'operator');
  await app.flush();
  assert.deepEqual(sent.map(x=>x.chat_id),['11','11']);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('Миниатюра и оригинал запрашиваются отдельно, ошибки источника не выдают токен',async t=>{
  const seen=[];
  t.mock.method(global,'fetch',async(url,options)=>{
    assert.equal(options.redirect,'error');
    assert.equal(url,'https://api.telegram.org/file/bottest/folder/file.1.png');
    return new Response(picture);
  });
  const res={writeHead(){},end(data){this.bytes=data;}};
  const get=(mode,patch={})=>serveSupportFile({mode,res,file:{id:5,file_id:'big',thumbnail:'small'},
    token:'test',httpError:(status,msg)=>Object.assign(new Error(msg),{status}),
    tgCall:async(method,{file_id})=>{
      assert.equal(method,'getFile');seen.push(file_id);
      return {file_path:'folder/file.1.png',file_size:picture.length,...patch};
    }});
  await get('thumb');
  await get('preview');
  await get('');
  assert.deepEqual(seen,['small','big','big']);
  assert.deepEqual(res.bytes,picture);
  await assert.rejects(get('thumb',{file_size:SUPPORT_LIMIT+1}),{status:502});
  await assert.rejects(get('preview',{file_path:'../sensitive'}),err=>err.status===502&&!/bottest|sensitive/.test(err.message));
  assert.equal(global.fetch.mock.callCount(),3);
});

const siteUser=(web,id=1,session='s')=>web.identity({id,name:'Покупатель',sess:{id:session}});
const question=(who,orderId='')=>({scope:who.scope,orderId,request:'test-request-12345',text:'Здравствуйте'});

test('Гостевой чат отделён от других гостей и аккаунтов и работает без Telegram',()=>{
  const {app,db}=fixture(''),{web}=app;
  const guest=web.identity(null,'a'.repeat(43)),other=web.identity(null,'b'.repeat(43));
  assert.equal(web.identity(null,'x'),null);
  const form=question(guest);
  assert.throws(()=>web.post(other,form),{status:409});
  assert.throws(()=>web.post(guest,{...form,orderId:'VG-ABCDEF01'}),{status:404});
  assert.throws(()=>web.start(guest,form),{status:403});
  assert.throws(()=>web.post(guest,{...form,uploads:['file']}),{status:403});
  assert.throws(()=>web.post(guest,{...form,text:'  '}),{status:400});
  const {id}=web.post(guest,form);
  assert.deepEqual(web.post(guest,form),{id,repeat:true});
  const [thread]=app.list(new URLSearchParams('filter=waiting')).threads;
  assert.ok(thread.site);assert.equal(thread.accountId,null);assert.equal(thread.chat_id,null);
  assert.equal(web.read(other,'').messages.length,0);
  assert.equal(web.read(siteUser(web),'').messages.length,0);
  app.action(thread.id,{action:'reply',lastId:id,text:'Получили',closed:false},'admin');
  assert.equal(web.read(guest).unread,1);
  const history=web.read(guest,'').messages;
  assert.deepEqual(history.map(m=>m.mine),[true,false]);
  assert.throws(()=>web.mark(other,{...form, lastId:history[1].id}),{status:409});
  web.mark(guest,{...form,lastId:history[1].id});
  assert.equal(web.read(guest).unread,0);
  assert.equal(db.prepare("SELECT count(*) n FROM support_messages WHERE delivery='queued'").get().n,0);
  db.close();
});

test('Только владелец видит переписку заказа. Ответ оператора из Telegram остаётся на сайте',async()=>{
  const {app,sent,db}=fixture(),{web}=app;
  const owner=siteUser(web),other=siteUser(web,2),order='VG-ABCDEF01';
  assert.throws(()=>web.read(other,order),{status:404});
  assert.throws(()=>web.post(other,question(other,order)),{status:404});
  const {id}=web.post(owner,question(owner,order));
  await app.flush();
  assert.equal(sent[0].chat_id,'900');assert.match(sent[0].text,/Сайт.*VG-ABCDEF01/);
  const [thread]=app.list(new URLSearchParams('filter=waiting')).threads;
  assert.equal(thread.accountId,1);
  assert.equal(thread.verified,1);
  app.receive(msg(900,2,'Готово',1));
  await app.flush();
  assert.equal(sent.length,1);
  assert.equal(web.read(owner).firstUnread,order);
  const last=web.read(siteUser(web,1,'other-session'),order).messages.at(-1);
  assert.equal(last.text,'Готово');assert.equal(last.mine,false);
  assert.equal(web.read(owner,'').messages.length,0);
  assert.equal(web.read(other).unread,0);
  assert.throws(()=>web.mark(owner,{...question(owner),lastId:id}),{status:404});
  app.action(thread.id,{action:'close',lastId:last.id,closed:false});
  assert.equal(web.read(owner,order).closed,true);
  web.post(owner,{...question(owner,order),request:'new-request-12345'});
  assert.equal(web.read(owner,order).closed,false);
  db.close();
});

test('Вложения на сайте группируются, доступны участникам чата и не пересылаются в Telegram',async t=>{
  const {app,db,sent}=withUploads(t),{web}=app;
  const who=siteUser(web),other=siteUser(web,2);
  const body={...question(who),name:'файл.png',size:picture.length};
  const keys=[web.start(who,body).token,web.start(who,body).token];
  assert.throws(()=>web.append(other,'',keys[0],0,picture),{status:404});
  assert.throws(()=>web.append(siteUser(web,1,'other'),'',keys[0],0,picture),{status:409});
  for (const k of keys) web.append(who,'',k,0,picture);
  const {id}=web.post(who,{...body,uploads:keys});
  const [row]=web.read(who,'').messages;
  assert.equal(row.files.length,2);
  assert.ok(row.files.every(f=>f.available&&f.preview));
  assert.ok(!JSON.stringify(row).includes(keys[0]));
  const part=row.files[0].id;
  assert.equal(web.file(who,id,part).local_key,keys[0]);
  assert.throws(()=>web.file(other,id,part),{status:404});
  assert.throws(()=>web.file(null,id,part),{status:404});
  await app.flush();
  assert.equal(sent.length,1);assert.equal(sent[0].method,'sendMessage');
  assert.match(sent[0].text,/Вложения в админке \(2\)/);
  const [thread]=app.list(new URLSearchParams('filter=waiting')).threads;
  const file=app.uploads.start(thread.id,'admin',body).token;
  app.uploads.append(thread.id,'admin',file,0,picture);
  const reply=app.action(thread.id,{action:'reply',uploads:[file],closed:false,lastId:id},'admin');
  await app.flush();
  assert.equal(sent.length,1);
  assert.equal(web.file(who,reply.id,null).local_key,file);
  db.exec('UPDATE support_uploads SET created=created-10*86400000');
  app.uploads.cleanup();
  assert.equal(web.file(who,id,part).local_key,keys[0]);
  db.exec('UPDATE support_uploads SET created=created-21*86400000');
  app.uploads.cleanup();
  assert.equal(web.read(who,'').messages[0].files[0].available,false);
});
