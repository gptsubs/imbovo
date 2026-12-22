import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCrm } from '../crm.mjs';
import { createVisits, createSpend, visitGroup } from '../crm-visits.mjs';
import { focusList, atMost, lasted } from '../crm-focus.mjs';
import { createSupport } from '../support.mjs';
import { fetchSpend, parseReport } from '../scripts/ads-spend.mjs';

const MIN = 60e3, HOUR = 3600e3, DAY = 864e5;
const utc = t => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const ago = ms => utc(Date.now() - ms);
const today = (shift = 0) => new Date(Date.now() + shift * DAY).toISOString().slice(0, 10);
const httpError = (status, text) => Object.assign(new Error(text), { status });
const admin = { id: 1, name: 'Админ' };
const LIST = new Map([['roblox', { id: 'roblox', name: 'Roblox', path: '/roblox' }], ['mc', { id: 'mc', name: 'Minecraft', path: '/minecraft' }], ['tg', { id: 'tg', name: 'Telegram Premium', path: '/telegram-premium' }]]);

function shop(t, extra = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT, email TEXT, created_at TEXT, last_seen_at TEXT, src TEXT, is_banned INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0, admin_note TEXT);
    CREATE TABLE identities(provider TEXT, subject TEXT, user_id INTEGER);
    CREATE TABLE tg_users(chat_id TEXT PRIMARY KEY,active_order_id TEXT,awaiting_support INTEGER,updated_at TEXT);
    CREATE TABLE orders(id TEXT PRIMARY KEY, user_id INTEGER, game_id TEXT, title TEXT, status TEXT, amount INTEGER, cost INTEGER, cart_id TEXT, src TEXT, payment_id TEXT, created_at TEXT);
    CREATE TABLE order_adjustments(order_id TEXT, amount INTEGER, state TEXT);
    CREATE TABLE reviews(id INTEGER PRIMARY KEY, order_id TEXT, user_id INTEGER, rating INTEGER, text TEXT, created_at TEXT);
    INSERT INTO users(id,name,email,created_at,is_admin) VALUES(1,'Админ','a@test',datetime('now','-90 days'),1),(3,'Второй','b@test',datetime('now','-90 days'),1);`);
  const inTx = fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const sent = [];
  const support = createSupport({ db, inTx, tgCall: async (method, body) => ({ message_id: sent.push({ method, ...body }) }), operator: '900', adminChat: '', httpError });
  let n = 0;
  const s = { db, sent, support,
    user(id, x = {}) {
      const u = { name: 'Клиент ' + id, email: `u${id}@test`, created_at: ago(10 * DAY), src: 'direct', is_banned: 0, ...x };
      db.prepare('INSERT INTO users(id,name,email,created_at,src,is_banned) VALUES(?,?,?,?,?,?)').run(id, u.name, u.email, u.created_at, u.src, u.is_banned);
      if (x.tg) db.prepare(`INSERT INTO identities VALUES('telegram',?,?)`).run(x.tg, id);
    },
    order(uid, back, x = {}) {
      const o = { id: 'VG-' + String(++n).padStart(8, '0'), game: 'roblox', status: 'pending', amount: 500, cost: null, cart: null, src: null, opened: false, ...x };
      db.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(o.id, uid, o.game, o.title || LIST.get(o.game).name + ': товар', o.status, o.amount, o.cost, o.cart, o.src, o.opened ? 'p' + n : null, ago(back));
      return o.id;
    },
  };
  s.crm = createCrm({ db, inTx, httpError, games: () => LIST, sourceOf: x => x === 'ad' ? 'Яндекс Директ' : 'Прямой заход или нет данных',
    sql: () => ({ from: `FROM orders o LEFT JOIN order_adjustments adj ON adj.order_id=o.id AND adj.state='paid' WHERE o.status IN ('paid','processing','done') AND o.created_at >= ? AND o.created_at < ?`,
      money: `SUM(o.cost IS NOT NULL) nCost, COALESCE(SUM(o.amount + COALESCE(adj.amount,0) - o.cost),0) profit` }),
    visits: { on: false }, compose: support.compose, telegram: true, signals: () => ({ support: support.waiting(), methods: ['СБП'] }), ...extra });
  s.list = (segment, q = {}) => s.crm.clients({ segment, today: today(), ...q });
  s.ids = (segment, q) => s.list(segment, q).rows.map(r => r.id);
  return s;
}
// Период в том виде, как его отдаёт statsPeriod: границы в UTC и подпись в местном времени.
function range(from, to, cmp) {
  const loc = t => utc(t).slice(0, 16).replace(' ', 'T'), now = Date.now();
  const P = { A: utc(now - from), B: utc(now - to + 1000), cA: null, info: { from: loc(now - from), to: loc(now - to), now: loc(now) } };
  if (cmp) Object.assign(P, { cA: utc(now - 2 * from + to), cB: utc(now - from) }), Object.assign(P.info, { cmpFrom: loc(now - 2 * from + to), cmpTo: loc(now - from) });
  return P;
}
const look = (s, x = {}) => s.crm.overview({ period: range(30 * DAY, 0), month: range(30 * DAY, 0), week: range(8 * DAY, DAY, true), ...x });

test('Не оплатили: попытки купить одно и то же считаются за одну, вернувшиеся и свежие заказы не в счёт', t => {
  const s = shop(t);
  for (const id of [10, 11, 12, 13, 14, 15]) s.user(id);
  // Три попытки за час — одна потеря, сумма последней.
  s.order(10, 5 * HOUR, { amount: 900, opened: true }); s.order(10, 4 * HOUR, { amount: 800 }); s.order(10, 3 * HOUR, { amount: 700 });
  // Не дождался и оплатил ту же игру следующим заказом; у другого — наоборот, сначала купил, потом оформил ещё раз.
  s.order(11, 2 * DAY); s.order(11, 2 * DAY - HOUR, { status: 'done' });
  s.order(12, 2 * DAY, { status: 'done' }); s.order(12, 2 * DAY - 20 * MIN);
  s.order(13, 10 * MIN);                                                  // ещё может оплатить
  s.order(14, 3 * DAY, { game: 'mc' }); s.order(14, 2 * DAY, { status: 'done' }); // купил другое — вернулся сам
  s.order(15, 40 * DAY);                                                  // давно, писать поздно
  const { rows, counts } = s.list('unpaid');
  assert.deepEqual(rows.map(r => r.id), [10]);
  assert.deepEqual({ ...rows[0].drop, at: 0 }, { sum: 700, at: 0, title: 'Roblox: товар', tries: 3, opened: true });
  assert.equal(rows[0].kind, 'unpaid');
  assert.deepEqual([counts.all, counts.unpaid, counts.once], [6, 1, 3]);
  assert.equal(s.list('all', { search: '13' }).rows[0].kind, 'open');
});

test('Закрытый клиент уходит из списка и возвращается, если снова не оплатил', t => {
  const s = shop(t);
  s.user(10); s.order(10, 2 * DAY);
  assert.deepEqual(s.ids('unpaid'), [10]);
  s.crm.update(10, { stage: 'closed' }, admin);
  assert.deepEqual(s.ids('unpaid'), []);
  s.db.prepare('UPDATE crm_clients SET updated_at=?').run(ago(DAY));
  s.order(10, HOUR);
  assert.deepEqual(s.ids('unpaid'), [10]);
});

test('Админы, заблокированные, боты и «Не клиент» в показатели не входят, оплативший — входит всегда', async t => {
  const s = shop(t);
  s.order(1, HOUR, { status: 'done', amount: 5000, cost: 1 });
  s.user(10, { is_banned: 1 }); s.order(10, HOUR);
  s.user(11); for (let i = 0; i < 5; i++) s.order(11, 2 * HOUR - i * 1000);
  s.user(12); s.order(12, HOUR); s.crm.update(12, { stage: 'skip' }, admin);
  s.user(13, { is_banned: 1 }); s.order(13, HOUR, { status: 'done', amount: 300, cost: 200 });
  const d = await look(s);
  assert.deepEqual([d.cur.regs, d.cur.ordered, d.cur.buyers, d.cur.revenue, d.cur.profit, d.cur.lost], [1, 1, 1, 300, 100, 0]);
  assert.deepEqual(s.ids('all'), [13]);
  assert.deepEqual(s.list('skip').rows.map(r => [r.id, r.out]).sort(), [[10, 'ban'], [11, 'bot'], [12, 'skip']]);
  assert.deepEqual(s.ids('all', { search: 'u12@' }), [12]); // поиск находит и их
  assert.throws(() => s.crm.card(1), { status: 404 });      // админ — не клиент
});

test('Корзина — одна покупка; строки игр и источников сходятся с итогом', async t => {
  const s = shop(t);
  s.user(10, { src: 'ad' }); s.user(11);
  s.order(10, 3 * DAY, { cart: 'C1', status: 'done', amount: 400, cost: 300 });
  s.order(10, 3 * DAY, { cart: 'C1', status: 'done', amount: 600, cost: null, game: 'mc' });
  s.order(10, DAY, { status: 'done', amount: 100, cost: 130 });
  s.order(11, DAY, { status: 'done', amount: 200, cost: 150, game: 'tg' });
  s.db.prepare(`INSERT INTO order_adjustments VALUES('VG-00000004',50,'paid')`).run();
  const d = await look(s), c = d.cur;
  assert.deepEqual([c.buyers, c.buys, c.orders, c.known, c.repeat, c.revenue, c.profit], [2, 3, 4, 3, 1, 1350, 170]);
  assert.deepEqual(d.all, { buyers: 2, repeat: 1 });
  const by = (list, key) => Object.fromEntries(list.map(x => [x[key], [x.buyers, x.buys, x.orders, x.revenue, x.profit]]));
  assert.deepEqual(by(d.games, 'id'), { roblox: [1, 2, 2, 500, 70], mc: [1, 1, 1, 600, 0], tg: [1, 1, 1, 250, 100] });
  assert.deepEqual(by(d.sources, 'group'), { 'Яндекс Директ': [1, 2, 3, 1100, 70], 'Прямой заход или нет данных': [1, 1, 1, 250, 100] });
  assert.equal(d.visits.state, 'off');
  assert.equal(c.people, null);
  assert(d.focus.items.some(x => x.key === 'minus' && x.why.includes('−30')));
  const card = s.crm.card(10).client;
  assert.deepEqual([card.kind, card.buys, card.spent, card.avg, card.profit], ['regular', 2, 1100, 550, 70]);
});

test('Списки клиентов: пора связаться, без отзыва, давно без покупок; порядок и поиск по номеру заказа', t => {
  const s = shop(t);
  for (const id of [10, 11, 12, 13]) s.user(id, { created_at: ago(80 * DAY) });
  const old = s.order(10, 40 * DAY, { status: 'done', amount: 900 });
  s.order(11, 2 * DAY, { status: 'done', amount: 100 });
  s.db.prepare('INSERT INTO reviews(order_id,user_id,rating,text,created_at) VALUES(?,11,5,?,?)').run('x', 'Быстро', ago(DAY));
  s.order(12, HOUR);
  assert.deepEqual(s.ids('idle'), [10]);
  assert.deepEqual(s.ids('noreview'), [10]);
  assert.deepEqual(s.ids('none'), [13]);
  assert.deepEqual(s.ids('all'), [12, 11, 10, 13]);
  assert.deepEqual(s.ids('all', { sort: 'spent' }).slice(0, 2), [10, 11]);
  assert.deepEqual(s.ids('all', { search: old.toLowerCase() }), [10]);
  s.crm.update(13, { nextOn: today(1) }, admin);
  s.crm.update(12, { nextOn: today(-1), owner: 3 }, admin);
  assert.deepEqual(s.ids('due'), [12]);
  // Назначили день или ответственного — клиент в работе; сняли — этап не трогаем.
  s.crm.update(11, { owner: 1 }, admin); s.crm.update(11, { owner: null }, admin);
  assert.deepEqual([13, 12, 11, 10].map(id => s.crm.card(id).client.stage), ['work', 'work', 'work', '']);
  assert.deepEqual(['all', 'unpaid', 'due', 'нет такого'].map(x => s.list(x).sort), ['recent', 'lost', 'next', 'recent']);
  assert.equal(s.list('unpaid', { sort: 'recent' }).sort, 'recent');
  assert.deepEqual(s.crm.due(today()), { tasks: 0, contacts: 1 });
  s.crm.update(12, { stage: 'closed' }, admin);
  assert.deepEqual([s.ids('due').length, s.crm.card(12).client.nextOn, s.crm.due(today()).contacts], [0, null, 0]);
  s.crm.update(12, { nextOn: today() }, admin);
  assert.equal(s.crm.card(12).client.stage, 'work'); // назначили новый день — снова в работе
  for (const bad of [{ stage: 'vip' }, { owner: 10 }, { nextOn: '2026-02-30' }]) assert.throws(() => s.crm.update(12, bad, admin), { status: 400 });
});

test('Сообщение клиенту уходит через поддержку один раз, видно в карточке и ставит «Ждём ответа»', async t => {
  const s = shop(t);
  s.user(10, { tg: '777' }); s.user(11); s.user(12, { is_banned: 1 });
  s.order(10, 2 * DAY); s.order(11, 2 * DAY);
  const body = { channel: 'telegram', text: ' Здравствуйте!\r\nЧто помешало? ', req: 'key-00000001' };
  const first = s.crm.message(10, body, admin);
  assert.equal(first.name, 'Клиент 10');
  assert.deepEqual(s.crm.message(10, body, admin), { repeated: true });
  await s.support.flush();
  assert.deepEqual(s.sent.map(m => [m.chat_id, m.text]), [['777', 'Поддержка Vaigame\n\nЗдравствуйте!\nЧто помешало?']]);
  const card = s.crm.card(10);
  assert.deepEqual([card.client.stage, card.client.owner], ['wait', 1]);
  assert.deepEqual(card.log.filter(x => x.kind === 'out').map(x => [x.text, x.by, x.thread, x.failed]), [['Здравствуйте!\nЧто помешало?', 'Админ', first.thread, false]]);
  // Ответ клиента приходит в то же обращение и в карточку.
  s.support.receive({ chat: { id: 777, type: 'private' }, message_id: 5, from: { id: 777, first_name: 'К' }, text: 'Не прошла оплата' });
  assert.equal(s.crm.card(10).log.filter(x => x.kind === 'in')[0]?.text, 'Не прошла оплата');
  assert.equal(s.support.waiting().length, 1);
  // На сайт — в чат аккаунта. Telegram без привязки, заблокированному и «Не беспокоить» — нельзя.
  s.crm.message(11, { channel: 'site', text: 'Добрый день' }, admin);
  assert.equal(s.db.prepare(`SELECT COUNT(*) n FROM support_threads WHERE chat_id='web:u:11'`).get().n, 1);
  for (const [id, channel] of [[11, 'telegram'], [12, 'site']]) assert.throws(() => s.crm.message(id, { channel, text: 'x' }, admin), { status: 409 });
  s.crm.update(10, { stage: 'quiet' }, admin);
  assert.throws(() => s.crm.message(10, { channel: 'telegram', text: 'x' }, admin), { status: 409 });
  assert.throws(() => s.crm.message(11, { channel: 'sms', text: 'x' }, admin), { status: 400 });
  assert.throws(() => s.crm.message(11, { channel: 'site', text: '  ' }, admin), { status: 400 });
});

test('Не дошло сохранить — не дошло и отправить: сообщение и запись в карточке в одной транзакции', async t => {
  const s = shop(t);
  s.user(10, { tg: '777' });
  s.db.exec(`CREATE TRIGGER stop BEFORE INSERT ON crm_notes BEGIN SELECT RAISE(ABORT,'нет места'); END`);
  assert.throws(() => s.crm.message(10, { channel: 'telegram', text: 'Привет', req: 'key-00000002' }, admin), /нет места/);
  await s.support.flush();
  assert.equal(s.sent.length, 0);
  assert.equal(s.crm.card(10).client.stage, '');
});

test('Заметки и звонки: повтор не двоится, удаляются только они', t => {
  const s = shop(t);
  s.user(10, { tg: '777' });
  s.crm.addNote(10, { text: 'Просит карту', req: 'key-00000003' }, admin);
  s.crm.addNote(10, { text: 'Просит карту', req: 'key-00000003' }, admin);
  assert.equal(s.crm.card(10).client.stage, '');
  s.crm.addNote(10, { kind: 'contact', text: 'Созвонились' }, { id: 3 });
  const card = s.crm.card(10), notes = card.log.filter(x => x.note);
  assert.deepEqual(notes.map(x => [x.kind, x.by]).sort(), [['contact', 'Второй'], ['note', 'Админ']]);
  assert.deepEqual([card.client.stage, card.client.owner], ['wait', 3]);
  s.crm.message(10, { channel: 'telegram', text: 'Привет' }, admin);
  const mark = s.db.prepare(`SELECT id FROM crm_notes WHERE kind='message'`).get().id;
  assert.throws(() => s.crm.dropNote(mark), { status: 404 });
  assert.equal(s.crm.dropNote(notes[0].note), 10);
  assert.throws(() => s.crm.addNote(10, { text: '' }, admin), { status: 400 });
});

test('Задачи: одна открытая на подсказку, повтор не двоится, закрытую можно вернуть', async t => {
  const s = shop(t);
  s.user(10); s.order(10, 2 * DAY);
  const a = s.crm.addTask({ title: 'Написать', focus: 'unpaid', owner: 1, dueOn: today(-1), req: 'key-00000004' }, admin);
  assert.equal(s.crm.addTask({ title: 'Написать', req: 'key-00000004' }, admin).id, a.id);
  assert.equal(s.crm.addTask({ title: 'Ещё раз', focus: 'unpaid' }, admin).repeated, true);
  assert.equal((await look(s)).focus.items.find(x => x.key === 'unpaid').tasked, true);
  assert.equal(s.crm.due(today()).tasks, 1);
  assert.deepEqual(s.crm.editTask(a.id, { done: true }, { id: 3 }), { title: 'Написать', done: true });
  assert.deepEqual([s.crm.tasks(today()).open.length, s.crm.tasks(today()).done[0].doneBy], [0, 'Второй']);
  const b = s.crm.addTask({ title: 'Снова', focus: 'unpaid', clientId: 10 }, admin);
  assert.notEqual(b.id, a.id);
  s.crm.editTask(a.id, { done: false }, admin);
  const open = s.crm.tasks(today()).open;
  assert.deepEqual(open.map(x => [x.id, x.dueOn, x.client]), [[a.id, today(-1), null], [b.id, null, 'Клиент 10']]);
  assert.deepEqual(s.crm.card(10).tasks.map(x => x.id), [b.id]);
  s.crm.editTask(b.id, { dueOn: today(2), owner: 3 }, admin);
  assert.deepEqual(s.crm.tasks(today()).open[1].owner, 3);
  s.crm.editTask(b.id, { delete: true }, admin);
  assert.throws(() => s.crm.editTask(b.id, { done: true }, admin), { status: 404 });
  assert.throws(() => s.crm.addTask({ title: ' ' }, admin), { status: 400 });
  // Удалили аккаунт — задача остаётся, заметки и этап уходят вместе с ним.
  const c = s.crm.addTask({ title: 'По клиенту', clientId: 10 }, admin);
  s.crm.addNote(10, { text: 'x' }, admin);
  s.db.exec('DELETE FROM orders; DELETE FROM users WHERE id=10');
  assert.equal(s.crm.tasks(today()).open.find(x => x.id === c.id).clientId, null);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM crm_notes').get().n, 0);
});

test('Подсказку можно скрыть на неделю и вернуть', async t => {
  const s = shop(t);
  s.user(10); s.order(10, 2 * DAY);
  assert.equal((await look(s)).focus.items[0].key, 'unpaid');
  s.crm.hide('unpaid', 7, admin);
  const d = await look(s);
  assert.deepEqual([d.focus.items.length, d.focus.hidden.map(x => x.key)], [0, ['unpaid']]);
  s.crm.hide('unpaid', 0, admin);
  assert.equal((await look(s)).focus.items.length, 1);
});

test('Время ответа поддержки: от первого вопроса без ответа, переписка админов не считается', async t => {
  const s = shop(t);
  s.user(10);
  s.db.exec(`INSERT INTO support_threads(id,chat_id,order_id,name,username) VALUES(1,'web:u:10','','К',''),(2,'web:u:1','','А','')`);
  const say = (thread, side, back) => s.db.prepare(`INSERT INTO support_messages(thread_id,side,type,text,dest_chat,delivery,created_at) VALUES(?,?,'text','т','900','sent',?)`).run(thread, side, ago(back));
  say(1, 'customer', 5 * HOUR); say(1, 'customer', 4 * HOUR); say(1, 'admin', 3 * HOUR); say(1, 'admin', 2 * HOUR); say(1, 'customer', HOUR);
  say(2, 'customer', 9 * HOUR); say(2, 'admin', HOUR);
  const d = await look(s);
  assert.deepEqual([d.cur.answers, d.cur.answerMs, d.waiting], [1, 2 * HOUR, 1]);
  assert.match(d.focus.items.find(x => x.key === 'support').why, /1 час/);
});

// ───────── На что сделать упор ─────────
const person = (id, x = {}) => ({ id, name: 'К' + id, out: '', stage: '', buys: [], reviews: 0, drop: null, idle: false, ...x });
const figs = (games = {}, x = {}) => ({ ordered: 0, buyers: 0, lost: 0, lostOpened: 0, minus: [], sources: new Map(),
  games: new Map(Object.entries(games).map(([id, [ordered, buys, profit]]) => [id, { ordered: new Set(Array.from({ length: ordered }, (_, i) => i)), buys, profit }])), ...x });
const hints = x => focusList({ people: [], month: figs(), visits: null, pages: new Map(), games: LIST, spend: null, answers: { n: 0 }, today: today(), now: Date.now(), ...x });
const seen = x => new Map(Object.entries(x).map(([id, people]) => [id, { people, seconds: 18 }]));

test('Пустой магазин — ни одной подсказки', () => assert.deepEqual(hints({}), []));

test('Страница без заказов: разница должна быть неслучайной', () => {
  assert(Math.abs(atMost(0, 2) - Math.exp(-2)) < 1e-12);
  assert(Math.abs(atMost(2, 2) - Math.exp(-2) * 5) < 1e-12);
  const bad = hints({ pages: seen({ roblox: 170, mc: 100, tg: 30 }), month: figs({ roblox: [8, 2, 100], tg: [2, 1, 10] }) });
  const item = bad.find(x => x.key === 'page:mc');
  assert.match(item.title, /Minecraft: смотрят, но не заказывают/);
  assert.match(item.why, /100 человек, заказ оформили ноль/);
  assert.deepEqual(item.go.map(g => g.url || g.tab), ['/minecraft', 'catalog']);
  // Заказов везде мало или людей на странице мало — молчим.
  assert(!hints({ pages: seen({ roblox: 170, mc: 100 }), month: figs({ roblox: [2, 0, 0] }) }).some(x => x.key.startsWith('page:')));
  assert(!hints({ pages: seen({ roblox: 170, mc: 20 }), month: figs({ roblox: [80, 0, 0] }) }).some(x => x.key.startsWith('page:')));
});

test('Усилить — игра, где прибыль на 100 человек вдвое выше средней', () => {
  const x = { pages: seen({ roblox: 170, tg: 32 }), month: figs({ roblox: [5, 4, 150], tg: [1, 1, 350] }) };
  const item = hints(x).find(i => i.key === 'grow:tg');
  assert.match(item.why, /32 человека на странице, 350\s₽ прибыли\. На каждые 100 человек — 1\s094\s₽, в среднем по играм 248\s₽/);
  assert.match(item.how, /Пока это 1 покупка/);
  assert(!hints({ ...x, pages: seen({ roblox: 170, tg: 20 }) }).some(i => i.key.startsWith('grow:')));
});

test('Реклама, доля оплат, спад посещений — только при заметной разнице', () => {
  const ads = (spend, profit) => hints({ spend, month: figs({}, { sources: new Map([['Яндекс Директ', { profit }]]) }) }).some(x => x.key === 'ads');
  assert.deepEqual([ads(500, 100), ads(500, 600), ads(200, 0), ads(null, 0)], [true, false, false, false]);
  const pay = hints({ month: figs({}, { ordered: 12, buyers: 4, lost: 8, lostOpened: 7 }), methods: ['СБП'] }).find(x => x.key === 'payment');
  assert.match(pay.why, /12 человек, заплатили 4\. Из 8 не заплативших 7/);
  assert.match(pay.how, /только одним способом: СБП/);
  const broken = hints({ month: figs({}, { ordered: 12, buyers: 0, lost: 12, lostOpened: 0 }), methods: ['СБП'] })[0];
  assert.match(broken.why, /Из 12 не заплативших до страницы оплаты не дошёл никто/);
  assert.match(broken.how, /открывается ли страница оплаты/);
  assert.doesNotMatch(hints({ month: figs({}, { ordered: 12, buyers: 4 }), methods: ['СБП', 'Карта'] })[0].how, /одним способом/);
  assert(!hints({ month: figs({}, { ordered: 12, buyers: 10 }) }).length);
  const drop = (week, before) => hints({ week: { people: week }, before: { people: before } }).some(x => x.key === 'drop');
  assert.deepEqual([drop(60, 100), drop(80, 100), drop(10, 40)], [true, false, false]);
});

test('Сначала то, что ждёт сейчас; клиенты, с которыми закончили, не всплывают', () => {
  const lost = { at: Date.now() - DAY, sum: 700, lines: [{ title: 'Товар' }] };
  const list = hints({ people: [person(1, { drop: lost, tg: '5' }), person(2, { drop: { ...lost, sum: 300 } }), person(3, { drop: lost, stage: 'wait' }), person(4, { nextOn: today(), stage: 'work' }),
      person(5, { nextOn: today(), stage: 'closed' })],
    orders: [{ title: 'Код', createdAt: ago(3 * HOUR) }], support: [{ since: ago(2 * DAY) }] });
  assert.deepEqual(list.map(x => x.key), ['orders', 'support', 'contacts', 'unpaid']);
  assert.match(list[0].why, /Ждёт Код — 3 часа/);
  assert.match(list[1].why, /2 дня/);
  assert.match(list[2].why, /К4\.$/);
  assert.match(list[3].why, /бросили 2 человека на 1\s000\s₽/);
  assert.match(list[3].how, /В Telegram можно написать 1/);
  // Окно — как у периода «7 дней»: заказ старше в сумму не идёт.
  const recent = hints({ from7: Date.now() - 2 * DAY, people: [person(1, { drop: lost }), person(2, { drop: { ...lost, at: Date.now() - 3 * DAY } })] });
  assert.match(recent[0].why, /заказ бросил 1 человек на 700\s₽/);
  assert.deepEqual([lasted(1), lasted(5 * MIN), lasted(26 * HOUR), lasted(50 * HOUR)], ['1 минуту', '5 минут', '26 часов', '2 дня']);
});

// ───────── Посещения и расход ─────────
test('Источники посещений называются так же, как у заказов', () => {
  const by = host => host === 'vk.com' ? 'ВКонтакте' : host, group = (...a) => visitGroup(...a, by);
  assert.equal(group('ad', 'Яндекс: Директ'), 'Яндекс Директ');
  assert.equal(group('ad', 'Google Ads'), 'Реклама: Google Ads');
  assert.equal(group('organic', 'Яндекс'), 'Поиск Яндекса');
  assert.equal(group('organic', 'Google'), 'Google');
  assert.equal(group('organic', 'Bing'), 'Другие поисковики');
  assert.equal(group('referral', 'vk.com'), 'ВКонтакте');
  assert.equal(group('messenger', 'Telegram'), 'Telegram');
  for (const x of ['cispay.app', 'oauth.telegram.org', 'webmaster.yandex.ru', null]) assert.equal(group('referral', x), 'Прямой заход или нет данных');
  assert.equal(group('direct', null), 'Прямой заход или нет данных');
});

function metrika(over = {}) {
  let time = Date.parse('2026-12-22T09:00:00Z');
  const asked = [], m = { asked, fail: false, active: 0, peak: 0, tick: ms => (time += ms) };
  const answer = p => p.dimensions === 'ym:pv:URLPath' ? { data: [{ dimensions: [{ name: '/roblox' }], metrics: [70] }] }
    : p.dimensions === 'ym:s:startURLPath' ? { data: [{ dimensions: [{ name: '/roblox' }], metrics: [80, 51, 38] }] }
    : { totals: [100, 90], data: [{ dimensions: [{ id: 'ad' }, { name: 'Яндекс: Директ' }], metrics: [60, 55] }, { dimensions: [{ id: 'ad' }, { name: 'Яндекс Директ: Не определено' }], metrics: [4, 4] }] };
  m.v = createVisits({ id: '1', token: 'секрет', api: 'https://m.test', byHost: x => x, now: () => time, async get(url, opts) {
    const u = new URL(url), p = Object.fromEntries(u.searchParams);
    asked.push(p); m.auth = opts.headers.Authorization; m.peak = Math.max(m.peak, ++m.active);
    await new Promise(r => setTimeout(r, 2));
    m.active--;
    if (m.fail) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => answer(p) };
  }, ...over });
  return m;
}
test('Метрика: не больше двух вопросов сразу, ответ хранится, неполный день обрезается по времени', async () => {
  const m = metrika(), day = { from: '2026-12-16', to: '2026-12-22', before: '2026-12-22 12:00:00' };
  assert.deepEqual(m.v.peek(day), { data: null, error: null, stale: true });
  const [a, b] = await Promise.all([m.v.read(day), m.v.read(day)]);
  assert.equal(a, b);
  assert.equal(m.asked.length, 3);
  assert.equal(m.peak, 2);
  assert.equal(m.auth, 'OAuth секрет');
  assert.deepEqual([a.visits, a.people, a.sources.get('Яндекс Директ'), a.pages.get('/roblox'), a.entry.get('/roblox').seconds], [100, 90, { visits: 64, people: 59 }, 70, 38]);
  assert.deepEqual(m.asked.map(p => p.filters).sort(), [`ym:pv:dateTime<'2026-12-22 12:00:00'`, `ym:s:dateTime<'2026-12-22 12:00:00'`, `ym:s:dateTime<'2026-12-22 12:00:00'`]);
  m.tick(9 * MIN); await m.v.read(day); assert.equal(m.asked.length, 3);
  m.tick(2 * MIN); assert.equal(m.v.peek(day).stale, true); assert.equal(m.v.peek(day).data.people, 90);
  await m.v.read(day); assert.equal(m.asked.length, 6);
  // Прошедший период не меняется — хранится дольше.
  const past = { from: '2026-12-01', to: '2026-12-07', short: true };
  await m.v.read(past); m.tick(HOUR); await m.v.read(past);
  assert.equal(m.asked.length, 7);
});

test('Метрика не ответила: прежние числа остаются, через минуту спрашиваем снова', async () => {
  const m = metrika(), day = { from: '2026-12-22', to: '2026-12-22', short: true };
  await m.v.read(day);
  m.tick(11 * MIN); m.fail = true;
  await assert.rejects(m.v.read(day), /Метрика ответила 503/);
  assert.deepEqual([m.v.peek(day).data.people, m.v.peek(day).error, m.v.peek(day).stale], [90, 'Метрика ответила 503', false]);
  await assert.rejects(m.v.read(day)); assert.equal(m.asked.length, 2);
  m.tick(61e3); m.fail = false;
  assert.equal(m.v.peek(day).stale, true);
  assert.equal((await m.v.read(day)).people, 90);
  assert.equal(m.v.peek(day).error, null);
  const slow = metrika({ get: async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); } });
  await assert.rejects(slow.v.read(day), /за 20 секунд/);
});

test('Обзор не ждёт Метрику: сначала база, потом посещения; без ответа — показатели остаются', async t => {
  const m = metrika(), s = shop(t, { visits: m.v });
  s.user(10, { src: 'ad' }); s.order(10, DAY, { status: 'done', amount: 100, cost: 60 });
  const quick = await look(s);
  assert.deepEqual([quick.visits.state, quick.cur.people, quick.cur.buyers, m.asked.length], ['loading', null, 1, 0]);
  const full = await look(s, { wait: true });
  assert.deepEqual([full.visits.state, full.cur.people, full.cur.visits], ['ok', 90, 100]);
  assert.deepEqual(full.games.map(g => [g.id, g.people, g.buyers, g.seconds]), [['roblox', 70, 1, 38]]);
  assert.deepEqual(full.sources.map(x => [x.group, x.people, x.buyers]), [['Яндекс Директ', 59, 1]]);
  assert.equal((await look(s)).visits.state, 'ok');
  const down = metrika(), z = shop(t, { visits: down.v });
  down.fail = true;
  const d = await look(z, { wait: true });
  assert.deepEqual([d.visits.state, d.visits.error, d.cur.people], ['error', 'Метрика ответила 503', null]);
});

test('Расход на рекламу берётся из файла; нет файла или он испорчен — расхода не видно', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-ads-')), file = path.join(dir, 'spend.json');
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const spend = createSpend(file);
  assert.equal(spend('2026-12-01', '2026-12-31'), null);
  fs.writeFileSync(file, JSON.stringify({ at: '2026-12-22T06:00:00Z', days: { '2026-12-16': { cost: 28.79 }, '2026-12-18': { cost: 183.12 }, '2026-11-30': { cost: 5 } } }));
  assert.deepEqual(spend('2026-12-01', '2026-12-31'), { sum: 212, at: '2026-12-22T06:00:00Z' });
  assert.equal(spend('2026-12-17', '2026-12-17').sum, 0);
  fs.writeFileSync(file, '{');
  assert.equal(spend('2026-12-01', '2026-12-31'), null);
  const s = shop(t, { spend: () => ({ sum: 400, at: null }) });
  s.user(10, { src: 'ad' }); s.order(10, DAY, { status: 'done', amount: 100, cost: 60 });
  const d = await look(s);
  assert.equal(d.ads.sum, 400);
  assert.equal(d.sources.find(x => x.group === 'Яндекс Директ').spend, 400);
  assert(d.focus.items.some(x => x.key === 'ads'));
});

test('Отчёт Директа: дни складываются по кампаниям, чужой кабинет и ошибка файл не портят', async () => {
  const tsv = 'Date\tImpressions\tClicks\tCost\n2026-12-16\t100\t5\t28.79\n2026-12-16\t10\t1\t0.10\n2026-12-18\t7\t0\t--\n';
  assert.deepEqual(parseReport(tsv), { '2026-12-16': { cost: 28.89, clicks: 6, shows: 110 }, '2026-12-18': { cost: 0, clicks: 0, shows: 7 } });
  assert.deepEqual(parseReport('Date\tImpressions\tClicks\tCost\n'), {});
  assert.throws(() => parseReport('<html>502</html>'), /нет столбца/);
  const asked = [], queue = [201, 202, 200], waits = [];
  const get = who => async (url, o) => {
    const body = JSON.parse(o.body);
    asked.push([url.split('/').pop(), body, o.headers]);
    if (url.endsWith('clients')) return { json: async () => who };
    const status = queue.shift() || 500;
    return { status, headers: new Map([['retryIn', '2']]), text: async () => status === 200 ? tsv : 'сбой' };
  };
  const opts = { token: 'секрет', login: 'shop', campaigns: [7], from: '2026-12-01', to: '2026-12-22', wait: async ms => { waits.push(ms); }, get: get({ result: { Clients: [{ Login: 'shop' }] } }) };
  assert.equal((await fetchSpend(opts))['2026-12-16'].cost, 28.89);
  assert.deepEqual(waits, [2000, 2000]);
  const reports = asked.filter(x => x[0] === 'reports');
  assert.equal(reports.length, 3);
  assert.equal(new Set(reports.map(x => x[1].params.ReportName)).size, 1); // тот же отчёт, а не новый
  assert.deepEqual(reports[0][1].params.SelectionCriteria.Filter, [{ Field: 'CampaignId', Operator: 'IN', Values: ['7'] }]);
  await assert.rejects(fetchSpend(opts), /Директ ответил 500/);
  await assert.rejects(fetchSpend({ ...opts, get: get({ result: { Clients: [{ Login: 'other' }] } }) }), /другого кабинета/);
  await assert.rejects(fetchSpend({ ...opts, get: get({ error: { error_string: 'Ошибка авторизации' } }) }), /не принял ключ: Ошибка авторизации/);
});
