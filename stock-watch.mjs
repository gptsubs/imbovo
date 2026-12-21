// Подписка принадлежит личному чату Telegram. Сайт видит её только через
// подтверждённую привязку. Ссылка запуска бота не даёт прав на аккаунт.
import { randomBytes } from 'node:crypto';
import { slugOf, validGameSlug } from './seo.mjs';

// Известные публичные адреса до запуска уведомлений, включая Brawl Stars.
// В дальнейшем запоминаем только то, что действительно было на витрине.
const previous = new Set([
  'arknights-endfield', 'brawl-stars', 'bullet-echo', 'crossout-mobile', 'eggy-party',
  'farlight-84', 'honor-of-kings', 'hsr', 'kingshot', 'lords-mobile', 'love-and-deepspace',
  'modern-strike', 'modern-warships', 'pixel-gun-3d', 'pubg-new-state', 'r6-mobile',
  'state-of-survival', 'stumble-guys', 'telegram-stars', 'whiteout-survival',
]);
const LIMIT = 40;
const TTL = 30 * 60_000;
const gamePath = (g, pid = '') => '/' + slugOf(g) + (pid ? '?p=' + encodeURIComponent(pid) : '');
const label = (g, p) => p ? g.name + ' · ' + p.title : g.name;
const visible = (g, p) => !g.hidden && !p.hidden && p.price > 0;
const available = (g, p) => visible(g, p) && !p.soldOut;
const privateChat = chat => /^[1-9]\d{0,18}$/.test(chat);
const shortage = 'Слишком много подписок. Отмените ненужные в «Моих подписках».';

// Публичного флага soldOut для отправки мало. При загрузке прайса или
// неполадке поставщика он может быть снят, хотя подтверждения ещё нет.
export function confirmedLot(row, activationReady = () => false) {
  if (!row || row.hidden || row.noStock) return false;
  if (!row.offers?.length) return true; // ручная выдача
  return row.offers.some(x => x.use && x.ready && x.available && x.costRub > 0 &&
    x.payable !== false && (!row.pick || row.pick === x.sid) &&
    (x.sid !== 'byprice' || activationReady(x.ref)));
}

