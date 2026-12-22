// Остальное в CRM: списки и карточка клиента, сообщения и заметки, гипотезы, посещения из Метрики и расход на рекламу.
// Деньги — crm-money.test.mjs, случаи и задачи — crm-cases.test.mjs, весь путь на настоящем сервере — crm-http.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { admin, ago, DAY, HOUR, last, LIST, MIN, mskDay, other, shop, utc } from './crm-shop.mjs';
import { audience, createVisits, createSpend, visitGroup } from '../crm-visits.mjs';
import { sourcing } from '../crm-report.mjs';
import { focusList, atMost, lasted } from '../crm-focus.mjs';
import { fetchSpend, parseReport } from '../scripts/ads-spend.mjs';

const day = n => mskDay(Date.now() + n * DAY);

test('Закрытый клиент уходит из неоплаченных и возвращается, если снова не оплатил', async t => {
  const s = shop(t);
  s.user(10); s.order(10, ago(2 * DAY));
  assert.deepEqual(await s.ids('unpaid'), [10]);
  s.crm.update(10, { stage: 'closed' }, admin);
  assert.deepEqual(await s.ids('unpaid'), []);
  s.run('UPDATE crm_clients SET updated_at=?', utc(ago(DAY)));
  s.order(10, ago(HOUR));
  assert.deepEqual(await s.ids('unpaid'), [10]);
});

test('Заблокированные, боты и «Не клиент» — в отдельном списке; оплативший остаётся клиентом всегда', async t => {
  const s = shop(t);
  s.user(10, { is_banned: 1 }); s.order(10, ago(HOUR));
  s.user(11); for (let i = 0; i < 5; i++) s.order(11, ago(2 * HOUR - i * 1000));
  s.user(12); s.order(12, ago(HOUR)); s.crm.update(12, { stage: 'skip' }, admin);
  s.user(13, { is_banned: 1 }); s.bought(s.paid(13, ago(HOUR), ago(HOUR), { amount: 300 }), ago(HOUR), { cost: 200 });
  const o = await s.look();
  assert.deepEqual([o.people.buyers, o.money.cur.paid, o.unpaid.n, o.path.steps[0].people], [1, 30000, 0, 1]);
  assert.deepEqual((await s.ids('all')), [13]);
  assert.deepEqual((await s.crm.clients({ segment: 'skip' })).rows.map(r => [r.id, r.out]).sort(), [[10, 'ban'], [11, 'bot'], [12, 'skip']]);
  assert.deepEqual((await s.ids('all', { search: 'u12@' })), [12]); // поиск находит и их
  await assert.rejects(s.crm.card(1), { status: 404 });      // админ — не клиент
});

test('Списки клиентов: пора связаться, без отзыва, давно без покупок; порядок и поиск по номеру заказа', async t => {
  const s = shop(t);
  for (const id of [10, 11, 12, 13]) s.user(id, { at: ago(80 * DAY) });
  const old = s.paid(10, ago(40 * DAY), ago(40 * DAY), { amount: 900 }); s.bought(old, ago(40 * DAY));
  const seen = s.paid(11, ago(2 * DAY), ago(2 * DAY), { amount: 100 }); s.bought(seen, ago(2 * DAY));
  s.put('reviews', { order_id: seen, user_id: 11, game_id: 'roblox', rating: 5, text: 'Быстро', created_at: utc(ago(DAY)) });
  s.order(12, ago(HOUR));
  assert.deepEqual([(await s.ids('idle')), (await s.ids('noreview')), (await s.ids('none'))], [[10], [10], [13]]);
  assert.deepEqual((await s.ids('all')), [12, 11, 10, 13]);
  assert.deepEqual((await s.ids('all', { sort: 'spent' })).slice(0, 2), [10, 11]);
  assert.deepEqual((await s.ids('all', { search: old.toLowerCase() })), [10]);
  s.crm.update(13, { nextOn: day(1) }, admin);
  s.crm.update(12, { nextOn: day(0), owner: 3 }, admin); s.run('UPDATE crm_clients SET next_on=? WHERE user_id=12', day(-1));
  assert.deepEqual((await s.ids('due')), [12]);
  // Назначили день или ответственного — клиент в работе; сняли — этап не трогаем.
  s.crm.update(11, { owner: 1 }, admin); s.crm.update(11, { owner: null }, admin);
  assert.deepEqual((await Promise.all([13, 12, 11, 10].map(id => s.crm.card(id)))).map(x => x.client.stage), ['work', 'work', 'work', '']);
  assert.deepEqual((await Promise.all(['all', 'unpaid', 'due', 'нет такого'].map(x => s.crm.clients({ segment: x })))).map(x => x.sort), ['recent', 'lost', 'next', 'recent']);
  assert.equal((await s.crm.clients({ segment: 'unpaid', sort: 'recent' })).sort, 'recent');
  assert.deepEqual(s.crm.due(), { tasks: 0, contacts: 1 });
  s.crm.update(12, { stage: 'closed' }, admin);
  assert.deepEqual([(await s.ids('due')).length, (await s.crm.card(12)).client.nextOn, s.crm.due().contacts], [0, null, 0]);
  s.crm.update(12, { nextOn: day(0) }, admin);
  assert.equal((await s.crm.card(12)).client.stage, 'work'); // назначили новый день — снова в работе
  for (const bad of [{ stage: 'vip' }, { owner: 10 }, { nextOn: '2026-02-30' }]) assert.throws(() => s.crm.update(12, bad, admin), { status: 400 });
});

