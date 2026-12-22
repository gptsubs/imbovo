// Личные сообщения бота. Чат операторов не даёт прав на изменение заказов.
// SQLite хранит историю и очередь доставки. Сетевые вызовы всегда после COMMIT.
import {createUploads, canPreview, SUPPORT_LIMIT, SUPPORT_MAX_FILES} from './support-media.mjs';
import {createWebSupport, webChat, webAccount} from './support-web.mjs';
import {payload, sendFiles, textChunks} from './support-telegram.mjs';

export const ALBUM_DELAY = 1500;
const explicitOrder = text => text.match(/\bVG-[A-F0-9]{6,10}\b/i)?.[0].toUpperCase();

export function createSupport({ db, inTx, tgCall, operator, adminChat, httpError, uploadDir }) {
  // Собственная схема модуля. При первом запуске переносим только факт входа:
  // tg_users не содержит самих сообщений, отправлять их повторно нельзя.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='support_threads'").get()) inTx(() => {
    db.exec(`
      CREATE TABLE support_threads (
        id INTEGER PRIMARY KEY,
        chat_id TEXT NOT NULL,
        order_id TEXT NOT NULL DEFAULT '',
        name TEXT, username TEXT,
        closed INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(chat_id, order_id)
      );
      CREATE INDEX support_orders ON support_threads(order_id) WHERE order_id<>'';
      CREATE TABLE support_messages (
        id INTEGER PRIMARY KEY,
        thread_id INTEGER NOT NULL REFERENCES support_threads(id),
        side TEXT NOT NULL CHECK(side IN ('customer','operator','admin')),
        source_chat TEXT, source_id INTEGER,
        type TEXT NOT NULL, text TEXT NOT NULL, file_id TEXT, file_name TEXT,
        dest_chat TEXT NOT NULL, header_id INTEGER, sent_id INTEGER,
        delivery TEXT NOT NULL DEFAULT 'queued',
        attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(source_chat, source_id)
      );
      CREATE INDEX support_history ON support_messages(thread_id, id);
      CREATE INDEX support_replies ON support_messages(dest_chat, sent_id);
      CREATE INDEX support_headers ON support_messages(dest_chat, header_id) WHERE header_id IS NOT NULL;
      CREATE INDEX support_queue ON support_messages(retry_at, id) WHERE delivery='queued';
    `);
    db.prepare(`INSERT INTO support_threads(chat_id,order_id,updated_at)
      SELECT chat_id,COALESCE(active_order_id,''),updated_at FROM tg_users
      WHERE awaiting_support=1 AND chat_id NOT IN (?,?) AND CAST(chat_id AS INTEGER)>0`).run(operator, adminChat);
  });

  // Одна карточка в истории и одна запись в очереди на весь альбом.
  // Каждому вложению оставляем собственные идентификаторы Telegram для ответов и дедупликации.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='support_media'").get()) inTx(() => {
    db.exec(`
      ALTER TABLE support_messages ADD COLUMN album_key TEXT;
      ALTER TABLE support_messages ADD COLUMN folded_into INTEGER REFERENCES support_messages(id);
      CREATE UNIQUE INDEX support_album_key ON support_messages(album_key) WHERE album_key IS NOT NULL;
      CREATE TABLE support_media (
        id INTEGER PRIMARY KEY,
        message_id INTEGER NOT NULL REFERENCES support_messages(id),
        source_chat TEXT, source_id INTEGER, sent_id INTEGER, type TEXT NOT NULL,
        file_id TEXT, file_name TEXT, thumbnail TEXT, mime TEXT, size INTEGER, local_key TEXT,
        caption TEXT NOT NULL DEFAULT '',
        UNIQUE(source_chat,source_id)
      );
      CREATE INDEX support_media_message ON support_media(message_id);
      CREATE INDEX support_media_reply ON support_media(sent_id) WHERE sent_id IS NOT NULL;
      CREATE TABLE support_album_buffer (
        album_key TEXT NOT NULL, chat TEXT NOT NULL, source_id INTEGER NOT NULL, received INTEGER NOT NULL,
        data TEXT NOT NULL, PRIMARY KEY(chat,source_id)
      ) WITHOUT ROWID;
      CREATE INDEX support_album_buffer_keys ON support_album_buffer(album_key,received);
      CREATE TABLE support_prompts (
        chat TEXT NOT NULL, prompt INTEGER NOT NULL, thread_id INTEGER NOT NULL REFERENCES support_threads(id),
        actor TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(chat,prompt)
      ) WITHOUT ROWID;
      CREATE TABLE support_text_parts (
        message_id INTEGER NOT NULL REFERENCES support_messages(id), seq INTEGER NOT NULL, sent_id INTEGER NOT NULL,
        PRIMARY KEY(message_id, seq)
      ) WITHOUT ROWID;
      CREATE INDEX support_text_reply ON support_text_parts(sent_id);
    `);
    // В старой истории media_group_id не было. Только уже отправленные
    // последовательные фото одного клиента в ту же секунду без новых подписей.
    // Исходные строки остаются для старых ссылок и ответов в Telegram.
    const add = db.prepare(`INSERT INTO support_media(message_id,source_chat,source_id,sent_id,type,file_id,file_name,caption)
      VALUES (?,?,?,?,?,?,?,?)`);
    let prev, parent, length;
    for (const m of db.prepare('SELECT * FROM support_messages WHERE file_id IS NOT NULL ORDER BY id').all()) {
      if (prev && length < SUPPORT_MAX_FILES && m.side === 'customer' && prev.side === m.side && m.thread_id === prev.thread_id &&
          m.type === 'photo' && prev.type === m.type && m.source_chat === prev.source_chat && m.dest_chat === prev.dest_chat &&
          m.delivery === 'sent' && prev.delivery === 'sent' && m.created_at === prev.created_at && !m.text &&
          m.id === prev.id+1 && m.source_id === prev.source_id+1) {
        db.prepare('UPDATE support_messages SET folded_into=? WHERE id=?').run(parent,m.id);
        length++;
      } else { parent=m.id; length=1; }
      add.run(parent,m.source_chat,m.source_id,m.sent_id,m.type,m.file_id,m.file_name,m.text);
      prev=m;
    }
  });
  const uploads = createUploads({db,dir:uploadDir,httpError});
  const filesFor = db.prepare('SELECT * FROM support_media WHERE message_id=? ORDER BY source_id,id');
  const mediaInsert = db.prepare(`INSERT INTO support_media(message_id,source_chat,source_id,type,file_id,file_name,thumbnail,mime,size,local_key,caption)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  function addMedia(id, p, source, mid) {
    mediaInsert.run(id,source == null ? null : String(source),mid ?? null,p.type,p.fileId || null,p.fileName || null,p.thumbnail || null,
      p.mime || null,p.size ?? null,p.key || null,p.text || '');
  }
  function fileOf(id, part) {
    if (part != null) return db.prepare('SELECT * FROM support_media WHERE message_id=? AND id=?').get(id,part);
    // Прямые старые ссылки на скачивание должны и дальше вести на тот же файл.
    return db.prepare('SELECT * FROM support_media WHERE message_id=? ORDER BY source_id,id LIMIT 1').get(id)
      || db.prepare('SELECT id,file_id,file_name FROM support_messages WHERE id=? AND file_id IS NOT NULL').get(id);
  }

  function visit(chat, order, from) {
    db.prepare(`INSERT INTO tg_users(chat_id,active_order_id,awaiting_support,updated_at) VALUES (?,?,1,datetime('now'))
      ON CONFLICT(chat_id) DO UPDATE SET active_order_id=excluded.active_order_id, awaiting_support=1, updated_at=excluded.updated_at`)
      .run(chat, order || null);
    const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ').slice(0, 150);
    return db.prepare(`INSERT INTO support_threads(chat_id,order_id,name,username) VALUES (?,?,?,?)
      ON CONFLICT(chat_id,order_id) DO UPDATE SET name=excluded.name, username=excluded.username,
      updated_at=CASE WHEN NOT EXISTS(SELECT 1 FROM support_messages WHERE thread_id=support_threads.id)
        THEN excluded.updated_at ELSE updated_at END RETURNING *`).get(chat, order, name, from?.username || '');
  }

  const findThread = id => db.prepare('SELECT * FROM support_threads WHERE id=?').get(id);
  const lastId = id => db.prepare('SELECT max(id) id FROM support_messages WHERE thread_id=? AND folded_into IS NULL').get(id).id || 0;
  function save(t, side, p, msg, files = [], albumKey = null) {
    const site=webChat(t.chat_id);
    const local=site && (side!=='customer' || !operator);
    const dest = local ? '' : side === 'customer' ? operator : t.chat_id;
    if (dest && (side === 'customer' ? t.chat_id === dest : dest === operator || dest === adminChat)) {
      throw httpError(409, 'Нельзя отправить обращение самому оператору.');
    }
    const result = db.prepare(`INSERT INTO support_messages
      (thread_id,side,source_chat,source_id,type,text,dest_chat,album_key,delivery)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(t.id, side, msg ? String(msg.chat.id) : null, msg?.message_id ?? null,
      p.type, p.text, dest, albumKey,local?'sent':'queued');
    for (const file of files) addMedia(result.lastInsertRowid, file, msg?.chat.id, file.sourceId ?? msg?.message_id);
    db.prepare("UPDATE support_threads SET closed=0, updated_at=datetime('now') WHERE id=?").run(t.id);
    return Number(result.lastInsertRowid);
  }

  // Ключ ответа состоит из чата получателя и id сообщения бота внутри этого чата.
  // Ответ на собственное сообщение, чужую пересылку или незнакомый id не маршрутизируем.
  function quotedThread(chat, msg, staff) {
    const id = msg.reply_to_message?.message_id;
    if (!id) return;
    if (staff) {
      const prompt = db.prepare(`SELECT thread_id FROM support_prompts WHERE chat=? AND prompt=? AND actor=? AND expires>?`)
        .get(chat, id, String(msg.from?.id || ''), Date.now());
      if (prompt) return findThread(prompt.thread_id);
    }
    const link = db.prepare(`SELECT thread_id,side FROM support_messages
      WHERE dest_chat=? AND (sent_id=? OR header_id=? OR id IN (SELECT message_id FROM support_media WHERE sent_id=?)
        OR id IN (SELECT message_id FROM support_text_parts WHERE sent_id=?))`).get(chat,id,id,id,id);
    if (link && (link.side === 'customer') === staff) return findThread(link.thread_id);
    if (staff && chat === adminChat) {
      const old = db.prepare('SELECT chat_id,order_id FROM tg_messages WHERE admin_msg_id=?').get(id);
      if (old) {
        db.prepare('INSERT OR IGNORE INTO support_threads(chat_id,order_id) VALUES (?,?)').run(old.chat_id, old.order_id || '');
        return db.prepare('SELECT * FROM support_threads WHERE chat_id=? AND order_id=?').get(old.chat_id, old.order_id || '');
      }
    }
  }

  const send = (chat_id, text, extra={}) => tgCall('sendMessage', {chat_id, text, disable_web_page_preview:true, ...extra});
  const staffActor = (chat, actor) => !!operator && String(chat?.id) === operator && actor?.id && !actor.is_bot &&
    (chat.type !== 'private' || String(actor.id) === operator);
  const person = t => [t.name, t.username && '@'+t.username].filter(Boolean).join(' · ').replace(/[\r\n]/g,' ') || 'Покупатель';

  // Кнопка не хранит id покупателя. Даже в групповом чате текст получает
  // только адресат конкретной карточки, а приглашение привязано к нажавшему.
  async function prompt(t, actor, replyTo) {
    if (!t || [operator,adminChat].includes(t.chat_id)) return;
    const sent = await send(operator, `Ответ по обращению №${t.id}${t.order_id ? ' · '+t.order_id : ''}\n${person(t)}\n\nОтветьте на это сообщение текстом, фото или файлом.`, {
      reply_markup:{force_reply:true, input_field_placeholder:'Ответить по обращению №'+t.id},
      ...(replyTo ? {reply_parameters:{message_id:replyTo, allow_sending_without_reply:true}} : {}),
    });
    db.prepare('INSERT OR REPLACE INTO support_prompts(chat,prompt,thread_id,actor,expires) VALUES (?,?,?,?,?)')
      .run(operator,sent.message_id,t.id,String(actor.id),Date.now()+7*86400_000);
  }
  async function answerButton(cq) {
    const match = /^help:reply:(\d+)$/.exec(cq.data || '');
    if (!match) return false;
    const msg = cq.message;
    const ticket = staffActor(msg?.chat,cq.from) && db.prepare(`SELECT t.* FROM support_threads t
      JOIN support_messages m ON m.thread_id=t.id WHERE m.id=? AND m.side='customer' AND m.dest_chat=?
      AND (m.header_id=? OR m.sent_id=?)`).get(match[1],operator,msg.message_id,msg.message_id);
    await tgCall('answerCallbackQuery', {callback_query_id:cq.id, ...(!ticket ? {
      text:'Эта кнопка не связана с обращением в чате поддержки.',show_alert:true} : {})}).catch(()=>{});
    if (ticket) await prompt(ticket,cq.from,msg.message_id);
    return true;
  }
  async function replyCommand(msg) {
    if (!staffActor(msg.chat,msg.from) || msg.reply_to_message || !msg.text) return false;
    const match = /^\/reply(?:@\w+)?(?:\s+№?(\d+))?$/i.exec(msg.text.trim());
    if (!match) return false;
    const t = match[1] && db.prepare(`SELECT t.* FROM support_threads t JOIN support_messages m ON m.thread_id=t.id
      WHERE t.id=? AND m.side='customer' AND m.dest_chat=? AND m.sent_id IS NOT NULL LIMIT 1`).get(match[1],operator);
    if (t) await prompt(t,msg.from,msg.message_id);
    else await send(operator,'Укажите номер обращения из сообщения бота. Например, /reply 123');
    return true;
  }

  const buffered = db.prepare('SELECT * FROM support_album_buffer WHERE album_key=? ORDER BY source_id');
  const existing = db.prepare('SELECT * FROM support_messages WHERE album_key=?');
  const earlier = db.prepare('SELECT received FROM support_album_buffer WHERE chat=? AND source_id<? ORDER BY source_id DESC LIMIT 1');
  const activeOrder = chat => db.prepare('SELECT active_order_id FROM tg_users WHERE chat_id=?').get(chat)?.active_order_id || '';
  const already = db.prepare(`SELECT 1 FROM support_messages WHERE source_chat=? AND source_id=?
    UNION ALL SELECT 1 FROM support_media WHERE source_chat=? AND source_id=?
    UNION ALL SELECT 1 FROM support_album_buffer WHERE chat=? AND source_id=? LIMIT 1`);

  function receive(msg) {
    const chat = String(msg.chat.id), staff = chat === operator;
    if (!msg.message_id || msg.from?.is_bot || (staff ? !staffActor(msg.chat,msg.from) : msg.chat.type !== 'private' || chat === adminChat)) return;
    const p = payload(msg);
    if (!p) return;
    const mid = msg.message_id;
    return inTx(() => {
      if (already.get(chat,mid,chat,mid,chat,mid)) return;
      const quoted = quotedThread(chat,msg,staff);
      const album = msg.media_group_id && p.fileId && ['photo','video','audio','document'].includes(p.type);
      // Если следом за альбомом сразу написали текст, не доставляем его раньше фотографий.
      // У одиночного сообщения отдельный ключ и тот же срок ожидания, что у предыдущего.
      const pending = !album && (!staff || quoted) && earlier.get(chat,mid);
      if (album || pending) {
        // Telegram присылает элементы альбома отдельными вебхуками, иногда
        // не по порядку. У оператора только один из них может быть ответом.
        const key = album ? JSON.stringify([chat,String(msg.from?.id || ''),String(msg.media_group_id)])
          : JSON.stringify([chat,mid]);
        const first = !existing.get(key) && !db.prepare('SELECT 1 FROM support_album_buffer WHERE album_key=?').get(key);
        const data = {part:p,staff,thread:quoted?.id,private:msg.chat.type === 'private',single:!album};
        if (!staff) {
          const from = msg.from || {};
          data.from={first_name:from.first_name,last_name:from.last_name,username:from.username};
          data.order = quoted?.order_id ?? activeOrder(chat);
          const order = explicitOrder(p.text);
          if (order) visit(chat,order,data.from);
        }
        db.prepare('INSERT INTO support_album_buffer(album_key,chat,source_id,received,data) VALUES(?,?,?,?,?)')
          .run(key,chat,mid,pending ? pending.received : Date.now(),JSON.stringify(data));
        return first && !staff ? 'customer' : 'album';
      }
      const media = p.fileId ? [p] : [];
      if (staff) {
        if (!quoted) return 'unlinked';
        save(quoted,'operator',p,msg,media);
        return 'operator';
      }
      const order = explicitOrder(p.text) ?? quoted?.order_id ?? activeOrder(chat);
      save(visit(chat,order,msg.from),'customer',p,msg,media);
      return 'customer';
    });
  }

  function gatherAlbums(now) {
    const groups = db.prepare(`SELECT album_key,MAX(received) AS last FROM support_album_buffer
      GROUP BY album_key HAVING last<=? ORDER BY MIN(received),MIN(source_id) LIMIT 50`).all(now-ALBUM_DELAY);
    const warnings = [];
    for (const {album_key:key, last} of groups) inTx(() => {
      const rows = buffered.all(key);
      const chat = rows[0].chat, data = rows.map(r=>JSON.parse(r.data)), head=data[0];
      if (earlier.get(chat,rows[0].source_id)) return;
      const prev = existing.get(key);
      const refs = new Set(data.map(d=>d.thread).filter(Boolean));
      if (prev) refs.add(prev.thread_id);
      // Без явного адресата ничего не отправляем. Даём опоздавшему
      // обновлению со ссылкой на сообщение оператора ещё несколько секунд.
      if (head.staff && !refs.size && now-last < 8000) return;
      db.prepare('DELETE FROM support_album_buffer WHERE album_key=?').run(key);
      if (head.staff !== (chat === operator) || (!head.staff && chat === adminChat)) return;
      if (head.staff && refs.size !== 1) {
        if (head.private || refs.size) warnings.push(chat);
        return;
      }
      const files = rows.map((r,i)=>({...data[i].part,sourceId:r.source_id}));
      const text = files.map(f=>f.text).filter(Boolean).join('\n');
      if (prev) {
        // Редкая запоздавшая часть. История остаётся общей, уже доставленные
        // вложения и заголовок повторно не отправляем.
        for (const file of files) addMedia(prev.id,file,chat,file.sourceId);
        const all = filesFor.all(prev.id);
        db.prepare(`UPDATE support_messages SET type='album',text=?,delivery=CASE WHEN dest_chat='' AND side<>'customer' THEN 'sent' ELSE 'queued' END,retry_at=0,attempts=0 WHERE id=?`)
          .run(all.map(f=>f.caption).filter(Boolean).join('\n'),prev.id);
        return;
      }
      const quoted = refs.size ? findThread([...refs][0]) : null;
      const t = head.staff ? quoted : visit(chat,explicitOrder(text) ?? quoted?.order_id ?? head.order,head.from);
      if (!t) return;
      const source = {chat:{id:chat},message_id:rows[0].source_id};
      const side = head.staff ? 'operator' : 'customer';
      if (head.single) save(t,side,head.part,source,head.part.fileId ? [head.part] : []);
      else save(t,side,{type:files.length>1?'album':files[0].type,text},source,files,key);
    });
    return warnings;
  }

  async function deliver(m) {
    const incoming = m.side === 'customer', chat_id = incoming ? operator : m.dest_chat;
    if (!chat_id || (incoming && m.dest_chat && m.dest_chat !== operator) || (!incoming && [operator, adminChat].includes(chat_id))) {
      throw Object.assign(new Error('Destination changed'), { permanent: true });
    }
    let order = m.order_id ? ' · ' + m.order_id : '';
    const site=webChat(m.chat_id);
    if (incoming && m.order_id && !site) {
      const owned = db.prepare(`SELECT 1 FROM identities i JOIN orders o ON o.user_id=i.user_id
        WHERE i.provider='telegram' AND i.subject=? AND o.id=?`).get(m.source_chat, m.order_id);
      if (!owned) order += ' · владелец не подтверждён';
    }
    const header = incoming
      ? `Vaigame · Обращение №${m.thread_id}${order}\n${person(m)}`
      : `Поддержка Vaigame${order}`;
    const button = incoming ? {reply_markup:{inline_keyboard:[[
      {text:'Ответить', callback_data:'help:reply:'+m.id},
    ]]}} : {};
    if (site) {
      // Сайт хранит вложения локально. Оператор может ответить на уведомление из Telegram.
      const user=webAccount(m.chat_id);
      const n=filesFor.all(m.id).length;
      const title='Vaigame · Сайт · Обращение №'+m.thread_id+order+'\n'+(user?'Покупатель №'+user:'Гость');
      const body=[title,m.text,n?'Вложения в админке ('+n+')':''].filter(Boolean).join('\n\n');
      return {message:await send(chat_id,body,button)};
    }
    const full = header + '\n\n' + m.text;
    if (m.type === 'text' && full.length <= 4096) return {message:await send(chat_id,full,button)};
    const files = filesFor.all(m.id).filter(f=>!f.sent_id).slice(0,SUPPORT_MAX_FILES);
    const noCaption = files.some(f=>f.type==='sticker' || f.type==='video_note');
    let captions = noCaption ? [] : files.map(f=>f.caption);
    if (!incoming && !noCaption && files.length && !m.sent_id) captions[0] = [header,captions[0]].filter(Boolean).join('\n\n');
    const long = captions.some(c=>c.length>1024);
    // sendMediaGroup не принимает клавиатуру. У группы одна тихая карточка
    // с кнопкой и один альбом, ответ возможен на любой его элемент.
    if (!m.header_id && !m.sent_id && (incoming || !files.length || long || noCaption)) {
      const head = await send(chat_id, header, {...button,disable_notification:true});
      if (!head?.message_id) throw new Error('Empty Telegram header');
      db.prepare('UPDATE support_messages SET dest_chat=?,header_id=? WHERE id=?').run(chat_id,head.message_id,m.id);
    }
    if (m.type === 'text' || long) {
      // После раскрытия скрытых ссылок подпись может перестать помещаться.
      // Длинный текст передаём целиком, не повторяя доставленные части при сбое.
      const chunks = textChunks(m.type === 'text' ? m.text : files.map(f=>f.caption).filter(Boolean).join('\n'));
      let sent;
      for (const [seq,text] of chunks.entries()) {
        const old = db.prepare('SELECT sent_id FROM support_text_parts WHERE message_id=? AND seq=?').get(m.id,seq);
        if (old) { sent={message_id:old.sent_id}; continue; }
        sent=await send(chat_id,text);
        if (!sent?.message_id) throw new Error('Empty Telegram text');
        db.prepare('INSERT INTO support_text_parts(message_id,seq,sent_id) VALUES(?,?,?)').run(m.id,seq,sent.message_id);
      }
      if (!files.length) return {message:sent};
      captions=[];
    }
    if (files.length) {
      const results = await sendFiles(tgCall,uploads,chat_id,files,captions);
      return {message:{message_id:results[0].id},files,results};
    }
    if (m.type !== 'other' && !m.source_id) throw Object.assign(new Error('No attachment'), {permanent:true});
    return {message:await tgCall('copyMessage',{chat_id,from_chat_id:m.source_chat,message_id:m.source_id})};
  }

  function delivered(m, {message,files=[],results=[]}) {
    const remove = [];
    inTx(() => {
      for (const [i,f] of files.entries()) {
        const out = results[i], uploaded = f.local_key && out.fileId;
        db.prepare(`UPDATE support_media SET sent_id=?,type=?,file_id=COALESCE(file_id,?),thumbnail=COALESCE(thumbnail,?),
          local_key=CASE WHEN ? THEN NULL ELSE local_key END WHERE id=?`)
          .run(out.id,out.type,out.fileId,out.thumbnail,uploaded ? 1 : 0,f.id);
        if (uploaded) remove.push(f.local_key);
      }
      const more = !webChat(m.chat_id) && db.prepare('SELECT 1 FROM support_media WHERE message_id=? AND sent_id IS NULL').get(m.id);
      db.prepare(`UPDATE support_messages SET delivery=?,dest_chat=?,sent_id=COALESCE(sent_id,?) WHERE id=?`)
        .run(more?'queued':'sent',m.side==='customer'?operator:m.dest_chat,message.message_id,m.id);
    });
    for (const key of remove) uploads.remove(key);
  }

  // Один обработчик на процесс. После перезапуска недоставленные сообщения остаются в очереди.
  let running = false, throttledUntil = 0, lastCleanup = 0;
  async function flush() {
    if (running) return;
    running = true;
    try {
      const now = Date.now();
      if (now-lastCleanup>600_000) {
        uploads.cleanup();
        db.prepare('DELETE FROM support_prompts WHERE expires<?').run(now);
        lastCleanup=now;
      }
      for (const chat of gatherAlbums(now)) {
        await send(chat,'Альбом не отправлен. Нажмите «Ответить» под обращением и прикрепите файлы к ответу.').catch(()=>{});
      }
      if (now < throttledUntil) return;
      for (let i = 0; i < 10; i++) {
        const m = db.prepare(`SELECT m.*,t.chat_id,t.order_id,t.name,t.username FROM support_messages m
          JOIN support_threads t ON t.id=m.thread_id WHERE m.delivery='queued' AND m.retry_at<=?
          AND (m.side<>'customer' OR ?<>'')
          AND NOT EXISTS (SELECT 1 FROM support_messages prev WHERE prev.thread_id=m.thread_id AND prev.id<m.id
            AND prev.delivery='queued' AND (prev.side='customer')=(m.side='customer'))
          ORDER BY m.id LIMIT 1`).get(Date.now(), operator);
        if (!m) break;
        let sent;
        try {
          sent = await deliver(m);
          if (!sent?.message?.message_id) throw new Error('Empty Telegram response');
        } catch (e) {
          const failed = e.permanent || [400, 403].includes(e.tgStatus) || m.attempts >= 11;
          const delay = Math.max(e.retryAfter || 0, Math.min(3600, 5 * 2 ** m.attempts));
          db.prepare(`UPDATE support_messages SET attempts=attempts+1, delivery=?, retry_at=? WHERE id=?`)
            .run(failed ? 'failed' : 'queued', Date.now() + delay * 1000, m.id);
          console.warn('support delivery', m.id, failed ? 'failed' : 'retry', e.tgStatus || 'network');
          if (failed && m.side === 'operator' && operator === m.source_chat) {
            await send(operator, `Ответ по обращению №${m.thread_id} не доставлен. Проверьте переписку в админке.`).catch(() => {});
          }
          if (e.tgStatus === 429) { throttledUntil = Date.now() + delay * 1000; break; }
          continue;
        }
        delivered(m,sent);
      }
    } finally { running = false; }
  }

  const latest = `FROM support_threads t LEFT JOIN support_messages m ON m.id=(
    SELECT max(id) FROM support_messages WHERE thread_id=t.id AND folded_into IS NULL)`;
  const needsReply = "t.closed=0 AND (m.side='customer' OR m.delivery='failed')";
  const count = () => db.prepare(`SELECT COUNT(*) n ${latest} WHERE ${needsReply}`).get().n;
  // Кто ждёт ответа и с какого времени: первое сообщение клиента после последнего нашего.
  const waiting = () => db.prepare(`SELECT t.id, coalesce((SELECT min(created_at) FROM support_messages WHERE thread_id=t.id AND side='customer'
      AND folded_into IS NULL AND id>coalesce((SELECT max(id) FROM support_messages WHERE thread_id=t.id AND side<>'customer' AND folded_into IS NULL),0)),m.created_at) since
    ${latest} WHERE ${needsReply}`).all();
  db.function('support_lower', value => (value || '').toLowerCase());

  function list(params) {
    const q = (params.get('q') || '').trim().toLowerCase().slice(0, 120);
    const filter = params.get('filter');
    const where = filter === 'waiting' ? needsReply : filter === 'closed' ? 't.closed=1'
      : filter === 'visit' ? 'm.id IS NULL AND t.closed=0' : filter === 'active' ? 'm.id IS NOT NULL AND t.closed=0' : '1';
    const offset = Math.max(0, parseInt(params.get('offset')) || 0);
    const rows = db.prepare(`SELECT t.id,t.order_id,t.chat_id,t.updated_at,t.closed,t.username,
        coalesce(nullif(t.name,''),u.name,'Покупатель') name, m.id last_id,m.side,m.delivery,m.type,substr(m.text,1,100) preview,
        (SELECT COUNT(*) FROM support_media WHERE message_id=m.id) file_count,
        o.id IS NOT NULL AND (o.user_id IS i.user_id OR t.chat_id='web:u:'||o.user_id) verified, o.status order_status
      ${latest}
      LEFT JOIN identities i ON i.provider='telegram' AND i.subject=t.chat_id
      LEFT JOIN users u ON u.id=i.user_id LEFT JOIN orders o ON o.id=t.order_id
      WHERE (m.id IS NOT NULL OR t.chat_id NOT LIKE 'web:%') AND (${where}) AND (?='' OR instr(support_lower(concat_ws(' ',t.id,t.chat_id,t.order_id,t.name,t.username,u.name)),?)>0
        OR EXISTS(SELECT 1 FROM support_messages x WHERE x.thread_id=t.id AND instr(support_lower(x.text),?)>0))
      ORDER BY t.closed ASC, m.id IS NULL ASC, t.updated_at DESC, m.id DESC, t.id DESC LIMIT 51 OFFSET ?`)
      .all(q, q, q, offset);
    const visible=rows.slice(0,50).map(t=>webChat(t.chat_id)
      ? {...t,site:true,accountId:webAccount(t.chat_id),chat_id:null} : t);
    return { threads: visible, more: rows.length > 50, configured: !!operator, waiting: count() };
  }

  function history(id, before) {
    if (!findThread(id)) throw httpError(404, 'Обращение не найдено.');
    const rows = db.prepare(`SELECT id,side,type,text,file_name,delivery,created_at
      FROM support_messages WHERE thread_id=? AND folded_into IS NULL AND id<? ORDER BY id DESC LIMIT 61`)
      .all(id,Number(before) || Number.MAX_SAFE_INTEGER);
    const messages = rows.slice(0,60).reverse().map(m=>{
      // В API только локальные идентификаторы. Секрет бота, пути и file_id остаются на сервере.
      const files = filesFor.all(m.id).map(f=>({
        id:f.id, type:f.type, name:f.file_name, size:f.size, preview:canPreview(f),
        tooLarge:f.size>SUPPORT_LIMIT, available:f.size<=SUPPORT_LIMIT && !!(f.file_id || f.local_key),
      }));
      return {...m,files,has_file:files.length>0,file_name:files[0]?.name || m.file_name};
    });
    return {messages,more:rows.length>60};
  }

  // Первым пишет магазин — из карточки клиента в CRM. Вызывать внутри транзакции: сообщение и запись в карточке
  // сохраняются вместе. chat — привязанный Telegram клиента или чат его аккаунта на сайте (web:u:<id>).
  function compose(chat, name, text) {
    const t = db.prepare(`INSERT INTO support_threads(chat_id,order_id,name,username) VALUES(?,'',?,'')
      ON CONFLICT(chat_id,order_id) DO UPDATE SET closed=0 RETURNING *`).get(chat, name);
    return { thread:t.id, id:save(t,'admin',{type:'text',text},null) };
  }

  function action(id, body, actor) {
    return inTx(() => {
      const t = findThread(id);
      if (!t) throw httpError(404, 'Обращение не найдено.');
      if (lastId(id) !== body.lastId || !!t.closed !== body.closed) throw httpError(409, 'Обращение изменилось. Проверьте последние сообщения.', 'SUPPORT_CHANGED');
      if (body.action === 'reply') {
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (t.closed) throw httpError(409, 'Сначала откройте обращение.');
        const files = uploads.claim(id,actor,body.uploads ?? [],body.asFiles===true);
        if ((!text && !files.length) || text.length>4000) throw httpError(400,'Напишите ответ до 4000 символов или прикрепите файлы.');
        if (files.length) files[0].text=text;
        return {id:save(t,'admin',{type:files.length>1 ? 'album' : files[0]?.type || 'text',text},null,files)};
      }
      if (!['close', 'open'].includes(body.action)) throw httpError(400, 'Неизвестное действие.');
      db.prepare('UPDATE support_threads SET closed=? WHERE id=?').run(body.action === 'close' ? 1 : 0, id);
      return { ok: true };
    });
  }

  const web=createWebSupport({db,inTx,httpError,uploads,save,history,fileOf});
  return { web, isWeb:id=>webChat(findThread(id)?.chat_id), visit: (...args) => inTx(() => visit(...args)), receive, flush, count, waiting, compose, list, history, action, uploads, fileOf, answerButton, replyCommand };
}
