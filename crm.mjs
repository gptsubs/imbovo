// CRM для админов: деньги, срочные случаи, неоплаты, задачи и клиенты.
// Считается по заказам, аккаунтам и переписке, которые уже есть в базе. Свои таблицы — только то, чего в магазине не было:
// этап работы с клиентом, заметки, задачи с историей, скрытые гипотезы и ответы платёжки (crm-facts.mjs).
// Заказы, балансы и аккаунты модуль не меняет. Все суммы внутри — в копейках, время — по Москве.
import { attention, attempt, answers, CATS, catHint, intents, LOST, talks, waitingNow, waysOf } from './crm-cases.mjs';
import { createFacts } from './crm-facts.mjs';
import { focusList, weakPages } from './crm-focus.mjs';
import { biggest, createMoney, PAID, shift, split, totals } from './crm-money.mjs';
import * as report from './crm-report.mjs';
import { createTasks } from './crm-tasks.mjs';
import { iso, kop, ms, mskDay, num, persons, sum } from './crm-text.mjs';
import { audience, DIRECT, UNKNOWN } from './crm-visits.mjs';

const MIN = 60e3, DAY = 864e5;
export const IDLE_DAYS = 30; // не покупал дольше — «давно не покупали»
export const STAGES = ['', 'work', 'wait', 'closed', 'quiet', 'skip'];
const DONE = ['closed', 'quiet', 'skip']; // с клиентом закончили, напоминать о нём не нужно
const DIRECT_ADS = 'Яндекс Директ';

const isDay = s => /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const dots = d => d.split('-').slice(1).reverse().join('.');