test('Сообщение клиенту уходит через поддержку один раз, видно в карточке и ставит «Ждём ответа»', async t => {
  const s = shop(t);
  s.user(10, { tg: '777' }); s.user(11); s.user(12, { is_banned: 1 });
  s.order(10, ago(2 * DAY)); s.order(11, ago(2 * DAY));
  const body = { channel: 'telegram', text: ' Здравствуйте!\r\nЧто помешало? ', req: 'key-00000001' };
  const first = await s.crm.message(10, body, admin);
  assert.equal(first.name, 'Клиент 10');
  assert.deepEqual(await s.crm.message(10, body, admin), { repeated: true });
  await s.support.flush();
  assert.deepEqual(s.sent.map(m => [m.chat_id, m.text]), [['777', 'Поддержка Vaigame\n\nЗдравствуйте!\nЧто помешало?']]);
  const card = (await s.crm.card(10));
  assert.deepEqual([card.client.stage, card.client.owner], ['wait', 1]);
  assert.deepEqual(card.log.filter(x => x.kind === 'out').map(x => [x.text, x.by, x.thread, x.failed]), [['Здравствуйте!\nЧто помешало?', admin.name, first.thread, false]]);
  // Ответ клиента приходит в то же обращение и в карточку.
  s.support.receive({ chat: { id: 777, type: 'private' }, message_id: 5, from: { id: 777, first_name: 'К' }, text: 'Не прошла оплата' });
  assert.equal((await s.crm.card(10)).log.filter(x => x.kind === 'in')[0]?.text, 'Не прошла оплата');
  assert.equal(s.support.waiting().length, 1);
  // На сайт — в чат аккаунта. Telegram без привязки, заблокированному и «Не беспокоить» — нельзя.
  await s.crm.message(11, { channel: 'site', text: 'Добрый день' }, admin);
  assert.equal(s.db.prepare(`SELECT COUNT(*) n FROM support_threads WHERE chat_id='web:u:11'`).get().n, 1);
  for (const [id, channel] of [[11, 'telegram'], [12, 'site']]) await assert.rejects(s.crm.message(id, { channel, text: 'x' }, admin), { status: 409 });
  s.crm.update(10, { stage: 'quiet' }, admin);
  await assert.rejects(s.crm.message(10, { channel: 'telegram', text: 'x' }, admin), { status: 409 });
  await assert.rejects(s.crm.message(11, { channel: 'sms', text: 'x' }, admin), { status: 400 });
  await assert.rejects(s.crm.message(11, { channel: 'site', text: '  ' }, admin), { status: 400 });
});

