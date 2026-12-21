// Покупатель не задаёт номер диалога, пользователя или Telegram-чата.
// Владелец определяется заново на каждом запросе, включая превью файлов.
import { createHash, randomBytes } from 'node:crypto';
import { SUPPORT_LIMIT, serveSupportFile } from './support-media.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
export const webChat = chat => String(chat).startsWith('web:');
export const webAccount = chat => /^web:u:\d+$/.test(chat) ? Number(chat.slice(6)) : null;

export function createWebSupport({db,inTx,httpError,uploads,save,history,fileOf}) {
  db.exec(`CREATE TABLE IF NOT EXISTS support_web_reads(
      thread_id INTEGER PRIMARY KEY REFERENCES support_threads(id), last_read INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS support_web_posts(
      thread_id INTEGER NOT NULL REFERENCES support_threads(id), request TEXT NOT NULL,
      message_id INTEGER NOT NULL REFERENCES support_messages(id),
      PRIMARY KEY(thread_id,request)) WITHOUT ROWID;`);
  const lookup = db.prepare('SELECT * FROM support_threads WHERE chat_id=? AND order_id=?');
  const threads = db.prepare(`SELECT t.id,t.order_id AS orderId,t.closed, MAX(m.id) AS latest,
      SUM(m.side<>'customer' AND m.id>coalesce(r.last_read,0)) AS unread
    FROM support_threads t JOIN support_messages m ON m.thread_id=t.id AND m.folded_into IS NULL
      LEFT JOIN support_web_reads r ON r.thread_id=t.id WHERE t.chat_id=?
    GROUP BY t.id ORDER BY latest DESC`);
  const missing = () => httpError(404,'Переписка не найдена.');
  function identity(user,guest) {
    if (!user && !/^[\w-]{43}$/.test(guest||'')) return null;
    const chat=user ? 'web:u:'+user.id : 'web:g:'+hash(guest);
    return {chat,uid:user?.id||null,name:user?.name||'Гость',scope:hash('scope:'+chat).slice(0,24),
      actor:user ? 'web:'+user.id+':'+user.sess.id : null};
  }
  function check(who,orderId,scope) {
    if (!who || who.scope!==scope) throw httpError(409,'Аккаунт изменился. Откройте поддержку заново.');
    if (typeof orderId!=='string' || (orderId && (!who.uid || !/^VG-[A-Z0-9]{6,12}$/.test(orderId) ||
      !db.prepare('SELECT 1 FROM orders WHERE user_id=? AND id=?').get(who.uid,orderId)))) throw missing();
  }
  function ensure(who,orderId) {
    return db.prepare(`INSERT INTO support_threads(chat_id,order_id,name,username) VALUES(?,?,?,'')
      ON CONFLICT(chat_id,order_id) DO UPDATE SET name=excluded.name RETURNING id`).get(who.chat,orderId,who.name).id;
  }
  function read(who,orderId,before) {
    const list=who ? threads.all(who.chat) : [];
    const result={userId:who?.uid||null,scope:who?.scope,unread:list.reduce((n,t)=>n+t.unread,0),
      latest:list[0]?.latest||0,firstUnread:list.find(t=>t.unread)?.orderId};
    if (orderId==null) return result;
    check(who,orderId,who?.scope);
    const t=lookup.get(who.chat,orderId);
    const h=t ? history(t.id,before) : {messages:[],more:false};
    const orders=who.uid ? db.prepare('SELECT id,title FROM orders WHERE user_id=? ORDER BY rowid DESC LIMIT 20').all(who.uid) : [];
    return {...result,threads:list,orders,closed:!!t?.closed,more:h.more,
      messages:h.messages.map(m=>({id:m.id,mine:m.side==='customer',text:m.text,created:m.created_at,files:m.files}))};
  }
  function post(who,{orderId='',scope,request,text,uploads:keys=[]}) {
    check(who,orderId,scope);
    if (typeof request!=='string' || !/^[\w-]{16,64}$/.test(request) || typeof text!=='string' ||
        text.length>3000 || !Array.isArray(keys) || (!text.trim() && !keys.length))
      throw httpError(400,'Напишите до 3000 символов или прикрепите файл.');
    if (!who.uid && keys.length) throw httpError(403,'Для отправки файла войдите в аккаунт.');
    return inTx(()=>{
      const id=ensure(who,orderId);
      const old=db.prepare('SELECT message_id FROM support_web_posts WHERE thread_id=? AND request=?').get(id,request);
      if (old) return {id:old.message_id,repeat:true};
      const files=uploads.claim(id,who.actor,keys,true);
      const t=lookup.get(who.chat,orderId);
      const mid=save(t,'customer',{text:text.trim(),type:files.length>1?'album':files[0]?.type||'text'},null,files);
      db.prepare('INSERT INTO support_web_posts VALUES(?,?,?)').run(id,request,mid);
      return {id:mid};
    });
  }
  function mark(who,{orderId='',scope,lastId}) {
    check(who,orderId,scope);
    const t=lookup.get(who.chat,orderId);
    if (!t || !Number.isSafeInteger(lastId) || !db.prepare('SELECT 1 FROM support_messages WHERE id=? AND thread_id=?').get(lastId,t.id)) throw missing();
    db.prepare(`INSERT INTO support_web_reads VALUES(?,?) ON CONFLICT(thread_id)
      DO UPDATE SET last_read=max(last_read,excluded.last_read)`).run(t.id,lastId);
    return {ok:true};
  }
  function start(who,body) {
    if (!who?.uid) throw httpError(403,'Для отправки файла войдите в аккаунт.');
    const {orderId='',scope}=body;
    check(who,orderId,scope);
    const used=db.prepare(`SELECT coalesce(sum(u.size),0) total,coalesce(sum(CASE WHEN t.chat_id=? THEN u.size END),0) mine
      FROM support_uploads u JOIN support_threads t ON t.id=u.thread_id WHERE u.actor LIKE 'web:%'`).get(who.chat);
    if (used.mine+body.size>5*SUPPORT_LIMIT || used.total+body.size>100*SUPPORT_LIMIT)
      throw httpError(429,'Лимит вложений исчерпан. Отправьте текстовое сообщение.');
    return inTx(()=>uploads.start(ensure(who,orderId),who.actor,body,true));
  }
  function append(who,orderId,token,offset,bytes) {
    if (!who?.uid) throw missing();
    const t=lookup.get(who.chat,orderId);
    if (!t) throw missing();
    return uploads.append(t.id,who.actor,token,offset,bytes);
  }
  function file(who,id,part) {
    if (!who || !db.prepare(`SELECT 1 FROM support_messages m JOIN support_threads t ON t.id=m.thread_id
      WHERE m.id=? AND t.chat_id=? AND m.folded_into IS NULL`).get(id,who.chat)) throw missing();
    return fileOf(id,part);
  }
  return {identity,read,post,mark,start,append,file};
}