export function createCrm({ db, inTx, httpError, sourceOf, games, visits, spend = () => null, signals = () => ({}), compose = null, telegram = false, eventOf = () => null,
  feePct = () => 0, rate = () => 0, supplierName = x => x, lotNow = () => null, lotsOf = () => [], facts = null, sync = null, now = Date.now }) {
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
  facts ||= createFacts({ db, inTx, now });
  const money = createMoney({ db, feePct, rate });
  const q = s => db.prepare(s);
  const fail = (text, status = 400, code) => { throw httpError(status, text, code); };
  const text = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
  const reqKey = v => /^[\w-]{8,64}$/.test(String(v || '')) ? String(v) : null;
  const admins = () => q('SELECT id, name FROM users WHERE is_admin=1 ORDER BY id').all();
  const names = () => new Map(q(`SELECT id, name FROM users WHERE is_admin=1 OR id IN (SELECT admin_id FROM crm_task_log UNION SELECT admin_id FROM crm_notes UNION SELECT owner FROM crm_tasks)`).all().map(a => [a.id, a.name]));
  const ownerOf = v => v == null || v === '' ? null : admins().some(a => a.id === Number(v)) ? Number(v) : fail('Ответственным может быть только админ.');
  const today = () => mskDay(now());
  // Срок и день связи назначают вперёд. Дату, которая уже стояла, оставить можно, даже если она прошла.
  const dayOf = (v, was = null) => v == null || v === '' ? null : !isDay(String(v)) ? fail('Укажите дату.') : String(v) < today() && String(v) !== was ? fail('Эта дата уже прошла.') : String(v);

  // ───────── Снимок: люди, покупки, деньги, переписка ─────────
  // Корзина — одна покупка. Заказы на 0 ₽ (призы, оплата бонусами) и проверочные оплаты в продажи не входят, админы — тоже.
  // Но приз или заказ за бонусы ждёт выдачи наравне с остальными: он есть в byRow и waits.
  function load() {
    const t = now(), F = facts.load(), every = money.rows(F), allRows = every.filter(r => !r.free), byRow = new Map(every.map(r => [r.id, r]));
    const people = new Map(q(`SELECT u.id, u.name, u.email, u.created_at at, u.last_seen_at seen, u.src, u.is_banned banned, u.admin_note note,
        (SELECT i.subject FROM identities i WHERE i.user_id=u.id AND i.provider='telegram' LIMIT 1) tg,
        c.stage, c.owner, c.next_on nextOn, c.updated_at touched
      FROM users u LEFT JOIN crm_clients c ON c.user_id=u.id WHERE u.is_admin=0`).all()
      .map(u => [u.id, { ...u, at: ms(u.at), seen: ms(u.seen), stage: u.stage || '', touched: ms(u.touched), all: [], reviews: 0 }]));
    for (const r of every) r.src ||= people.get(r.uid)?.src || null; // у заказа метки нет — берём ту, с которой человек пришёл
    const checkouts = new Map(), statOrders = [];
    F.orders = new Map();
    F.topups = new Map(q('SELECT t.id, t.user_id uid, t.status, t.payment_id payment, u.is_admin admin FROM topups t JOIN users u ON u.id=t.user_id').all().map(x => [x.id, { ...x, admin: !!x.admin }]));
    for (const o of q(`SELECT o.id, o.user_id uid, o.cart_id cart, o.game_id game, o.package_id pkg, o.title, o.status, o.created_at at, o.src, o.ym_uid ym, o.payment_id payment, o.amount,
        o.amount + COALESCE(a.amount, 0) sum, u.is_admin admin
      FROM orders o JOIN users u ON u.id=o.user_id LEFT JOIN order_adjustments a ON a.order_id=o.id AND a.state='paid' ORDER BY o.created_at, o.rowid`).all()) {
      const info = { id: o.id, uid: o.uid, status: o.status, admin: !!o.admin }, at = ms(o.at), test = String(o.payment || '').startsWith('test-');
      F.orders.set(o.id, info);
      if (o.cart && !F.orders.has(o.cart)) F.orders.set(o.cart, info);
      if (!(o.amount > 0)) continue;
      if (PAID.has(o.status)) statOrders.push({ id: o.id, uid: o.uid, at, sum: Math.round(o.sum * 100), admin: !!o.admin, test });
      const p = people.get(o.uid);
      if (!p || test) continue;
      const key = o.cart || o.id;
      let b = checkouts.get(key);
      if (!b) { b = { id: key, at, src: o.src || p.src, ym: o.ym || null, manual: String(o.payment || '').startsWith('manual-'), lines: [] }; checkouts.set(key, b); p.all.push(b); }
      b.lines.push({ id: o.id, game: o.game, pkg: o.pkg, title: o.title, status: o.status, sum: o.sum, payment: o.payment, row: byRow.get(o.id) || null });
    }
    for (const b of checkouts.values()) {
      // paid — деньги приходили; kept — покупка состоялась, деньги не вернули.
      const got = b.lines.filter(l => l.row && !l.row.dispute), kept = got.filter(l => !l.row.full);
      b.paid = got.length > 0; b.kept = kept.length > 0;
      b.paidAt = b.paid ? Math.min(...got.map(l => l.row.paidAt)) : 0;
      b.sum = sum(b.paid ? got : b.lines, l => l.sum);
      b.title = titleOf(b);
      b.known = kept.filter(l => l.row.result != null).length; b.result = sum(got, l => l.row.result ?? 0);
      b.open = !b.paid && b.lines.every(l => l.status === 'pending');
      b.try = attempt(b, F);
      // Счёт истёк, и магазин отменил заказ сам: покупка всё равно сорвалась. Отмену админом видно по событию manual_status, её неоплатой не считаем.
      b.gone = !b.paid && !b.open && b.try.state !== 'PAID' && b.lines.every(l => l.status === 'canceled' && !F.events.get(l.id)?.some(e => e.kind === 'manual_status'));
    }
    for (const r of q('SELECT user_id uid, COUNT(*) n FROM reviews GROUP BY user_id').all()) if (people.has(r.uid)) people.get(r.uid).reviews = r.n;
    // Последнее, что мы отправили клиенту из CRM, не дошло: разговора не было.
    const unsent = new Set(q(`SELECT n.user_id uid FROM crm_notes n JOIN support_messages m ON m.id=n.message_id WHERE m.delivery='failed'
      AND n.id=(SELECT MAX(id) FROM crm_notes WHERE user_id=n.user_id AND kind IN ('message','contact'))`).all().map(r => r.uid));
    for (const p of people.values()) {
      p.unsent = unsent.has(p.id);
      p.buys = p.all.filter(b => b.kept);
      p.ym = p.all.find(b => b.ym)?.ym || null;
      // Пять заказов за минуту без единой оплаты — перебор, а не покупатель. Блокировка покупателя его прошлых оплат не отменяет.
      const paid = p.all.some(b => b.paid), burst = !paid && p.all.some((b, i) => p.all[i + 4]?.at - b.at < MIN);
      p.out = p.stage === 'skip' ? 'skip' : paid ? '' : p.banned ? 'ban' : burst ? 'bot' : '';
      p.intents = p.out ? [] : intents(p.all, F, t);
      p.lost = p.intents.filter(i => LOST.has(i.cat));
      p.kind = p.out ? 'skip' : p.buys.length > 1 ? 'regular' : p.buys.length ? 'once' : p.lost.length ? 'unpaid' : p.all.length ? 'open' : 'none';
      const last = p.buys.at(-1), drop = p.lost.at(-1);
      p.idle = !!last && t - last.paidAt > IDLE_DAYS * DAY;
      // Неоплаченная покупка, с которой ещё не закончили. Купил потом что угодно — вернулся сам; закрыли клиента, а он снова не оплатил, — снова в списке.
      p.drop = drop && t - drop.at < 30 * DAY && !(last?.paidAt > drop.at) && !(DONE.includes(p.stage) && p.touched >= drop.at) ? drop : null;
    }
    const list = [...people.values()], skip = new Set(list.filter(p => p.out === 'skip').map(p => p.id)), threads = talks(db);
    const d = { t, F, people: list, byId: people, allRows, byRow, rows: allRows.filter(r => !skip.has(r.uid)), waits: waitingNow(every.filter(r => !skip.has(r.uid))), skip, statOrders, threads, talk: answers(threads, 0, t, t), supplierName, signals: signals() };
    const base = { t, people: list, rows: d.rows, waits: d.waits, all: allRows, F, talk: d.talk, issues: (d.signals.issues || []).map(i => ({ ...i, since: ms(i.since) })), today: mskDay(t), supplierName, telegram, answered: key => tasks.answered(key) };
    // live — срочное, cases — всё, что можно взять в задачи. Считаем, только когда спросили.
    const once = f => { let v; return () => v ||= f(); };
    const live = once(() => attention(base)), wide = once(() => new Map(attention({ ...base, wide: true }).map(c => [c.key, c])));
    return Object.defineProperties(d, { live: { get: live }, cases: { get: wide } });
  }
  const titleOf = b => b.lines.length > 1 ? `Корзина: ${b.lines[0].title} и ещё ${b.lines.length - 1}` : b.lines[0].title;

  const tasks = createTasks({ db, inTx, httpError, now, text, reqKey, ownerOf, dayOf, names, state: load, caseOf,
    person: id => q('SELECT id, name FROM users WHERE id=? AND is_admin=0').get(Number(id)),
    contacted: (uid, value, admin) => { q(`INSERT INTO crm_notes(user_id, admin_id, kind, text) VALUES(?,?,'contact',?)`).run(uid, admin.id, value); contacted(person(uid), admin); } });

  // ───────── Очередь срочного ─────────
  function queue(d) {
    const live = d.live.filter(c => !tasks.handled(c)).map(c => ({ ...c, task: tasks.openFor(c), client: d.byId.get(c.uid)?.name || null })).filter(c => !c.hold || c.task);
    // Случай, который отложили или где ждут клиента, не занимает место срочных, пока не настал его день. Деньги без товара и ответы в поддержке остаются сверху всегда.
    const calm = c => c.level > 2 && !!c.task && (c.task.dueOn ? c.task.dueOn > today() : c.task.state === 'wait') ? 1 : 0;
    return live.sort((a, b) => calm(a) - calm(b)).map(({ orders, last, hold, ...c }) => ({ ...c, calm: !!calm(c), since: iso(c.since) }));
  }

  // ───────── Посещения ─────────
  // Дни периода из подписи статистики (московское время, конец не включается) — в вопрос для Метрики.
  function span(from, to) {
    const cut = to.slice(11, 16) !== '00:00', last = cut ? to.slice(0, 10) : new Date(Date.parse(to.slice(0, 10)) - DAY).toISOString().slice(0, 10), day = today();
    return { from: from.slice(0, 10), to: last < day ? last : day, ...(cut ? { before: `${to.slice(0, 10)} ${to.slice(11, 16)}:00` } : {}) };
  }
  // Спрашиваем всё сразу, ждём только если попросили, и не дольше PATIENCE: ответы накопятся, страница спросит ещё раз.
  // Метрика молчит — отдаём последнее, что знаем, и говорим об этом.
  const PATIENCE = 25e3, pause = limit => new Promise(go => setTimeout(go, limit).unref());
  async function metrika(ask, wait) {
    if (!visits.on) return { V: Object.fromEntries(Object.keys(ask).map(k => [k, null])), state: { state: 'off', error: null, at: null } };
    if (wait) await Promise.race([Promise.allSettled(Object.values(ask).map(r => visits.read(r))), pause(wait === true ? PATIENCE : wait)]);
    const got = Object.entries(ask).map(([k, r]) => [k, visits.peek(r)]), error = got.map(([, v]) => v.error).find(Boolean) || null;
    return { V: Object.fromEntries(got.map(([k, v]) => [k, v.data])), state: { state: got.some(([, v]) => v.stale) ? 'loading' : error ? 'error' : 'ok', error, at: iso(got[0][1].at) } };
  }
  // Кто и откуда приходил — одним вопросом за всё время магазина: у заказа один источник во всех разделах и при любом периоде.
  const whoRange = () => { const born = mskDay(ms(q('SELECT MIN(created_at) at FROM users').get().at) || now()), year = mskDay(now() - 365 * DAY); return { from: born > year ? born : year, to: today(), who: true }; };
  // Спросить и подождать недолго: заказы и задачи от Метрики не зависят. Что уже знаем, отдаём сразу, свежее придёт к следующему разу.
  async function ask(ranges, limit) {
    if (!visits.on) return ranges.map(() => null);
    const read = ranges.map(r => visits.read(r).catch(() => null));
    if (ranges.some(r => !visits.peek(r).data)) await Promise.race([Promise.all(read), pause(limit)]);
    return ranges.map(r => visits.peek(r).data);
  }
  const byGame = (data, list) => {
    const pageOf = new Map([...list.values()].filter(g => g.path).map(g => [g.path, g.id])), out = new Map();
    for (const [path, n] of data?.pages || []) if (pageOf.has(path)) out.set(pageOf.get(path), { people: n, ...data.entry.get(path) });
    return out;
  };

  // ───────── Деньги периода ─────────
  const inside = (rows, A, B) => rows.filter(r => r.paidAt >= A && r.paidAt < B);
  const after = (T, ads) => ads ? T.result - ads.sum : null;
  // Итог, крупнейшая продажа и сценарий без неё. Реклама в сценарии та же.
  function summary(rows, ads) {
    const T = totals(rows), top = biggest(rows), less = top && totals(rows.filter(r => r !== top));
    return { ...T, ads: ads?.sum ?? null, after: after(T, ads), top: top && { id: top.id, title: top.title, result: top.result, paid: top.paid + top.extra }, less: less && { result: less.result, after: after(less, ads), orders: less.orders } };
  }
  // Пустой прошлый период сравнивать не с чем: проценты не считаем, показываем сами суммы.
  const spans = P => ({ A: ms(P.A), B: ms(P.B), a: P.cA ? ms(P.cA) : 0, b: P.cA ? ms(P.cB) : 0 });
  const adsOf = P => ({ ads: spend(...days(P.info.from, P.info.to)), was: P.cA ? spend(...days(P.info.cmpFrom, P.info.cmpTo)) : null });
  const days = (from, to) => { const s = span(from, to); return [s.from, s.to]; };

  // Посетители периода для источников заказов. Обычно уже в памяти после обзора; нет — ждём недолго, деньги от Метрики не зависят.
  async function visitors(P) {
    const range = { ...span(P.info.from, P.info.to), deep: true }, [data, who] = await ask([range, whoRange()], 4000);
    return { seen: audience(data, who, range), who: who?.people };
  }
  // Оплаты по строкам и разрезы: из чего сложился результат и что изменилось.
  async function ledger({ period: P, model = '' }) {
    const { who } = await visitors(P), d = load(), { A, B, a, b } = spans(P), { ads, was } = adsOf(P), list = games();
    const from = report.sourcing({ sourceOf, who, model }), nameOf = id => list.get(id)?.name || id;
    const rows = inside(d.rows, A, B), prev = P.cA ? inside(d.rows, a, b) : [];
    const KEYS = { game: r => r.game, item: r => `${r.game}|${r.title}`, source: r => from(r).group };
    const label = (by, key) => by === 'game' ? nameOf(key) : by === 'item' ? key.slice(key.indexOf('|') + 1) : key;
    const cuts = set => Object.fromEntries(Object.entries(KEYS).map(([by, f]) => [by, split(set, f).map(x => ({ key: x.key, name: label(by, x.key), orders: x.orders, buyers: x.buyers, paid: x.paid, result: x.result, unknown: x.unknown.orders })).sort((x, y) => y.result - x.result || y.paid - x.paid)]));
    const view = set => ({ ...summary(set, ads), cuts: cuts(set) });
    const top = biggest(rows), skipped = inside(d.allRows, A, B).filter(r => d.skip.has(r.uid) && !r.dispute), spare = money.spare();
    return {
      period: P.info, adsAt: ads?.at || null, adsDays: ads?.days.filter(x => x.sum) || [], all: view(rows), less: top ? view(rows.filter(r => r !== top)) : null, prev: P.cA ? summary(prev, was) : null,
      moves: prev.length ? Object.fromEntries(Object.entries(KEYS).map(([by, f]) => [by, shift(rows, prev, f).filter(x => x.delta).slice(0, 8).map(x => ({ ...x, name: label(by, x.key) }))])) : null,
      rows: rows.map(r => ({ id: r.id, buy: r.buy, client: d.byId.get(r.uid)?.name || null, uid: r.uid, game: nameOf(r.game), title: r.title, status: r.status, at: iso(r.at), paidAt: iso(r.paidAt), paidBy: r.paidBy, paid: r.paid, extra: r.extra, back: r.back,
        extraAt: iso(r.extraAt), undone: r.undone, fee: r.fee, feeBy: r.feeBy, payFee: r.payFee, reward: r.reward, cost: r.cost, costBy: r.costBy, supplier: r.supplier ? supplierName(r.supplier) : null, result: r.result, dispute: r.dispute, discount: r.discount, friend: r.friend, bonus: r.bonus,
        source: from(r).group, sourceBy: from(r).by, now: r.result != null && r.result < 0 ? lotNow(r.game, r.pkg) : null })).sort((x, y) => (y.result ?? -1e15) - (x.result ?? -1e15)),
      out: { topups: money.topups(d.F, A, B), gifts: money.gifts(A, B), spare: { n: spare.length, cost: sum(spare, x => x.cost), items: spare.map(x => ({ id: x.id, title: x.title, cost: x.cost, supplier: supplierName(x.supplier) })) }, skip: { n: skipped.length, paid: sum(skipped, r => r.paid + r.extra) } },
      stats: report.reconcile(d, A, B),
    };
  }

  // ───────── Неоплаты ─────────
  const lostSum = list => { const top = list.reduce((x, i) => !x || i.sum > x.sum ? i : x, null), all = sum(list, i => i.sum); return { n: list.length, sum: all * 100, top: top && { key: top.key, title: top.title, game: top.game, sum: top.sum * 100 }, rest: (all - (top?.sum || 0)) * 100 }; };
  function lostIn(d, A, B) {
    const all = d.people.flatMap(p => p.intents.filter(i => i.at >= A && i.at < B).map(i => ({ ...i, p }))), lost = all.filter(i => LOST.has(i.cat));
    return { all, people: new Set(lost.map(i => i.p.id)).size, opened: new Set(lost.filter(i => i.step >= 2).map(i => i.p.id)).size, unread: new Set(lost.filter(i => i.cat === 'unread').map(i => i.p.id)).size, ...lostSum(lost), cats: Object.keys(CATS).map(cat => { const x = all.filter(i => i.cat === cat); return { cat, name: CATS[cat], n: x.length, sum: sum(x, i => i.sum) * 100 }; }).filter(x => x.n) };
  }
  function unpaid({ period: P }) {
    const d = load(), { A, B } = spans(P), list = games(), { all, ...head } = lostIn(d, A, B);
    return { period: P.info, ...head, rows: all.sort((x, y) => LOST.has(y.cat) - LOST.has(x.cat) || y.sum - x.sum || y.at - x.at).map(i => {
      const c = d.cases.get(i.key), task = tasks.openFor({ key: i.key, kind: 'unpaid', orders: i.orders });
      return { key: i.key, cat: i.cat, catName: CATS[i.cat], hint: catHint(i), lost: LOST.has(i.cat), client: { id: i.p.id, name: i.p.name, stage: i.p.stage }, game: list.get(i.game)?.name || i.game, title: i.title, sum: i.sum * 100,
        order: i.order, first: iso(i.first), at: iso(i.at), stepText: i.stepText, checkedAt: iso(i.checkedAt), ways: waysOf(i.p, telegram), mixed: i.mixed,
        tries: i.tries.map(x => ({ ...x, sum: x.sum * 100, at: iso(x.at), paidAt: iso(x.paidAt), stateAt: iso(x.stateAt), checkedAt: iso(x.checkedAt) })), paid: i.paid.map(x => ({ ...x, sum: x.sum * 100, at: iso(x.at) })), other: i.other && { ...i.other, sum: i.other.sum * 100, at: iso(i.other.at) },
        next: c?.next || null, can: !!c, task, result: task ? null : tasks.lastFor({ key: i.key, kind: 'unpaid', orders: i.orders }) };
    }) };
  }

  // ───────── Обзор ─────────
  // wait — дождаться Метрики; без него отвечаем сразу тем, что уже в памяти, а страница спросит ещё раз.
  // P — выбранный период, M — последние 30 дней (по ним гипотезы), W — последние 7 полных дней и столько же до них.
  async function overview({ period: P, month: M, week: W, wait = false, model = '', me = null }) {
    const cur = { ...span(P.info.from, P.info.to), deep: true }, same = P.A === M.A && P.B === M.B;
    const { V, state } = await metrika({ cur, month: same ? cur : span(M.info.from, M.info.to), week: { ...span(W.info.from, W.info.to), short: true }, before: { ...span(W.info.cmpFrom, W.info.cmpTo), short: true },
      who: whoRange(), ...(P.info.cmpFrom ? { prev: { ...span(P.info.cmpFrom, P.info.cmpTo), short: true } } : {}) }, wait);
    const d = load(), { A, B, a, b } = spans(P), { ads, was } = adsOf(P), list = games(), seen = audience(V.cur, V.who, cur), who = V.who?.people;
    const rows = inside(d.rows, A, B), before = P.cA ? inside(d.rows, a, b) : null;
    const from = report.sourcing({ sourceOf, who, model }), T = report.tables(d, A, B, from), onPage = byGame(seen, list);
    const { all: listed, ...lost } = lostIn(d, A, B), cases = queue(d), people = report.people(d, A, B);
    const talk = answers(d.threads, A, B, d.t);

    const flat = x => ({ regs: x?.regs || 0, ordered: x?.ordered || 0, made: x?.made || 0, buyers: x?.buyers || 0, orders: x?.orders || 0, paid: x?.paid || 0, result: x?.result || 0, known: x?.known || 0, unknown: x?.unknown?.orders || 0 });
    const keys = (x, y) => [...new Set([...(x?.keys() || []), ...y.keys()])];
    // Новый покупатель — первая оплата в этом периоде. Рядом — цена любого платившего: это разные знаменатели.
    const first = new Map();
    for (const r of d.rows) if (!r.dispute && r.paidAt < (first.get(r.uid)?.paidAt ?? Infinity)) first.set(r.uid, r);
    const fresh = group => [...first.values()].filter(r => r.paidAt >= A && r.paidAt < B && from(r).group === group).length;
    const strict = model === 'label' ? null : report.tables(d, A, B, report.sourcing({ sourceOf, model: 'label' })).sources;
    const source = group => {
      const x = flat(T.sources.get(group)), cost = group === DIRECT_ADS && ads ? ads.sum : null, n = fresh(group), label = strict && cost != null ? flat(strict.get(group)) : null;
      return { group, people: seen ? seen.sources.get(group)?.people || 0 : null, ...x, ads: cost, after: cost == null ? null : x.result - cost, fresh: n, perNew: cost != null && n ? Math.round(cost / n) : null, perPayer: cost != null && x.buyers ? Math.round(cost / x.buyers) : null,
        label: label && (label.buyers !== x.buyers || label.result !== x.result) ? { buyers: label.buyers, orders: label.orders, result: label.result, after: label.result - cost } : null };
    };
    const blind = rows.filter(r => !r.dispute && from(r).group === UNKNOWN).length;
    const crossed = seen?.clients ? [...seen.clients.values()].filter(s => s.size > 1).length : null;

    const mA = ms(M.A), mB = ms(M.B), mT = same ? T : report.tables(d, mA, mB, from), way = report.path(d, mA, mB), mLost = lostIn(d, mA, mB);
    const s = d.signals, focus = focusList({ people: d.people, visits: V.month, pages: byGame(V.month, list), games: list, spend: spend(...days(M.info.from, M.info.to))?.sum ?? null, week: V.week, before: V.before, answers: answers(d.threads, mA, mB, d.t), ...s,
      month: { ordered: way.steps[0].people, paid: way.steps[2].people, lost: { people: mLost.people, opened: mLost.opened, unread: mLost.unread, sum: mLost.sum }, games: mT.games, sources: mT.sources } });
    const hidden = new Set(q(`SELECT key FROM crm_focus WHERE until>datetime('now')`).all().map(r => r.key));
    return {
      period: P.info, at: iso(d.t), visits: state, model,
      money: { cur: summary(rows, ads), prev: before && { ...summary(before, was), empty: !before.length }, adsAt: ads?.at || null, moves: before?.length ? shift(rows, before, r => r.game).filter(x => x.delta).slice(0, 3).map(x => ({ ...x, name: list.get(x.key)?.name || x.key })) : [] },
      people, was: P.cA ? { ...report.people(d, a, b), visitors: V.prev?.people ?? null } : null,
      queue: { items: cases.slice(0, 3), total: cases.length, urgent: cases.filter(c => c.level <= 2).length, sum: sum(cases.filter(c => c.level === 1), c => c.sum || 0) },
      unpaid: lost, path: { ...report.path(d, A, B, seen), visits: seen?.visits ?? null, since: report.STEPS_SINCE },
      games: keys(onPage, T.games).map(id => ({ id, name: list.get(id)?.name || id, path: list.get(id)?.path || null, people: onPage.get(id)?.people ?? (seen ? 0 : null), seconds: onPage.get(id)?.seconds ?? null, bounce: onPage.get(id)?.bounce ?? null, blind: T.games.get(id)?.blind || 0, ...flat(T.games.get(id)) })),
      sources: keys(seen?.sources, T.sources).map(source), sourceNote: { crossed, extra: seen ? Math.max(0, sum([...seen.sources.values()], x => x.people) - (seen.clients?.size ?? seen.people)) : null, blind, blindMade: T.sources.get(UNKNOWN)?.made || 0, made: sum([...T.sources.values()], x => x.made), orders: rows.filter(r => !r.dispute).length, metrika: rows.filter(r => from(r).by === 'metrika').length },
      weeks: report.weeks(d, d.t),
      answers: { n: talk.n, median: talk.median, longest: talk.longest, waiting: talk.waiting.length, late: talk.late, oldest: talk.waiting[0] ? { thread: talk.waiting[0].thread, ms: talk.waiting[0].ms } : null, soft: talk.soft.length, lost: talk.lost.length },
      delivery: { ...report.deliveries(d, A, B), waiting: d.waits.length, waitingSum: sum(d.waits, r => r.paid + r.extra) },
      suppliers: report.suppliers(d, A, B, supplierName).map(({ lots, ...x }) => x),
      work: tasks.work(d, A, B), mine: me == null ? 0 : q('SELECT COUNT(*) n FROM crm_tasks WHERE done_at IS NULL AND owner=?').get(me).n,
      focus: { hidden: focus.filter(x => hidden.has(x.key)).map(x => ({ key: x.key, title: x.title })), items: focus.filter(x => !hidden.has(x.key)).map(x => ({ ...x, task: tasks.openFor(x) })) },
      admins: admins(), due: due(),
    };
  }
  const board = () => { const d = load(), items = queue(d); return { items, at: iso(d.t), admins: admins() }; };
  const supply = ({ period: P }) => { const d = load(), { A, B } = spans(P), list = games(); return { period: P.info, rows: report.suppliers(d, A, B, supplierName).map(x => ({ ...x, lots: x.lots.map(l => ({ ...l, game: list.get(l.game)?.name || l.game })) })), waiting: (d.signals.stock?.items || []) }; };

  // ───────── Разбор страницы игры ─────────
  async function page(id, { period: P }) {
    const list = games(), g = list.get(id) || fail('Игра не найдена.', 404), range = span(P.info.from, P.info.to), { A, B } = spans(P);
    let v = null, all = null, error = visits.on ? null : 'Метрика не подключена';
    if (visits.on && g.path) {
      const got = await Promise.race([Promise.allSettled([visits.read({ ...range, page: g.path }), visits.read(range)]), pause(PATIENCE)]);
      error = got ? got.find(r => r.status === 'rejected')?.reason.message || null : 'Метрика отвечает дольше обычного';
      v = visits.peek({ ...range, page: g.path }).data; all = visits.peek(range).data;
    }
    const d = load(), T = report.tables(d, A, B, report.sourcing({ sourceOf })), pages = byGame(all, list), here = T.games.get(id), weak = weakPages(pages, list, { games: T.games }).weak.find(x => x.id === id);
    const others = [...pages].filter(([k]) => k !== id), seen = pages.get(id)?.people ?? null, rate = sum(others, ([k]) => T.games.get(k)?.ordered || 0) / (sum(others, ([, x]) => x.people) || 1);
    const lots = lotsOf(id), stay = v ? v.end.find(x => x.path === g.path)?.visits || 0 : null, lost = lostIn({ people: d.people }, A, B).all.filter(i => i.game === id);
    const step = k => v?.steps.get(k) || 0;
    // Сколько людей должно пройти без единого заказа, чтобы это уже не было совпадением (90%).
    const need = rate > 0 ? Math.ceil(Math.log(0.1) / Math.log(1 - Math.min(0.9, rate))) : 100;
    return { id, name: g.name, path: g.path, period: P.info, error, people: seen, visits: v?.visits ?? null, bounce: v?.bounce ?? null, seconds: v?.seconds ?? null, stay, devices: v?.devices || [], since: report.STEPS_SINCE,
      steps: { lot: step('lot'), pay: step('pay'), login: step('login'), bank: step('bank') }, ordered: here?.ordered || 0, made: here?.made || 0, buyers: here?.buyers || 0, result: here?.result || 0, lost: lost.length, lots, expect: weak?.expect ?? (seen != null ? seen * rate : null), weak: !!weak, need,
      task: tasks.openFor({ key: 'page:' + id, kind: 'idea', orders: [] }) };
  }

  // ───────── Случай по ключу: из чего сервер заполняет задачу ─────────
  const LIVE = /^(?:deliver|double|dispute|support|supdown|unpaid|contact):|^(?:payfail|loss)$/;
  // P — период, который был на экране: для страницы и источника он сохраняется вместе с цифрами.
  async function caseOf(key, P = null) {
    const d = load();
    const own = d.cases.get(key) || (key.startsWith('unpaid:') ? [...d.cases.values()].find(c => c.kind === 'unpaid' && c.orders.includes(key.slice(7))) : null);
    if (own || LIVE.test(key)) return own || null; // срочный случай либо есть сейчас, либо его решили: среди гипотез не ищем
    const when = P && `${dots(P.info.from.slice(0, 10))}–${dots(span(P.info.from, P.info.to).to)}`, slice = P && { period: P.info.kind, from: P.info.from.slice(0, 10), to: span(P.info.from, P.info.to).to };
    const idea = { kind: 'idea', level: 7, people: 0, sum: null, due: 7 };
    if (P && key.startsWith('page:')) {
      const x = await page(key.slice(5), { period: P });
      const phone = x.devices.find(v => /смартфон/i.test(v.name)), desk = x.devices.find(v => /пк|компьютер/i.test(v.name));
      return { ...idea, key, title: `${x.name}: проверить, почему не заказывают`, people: x.people || 0, sure: ['Цифры точные, причина неизвестна', 'warn'],
        seen: `${when}: страницу открыли ${persons(x.people || 0)}, заказ оформили ${num(x.ordered)}, оплатили ${num(x.buyers)}.`,
        next: 'Сделайте один тест из разбора страницы и сравните долю выбравших пакет.', go: { view: 'page', id: x.id, slice, label: 'Открыть разбор' },
        facts: [['Период', when], ['Открыли страницу', num(x.people || 0)], ['Визитов', num(x.visits || 0)], ['Закончили на этой же странице', num(x.stay || 0)], ['Выбрали пакет', num(x.steps.lot)], ['Оформили заказ', num(x.ordered)], ...(phone ? [['С телефона', num(phone.people)]] : []), ...(desk ? [['С компьютера', num(desk.people)]] : [])] };
    }
    if (P && key.startsWith('source:')) {
      const { A, B } = spans(P), { ads } = adsOf(P), { seen, who } = await visitors(P), group = key.slice(7);
      const x = report.tables(d, A, B, report.sourcing({ sourceOf, who })).sources.get(group), cost = group === DIRECT_ADS && ads ? ads.sum : null, came = seen?.sources.get(group)?.people;
      if (!x && !came) return null;
      return { ...idea, key, title: `Разобрать источник «${group}»`, people: came || x?.ordered || 0, sum: x?.result ?? 0, sure: ['Цифры точные', 'ok'], go: { view: 'source', id: group, slice, label: 'Открыть источник' },
        seen: `${when}: ${came != null ? `зашли ${persons(came)}, ` : ''}заказ оформили ${num(x?.ordered || 0)}, заплатили ${num(x?.buyers || 0)}. До рекламы ${kop(x?.result || 0)}${cost != null ? `, реклама ${kop(cost)}, после неё ${kop((x?.result || 0) - cost)}` : ''}.`,
        next: cost != null ? 'Посмотрите в Директе запросы и страницы, с которых заказывают.' : 'Решите, стоит ли добавлять людей из этого источника.',
        facts: [['Период', when], ...(came != null ? [['Посетителей', num(came)]] : []), ['Оформили', num(x?.ordered || 0)], ['Заплатили', num(x?.buyers || 0)], ['Результат до рекламы', kop(x?.result || 0)], ...(cost != null ? [['Реклама', kop(cost)]] : [])] };
    }
    if (!P?.month) return null;
    const o = await overview({ period: P.month, month: P.month, week: P.week, wait: 6000 }), found = o.focus.items.find(x => x.key === key);
    if (!found && o.visits.state === 'loading') fail('Метрика ещё не ответила. Попробуйте через минуту.', 503);
    return found ? { ...found, go: found.go[0] || null, facts: [['Период', 'последние 30 дней'], ...found.facts] } : null;
  }
  // Перед действием с неоплаченным заказом спрашиваем платёжку: вдруг деньги уже пришли. Не ответила за 6 секунд — работаем по тому, что знаем.
  async function refresh(ids) {
    if (!sync) return;
    const list = [...new Set(ids)].slice(-3);
    await Promise.race([Promise.allSettled(list.map(id => sync(id))), pause(6000)]);
  }
  async function takeCase(key, body, admin, P) {
    if (String(key).startsWith('unpaid:')) await refresh(load().cases.get(key)?.orders || []);
    return tasks.take(key, body, admin, P);
  }
  async function actTask(id, body, admin) {
    if (['take', 'contact', 'wait', 'finish', 'check'].includes(body.do)) {
      const t = q(`SELECT source FROM crm_tasks WHERE id=? AND kind='unpaid' AND done_at IS NULL`).get(Number(id));
      if (t) await refresh(JSON.parse(t.source || '{}').orders || []);
    }
    return tasks.act(id, body, admin);
  }

  // ───────── Из чего сложилась цифра обзора ─────────
  // Те же строки, по которым она посчитана: заказы, покупатели, регистрации, ответы, выдачи.
  const ROWS = {
    way: (d, A, B, from) => report.way(d, A, B).sort((x, y) => y.b.at - x.b.at).map(({ p, b, on, cat }) => ({ uid: p.id, id: b.id, order: b.lines[0].id, n: b.lines.length, title: b.title, games: [...new Set(b.lines.map(l => l.game))], source: from(b).group, sum: b.sum * 100, at: b.at, on, cat,
      state: b.paid ? b.lines.every(l => !l.row || l.row.doneAt) ? 'Выдан' : 'Оплачен' : CATS[cat] || 'Отменён' })),
    buyers: (d, A, B) => report.buyers(d, A, B).filter(x => x.now).sort((x, y) => y.paid - x.paid).map(x => ({ uid: x.uid, on: x.on, n: x.buys, sum: x.paid, at: x.first, last: iso(x.last) })),
    regs: (d, A, B, from) => report.joined(d, A, B).sort((x, y) => y.at - x.at).map(p => ({ uid: p.id, at: p.at, source: from(p).group, state: p.buys.length ? 'Купил' : p.all.length ? 'Не оплатил' : 'Без заказов' })),
    answers: (d, A, B) => answers(d.threads, A, B, d.t).done.map(w => ({ uid: w.uid, client: w.name, thread: w.thread, at: w.from, ms: w.ms })),
    delivery: (d, A, B) => report.delivered(d, A, B).map(r => ({ uid: r.uid, order: r.id, title: r.title, at: r.paidAt, ms: r.ms, exact: r.exact })),
  };
  async function rows(of, { period: P, model = '' }) {
    const make = Object.hasOwn(ROWS, of) ? ROWS[of] : fail('Такого списка нет.', 404), from = await cameFrom(model), d = load(), { A, B } = spans(P);
    return { period: P.info, rows: make(d, A, B, from).map(x => ({ ...x, client: d.byId.get(x.uid)?.name || x.client || null, at: iso(x.at) })) };
  }

  // ───────── Клиенты ─────────
  const problem = (p, d) => {
    const own = d.live.filter(c => c.uid === p.id && c.level <= 2);
    return own.length ? own[0].title : p.drop?.cat === 'failed' ? 'Не прошла оплата' : p.all.some(b => b.lines.some(l => l.row?.full)) ? 'Был возврат' : '';
  };
  const SEGMENTS = {
    all: p => !p.out,
    due: p => !p.out && !!p.nextOn && p.nextOn <= today() && !DONE.includes(p.stage),
    problem: (p, d) => !p.out && !!problem(p, d),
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
  // Откуда клиент: источник первой покупки, а без покупок — первого заказа или регистрации. Считается так же, как в «Обзоре».
  const cameFrom = async (model = '') => report.sourcing({ sourceOf, model, who: (await ask([whoRange()], 1500))[0]?.people });
  function sourceOfClient(p, from) {
    const known = x => ![UNKNOWN, DIRECT].includes(x.group), list = [p.buys[0] || p.all[0], p].filter(Boolean).map(from);
    return list.find(known) || list[0];
  }
  function brief(p, d, from) {
    const last = p.all.at(-1), src = sourceOfClient(p, from);
    return {
      id: p.id, name: p.name, email: p.email || null, telegram: telegram && !!p.tg, kind: p.kind, out: p.out, idle: p.idle, problem: problem(p, d),
      buys: p.buys.length, spent: sum(p.buys, b => b.sum) * 100, result: sum(p.all, b => b.result), known: sum(p.buys, b => b.known), orders: sum(p.buys, b => b.lines.filter(l => l.row && !l.row.full).length),
      drop: p.drop && { key: p.drop.key, sum: p.drop.sum * 100, at: iso(p.drop.at), title: p.drop.title, tries: p.drop.tries.length, cat: CATS[p.drop.cat] },
      last: last && { id: last.id, title: last.title, sum: last.sum * 100, at: iso(last.at), paid: last.kept, status: last.gone ? 'unpaid' : last.lines[0].status },
      source: src.group, sourceBy: src.by, at: iso(p.at), seen: iso(p.seen), stage: p.stage, owner: p.owner, nextOn: p.nextOn || null,
    };
  }
  async function clients({ segment = 'all', search = '', sort = '', offset = 0 }) {
    if (!Object.hasOwn(SEGMENTS, segment)) segment = 'all';
    if (!Object.hasOwn(SORTS, sort)) sort = { unpaid: 'lost', due: 'next' }[segment] || 'recent'; // пока порядок не выбрали
    const from = await cameFrom(), d = load(), pick = SEGMENTS[segment], needle = String(search).trim().toLowerCase();
    // Поиск во «Всех» находит и тех, кто отмечен «Не клиент».
    let rows = needle && pick === SEGMENTS.all ? d.people : d.people.filter(p => pick(p, d));
    if (needle) rows = rows.filter(p => [p.id, p.name, p.email, p.tg, p.note, ...p.all.flatMap(b => [b.id, ...b.lines.map(l => l.id)])].join(' ').toLowerCase().includes(needle));
    rows.sort(SORTS[sort]);
    const skip = Math.max(0, Math.trunc(Number(offset)) || 0);
    return { rows: rows.slice(skip, skip + 100).map(p => brief(p, d, from)), total: rows.length, sort,
      counts: Object.fromEntries(Object.entries(SEGMENTS).map(([k, f]) => [k, d.people.filter(p => f(p, d)).length])), admins: admins(), due: due() };
  }
  const find = (d, id) => d.byId.get(Number(id)) || fail('Клиент не найден.', 404);
  const person = id => find(load(), id);
  async function card(id, me = null) {
    const from = await cameFrom(), d = load(), p = find(d, id), who = names(), list = games();
    const notes = q('SELECT id, admin_id, kind, text, message_id, created_at FROM crm_notes WHERE user_id=? ORDER BY id DESC LIMIT 200').all(p.id);
    const sentBy = new Map(notes.filter(n => n.message_id).map(n => [n.message_id, who.get(n.admin_id)]));
    const catOf = new Map(p.intents.flatMap(i => i.tries.filter(x => !x.paidAt).map(x => [x.id, i.cat])));
    const log = [
      { at: iso(p.at), kind: 'reg' },
      ...p.all.map(b => ({ at: iso(b.at), kind: 'order', id: b.id, sum: b.sum * 100, paid: b.kept, back: b.paid && !b.kept, paidAt: iso(b.paidAt), result: b.known === b.lines.filter(l => l.row && !l.row.full).length && b.kept ? b.result : null, cat: catOf.has(b.id) ? CATS[catOf.get(b.id)] : null, lost: LOST.has(catOf.get(b.id)), stepText: b.paid ? null : b.try.stepText,
        lines: b.lines.map(l => ({ id: l.id, title: l.title, sum: l.sum * 100, status: b.gone ? 'unpaid' : l.status })) })),
      ...q('SELECT created_at, rating, text FROM reviews WHERE user_id=?').all(p.id).map(r => ({ at: iso(ms(r.created_at)), kind: 'review', rating: r.rating, text: r.text })),
      ...q(`SELECT m.id, m.side, m.type, m.text, m.delivery, m.created_at, m.thread_id FROM support_messages m JOIN support_threads t ON t.id=m.thread_id
        WHERE m.folded_into IS NULL AND t.chat_id IN (?, ?) ORDER BY m.id DESC LIMIT 60`).all(p.tg || '-', 'web:u:' + p.id)
        .map(m => ({ at: iso(ms(m.created_at)), kind: m.side === 'customer' ? 'in' : 'out', text: m.text, file: m.type !== 'text', failed: m.delivery === 'failed', thread: m.thread_id, by: sentBy.get(m.id) || null })),
      ...notes.filter(n => n.kind !== 'message').map(n => ({ at: iso(ms(n.created_at)), kind: n.kind, text: n.text, note: n.id, by: who.get(n.admin_id) || null })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    const own = d.allRows.filter(r => r.uid === p.id), T = totals(own), talk = d.threads.filter(x => x.uid === p.id);
    const now1 = queue({ ...d, live: d.live.filter(c => c.uid === p.id) })[0];
    return { client: { ...brief(p, d, from), avg: p.buys.length ? Math.round(sum(p.buys, b => b.sum) * 100 / p.buys.length) : 0, note: p.note || '', reviews: p.reviews, banned: !!p.banned, event: eventOf(p.id),
      money: { paid: T.paid, back: T.back, result: T.result, unknown: T.unknown.orders }, games: split(own, r => r.game).map(x => ({ name: list.get(x.key)?.name || x.key, orders: x.orders, result: x.result, unknown: x.unknown.orders })).sort((a, b) => b.orders - a.orders),
      talks: { n: talk.length, waiting: talk.some(x => !x.closed && x.since), thread: talk.at(-1)?.id || null }, ways: waysOf(p, telegram) },
      next: now1 || null, log: log.slice(0, 200), tasks: tasks.ofClient(p.id, d, me), admins: admins() };
  }

  function put(id, { stage, owner, nextOn }, admin) {
    q(`INSERT INTO crm_clients(user_id, stage, owner, next_on, updated_by) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET
      stage=excluded.stage, owner=excluded.owner, next_on=excluded.next_on, updated_by=excluded.updated_by, updated_at=datetime('now')`)
      .run(id, stage, owner, DONE.includes(stage) ? null : nextOn, admin.id);
  }
  function update(id, body, admin) {
    const p = person(id), next = { stage: p.stage, owner: p.owner, nextOn: p.nextOn };
    if ('stage' in body) next.stage = STAGES.includes(body.stage) ? body.stage : fail('Неизвестный этап.');
    if ('owner' in body) next.owner = ownerOf(body.owner);
    if ('nextOn' in body) next.nextOn = dayOf(body.nextOn, p.nextOn);
    // Назначили ответственного или день связи — клиент в работе. День связи возвращает и того, с кем закончили.
    if (!('stage' in body) && ((body.owner || body.nextOn) && !next.stage || body.nextOn && DONE.includes(next.stage))) next.stage = 'work';
    put(p.id, next, admin);
    return { name: p.name, was: p.stage, stage: next.stage };
  }
  // Связались с клиентом: ждём ответа, ответственный — тот, кто написал, а наступивший день связи больше не напоминает.
  const contacted = (p, admin) => put(p.id, { stage: ['', 'work', 'closed'].includes(p.stage) ? 'wait' : p.stage, owner: p.owner ?? admin.id, nextOn: p.nextOn > today() ? p.nextOn : null }, admin);
  const known = req => req && q('SELECT id FROM crm_notes WHERE req=?').get(req);
  function addNote(id, body, admin) {
    const p = person(id), value = text(body.text, 2000), req = reqKey(body.req);
    if (!value) fail(body.kind === 'contact' ? 'Напишите, где связались и о чём договорились.' : 'Напишите заметку.');
    const kind = body.kind === 'contact' ? 'contact' : 'note';
    return inTx(() => {
      if (known(req)) return { repeated: true };
      q('INSERT INTO crm_notes(user_id, admin_id, kind, text, req) VALUES(?,?,?,?,?)').run(p.id, admin.id, kind, value, req);
      if (kind === 'contact') { contacted(p, admin); tasks.contact(p.id, admin, value); }
      return { ok: true };
    });
  }
  function dropNote(id) {
    const n = q(`SELECT user_id uid FROM crm_notes WHERE id=? AND kind<>'message'`).get(Number(id)) || fail('Заметка уже удалена.', 404);
    q('DELETE FROM crm_notes WHERE id=?').run(Number(id));
    return n.uid;
  }
  // Сообщение клиенту уходит через поддержку: переписка остаётся в одном месте, ответ придёт туда же.
  // Сначала спрашиваем платёжку о его неоплаченных заказах. body.drop — неоплата, которую видел админ: если её уже нет, ничего не отправляем.
  // channel 'mail' — только эта проверка: письмо уйдёт из почты админа.
  async function message(id, body, admin) {
    const value = text(body.text, 3000), req = reqKey(body.req), to = body.channel, tg = to === 'telegram';
    const check = p => {
      if (!['telegram', 'site', 'mail'].includes(to)) fail('Выберите, куда отправить.');
      if (tg && !(telegram && p.tg)) fail('У клиента не привязан Telegram.', 409);
      if (to === 'mail' && !p.email) fail('У клиента нет почты.', 409);
      if (to === 'site' && p.banned) fail('Аккаунт заблокирован, чат на сайте клиент не увидит.', 409);
      if (p.stage === 'quiet') fail('Клиент отмечен «Не беспокоить». Смените этап, если пишете по его вопросу.', 409);
      return p;
    };
    if (!value) fail('Напишите сообщение.');
    if (!compose) fail('Поддержка не подключена.', 503);
    if (known(req)) return { repeated: true };
    await refresh(check(person(id)).all.filter(b => b.open).map(b => b.lines[0].id));
    const p = check(person(id));
    if (body.drop && p.drop?.key !== body.drop) fail('Пока вы писали, у клиента всё изменилось: заказ оплатили или отменили. Сообщение не отправлено, проверьте карточку.', 409, 'CLIENT_CHANGED');
    if (to === 'mail') return { checked: true };
    return inTx(() => {
      if (known(req)) return { repeated: true };
      const sent = compose(tg ? String(p.tg) : 'web:u:' + p.id, p.name, value);
      q(`INSERT INTO crm_notes(user_id, admin_id, kind, text, message_id, req) VALUES(?,?,'message','',?,?)`).run(p.id, admin.id, sent.id, req);
      contacted(p, admin);
      tasks.contact(p.id, admin, `${tg ? 'Telegram' : 'Чат на сайте'}, обращение №${sent.thread}`, sent.id);
      return { thread: sent.thread, name: p.name };
    });
  }

  // ───────── Задачи и значок ─────────
  const taskList = me => { const d = load(); return { ...tasks.list(d, me), admins: admins(), due: due() }; };
  const taskCard = (id, me) => ({ ...tasks.card(id, load(), me), admins: admins() });
  // Значок на вкладке и строка в утренней сводке: задачи и клиенты, до которых дошёл срок.
  function due() {
    const day = today();
    return { tasks: q('SELECT COUNT(*) n FROM crm_tasks WHERE done_at IS NULL AND due_on<=?').get(day).n,
      contacts: q(`SELECT COUNT(*) n FROM crm_clients c JOIN users u ON u.id=c.user_id WHERE u.is_admin=0 AND c.next_on<=? AND c.stage NOT IN ('closed','quiet','skip')`).get(day).n };
  }
  function hide(key, days, admin) {
    key = text(key, 80) || fail('Не выбрана подсказка.');
    days = Math.max(0, Math.min(90, Math.round(Number(days) || 0)));
    if (days) q(`INSERT INTO crm_focus(key, until, admin_id) VALUES(?, datetime('now', '+'||?||' days'), ?) ON CONFLICT(key) DO UPDATE SET until=excluded.until, admin_id=excluded.admin_id`).run(key, days, admin.id);
    else q('DELETE FROM crm_focus WHERE key=?').run(key);
    return { days };
  }
  return { overview, ledger, unpaid, rows, board, supply, page, clients, card, update, addNote, dropNote, message, due, hide,
    tasks: { list: taskList, card: taskCard, take: takeCase, add: tasks.add, act: actTask, settle: tasks.settle } };
}