test('Пока писали, клиент оплатил: «что помешало» ему не уйдёт ни в Telegram, ни письмом', async t => {
  let pay = null;
  const s = shop(t, { sync: async id => pay?.(id) });
  s.user(10, { tg: '777' });
  s.bill(s.order(10, ago(2 * HOUR)), { made: ago(2 * HOUR) });
  const { drop } = (await s.crm.card(10)).client, body = { channel: 'telegram', text: 'Что помешало?', drop: drop.key };
  // Письмо отправляет сам админ, поэтому здесь только проверка: пока повод есть, она ничего не записывает.
  assert.deepEqual(await s.crm.message(10, { ...body, channel: 'mail' }, admin), { checked: true });
  pay = id => { s.bill(id, { made: ago(2 * HOUR), status: 'PAID', paid: ago(MIN) }); s.status(id, 'paid', ago(MIN), { payment_id: 'inv-' + id }); pay = null; };
  for (const channel of ['telegram', 'mail']) await assert.rejects(s.crm.message(10, { ...body, channel }, admin), e => e.apiCode === 'CLIENT_CHANGED');
  await s.support.flush();
  assert.deepEqual([s.sent.length, (await s.crm.card(10)).client.stage], [0, '']);
  await s.crm.message(10, { channel: 'telegram', text: 'Заказ уже выдаём' }, admin);
  await s.support.flush();
  assert.equal(s.sent.length, 1);
});

test('Не дошло сохранить — не дошло и отправить: сообщение и запись в карточке в одной транзакции', async t => {
  const s = shop(t);
  s.user(10, { tg: '777' });
  s.db.exec(`CREATE TRIGGER stop BEFORE INSERT ON crm_notes BEGIN SELECT RAISE(ABORT,'нет места'); END`);
  await assert.rejects(s.crm.message(10, { channel: 'telegram', text: 'Привет', req: 'key-00000002' }, admin), /нет места/);
  await s.support.flush();
  assert.equal(s.sent.length, 0);
  assert.equal((await s.crm.card(10)).client.stage, '');
});

test('Заметки и звонки: повтор не двоится, удаляются только они', async t => {
  const s = shop(t);
  s.user(10, { tg: '777' });
  s.crm.addNote(10, { text: 'Просит карту', req: 'key-00000003' }, admin);
  s.crm.addNote(10, { text: 'Просит карту', req: 'key-00000003' }, admin);
  assert.equal((await s.crm.card(10)).client.stage, '');
  s.crm.addNote(10, { kind: 'contact', text: 'Созвонились' }, other);
  const card = (await s.crm.card(10)), notes = card.log.filter(x => x.note);
  assert.deepEqual(notes.map(x => [x.kind, x.by]).sort(), [['contact', other.name], ['note', admin.name]]);
  assert.deepEqual([card.client.stage, card.client.owner], ['wait', 3]);
  await s.crm.message(10, { channel: 'telegram', text: 'Привет' }, admin);
  const mark = s.db.prepare(`SELECT id FROM crm_notes WHERE kind='message'`).get().id;
  assert.throws(() => s.crm.dropNote(mark), { status: 404 });
  assert.equal(s.crm.dropNote(notes.find(x => x.kind === 'note').note), 10);
  assert.throws(() => s.crm.addNote(10, { text: '' }, admin), { status: 400 });
});

test('Своя задача: повтор не двоится, удаляется целиком; удалили аккаунт — задача остаётся', async t => {
  const s = shop(t);
  s.user(10);
  const a = s.crm.tasks.add({ title: 'Позвонить', clientId: 10, dueOn: day(0), req: 'key-00000004' }, admin);
  assert.equal(s.crm.tasks.add({ title: 'Позвонить', req: 'key-00000004' }, admin).id, a.id);
  assert.equal(s.crm.due().tasks, 1);
  assert.deepEqual((await s.crm.card(10, 1)).tasks.map(x => [x.id, x.title]), [[a.id, 'Позвонить']]);
  const b = s.crm.tasks.add({ title: 'Лишняя' }, admin);
  assert.equal((await s.crm.tasks.act(b.id, { do: 'delete' }, admin)).deleted, true);
  assert.throws(() => s.crm.tasks.card(b.id, 1), { status: 404 });
  assert.throws(() => s.crm.tasks.add({ title: ' ' }, admin), { status: 400 });
  s.crm.addNote(10, { text: 'x' }, admin);
  s.db.exec('DELETE FROM users WHERE id=10');
  assert.equal(s.crm.tasks.list(1).rows.find(x => x.id === a.id).clientId, null);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM crm_notes').get().n, 0);
});