export function webSupportRoutes({support,parseCookies,setCookie,secure,rateLimited,tooMany,runSupportQueue,tgCall,token,httpError}) {
  const name=secure ? '__Host-vg-help' : 'vg_help';
  const web=support.web;
  function actor({user,req,res},create=false) {
    let guest=parseCookies(req)[name];
    if (!user && create && !/^[\w-]{43}$/.test(guest||'')) {
      guest=randomBytes(32).toString('base64url');
      setCookie(res,name,guest,30*86400);
    }
    return web.identity(user,guest);
  }
  return {
    'GET /api/support': ctx=>{
      const order=ctx.url.searchParams.get('order');
      return web.read(actor(ctx,order!=null),order,ctx.url.searchParams.get('before'));
    },
    'POST /api/support': ctx=>{
      if (rateLimited(ctx.req,'web-chat',ctx.user?30:10)) throw tooMany();
      const result=web.post(actor(ctx),ctx.body||{});
      if (!result.repeat) runSupportQueue();
      return result;
    },
    'POST /api/support/read': ctx=>web.mark(actor(ctx),ctx.body||{}),
    'POST /api/support/uploads': ctx=>{
      if (rateLimited(ctx.req,'web-uploads',30)) throw tooMany();
      return web.start(actor(ctx),ctx.body||{});
    },
    'POST /api/support/uploads/:token': ctx=>web.append(actor(ctx),ctx.url.searchParams.get('order')||'',
      ctx.params.token,Number(ctx.url.searchParams.get('offset')??NaN),ctx.rawBody),
    'GET /api/support/files/:id': async ctx=>{
      if (rateLimited(ctx.req,'web-files',120)) throw tooMany();
      const file=web.file(actor(ctx),ctx.params.id,ctx.url.searchParams.get('part'));
      await serveSupportFile({file,mode:ctx.url.searchParams.get('mode'),res:ctx.res,uploads:support.uploads,tgCall,token,httpError,web:true});
    },
  };
}