export function createStockWatch({ db, inTx, inventory, confirmed, bot, base, telegram, httpError,
  recover = true, now = Date.now, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stock_listed (
      game TEXT NOT NULL, pkg TEXT NOT NULL, retired INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(game, pkg)
    );
    CREATE TABLE IF NOT EXISTS stock_links (
      token TEXT PRIMARY KEY, game TEXT NOT NULL, pkg TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS stock_expiry ON stock_links(expires);
    CREATE TABLE IF NOT EXISTS stock_watches (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, game TEXT NOT NULL, pkg TEXT NOT NULL,
      created INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'active', retry INTEGER NOT NULL DEFAULT 0,
      UNIQUE(chat, game, pkg)
    );
    CREATE INDEX IF NOT EXISTS stock_queue ON stock_watches(state, retry, game, pkg);
  `);
  const sql = s => db.prepare(s);
  // При обрыве после передачи запроса Telegram мы не знаем, дошло ли
  // сообщение. Повторять автоматически опасно. Показываем это в админке.
  if (recover) {
    sql("UPDATE stock_watches SET state='unknown' WHERE state='sending'").run();
    sql("DELETE FROM stock_watches WHERE state='checking'").run();
  }
  const identity = user => {
    const chat = user && sql("SELECT subject FROM identities WHERE provider='telegram' AND user_id=?").get(user.id)?.subject;
    return privateChat(chat) ? String(chat) : '';
  };
  const enabled = (game, pkg = '') => !!sql('SELECT 1 FROM stock_listed WHERE game=? AND pkg=? AND retired=0').get(game, pkg);
  const eligible = g => !g.partner && !g.deleted && validGameSlug(slugOf(g));
  const live = g => !g.hidden && (g.custom || g.packages.some(p => available(g, p)));
  const waiting = g => eligible(g) && !live(g) && enabled(g.id);

  function sync() {
    const games = inventory().games.filter(eligible);
    const current = new Map(games.map(g => [g.id, g]));
    inTx(() => {
      const remember = sql('INSERT OR IGNORE INTO stock_listed(game,pkg) VALUES(?,?)');
      const first = !sql('SELECT 1 FROM stock_listed LIMIT 1').get();
      for (const g of games) {
        const published = !g.hidden && (g.custom || g.packages.some(p => visible(g, p)));
        if (published || (first && previous.has(g.id))) remember.run(g.id, '');
        if (published) {
          sql('UPDATE stock_listed SET retired=0 WHERE game=? AND retired=1').run(g.id);
          for (const p of g.packages) if (visible(g, p)) remember.run(g.id, p.id);
        }
      }
      // Удалённые товары и игры больше не принимают заявки. Простое
      // скрытие сохраняет подписки и адреса уже опубликованных товаров.
      for (const { game, pkg } of sql('SELECT game,pkg FROM stock_listed').all()) {
        const g = current.get(game);
        if (g && (!pkg || g.packages.some(p => p.id === pkg))) continue;
        for (const table of ['stock_listed', 'stock_watches', 'stock_links'])
          sql(`DELETE FROM ${table} WHERE game=? AND pkg=?`).run(game, pkg);
      }
    });
  }
  function pages() {
    return inventory().games.filter(waiting).map(g => ({
      id: g.id, name: g.name, cat: g.cat, icon: g.icon, iconUrl: g.iconUrl,
      packages: g.packages.filter(p => visible(g, p)).map(({id, title}) => ({id, title})),
    }));
  }
  function target(game, pkg, games = inventory().games) {
    const g = games.find(x => x.id === game && eligible(x));
    if (!g || !enabled(game) || !enabled(game, pkg)) return null;
    const p = pkg ? g.packages.find(x => x.id === pkg) : null;
    if (pkg && !p) return null;
    return { game, pkg, name: label(g, p), path: gamePath(g, pkg), available: p ? available(g, p) : !!live(g) };
  }
  function retire(game, retired) {
    const g = inventory().games.find(x => x.id === game);
    if (!g?.hidden || typeof retired !== 'boolean' || !sql("SELECT 1 FROM stock_listed WHERE game=? AND pkg=''").get(game))
      throw httpError(409, 'Настройка доступна только для ранее опубликованной скрытой игры.');
    inTx(() => {
      sql("UPDATE stock_listed SET retired=? WHERE game=? AND pkg=''").run(+retired, game);
      if (retired) {
        sql('DELETE FROM stock_links WHERE game=?').run(game);
        sql('DELETE FROM stock_watches WHERE game=?').run(game);
      }
    });
  }

  function list(chat) {
    if (!chat) return [];
    const rows = sql("SELECT id,game,pkg,state FROM stock_watches WHERE chat=? AND state!='checking' ORDER BY id DESC").all(chat);
    if (!rows.length) return [];
    const games = inventory().games;
    return rows.flatMap(r => {
      const t = target(r.game, r.pkg, games);
      return t ? [{ id: r.id, name: t.name, path: t.path, game: r.game, pkg: r.pkg, uncertain: r.state === 'unknown' }] : [];
    });
  }
  function profile(user) {
    const chat = identity(user);
    return { linked: !!chat, items: list(chat) };
  }
  function cancel(chat, id) {
    return !!chat && !!sql('DELETE FROM stock_watches WHERE chat=? AND id=?').run(chat, id).changes;
  }
  function demand() {
    const games = inventory().games;
    const rows = sql(`SELECT game,pkg,COUNT(*) AS people, SUM(state='unknown') AS uncertain
      FROM stock_watches WHERE state!='checking' GROUP BY game,pkg ORDER BY people DESC,game,pkg`).all();
    const items = rows.map(r => ({ ...r, name: target(r.game, r.pkg, games)?.name || r.game }));
    const total = sql("SELECT COUNT(DISTINCT chat) AS n FROM stock_watches WHERE state!='checking'").get().n;
    const hidden = sql("SELECT game,retired FROM stock_listed WHERE pkg=''").all().flatMap(r => {
      const g = games.find(g => g.id === r.game && g.hidden);
      return g ? [{ id: g.id, name: g.name, path: gamePath(g), retired: !!r.retired }] : [];
    });
    return { total, items, hidden };
  }

  function link(t) {
    const token = randomBytes(18).toString('base64url');
    sql('INSERT INTO stock_links(token,game,pkg,expires) VALUES(?,?,?,?)').run(token, t.game, t.pkg, now() + TTL);
    return { url: `https://t.me/${bot}?start=stock_${token}` };
  }
  const menu = { text: 'Мои подписки', callback_data: 'stock:list' };
  const remove = id => ({ text: 'Отписаться', callback_data: 'stock:del:' + id });
  const send = (chat, text, rows = []) => telegram('sendMessage', {
    chat_id: chat, text, ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}),
  });
  const purchase = path => ({ text: 'Перейти к покупке', url: base + path });
  function register(chat, t, check) {
    return inTx(() => {
      const row = sql('SELECT id,state FROM stock_watches WHERE chat=? AND game=? AND pkg=?').get(chat, t.game, t.pkg);
      if (row && row.state !== 'unknown') return { ...row, duplicate: true };
      if (row) cancel(chat, row.id);
      if (sql('SELECT COUNT(*) AS n FROM stock_watches WHERE chat=?').get(chat).n >= LIMIT) return null;
      const state = check ? 'checking' : 'active';
      const id = sql('INSERT INTO stock_watches(chat,game,pkg,created,state) VALUES(?,?,?,?,?)').run(chat, t.game, t.pkg, now(), state).lastInsertRowid;
      return { id, state };
    });
  }
  function confirmation(chat, t, id) {
    return send(chat, `🔔 ${t.name}\n\nНапишем один раз, когда ${t.pkg ? 'товар появится' : 'появятся товары'} в продаже. Отменить подписку можно здесь или командой /subscriptions.`, [[remove(id), menu]]);
  }
  async function subscribe(user, game, pkg) {
    if (!bot) throw httpError(503, 'Уведомления Telegram временно недоступны.');
    const t = target(game, pkg);
    if (!t) throw httpError(404, 'Подписка на этот товар недоступна.');
    if (t.available) return { available: true, path: t.path };
    const chat = identity(user);
    if (!chat) return link(t);
    const rec = register(chat, t, true);
    if (!rec) throw httpError(409, shortage);
    if (rec.duplicate) {
      if (rec.state === 'checking') throw httpError(409, 'Уже проверяем связь с Telegram. Подождите несколько секунд.');
      return { id: rec.id };
    }
    try {
      await confirmation(chat, t, rec.id);
    } catch {
      cancel(chat, rec.id);
      return link(t);
    }
    if (!sql("UPDATE stock_watches SET state='active' WHERE id=? AND state='checking'").run(rec.id).changes)
      throw httpError(409, 'Подписка отменена.');
    return { id: rec.id };
  }

  async function show(chat, page = 0, prefix = '') {
    const items = list(chat);
    if (!items.length) return send(chat, prefix + 'Активных подписок нет. Откройте нужную игру на сайте и нажмите «Уведомить о поступлении».', [[{ text: 'Открыть Vaigame', url: base }]]);
    page = Math.min(page, Math.floor((items.length - 1) / 5));
    const rows = items.slice(page * 5, page * 5 + 5).map(i => [
      { text: i.name.slice(0, 40), url: base + i.path }, remove(i.id),
    ]);
    const nav = [];
    if (page) nav.push({ text: '← Назад', callback_data: 'stock:list:' + (page - 1) });
    if ((page + 1) * 5 < items.length) nav.push({ text: 'Далее →', callback_data: 'stock:list:' + (page + 1) });
    if (nav.length) rows.push(nav);
    return send(chat, prefix + 'Мои подписки · ' + items.length + '\nНажмите на название, чтобы открыть страницу товара.', rows);
  }
  async function handle(update) {
    const cb = update.callback_query;
    const msg = cb ? cb.message : update.message;
    const text = msg?.text?.trim() || '';
    const cmd = text.match(/^\/start(?:@\w+)?\s+stock_([a-zA-Z0-9_-]+)$/);
    if (cb ? !String(cb.data).startsWith('stock:') : !cmd && !/^\/subscriptions(?:@\w+)?$/i.test(text)) return false;
    const chat = String(msg?.chat?.id || '');
    if (msg?.chat?.type !== 'private' || !privateChat(chat) || String((cb || msg).from?.id) !== chat) return true;
    if (cb) {
      const del = cb.data.match(/^stock:del:(\d+)$/);
      const page = cb.data.match(/^stock:list(?::(\d+))?$/);
      const result = del ? cancel(chat, del[1]) ? 'Подписка отменена.' : 'Этой подписки уже нет.' : '';
      await telegram('answerCallbackQuery', { callback_query_id: cb.id, ...(result ? { text: result } : {}) }).catch(() => {});
      if (page || del) await show(chat, Number(page?.[1] || 0), result ? result + '\n\n' : '');
      return true;
    }
    if (!cmd) { await show(chat); return true; }
    const token = sql('DELETE FROM stock_links WHERE token=? AND expires>? RETURNING game,pkg').get(cmd[1], now());
    const t = token && target(token.game, token.pkg);
    if (!t) await send(chat, 'Ссылка уже использована или устарела. Проверьте «Мои подписки» или нажмите кнопку на сайте ещё раз.', [[menu]]);
    else if (t.available) await send(chat, t.name + ' уже в продаже!', [[purchase(t.path)]]);
    else {
      const rec = register(chat, t, false);
      if (!rec) await send(chat, shortage, [[menu]]);
      else await confirmation(chat, t, rec.id);
    }
    return true;
  }

  let busy = false, revision = 0, blockedUntil = 0;
  function changed() { ++revision; }
  async function tick() {
    if (busy || !bot || blockedUntil > now()) return;
    busy = true;
    try {
      sql('DELETE FROM stock_links WHERE expires<=?').run(now());
      const jobs = sql(`SELECT DISTINCT game FROM stock_watches WHERE state='active' AND retry<=?`).all(now());
      if (!jobs.length) return;
      const version = revision;
      const games = inventory().games;
      const checks = jobs.map(({game}) => games.find(g => g.id === game)).filter(g => g && live(g) && enabled(g.id));
      if (!checks.length) return;
      const ready = confirmed();
      let left = 25;
      for (const g of checks) {
        const products = g.packages.filter(p => available(g, p) && ready(g.id, p.id));
        if (!products.length && !(g.custom && ready(g.id, ''))) continue;
        const ids = new Set(['', ...products.map(p => p.id)]);
        const chats = new Map();
        for (const rec of sql(`SELECT id,chat,pkg FROM stock_watches WHERE game=? AND state='active' AND retry<=? ORDER BY id`).all(g.id, now())) {
          if (!ids.has(rec.pkg)) continue;
          if (!chats.has(rec.chat)) chats.set(rec.chat, []);
          chats.get(rec.chat).push(rec);
        }
        // Одно сообщение на игру даже при пересечении подписок.
        for (const [chat, recs] of chats) {
          if (version !== revision || left-- <= 0) return;
          const claim = sql("UPDATE stock_watches SET state='sending' WHERE id=? AND state='active'");
          // До пяти прямых ссылок в сообщении. Остальные номиналы
          // остаются в очереди до отправки собственной ссылки.
          const batch = inTx(() => recs.slice(0, 5).filter(r => claim.run(r.id).changes));
          if (!batch.length) continue;
          const wanted = new Set(batch.map(r => r.pkg));
          const selected = products.filter(p => wanted.has(p.id));
          const offers = wanted.has('') ? selected.concat(products.filter(p => !wanted.has(p.id))) : selected;
          const rows = offers.slice(0, 5).map(p => [purchase(gamePath(g, p.id))]);
          const lines = offers.slice(0, 5).map(p => '• ' + p.title + ' — ' + (p.sale ?? p.price).toLocaleString('ru-RU') + ' ₽');
          if (offers.length < 2) {
            if (!rows.length) rows.push([purchase(gamePath(g))]);
          } else {
            rows.forEach(([b], i) => { b.text = offers[i].title.slice(0, 34) + ' · ' + (offers[i].sale ?? offers[i].price) + ' ₽'; });
            rows.push([{ text: 'Все товары игры', url: base + gamePath(g) }]);
          }
          rows.push([menu]);
          const text = [`🎉 ${g.name} снова в наличии!`, '', ...lines, '', 'Это разовое уведомление. Подписка завершена.'].join('\n');
          let state = '', retry = 0;
          try {
            await send(chat, text, rows);
          } catch (e) {
            if (e.tgStatus === 429 || e.tgStatus >= 500) {
              state = 'active';
              retry = now() + Math.max(30, e.retryAfter || 0) * 1000;
              if (e.tgStatus === 429) blockedUntil = retry;
            } else if (e.tgStatus !== 403) {
              state = 'unknown';
              console.warn('stock: нет подтверждения отправки', e.tgStatus || 'network');
            }
          }
          inTx(() => {
            for (const { id } of batch) {
              if (state) sql("UPDATE stock_watches SET state=?,retry=? WHERE id=? AND state='sending'").run(state, retry, id);
              else cancel(chat, id);
            }
          });
          if (blockedUntil > now()) return;
          await pause(140);
        }
      }
    } finally { busy = false; }
  }
  return { sync, pages, target, retire, demand, profile, unsubscribe: (user, id) => cancel(identity(user), id),
    subscribe, handle, tick, changed };
}