// ───────── Гипотезы ─────────
const person = (id, x = {}) => ({ id, name: 'К' + id, out: '', stage: '', buys: [], reviews: 0, drop: null, idle: false, ...x });
const figs = (games = {}, x = {}) => ({ ordered: 0, paid: 0, lost: { people: 0, opened: 0, sum: 0 }, sources: new Map(),
  games: new Map(Object.entries(games).map(([id, [ordered, buys, result, buyers = buys]]) => [id, { ordered, buys, buyers, result: result * 100 }])), ...x });
const hints = x => focusList({ people: [], month: figs(), visits: null, pages: new Map(), games: LIST, spend: null, answers: { n: 0 }, ...x });
const seen = x => new Map(Object.entries(x).map(([id, people]) => [id, { people, seconds: 18 }]));

test('Пустой магазин — ни одной гипотезы', () => assert.deepEqual(hints({}), []));

test('Страница без заказов: разница должна быть неслучайной', () => {
  assert(Math.abs(atMost(0, 2) - Math.exp(-2)) < 1e-12);
  assert(Math.abs(atMost(2, 2) - Math.exp(-2) * 5) < 1e-12);
  const item = hints({ pages: seen({ roblox: 170, mc: 100, tg: 30 }), month: figs({ roblox: [8, 2, 100], tg: [2, 1, 10] }) }).find(x => x.key === 'page:mc');
  assert.match(item.title, /Minecraft: смотрят, но не заказывают/);
  assert.match(item.seen, /100 человек, заказ оформили ноль\. Если бы заказывали как на остальных страницах, было бы около 5/);
  assert.deepEqual([item.people, item.go[0].view, item.go[0].id], [100, 'page', 'mc']);
  // Заказов везде мало или людей на странице мало — молчим.
  assert(!hints({ pages: seen({ roblox: 170, mc: 100 }), month: figs({ roblox: [2, 0, 0] }) }).some(x => x.key.startsWith('page:')));
  assert(!hints({ pages: seen({ roblox: 170, mc: 20 }), month: figs({ roblox: [80, 0, 0] }) }).some(x => x.key.startsWith('page:')));
});

test('По одной продаже расти не советуем', () => {
  const x = (buys, buyers) => hints({ pages: seen({ roblox: 170, tg: 32 }), month: figs({ roblox: [5, 4, 150], tg: [buys, buys, 350, buyers] }) }).find(i => i.key === 'grow:tg');
  assert.equal(x(1, 1), undefined);
  assert.equal(x(3, 1), undefined);
  assert.match(x(3, 2).seen, /32 человека на странице, 3 покупки, 350\s₽ до рекламы/);
  assert.match(x(3, 2).sure[0], /выборка маленькая/);
});

test('Реклама, доля оплат, спад посещений — только при заметной разнице', () => {
  const ads = (spend, result) => hints({ spend: spend == null ? null : spend * 100, month: figs({}, { sources: new Map([['Яндекс Директ', { result: result * 100 }]]) }) }).some(x => x.key === 'ads');
  assert.deepEqual([ads(500, 100), ads(500, 600), ads(200, 0), ads(null, 0)], [true, false, false, false]);
  const pay = (month, methods = ['СБП']) => hints({ month: figs({}, month), methods }).find(x => x.key === 'payment');
  const some = pay({ ordered: 12, paid: 4, lost: { people: 8, opened: 7, sum: 90000 } });
  assert.match(some.seen, /12 человек, заплатили 4\. Из остальных страницу оплаты открыли 7 из 8/);
  assert.match(some.next, /только одним способом: СБП/);
  assert.equal(some.sum, 90000);
  assert.match(pay({ ordered: 12, paid: 0, lost: { people: 12, opened: 0, sum: 1 } }).next, /открывается ли страница оплаты/);
  assert.doesNotMatch(pay({ ordered: 12, paid: 4 }, ['СБП', 'Карта']).next, /одним способом/);
  assert.equal(pay({ ordered: 12, paid: 10 }), undefined);
  const drop = (week, before) => hints({ week: { people: week }, before: { people: before } }).some(x => x.key === 'drop');
  assert.deepEqual([drop(60, 100), drop(80, 100), drop(10, 40)], [true, false, false]);
  assert.deepEqual([lasted(1), lasted(5 * MIN), lasted(26 * HOUR), lasted(50 * HOUR)], ['1 минуту', '5 минут', '26 часов', '2 дня']);
  assert.ok(person(1).id && hints({ people: [person(1)] }).length === 0);
});

