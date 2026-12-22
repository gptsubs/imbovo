// CRM для админов: показатели магазина, клиенты, задачи и подсказки, на что сделать упор.
// Считается по заказам, аккаунтам и переписке, которые уже есть в базе. Свои таблицы — только то, чего в магазине
// не было: этап работы с клиентом, ответственный, дата связи, заметки, задачи и скрытые подсказки.
// Заказы, балансы и аккаунты модуль не меняет.
import { focusList } from './crm-focus.mjs';

const MIN = 60e3, HOUR = 3600e3, DAY = 864e5;
const LOST_AFTER = 30 * MIN; // столько живёт счёт: раньше заказ не считаем брошенным
export const IDLE_DAYS = 30; // не покупал дольше — «давно не покупали»
export const STAGES = ['', 'work', 'wait', 'closed', 'quiet', 'skip'];
const DONE = ['closed', 'quiet', 'skip']; // с клиентом закончили, напоминать о нём не нужно

const ms = s => s ? Date.parse(String(s).replace(' ', 'T') + 'Z') : 0;
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const isDay = s => /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

export function createCrm({ db, inTx, httpError, sql, sourceOf, games, visits, spend = () => null, signals = () => ({}),
  compose = null, telegram = false, eventOf = () => null, now = Date.now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_clients (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      stage TEXT NOT NULL DEFAULT '', owner INTEGER, next_on TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')), updated_by INTEGER
    );
    CREATE TABLE IF NOT EXISTS crm_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, admin_id INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('note','contact','message')), text TEXT NOT NULL,
      message_id INTEGER, req TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS crm_notes_user ON crm_notes(user_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS crm_notes_req ON crm_notes(req) WHERE req IS NOT NULL;
    CREATE TABLE IF NOT EXISTS crm_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, focus TEXT, owner INTEGER, due_on TEXT, req TEXT,
      created_by INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), done_by INTEGER, done_at TEXT
    );
    CREATE INDEX IF NOT EXISTS crm_tasks_open ON crm_tasks(due_on) WHERE done_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS crm_tasks_focus ON crm_tasks(focus) WHERE focus IS NOT NULL AND done_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS crm_tasks_req ON crm_tasks(req) WHERE req IS NOT NULL;
    CREATE TABLE IF NOT EXISTS crm_focus (key TEXT PRIMARY KEY, until TEXT NOT NULL, admin_id INTEGER NOT NULL);
  `);
  const q = s => db.prepare(s);
  const fail = (text, status = 400) => { throw httpError(status, text); };
  const text = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
  const reqKey = v => /^[\w-]{8,64}$/.test(String(v || '')) ? String(v) : null;

  // ───────── Люди и покупки ─────────
  // Корзина — одна покупка. Заказы на 0 ₽ (призы, оплата бонусами) в продажи не входят.
  function load() {
    const S = sql(), t = now();
    const people = new Map(q(`SELECT u.id, u.name, u.email, u.created_at at, u.last_seen_at seen, u.src, u.is_banned banned, u.admin_note note,
        (SELECT i.subject FROM identities i WHERE i.user_id=u.id AND i.provider='telegram' LIMIT 1) tg,
        c.stage, c.owner, c.next_on nextOn, c.updated_at touched
      FROM users u LEFT JOIN crm_clients c ON c.user_id=u.id WHERE u.is_admin=0`).all()
      .map(u => [u.id, { ...u, at: ms(u.at), seen: ms(u.seen), stage: u.stage || '', touched: ms(u.touched), all: [], reviews: 0 }]));
    const paid = new Map(q(`SELECT o.id, ${S.money} ${S.from} GROUP BY o.id`).all('0', '9').map(r => [r.id, r]));
    const checkouts = new Map();
    for (const o of q(`SELECT o.id, o.user_id uid, o.game_id game, o.title, o.status, o.created_at at, o.src, COALESCE(o.cart_id, o.id) buy,
        o.payment_id IS NOT NULL opened, o.amount + COALESCE(a.amount, 0) sum
      FROM orders o LEFT JOIN order_adjustments a ON a.order_id=o.id AND a.state='paid'
      WHERE o.amount>0 ORDER BY o.created_at, o.rowid`).all()) {
      const p = people.get(o.uid);
      if (!p) continue;
      let b = checkouts.get(o.buy);
      if (!b) { b = { id: o.buy, at: ms(o.at), src: o.src || p.src, lines: [] }; checkouts.set(o.buy, b); p.all.push(b); }
      const m = paid.get(o.id);
      b.lines.push({ id: o.id, game: o.game, title: o.title, status: o.status, sum: o.sum, opened: !!o.opened,
        paid: !!m, known: !!m?.nCost, profit: m?.profit || 0 });
    }
    for (const b of checkouts.values()) {
      const got = b.lines.filter(l => l.paid);
      b.paid = got.length > 0;
      b.sum = sum(b.paid ? got : b.lines, l => l.sum);
      b.known = got.filter(l => l.known).length;
      b.profit = sum(got, l => l.profit);
      b.open = !b.paid && b.lines.every(l => l.status === 'pending');
      b.opened = b.lines.some(l => l.opened);
    }
    for (const r of q('SELECT user_id uid, COUNT(*) n FROM reviews GROUP BY user_id').all()) if (people.has(r.uid)) people.get(r.uid).reviews = r.n;
    for (const p of people.values()) {
      p.buys = p.all.filter(b => b.paid);
      // Пять заказов за минуту без единой оплаты — перебор, а не покупатель.
      const burst = !p.buys.length && p.all.some((b, i) => p.all[i + 4]?.at - b.at < MIN);
      p.out = p.stage === 'skip' ? 'skip' : p.buys.length ? '' : p.banned ? 'ban' : burst ? 'bot' : '';
      p.lost = p.out ? [] : lostOf(p.all, t);
      p.kind = p.out ? 'skip' : p.buys.length > 1 ? 'regular' : p.buys.length ? 'once' : p.lost.length ? 'unpaid' : p.all.length ? 'open' : 'none';
      const last = p.buys.at(-1);
      p.idle = !!last && t - last.at > IDLE_DAYS * DAY;
      // Брошенный заказ, с которым ещё не закончили. Купил потом что угодно — вернулся сам; закрыли клиента,
      // а он снова не оплатил, — снова в списке.
      const drop = p.lost.at(-1);
      p.drop = drop && t - drop.at < 30 * DAY && !(last?.at > drop.at) && !(DONE.includes(p.stage) && p.touched >= drop.at) ? drop : null;
    }
    return [...people.values()];
  }
  const same = (a, b) => a.lines.some(l => b.lines.some(k => k.game === l.game));
  // Несколько неоплаченных заказов на одну игру за сутки — одна попытка. Оплатил ту же игру следом (или только что) — не потеря.
  function lostOf(list, t) {
    const out = [];
    for (const b of list) {
      if (!b.open || t - b.at < LOST_AFTER) continue;
      if (list.some(x => x.paid && same(x, b) && x.at > b.at - HOUR && x.at < b.at + 7 * DAY)) continue;
      const prev = out.findLast(x => b.at - x.at < DAY && same(x, b));
      if (prev) Object.assign(prev, { id: b.id, at: b.at, sum: b.sum, lines: b.lines, tries: prev.tries + 1, opened: prev.opened || b.opened });
      else out.push({ id: b.id, at: b.at, sum: b.sum, lines: b.lines, tries: 1, opened: b.opened });
    }
    return out;
  }
  const titleOf = b => b.lines.length > 1 ? `Корзина: ${b.lines[0].title} и ещё ${b.lines.length - 1}` : b.lines[0].title;

  // ───────── Показатели за период ─────────
  // Люди считаются по одному разу, без админов, заблокированных без покупок, ботов и отмеченных «Не клиент».
  function figures(people, A, B) {
    const inside = t => t >= A && t < B;
    const f = { regs: 0, ordered: 0, buyers: 0, repeat: 0, buys: 0, orders: 0, known: 0, revenue: 0, profit: 0,
      lost: 0, lostSum: 0, lostOpened: 0, minus: [], games: new Map(), sources: new Map() };
    const row = (map, key) => map.get(key) || map.set(key, { regs: 0, ordered: new Set(), buyers: new Set(), buys: 0, orders: 0, known: 0, revenue: 0, profit: 0 }).get(key);
    const add = (r, l) => { r.orders++; r.revenue += l.sum; r.profit += l.profit; if (l.known) r.known++; };
    for (const p of people) {
      if (p.out) continue;
      if (inside(p.at)) { f.regs++; row(f.sources, sourceOf(p.src)).regs++; }
      const made = p.all.filter(b => inside(b.at)), got = made.filter(b => b.paid);
      if (made.length) f.ordered++;
      if (got.length) f.buyers++;
      if (got.some(b => p.buys[0] !== b)) f.repeat++;
      for (const b of made) {
        const from = row(f.sources, sourceOf(b.src));
        from.ordered.add(p.id);
        for (const l of b.lines) row(f.games, l.game).ordered.add(p.id);
        if (!b.paid) continue;
        f.buys++; from.buys++; from.buyers.add(p.id);
        for (const l of b.lines.filter(x => x.paid)) {
          const g = row(f.games, l.game);
          g.buyers.add(p.id);
          for (const r of [f, from, g]) add(r, l);
          if (l.known && l.profit < 0) f.minus.push(l);
        }
        for (const g of new Set(b.lines.filter(l => l.paid).map(l => l.game))) row(f.games, g).buys++;
      }
      const lost = p.lost.filter(b => inside(b.at));
      if (lost.length) { f.lost++; f.lostSum += sum(lost, b => b.sum); if (lost.some(b => b.opened)) f.lostOpened++; }
    }
    return f;
  }
  // Сколько клиент ждёт ответа: от первого сообщения без ответа до нашего. Переписка самих админов — проверки.
  function answers(A, B) {
    const waits = [], since = new Map();
    for (const m of q(`SELECT m.thread_id t, m.side, m.created_at at FROM support_messages m JOIN support_threads t ON t.id=m.thread_id
      WHERE m.folded_into IS NULL AND m.created_at>=? AND t.chat_id NOT IN (
        SELECT 'web:u:'||id FROM users WHERE is_admin=1
        UNION ALL SELECT i.subject FROM identities i JOIN users u ON u.id=i.user_id WHERE i.provider='telegram' AND u.is_admin=1)
      ORDER BY m.thread_id, m.id`).all(new Date(A).toISOString().slice(0, 19).replace('T', ' '))) {
      if (m.side === 'customer') { if (!since.has(m.t)) since.set(m.t, ms(m.at)); continue; }
      const at = since.get(m.t);
      if (at != null && at >= A && at < B) waits.push(ms(m.at) - at);
      since.delete(m.t);
    }
    waits.sort((a, b) => a - b);
    return { n: waits.length, median: waits.length ? waits[waits.length >> 1] : null };
  }
  const rated = (A, B) => q(`SELECT COUNT(*) n, AVG(rating) avg FROM reviews r WHERE r.created_at>=? AND r.created_at<?
    AND r.user_id NOT IN (SELECT id FROM users WHERE is_admin=1)`).get(A, B);

  // ───────── Посещения ─────────
  // Дни периода из подписи статистики (местное время, конец не включается) — в вопрос для Метрики.
  function span(from, to, today) {
    const cut = to.slice(11, 16) !== '00:00';
    const last = cut ? to.slice(0, 10) : new Date(Date.parse(to.slice(0, 10)) - DAY).toISOString().slice(0, 10);
    return { from: from.slice(0, 10), to: last < today ? last : today, ...(cut ? { before: `${to.slice(0, 10)} ${to.slice(11, 16)}:00` } : {}) };
  }

  // Обзор. wait — дождаться Метрики; без него отвечаем сразу тем, что уже в памяти, а страница спросит ещё раз.
  // P — выбранный период, M — последние 30 дней (по ним подсказки), W — последние 7 полных дней и столько же до них.
  async function overview({ period: P, month: M, week: W, wait = false }) {
    const today = P.info.now.slice(0, 10);
    const ask = { cur: span(P.info.from, P.info.to, today), month: span(M.info.from, M.info.to, today),
      week: { ...span(W.info.from, W.info.to, today), short: true }, before: { ...span(W.info.cmpFrom, W.info.cmpTo, today), short: true },
      ...(P.info.cmpFrom ? { prev: { ...span(P.info.cmpFrom, P.info.cmpTo, today), short: true } } : {}) };
    if (visits.on && wait) await Promise.allSettled(Object.values(ask).map(r => visits.read(r)));
    const V = Object.fromEntries(Object.entries(ask).map(([k, r]) => [k, visits.on ? visits.peek(r) : { data: null }]));
    const error = Object.values(V).map(v => v.error).find(Boolean) || null;
    const state = !visits.on ? 'off' : !wait && Object.values(V).some(v => v.stale) ? 'loading' : error ? 'error' : 'ok';

    const people = load();
    const A = ms(P.A), B = ms(P.B);
    const cur = figures(people, A, B), prev = P.cA ? figures(people, ms(P.cA), ms(P.cB)) : null;
    const month = P.A === M.A && P.B === M.B ? cur : figures(people, ms(M.A), ms(M.B));
    const list = games(), pageOf = new Map([...list.values()].map(g => [g.path, g.id]));
    const byGame = data => {
      const out = new Map();
      for (const [path, n] of data?.pages || []) if (pageOf.has(path)) out.set(pageOf.get(path), { people: n, ...data.entry.get(path) });
      return out;
    };
    const seen = V.cur.data, onPage = byGame(seen);
    const ads = spend(ask.cur.from, ask.cur.to), adsMonth = spend(ask.month.from, ask.month.to);
    const flat = (r, x = {}) => ({ regs: r?.regs || 0, ordered: r?.ordered.size || 0, buyers: r?.buyers.size || 0, buys: r?.buys || 0,
      orders: r?.orders || 0, known: r?.known || 0, revenue: r?.revenue || 0, profit: Math.round(r?.profit || 0), ...x });
    const keys = (a, b) => [...new Set([...(a?.keys() || []), ...b.keys()])];
    const pack = (f, v, from, to) => {
      const r = rated(from, to), a = answers(ms(from), ms(to));
      return { people: v?.people ?? null, visits: v?.visits ?? null, regs: f.regs, ordered: f.ordered, buyers: f.buyers, repeat: f.repeat, buys: f.buys,
        orders: f.orders, known: f.known, revenue: f.revenue, profit: Math.round(f.profit), lost: f.lost, lostSum: f.lostSum,
        reviews: r.n, rating: r.n ? Math.round(r.avg * 10) / 10 : null, answers: a.n, answerMs: a.median };
    };
    const buyers = people.filter(p => !p.out && p.buys.length);
    const s = signals();
    const focus = focusList({ people, month, visits: V.month.data, pages: byGame(V.month.data), games: list, spend: adsMonth?.sum ?? null,
      week: V.week.data, before: V.before.data, answers: answers(ms(M.A), ms(M.B)), today, now: now(), from7: ms(W.A) + DAY, ...s });
    const hidden = new Set(q(`SELECT key FROM crm_focus WHERE until>datetime('now')`).all().map(r => r.key));
    const tasked = new Set(q('SELECT focus FROM crm_tasks WHERE focus IS NOT NULL AND done_at IS NULL').all().map(r => r.focus));
    return {
      period: P.info, visits: { state, error: state === 'error' ? error : null },
      cur: pack(cur, seen, P.A, P.B), prev: prev && pack(prev, V.prev?.data, P.cA, P.cB),
      all: { buyers: buyers.length, repeat: buyers.filter(p => p.buys.length > 1).length },
      waiting: s.support?.length || 0,
      ads: ads && { sum: ads.sum, at: ads.at },
      games: keys(onPage, cur.games).map(id => flat(cur.games.get(id), { id, name: list.get(id)?.name || id, path: list.get(id)?.path || null,
        people: onPage.get(id)?.people ?? (seen ? 0 : null), seconds: onPage.get(id)?.seconds ?? null, bounce: onPage.get(id)?.bounce ?? null })),
      sources: keys(seen?.sources, cur.sources).map(group => flat(cur.sources.get(group), { group,
        people: seen ? seen.sources.get(group)?.people || 0 : null, spend: group === 'Яндекс Директ' && ads ? ads.sum : null })),
      focus: { buys: month.buys, hidden: focus.filter(x => hidden.has(x.key)).map(x => ({ key: x.key, title: x.title })),
        items: focus.filter(x => !hidden.has(x.key)).map(x => ({ ...x, tasked: tasked.has(x.key) })) },
      admins: admins(), due: due(today),
    };
  }

  // ───────── Клиенты ─────────
  const SEGMENTS = {
    all: p => !p.out,
    due: (p, today) => !p.out && !!p.nextOn && p.nextOn <= today && !DONE.includes(p.stage),
    unpaid: p => !!p.drop,
    once: p => p.kind === 'once',
    regular: p => p.kind === 'regular',
    idle: p => !p.out && p.idle,
    noreview: p => !p.out && !p.reviews && p.buys.some(b => b.lines.some(l => l.status === 'done')),
    none: p => p.kind === 'none',
    skip: p => !!p.out,
  };
  const lastAt = p => Math.max(p.at, p.all.at(-1)?.at || 0);
  const SORTS = {
    recent: (a, b) => lastAt(b) - lastAt(a),
    spent: (a, b) => sum(b.buys, x => x.sum) - sum(a.buys, x => x.sum) || lastAt(b) - lastAt(a),
    lost: (a, b) => (b.drop?.sum || 0) - (a.drop?.sum || 0) || lastAt(b) - lastAt(a),
    next: (a, b) => (a.nextOn || '9').localeCompare(b.nextOn || '9') || lastAt(b) - lastAt(a),
  };
  const iso = t => t ? new Date(t).toISOString() : null;
  function brief(p) {
    const last = p.all.at(-1);
    return {
      id: p.id, name: p.name, email: p.email || null, telegram: telegram && !!p.tg, kind: p.kind, out: p.out, idle: p.idle,
      buys: p.buys.length, spent: sum(p.buys, b => b.sum), profit: Math.round(sum(p.buys, b => b.profit)),
      known: sum(p.buys, b => b.known), orders: sum(p.buys, b => b.lines.filter(l => l.paid).length),
      drop: p.drop && { sum: p.drop.sum, at: iso(p.drop.at), title: titleOf(p.drop), tries: p.drop.tries, opened: p.drop.opened },
      last: last && { id: last.id, title: titleOf(last), sum: last.sum, at: iso(last.at), paid: last.paid, status: last.lines[0].status },
      source: sourceOf(p.src || p.all[0]?.src), at: iso(p.at), seen: iso(p.seen), stage: p.stage, owner: p.owner, nextOn: p.nextOn || null,
    };
  }
  function clients({ segment = 'all', search = '', sort = '', offset = 0, today }) {
    if (!Object.hasOwn(SEGMENTS, segment)) segment = 'all';
    if (!Object.hasOwn(SORTS, sort)) sort = { unpaid: 'lost', due: 'next' }[segment] || 'recent'; // пока порядок не выбрали
    const people = load(), pick = SEGMENTS[segment];
    const needle = String(search).trim().toLowerCase();
    // Поиск во «Всех» находит и тех, кто отмечен «Не клиент».
    let rows = needle && pick === SEGMENTS.all ? people : people.filter(p => pick(p, today));
    if (needle) rows = rows.filter(p => [p.id, p.name, p.email, p.tg, p.note, ...p.all.flatMap(b => [b.id, ...b.lines.map(l => l.id)])]
      .join(' ').toLowerCase().includes(needle));
    rows.sort(SORTS[sort]);
    const from = Math.max(0, Math.trunc(Number(offset)) || 0);
    return { rows: rows.slice(from, from + 100).map(brief), total: rows.length, sort,
      counts: Object.fromEntries(Object.entries(SEGMENTS).map(([k, f]) => [k, people.filter(p => f(p, today)).length])), admins: admins(), due: due(today) };
  }
  function person(id) {
    return load().find(p => p.id === Number(id)) || fail('Клиент не найден.', 404);
  }
  function card(id) {
    const p = person(id);
    const names = new Map(q('SELECT id, name FROM users WHERE id IN (SELECT admin_id FROM crm_notes WHERE user_id=?)').all(p.id).map(a => [a.id, a.name]));
    const notes = q('SELECT id, admin_id, kind, text, message_id, created_at FROM crm_notes WHERE user_id=? ORDER BY id DESC LIMIT 200').all(p.id);
    const sentBy = new Map(notes.filter(n => n.message_id).map(n => [n.message_id, names.get(n.admin_id)]));
    const lost = new Set(p.lost.map(b => b.id));
    const log = [
      { at: iso(p.at), kind: 'reg' },
      ...p.all.map(b => ({ at: iso(b.at), kind: 'order', id: b.id, sum: b.sum, paid: b.paid, lost: lost.has(b.id), opened: b.opened,
        lines: b.lines.map(l => ({ id: l.id, title: l.title, sum: l.sum, status: l.status })) })),
      ...q('SELECT created_at, rating, text FROM reviews WHERE user_id=?').all(p.id).map(r => ({ at: iso(ms(r.created_at)), kind: 'review', rating: r.rating, text: r.text })),
      ...q(`SELECT m.id, m.side, m.type, m.text, m.delivery, m.created_at, m.thread_id FROM support_messages m JOIN support_threads t ON t.id=m.thread_id
        WHERE m.folded_into IS NULL AND t.chat_id IN (?, ?) ORDER BY m.id DESC LIMIT 60`).all(p.tg || '-', 'web:u:' + p.id)
        .map(m => ({ at: iso(ms(m.created_at)), kind: m.side === 'customer' ? 'in' : 'out', text: m.text, file: m.type !== 'text',
          failed: m.delivery === 'failed', thread: m.thread_id, by: sentBy.get(m.id) || null })),
      ...notes.filter(n => n.kind !== 'message').map(n => ({ at: iso(ms(n.created_at)), kind: n.kind, text: n.text, note: n.id, by: names.get(n.admin_id) || null })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    return { client: { ...brief(p), avg: p.buys.length ? Math.round(sum(p.buys, b => b.sum) / p.buys.length) : 0, note: p.note || '',
      reviews: p.reviews, banned: !!p.banned, event: eventOf(p.id) }, log: log.slice(0, 200), tasks: taskRows('t.user_id=? AND t.done_at IS NULL', p.id), admins: admins() };
  }

  const admins = () => q('SELECT id, name FROM users WHERE is_admin=1 ORDER BY id').all();
  const ownerOf = v => v == null || v === '' ? null : admins().some(a => a.id === Number(v)) ? Number(v) : fail('Ответственным может быть только админ.');
  const dayOf = v => v == null || v === '' ? null : isDay(String(v)) ? String(v) : fail('Укажите дату.');
  function put(id, { stage, owner, nextOn }, admin) {
    q(`INSERT INTO crm_clients(user_id, stage, owner, next_on, updated_by) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET
      stage=excluded.stage, owner=excluded.owner, next_on=excluded.next_on, updated_by=excluded.updated_by, updated_at=datetime('now')`)
      .run(id, stage, owner, DONE.includes(stage) ? null : nextOn, admin.id);
  }
  function update(id, body, admin) {
    const p = person(id), next = { stage: p.stage, owner: p.owner, nextOn: p.nextOn };
    if ('stage' in body) next.stage = STAGES.includes(body.stage) ? body.stage : fail('Неизвестный этап.');
    if ('owner' in body) next.owner = ownerOf(body.owner);
    if ('nextOn' in body) next.nextOn = dayOf(body.nextOn);
    // Назначили ответственного или день связи — клиент в работе. День связи возвращает и того, с кем закончили.
    if (!('stage' in body) && ((body.owner || body.nextOn) && !next.stage || body.nextOn && DONE.includes(next.stage))) next.stage = 'work';
    put(p.id, next, admin);
    return { name: p.name, was: p.stage, stage: next.stage };
  }
  // Связались с клиентом: ждём ответа, а ответственный — тот, кто написал.
  const contacted = (p, admin) => put(p.id, { stage: ['', 'work', 'closed'].includes(p.stage) ? 'wait' : p.stage, owner: p.owner ?? admin.id, nextOn: p.nextOn }, admin);
  const known = req => req && q('SELECT id FROM crm_notes WHERE req=?').get(req);
  function addNote(id, body, admin) {
    const p = person(id), value = text(body.text, 2000), req = reqKey(body.req);
    if (!value) fail(body.kind === 'contact' ? 'Напишите, где связались и о чём договорились.' : 'Напишите заметку.');
    const kind = body.kind === 'contact' ? 'contact' : 'note';
    return inTx(() => {
      if (known(req)) return { repeated: true };
      q('INSERT INTO crm_notes(user_id, admin_id, kind, text, req) VALUES(?,?,?,?,?)').run(p.id, admin.id, kind, value, req);
      if (kind === 'contact') contacted(p, admin);
      return { ok: true };
    });
  }
  function dropNote(id) {
    const n = q(`SELECT user_id uid FROM crm_notes WHERE id=? AND kind<>'message'`).get(Number(id)) || fail('Заметка уже удалена.', 404);
    q('DELETE FROM crm_notes WHERE id=?').run(Number(id));
    return n.uid;
  }
  // Сообщение клиенту уходит через поддержку: переписка остаётся в одном месте, ответ придёт туда же.
  function message(id, body, admin) {
    const p = person(id), value = text(body.text, 3000), req = reqKey(body.req);
    if (!value) fail('Напишите сообщение.');
    if (!compose) fail('Поддержка не подключена.', 503);
    const tg = body.channel === 'telegram';
    if (tg && !(telegram && p.tg)) fail('У клиента не привязан Telegram.', 409);
    if (!tg && body.channel !== 'site') fail('Выберите, куда отправить.');
    if (!tg && p.banned) fail('Аккаунт заблокирован, чат на сайте клиент не увидит.', 409);
    if (p.stage === 'quiet') fail('Клиент отмечен «Не беспокоить». Смените этап, если пишете по его вопросу.', 409);
    return inTx(() => {
      if (known(req)) return { repeated: true };
      const sent = compose(tg ? String(p.tg) : 'web:u:' + p.id, p.name, value);
      q(`INSERT INTO crm_notes(user_id, admin_id, kind, text, message_id, req) VALUES(?,?,'message','',?,?)`).run(p.id, admin.id, sent.id, req);
      contacted(p, admin);
      return { thread: sent.thread, name: p.name };
    });
  }

  // ───────── Задачи ─────────
  const taskRows = (where, ...a) => q(`SELECT t.id, t.title, t.note, t.owner, t.due_on dueOn, t.created_at at, t.done_at doneAt, t.user_id clientId,
      u.name client, d.name doneBy FROM crm_tasks t LEFT JOIN users u ON u.id=t.user_id LEFT JOIN users d ON d.id=t.done_by
    WHERE ${where} ORDER BY t.done_at DESC, t.due_on IS NULL, t.due_on, t.id DESC LIMIT 300`).all(...a)
    .map(t => ({ ...t, at: iso(ms(t.at)), doneAt: iso(ms(t.doneAt)) }));
  const tasks = today => ({ open: taskRows('t.done_at IS NULL'), done: taskRows('t.done_at IS NOT NULL').slice(0, 50), admins: admins(), due: due(today) });
  function addTask(body, admin) {
    const title = text(body.title, 200) || fail('Напишите, что сделать.'), req = reqKey(body.req), focus = text(body.focus, 80) || null;
    const client = body.clientId ? person(body.clientId).id : null;
    return inTx(() => {
      const old = req && q('SELECT id FROM crm_tasks WHERE req=?').get(req) || focus && q('SELECT id FROM crm_tasks WHERE focus=? AND done_at IS NULL').get(focus);
      if (old) return { id: old.id, repeated: true };
      return { id: Number(q('INSERT INTO crm_tasks(title, note, user_id, focus, owner, due_on, req, created_by) VALUES(?,?,?,?,?,?,?,?)')
        .run(title, text(body.note, 1000), client, focus, ownerOf(body.owner), dayOf(body.dueOn), req, admin.id).lastInsertRowid), title };
    });
  }
  function editTask(id, body, admin) {
    const t = q('SELECT * FROM crm_tasks WHERE id=?').get(Number(id)) || fail('Задача уже удалена.', 404);
    if (body.delete === true) { q('DELETE FROM crm_tasks WHERE id=?').run(t.id); return { title: t.title, deleted: true }; }
    const next = { title: 'title' in body ? text(body.title, 200) || fail('Напишите, что сделать.') : t.title,
      owner: 'owner' in body ? ownerOf(body.owner) : t.owner, due: 'dueOn' in body ? dayOf(body.dueOn) : t.due_on };
    const done = typeof body.done === 'boolean' ? body.done : !!t.done_at;
    // Пока задача была закрыта, по той же подсказке могли завести новую: возвращаем эту без привязки.
    const focus = done || !t.focus || !q('SELECT 1 FROM crm_tasks WHERE focus=? AND done_at IS NULL AND id<>?').get(t.focus, t.id) ? t.focus : null;
    q(`UPDATE crm_tasks SET title=?, owner=?, due_on=?, focus=?, done_by=CASE WHEN ? THEN COALESCE(done_by, ?) END,
      done_at=CASE WHEN ? THEN COALESCE(done_at, datetime('now')) END WHERE id=?`).run(next.title, next.owner, next.due, focus, done ? 1 : 0, admin.id, done ? 1 : 0, t.id);
    return { title: next.title, ...(done !== !!t.done_at ? { done } : {}) };
  }

  // Значок на вкладке и строка в утренней сводке: задачи и клиенты, до которых дошёл срок.
  function due(today) {
    return { tasks: q('SELECT COUNT(*) n FROM crm_tasks WHERE done_at IS NULL AND due_on<=?').get(today).n,
      contacts: q(`SELECT COUNT(*) n FROM crm_clients c JOIN users u ON u.id=c.user_id WHERE u.is_admin=0 AND c.next_on<=? AND c.stage NOT IN ('closed','quiet','skip')`).get(today).n };
  }
  function hide(key, days, admin) {
    key = text(key, 80) || fail('Не выбрана подсказка.');
    days = Math.max(0, Math.min(90, Math.round(Number(days) || 0)));
    if (days) q(`INSERT INTO crm_focus(key, until, admin_id) VALUES(?, datetime('now', '+'||?||' days'), ?) ON CONFLICT(key) DO UPDATE SET until=excluded.until, admin_id=excluded.admin_id`).run(key, days, admin.id);
    else q('DELETE FROM crm_focus WHERE key=?').run(key);
    return { days };
  }
  return { overview, clients, card, update, addNote, dropNote, message, tasks, addTask, editTask, due, hide };
}
