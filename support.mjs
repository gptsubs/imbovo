// Личные сообщения бота. Чат операторов не даёт прав на изменение заказов.
// SQLite хранит историю и очередь доставки. Сетевые вызовы всегда после COMMIT.
const mediaTypes = ['photo', 'animation', 'video', 'audio', 'voice', 'video_note', 'sticker', 'document'];
function payload(msg) {
  const type = mediaTypes.find(k => msg[k]);
  const file = type === 'photo' ? msg.photo.at(-1) : msg[type];
  const text = msg.text || msg.caption || '';
  if (type) return { type, text, fileId: file?.file_id || null, fileName: file?.file_name || null };
  if (text) return { type: 'text', text };
  if (msg.contact || msg.location || msg.venue || msg.poll || msg.dice || msg.game) return { type: 'other', text: '' };
  return null; // служебные события Telegram
}

export function createSupport({ db, inTx, tgCall, operator, adminChat, httpError }) {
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
  const lastId = id => db.prepare('SELECT max(id) id FROM support_messages WHERE thread_id=?').get(id).id || 0;
  function save(t, side, p, msg) {
    const dest = side === 'customer' ? operator : t.chat_id;
    if (dest && (side === 'customer' ? t.chat_id === dest : dest === operator || dest === adminChat)) {
      throw httpError(409, 'Нельзя отправить обращение самому оператору.');
    }
    const result = db.prepare(`INSERT INTO support_messages
      (thread_id,side,source_chat,source_id,type,text,file_id,file_name,dest_chat)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(t.id, side, msg ? String(msg.chat.id) : null, msg?.message_id ?? null,
      p.type, p.text, p.fileId || null, p.fileName || null, dest);
    db.prepare("UPDATE support_threads SET closed=0, updated_at=datetime('now') WHERE id=?").run(t.id);
    return Number(result.lastInsertRowid);
  }

  // Ключ ответа состоит из чата получателя и id сообщения бота внутри этого чата.
  // Ответ на собственное сообщение, чужую пересылку или незнакомый id не маршрутизируем.
  function quotedThread(chat, msg, staff) {
    const id = msg.reply_to_message?.message_id;
    if (!id) return;
    const link = db.prepare(`SELECT thread_id,side FROM support_messages
      WHERE dest_chat=? AND (sent_id=? OR header_id=?)`).get(chat, id, id);
    if (link && (link.side === 'customer') === staff) return findThread(link.thread_id);
    if (staff && chat === adminChat) {
      const old = db.prepare('SELECT chat_id,order_id FROM tg_messages WHERE admin_msg_id=?').get(id);
      if (old) {
        db.prepare('INSERT OR IGNORE INTO support_threads(chat_id,order_id) VALUES (?,?)').run(old.chat_id, old.order_id || '');
        return db.prepare('SELECT * FROM support_threads WHERE chat_id=? AND order_id=?').get(old.chat_id, old.order_id || '');
      }
    }
  }

  function receive(msg) {
    const chat = String(msg.chat.id), staff = chat === operator;
    if (!msg.message_id || msg.from?.is_bot || (!staff && (msg.chat.type !== 'private' || chat === adminChat))) return;
    const p = payload(msg);
    if (!p) return;
    return inTx(() => {
      if (db.prepare('SELECT 1 FROM support_messages WHERE source_chat=? AND source_id=?').get(chat, msg.message_id)) return;
      const quoted = quotedThread(chat, msg, staff);
      if (staff) {
        if (!quoted) return 'unlinked';
        save(quoted, 'operator', p, msg);
        return 'operator';
      }
      const explicit = p.text.match(/\bVG-[A-F0-9]{6,10}\b/i)?.[0].toUpperCase();
      const order = explicit ?? quoted?.order_id ?? db.prepare('SELECT active_order_id FROM tg_users WHERE chat_id=?').get(chat)?.active_order_id ?? '';
      const t = visit(chat, order, msg.from);
      save(t, 'customer', p, msg);
      return 'customer';
    });
  }

  const send = (chat_id, text) => tgCall('sendMessage', { chat_id, text, disable_web_page_preview: true });
  async function deliver(m) {
    const incoming = m.side === 'customer', chat_id = incoming ? operator : m.dest_chat;
    if (!chat_id || (incoming && m.dest_chat && m.dest_chat !== operator) || (!incoming && [operator, adminChat].includes(chat_id))) {
      throw Object.assign(new Error('Destination changed'), { permanent: true });
    }
    let order = m.order_id ? ' · ' + m.order_id : '';
    if (incoming && m.order_id) {
      const owned = db.prepare(`SELECT 1 FROM identities i JOIN orders o ON o.user_id=i.user_id
        WHERE i.provider='telegram' AND i.subject=? AND o.id=?`).get(m.source_chat, m.order_id);
      if (!owned) order += ' · владелец не подтверждён';
    }
    const who = [m.name, m.username && '@' + m.username].filter(Boolean).join(' · ').replace(/[\r\n]/g, ' ');
    const header = incoming
      ? `Vaigame · Обращение №${m.thread_id}${order}\n${who || 'Покупатель'}\nНажмите «Ответить», чтобы написать клиенту.`
      : `Поддержка Vaigame${order}`;
    const full = header + '\n\n' + m.text;
    if (m.type === 'text' && full.length <= 4096) return send(chat_id, full);
    if (!m.header_id) {
      const head = await send(chat_id, header);
      db.prepare('UPDATE support_messages SET dest_chat=?,header_id=? WHERE id=?').run(chat_id, head.message_id, m.id);
    }
    if (m.type === 'text') return send(chat_id, m.text);
    if (m.file_id) {
      const suffix = m.type.split('_').map(s => s[0].toUpperCase() + s.slice(1)).join('');
      return tgCall('send' + suffix, { chat_id, [m.type]: m.file_id, ...(m.text ? { caption: m.text } : {}) });
    }
    return tgCall('copyMessage', { chat_id, from_chat_id: m.source_chat, message_id: m.source_id });
  }

  // Один обработчик на процесс. После перезапуска недоставленные сообщения остаются в очереди.
  let running = false, throttledUntil = 0;
  async function flush() {
    if (running || Date.now() < throttledUntil) return;
    running = true;
    try {
      for (let i = 0; i < 10; i++) {
        const m = db.prepare(`SELECT m.*,t.order_id,t.name,t.username FROM support_messages m
          JOIN support_threads t ON t.id=m.thread_id WHERE m.delivery='queued' AND m.retry_at<=?
          AND (m.side<>'customer' OR ?<>'')
          AND NOT EXISTS (SELECT 1 FROM support_messages prev WHERE prev.thread_id=m.thread_id AND prev.id<m.id
            AND prev.delivery='queued' AND (prev.side='customer')=(m.side='customer'))
          ORDER BY m.id LIMIT 1`).get(Date.now(), operator);
        if (!m) break;
        let sent;
        try {
          sent = await deliver(m);
          if (!sent?.message_id) throw new Error('Empty Telegram response');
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
        db.prepare(`UPDATE support_messages SET delivery='sent',dest_chat=?,sent_id=? WHERE id=?`)
          .run(m.side === 'customer' ? operator : m.dest_chat, sent.message_id, m.id);
      }
    } finally { running = false; }
  }

  const latest = `FROM support_threads t LEFT JOIN support_messages m ON m.id=(
    SELECT max(id) FROM support_messages WHERE thread_id=t.id)`;
  const needsReply = "t.closed=0 AND (m.side='customer' OR m.delivery='failed')";
  const count = () => db.prepare(`SELECT COUNT(*) n ${latest} WHERE ${needsReply}`).get().n;
  db.function('support_lower', value => (value || '').toLowerCase());

  function list(params) {
    const q = (params.get('q') || '').trim().toLowerCase().slice(0, 120);
    const filter = params.get('filter');
    const where = filter === 'waiting' ? needsReply : filter === 'closed' ? 't.closed=1'
      : filter === 'visit' ? 'm.id IS NULL AND t.closed=0' : filter === 'active' ? 'm.id IS NOT NULL AND t.closed=0' : '1';
    const offset = Math.max(0, parseInt(params.get('offset')) || 0);
    const rows = db.prepare(`SELECT t.id,t.order_id,t.chat_id,t.updated_at,t.closed,t.username,
        coalesce(nullif(t.name,''),u.name,'Покупатель') name, m.id last_id,m.side,m.delivery,m.type,substr(m.text,1,100) preview,
        o.id IS NOT NULL AND o.user_id IS i.user_id verified, o.status order_status
      ${latest}
      LEFT JOIN identities i ON i.provider='telegram' AND i.subject=t.chat_id
      LEFT JOIN users u ON u.id=i.user_id LEFT JOIN orders o ON o.id=t.order_id
      WHERE (${where}) AND (?='' OR instr(support_lower(concat_ws(' ',t.id,t.chat_id,t.order_id,t.name,t.username,u.name)),?)>0
        OR EXISTS(SELECT 1 FROM support_messages x WHERE x.thread_id=t.id AND instr(support_lower(x.text),?)>0))
      ORDER BY t.closed ASC, m.id IS NULL ASC, t.updated_at DESC, m.id DESC, t.id DESC LIMIT 51 OFFSET ?`)
      .all(q, q, q, offset);
    return { threads: rows.slice(0, 50), more: rows.length > 50, configured: !!operator, waiting: count() };
  }

  function history(id, before) {
    if (!findThread(id)) throw httpError(404, 'Обращение не найдено.');
    const messages = db.prepare(`SELECT id,side,type,text,file_name,file_id IS NOT NULL has_file,delivery,created_at
      FROM support_messages WHERE thread_id=? AND id<? ORDER BY id DESC LIMIT 61`).all(id, Number(before) || Number.MAX_SAFE_INTEGER);
    return { messages: messages.slice(0, 60).reverse(), more: messages.length > 60 };
  }

  function action(id, body) {
    return inTx(() => {
      const t = findThread(id);
      if (!t) throw httpError(404, 'Обращение не найдено.');
      if (lastId(id) !== body.lastId || !!t.closed !== body.closed) throw httpError(409, 'Обращение изменилось. Проверьте последние сообщения.');
      if (body.action === 'reply') {
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text || text.length > 4000) throw httpError(400, 'Введите ответ до 4000 символов.');
        if (t.closed) throw httpError(409, 'Сначала откройте обращение.');
        return { id: save(t, 'admin', { type: 'text', text }) };
      }
      if (!['close', 'open'].includes(body.action)) throw httpError(400, 'Неизвестное действие.');
      db.prepare('UPDATE support_threads SET closed=? WHERE id=?').run(body.action === 'close' ? 1 : 0, id);
      return { ok: true };
    });
  }

  return { visit: (...args) => inTx(() => visit(...args)), receive, flush, count, list, history, action };
}