test('Гипотезу можно скрыть и вернуть; из неё получается задача со снимком цифр', async t => {
  const s = shop(t);
  for (let id = 10; id < 20; id++) { s.user(id); s.bill(s.order(id, ago(2 * DAY)), { made: ago(2 * DAY), status: 'EXPIRED' }); }
  const keys = o => o.focus.items.map(x => x.key), P = { ...last(7), month: last(30), week: last(7) };
  assert.ok(keys(await s.look()).includes('payment'));
  s.crm.hide('payment', 7, admin);
  const o = await s.look();
  assert.deepEqual([keys(o).includes('payment'), o.focus.hidden.map(x => x.key)], [false, ['payment']]);
  s.crm.hide('payment', 0, admin);
  const { id } = await s.crm.tasks.take('payment', {}, admin, P), { task } = s.crm.tasks.card(id, 1);
  assert.deepEqual([task.kind, task.people, task.sum, task.facts[0][1]], ['idea', 10, 500000, 'последние 30 дней']);
  assert.equal((await s.look()).focus.items.find(x => x.key === 'payment').task.id, id);
  assert.equal((await s.crm.tasks.take('payment', {}, other, P)).id, id);
  await assert.rejects(s.crm.tasks.take('нет-такого', {}, admin, P), { status: 409 });
});

// ───────── Посещения и расход ─────────
test('Источники посещений называются так же, как у заказов; возврат с оплаты и входа — не источник', async () => {
  const group = (...a) => visitGroup(...a, host => host === 'vk.com' ? 'ВКонтакте' : host);
  for (const [kind, engine, name] of [['ad', 'Яндекс: Директ', 'Яндекс Директ'], ['ad', 'Google Ads', 'Реклама: Google Ads'], ['organic', 'Яндекс', 'Поиск Яндекса'], ['organic', 'Google', 'Google'],
    ['organic', 'Bing', 'Другие поисковики'], ['referral', 'vk.com', 'ВКонтакте'], ['messenger', 'Telegram', 'Telegram'], ['direct', null, 'Прямой заход'], ['referral', null, 'Источник неизвестен'],
    ['referral', 'cispay.app', 'Служебные переходы'], ['referral', 'oauth.telegram.org', 'Служебные переходы'], ['referral', 'webmaster.yandex.ru', 'Служебные переходы'], ['internal', null, 'Служебные переходы']])
    assert.equal(group(kind, engine), name, `${kind} ${engine}`);
});

const row = (names, ...metrics) => ({ dimensions: names.map(x => typeof x === 'object' ? x : { name: x }), metrics });
function metrika(over = {}) {
  let time = Date.parse('2026-12-22T09:00:00Z');
  const asked = [], m = { asked, fail: false, empty: false, active: 0, peak: 0, tick: ms => (time += ms) };
  const answer = p => m.empty ? { totals: [0, 0], data: [] }
    : p.dimensions === 'ym:pv:URLPath' ? { data: [row(['/roblox'], 70)] }
    : p.dimensions === 'ym:s:startURLPath' ? { data: [row(['/roblox'], 80, 51, 38)] }
    : p.dimensions === 'ym:s:paramsLevel2' ? { data: [row(['lot'], 9), row(['pay'], 5)] }
    : p.dimensions?.startsWith('ym:s:clientID') ? { data: [row(['c1', day(-2), { id: 'ad' }], 2), row(['c1', day(-1), { id: 'direct' }], 1), row(['c2', day(-1), { id: 'direct' }], 1), row(['c3', day(-12), { id: 'organic' }], 1)] }
    : p.dimensions?.startsWith('ym:s:date,') ? { data: [row([day(-2), { id: 'ad' }, 'Яндекс: Директ'], 2), row([day(-2), { id: 'ad' }, 'Яндекс Директ: Не определено'], 1), row([day(-1), { id: 'direct' }, null], 2), row([day(-12), { id: 'organic' }, 'Яндекс'], 1), row([day(-12), { id: 'organic' }, 'Google'], 1)] }
    : p.metrics === 'ym:pv:users' ? { totals: [66], data: [row([], 66)] }
    : { totals: [100, 90], data: [row([{ id: 'ad' }, 'Яндекс: Директ'], 60, 55), row([{ id: 'ad' }, 'Яндекс Директ: Не определено'], 4, 4), row([{ id: 'direct' }, null], 36, 34)] };
  m.v = createVisits({ id: '1', token: 'секрет', api: 'https://m.test', byHost: x => x, paths: () => ['/roblox', 'minecraft'], now: () => time, async get(url, opts) {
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
  const m = metrika(), range = { from: '2026-12-16', to: '2026-12-22', before: '2026-12-22 12:00:00' };
  assert.deepEqual(m.v.peek(range), { data: null, error: null, stale: true, at: 0 });
  const [a, b] = await Promise.all([m.v.read(range), m.v.read(range)]);
  assert.equal(a, b);
  assert.deepEqual([m.asked.length, m.peak, m.auth], [3, 2, 'OAuth секрет']);
  assert.deepEqual([a.visits, a.people, a.sources.get('Яндекс Директ'), a.pages.get('/roblox'), a.entry.get('/roblox').seconds], [100, 90, { visits: 64, people: 59 }, 70, 38]);
  assert.deepEqual(m.asked.map(p => p.filters).sort(), [`ym:pv:dateTime<'2026-12-22 12:00:00'`, `ym:s:dateTime<'2026-12-22 12:00:00'`, `ym:s:dateTime<'2026-12-22 12:00:00'`]);
  m.tick(9 * MIN); await m.v.read(range); assert.equal(m.asked.length, 3);
  m.tick(2 * MIN); assert.equal(m.v.peek(range).stale, true); assert.equal(m.v.peek(range).data.people, 90);
  await m.v.read(range); assert.equal(m.asked.length, 6);
  // Прошедший период не меняется — хранится дольше.
  const past = { from: '2026-12-01', to: '2026-12-07', short: true };
  await m.v.read(past); m.tick(HOUR); await m.v.read(past);
  assert.equal(m.asked.length, 7);
});

test('Кто откуда приходил: человек из двух источников виден в обоих, шаги и страницы игр считаются отдельно', async () => {
  const m = metrika(), week = { from: day(-6), to: day(0), deep: true }, who = await m.v.read({ from: day(-20), to: day(0), who: true }), d = audience(await m.v.read(week), who, week);
  assert.deepEqual([...d.clients].map(([id, s]) => [id, [...s].sort()]), [['c1', ['Прямой заход', 'Яндекс Директ']], ['c2', ['Прямой заход']]]); // c3 был раньше этого периода
  assert.deepEqual([d.sources.get('Яндекс Директ').people, d.sources.get('Прямой заход').people], [1, 2]);
  assert.deepEqual([d.gamePages, d.steps.get('lot'), d.steps.get('pay')], [66, 9, 5]);
  assert.ok(m.asked.some(p => p.filters === `ym:pv:URLPath=~'^/(roblox|minecraft)$'`));
  // В один день с одним видом источника было два названия — какой из них у человека, не угадываем.
  assert.deepEqual(who.people.get('c3'), [{ day: day(-12), group: 'Источник неизвестен' }]);
  assert.equal(audience(await m.v.read(week), null, week).clients, null);
  assert.equal(audience(null, who, week), null);
});

test('Источник заказа: метка главнее, потом последний день посещений до заказа; чего не знаем, так и называем', () => {
  const at = day => Date.parse(`2026-12-${day}T09:00:00Z`), who = new Map([['a', [{ day: '2026-12-18', group: 'Яндекс Директ' }, { day: '2026-12-20', group: 'Прямой заход' }, { day: '2026-12-21', group: 'Поиск Яндекса' }]],
    ['b', [{ day: '2026-12-18', group: 'Яндекс Директ' }, { day: '2026-12-18', group: 'Google' }]], ['c', [{ day: '2026-12-18', group: 'Источник неизвестен' }]], ['d', [{ day: '2026-12-18', group: 'Прямой заход' }, { day: '2026-12-18', group: 'Яндекс Директ' }]]]);
  const from = (x, over = {}) => { const r = sourcing({ sourceOf: s => s === 'ad' ? 'Яндекс Директ' : 'Прямой заход или нет данных', who, ...over })(x); return [r.group, r.by]; };
  assert.deepEqual(from({ src: 'ad', ym: 'b', at: at(21) }), ['Яндекс Директ', 'label']);
  assert.deepEqual(from({ ym: 'a', at: at(18) }), ['Яндекс Директ', 'metrika']);  // поиск был уже после заказа
  assert.deepEqual(from({ ym: 'a', at: at(19) }), ['Яндекс Директ', 'metrika']);
  assert.deepEqual(from({ ym: 'a', at: at(20) }), ['Прямой заход', 'direct']);
  assert.deepEqual(from({ ym: 'a', at: at(17) }), ['Источник неизвестен', 'unseen']); // заказ раньше первого посещения
  assert.deepEqual(from({ ym: 'a', at: Date.parse('2026-12-17T21:30:00Z') }), ['Яндекс Директ', 'metrika']); // 00:30 по Москве — уже 18-е
  assert.deepEqual(from({ ym: 'b', at: at(18) }), ['Источник неизвестен', 'many']);
  assert.deepEqual(from({ ym: 'c', at: at(18) }), ['Источник неизвестен', 'many']);
  assert.deepEqual(from({ ym: 'd', at: at(18) }), ['Яндекс Директ', 'metrika']);
  assert.deepEqual(from({ src: '', at: at(18) }), ['Источник неизвестен', 'none']);
  assert.deepEqual(from({ ym: 'a', at: at(18) }, { who: null }), ['Источник неизвестен', 'late']);  // Метрика молчит — не «прямой заход»
  assert.deepEqual(from({ ym: 'a', at: at(18) }, { model: 'label' }), ['Источник неизвестен', 'nolabel']);
});

test('Метрика не ответила: прежние числа остаются, через минуту спрашиваем снова', async () => {
  const m = metrika(), range = { from: '2026-12-22', to: '2026-12-22', short: true };
  await m.v.read(range);
  m.tick(11 * MIN); m.fail = true;
  await assert.rejects(m.v.read(range), /Метрика ответила 503/);
  assert.deepEqual([m.v.peek(range).data.people, m.v.peek(range).error, m.v.peek(range).stale], [90, 'Метрика ответила 503', false]);
  await assert.rejects(m.v.read(range)); assert.equal(m.asked.length, 2);
  m.tick(61e3); m.fail = false;
  assert.equal(m.v.peek(range).stale, true);
  assert.equal((await m.v.read(range)).people, 90);
  assert.equal(m.v.peek(range).error, null);
  const slow = metrika({ get: async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); } });
  await assert.rejects(slow.v.read(range), /за 20 секунд/);
});

test('Обзор не ждёт Метрику: сначала база, потом посещения; без ответа и при нулевом трафике деньги на месте', async t => {
  const make = m => { const s = shop(t, { visits: m.v }); s.user(10); s.bought(s.paid(10, ago(DAY), ago(DAY), { amount: 100, ym_uid: 'c2' }), ago(DAY), { cost: 60 }); return s; };
  const m = metrika(), s = make(m), quick = await s.look();
  assert.deepEqual([quick.visits.state, quick.path.site, quick.money.cur.paid, m.asked.length], ['loading', null, 10000, 0]);
  const full = await s.look(last(7), { wait: true });
  assert.deepEqual([full.visits.state, full.path.site, full.path.visits, full.path.page, full.path.lot, full.path.linked], ['ok', 90, 100, 66, 9, 1]);
  assert.deepEqual(full.games.map(g => [g.id, g.people, g.buyers, g.seconds]), [['roblox', 70, 1, 38]]);
  // Два человека, один пришёл из двух источников: строки больше итога на одного, и это названо.
  assert.deepEqual(full.sources.map(x => [x.group, x.people, x.buyers]), [['Яндекс Директ', 1, 0], ['Прямой заход', 2, 1]]);
  assert.equal(full.sourceNote.crossed, 1);
  assert.equal((await s.look()).visits.state, 'ok');
  const down = metrika(), z = make(down);
  down.fail = true;
  const d = await z.look(last(7), { wait: true });
  assert.deepEqual([d.visits.state, d.visits.error, d.path.site, d.money.cur.paid], ['error', 'Метрика ответила 503', null, 10000]);
  const none = metrika(), e = make(none);
  none.empty = true;
  const zero = await e.look(last(7), { wait: true });
  assert.deepEqual([zero.path.site, zero.path.page, zero.games[0].people, zero.games[0].buyers, zero.sources[0].people], [0, 0, 0, 1, 0]);
});

test('Заказ со страницы, которую Метрика не видела, не прячется: стоит рядом с нулём и помечен', async t => {
  const m = metrika(), s = shop(t, { visits: m.v });
  s.user(10); s.user(11);
  s.order(10, ago(DAY), { game_id: 'df', title: 'Delta Force: 100' }); s.order(11, ago(DAY), { game_id: 'df', title: 'Delta Force: 100', ym_uid: 'c1' });
  const o = await s.look(last(7), { wait: true }), df = o.games.find(g => g.id === 'df');
  assert.deepEqual([df.people, df.ordered, df.blind], [0, 2, 1]);
  assert.deepEqual([o.sourceNote.made, o.sourceNote.blindMade], [2, 1]);
});

test('Расход на рекламу берётся из файла; нет файла или он испорчен — расхода не видно, заказы на месте', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-ads-')), file = path.join(dir, 'spend.json');
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const spend = createSpend(file);
  assert.equal(spend('2026-12-01', '2026-12-31'), null);
  fs.writeFileSync(file, JSON.stringify({ at: '2026-12-22T06:00:00Z', days: { '2026-12-16': { cost: 10.25 }, '2026-12-18': { cost: 90.5 }, '2026-11-30': { cost: 5 } } }));
  assert.deepEqual(spend('2026-12-01', '2026-12-31'), { sum: 10075, at: '2026-12-22T06:00:00Z', days: [{ day: '2026-12-16', sum: 1025 }, { day: '2026-12-18', sum: 9050 }] });
  assert.equal(spend('2026-12-17', '2026-12-17').sum, 0);
  fs.writeFileSync(file, '{');
  const s = shop(t, { spend });
  s.user(10, { src: 'ad' }); s.bought(s.paid(10, ago(DAY), ago(DAY), { amount: 100 }), ago(DAY), { cost: 60 });
  const o = await s.look();
  assert.deepEqual([o.money.cur.paid, o.money.cur.ads, o.money.cur.after, o.money.adsAt], [10000, null, null, null]);
});

test('Отчёт Директа: дни складываются по кампаниям, чужой кабинет и ошибка файл не портят', async () => {
  const tsv = 'Date\tImpressions\tClicks\tCost\n2026-12-16\t100\t5\t20.30\n2026-12-16\t10\t1\t0.10\n2026-12-18\t7\t0\t--\n';
  assert.deepEqual(parseReport(tsv), { '2026-12-16': { cost: 20.4, clicks: 6, shows: 110 }, '2026-12-18': { cost: 0, clicks: 0, shows: 7 } });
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
  assert.equal((await fetchSpend(opts))['2026-12-16'].cost, 20.4);
  assert.deepEqual(waits, [2000, 2000]);
  const reports = asked.filter(x => x[0] === 'reports');
  assert.equal(reports.length, 3);
  assert.equal(new Set(reports.map(x => x[1].params.ReportName)).size, 1); // тот же отчёт, а не новый
  assert.deepEqual(reports[0][1].params.SelectionCriteria.Filter, [{ Field: 'CampaignId', Operator: 'IN', Values: ['7'] }]);
  await assert.rejects(fetchSpend(opts), /Директ ответил 500/);
  await assert.rejects(fetchSpend({ ...opts, get: get({ result: { Clients: [{ Login: 'other' }] } }) }), /другого кабинета/);
  await assert.rejects(fetchSpend({ ...opts, get: get({ error: { error_string: 'Ошибка авторизации' } }) }), /не принял ключ: Ошибка авторизации/);
});
