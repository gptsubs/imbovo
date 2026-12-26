// Пополнение через вход в аккаунт целиком: заказ → оплата → почта и пароль → закупка, и всё, что может пойти не так.
// Почта и пароль при этом не остаются нигде, кроме запроса к поставщику (shop.clean).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loginShop, echo, MAIL, PASS, UID } from './login-shop.mjs';

const shop = await loginShop();
test.after(shop.close);
const { boss, ann, eve, bulk, fox, buy, give, act, state, admin, story, clean, until, later, lot, sql } = shop;
const SECRET = { email: MAIL, password: PASS, genshin_uid: UID };
// Отказы, в тексте которых присланные данные.
const BULK_NO = { code: 422, out: x => ({ code: x.password, error: `invalid_request: wrong credentials ${echo(x.email, x.password)}` }) };
const FOX_NO = { code: 400, out: x => ({ code: 'ORDER_ITEM_NOTE_FIELD_REJECTED', detail: `rejected ${echo(x.login, x.password)}` }) };

const is = (id, want, key = 'status') => until(() => state(id)[key] === want, () => `${key} должен быть ${want}: ${JSON.stringify(state(id))}`);
// Покупателя попросили прислать данные ещё раз.
const again = async (id, why) => {
  let a;
  await until(async () => (a = await act(id)).state === 'wait' && a.error, () => 'данные не попросили: ' + JSON.stringify([a, state(id)]));
  assert.match(a.error, why);
};
const told = chat => shop.told.filter(m => String(m.chat_id) === chat).map(m => m.text);
const spent = () => bulk.asked.length + fox.asked.length;
const hasLogin = async id => (await admin(id)).act.hasLogin;
const failed = async id => (await boss('admin/health')).orders.failed.some(o => o.id === id);
const pick = sid => boss('admin/suppliers/pick', { gameId: 'genshin', packageId: 'login60', pick: sid });
const reset = (id, over, want) => boss(`admin/orders/${id}/act`, { action: 'reset', ...over }, want);
// Придержать ответ поставщика на запрос, который подходит под when. caught — сервер его уже ждёт, open() — отпустить.
const hold = when => {
  const h = { caught: false }, gate = new Promise(done => { h.open = done; });
  shop.hold = (path, body) => when(path, body) ? (h.caught = true, gate) : null;
  h.ready = until(() => h.caught, 'сервер не спросил поставщика');
  return h;
};

test.beforeEach(() => {
  Object.assign(shop, { times: 1, hold: null });
  Object.assign(bulk, { balance: 500, create: null, get: null, next: 'completed', silent: false });
  Object.assign(fox, { balance: 500, create: null, get: null, pay: null, next: 'completed' });
  later(2); // сайт ограничивает число запросов в минуту
});

test('У каждого такого товара есть поставщик, которому можно передать почту и пароль', () => {
  const read = file => JSON.parse(fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8')), suppliers = Object.values(read('suppliers.json')).filter(s => s.games);
  let n = 0;
  for (const g of read('public/catalog.json').games) for (const p of g.packages || []) {
    const sent = suppliers.map(s => s.games[g.id]).filter(x => x?.packages?.[p.id]).map(({ packages, ...base }) => ({ ...base, ...packages[p.id] })).map(x => Object.values(x.fields || x.note || {}));
    const secret = src => src.includes('$login') && src.includes('$password');
    if (p.act !== 'login') { assert.ok(!sent.flat().some(src => src.startsWith('$')), `${g.id}/${p.id}: пароль не спрашиваем`); continue; }
    n++;
    assert.ok(g.login && sent.length && sent.every(secret), `${g.id}/${p.id}`);
  }
  assert.equal(n, 28); // Genshin 12, Endfield 16 — всё, что есть у поставщиков
});

test('На сайте это отдельный товар со своей ценой, лишних полей не спрашивает', async () => {
  const [byId, byLogin] = [await lot('c60'), await lot('login60')];
  assert.deepEqual([byId.act, byLogin.act, byLogin.price, byLogin.soldOut], [undefined, 'login', 79, undefined]);
  assert.ok(byLogin.price < byId.price);
  const order = { gameId: 'genshin', account: UID, payMethod: 'SBP' };
  assert.match((await ann('orders', { ...order, packageId: 'c60' }, 400)).error, /Сервер/);
  await ann('orders', { ...order, packageId: 'login60' });
  // У Endfield сервер нужен самому поставщику.
  assert.match((await ann('orders', { ...order, gameId: 'arknights-endfield', packageId: 'o6' }, 400)).error, /Сервер/);
});

test('Оплатили, спросили почту и пароль, пополнили. Данные получил только поставщик', async () => {
  const before = spent(), id = await buy('login60');
  assert.deepEqual(await act(id), { kind: 'login', service: 'HoYoverse', warn: 'HoYoverse не советует передавать пароль другим.', state: 'wait', tries: 0, maxTries: 5 });
  assert.deepEqual([state(id).status, state(id).sup_status], ['paid', null]);
  await until(() => told('555').some(t => t.includes(id) && /осталось ввести почту и пароль/.test(t)), 'покупателю не написали');
  for (const over of [{ login: 'не почта' }, { login: '' }, { password: '  ' }, { password: 12345678 }, { password: 'x'.repeat(257) }, { action: 'finish' }]) await give(id, over, 400);
  await give(id, {}, 404, eve);
  assert.equal(spent(), before);
  await give(id);
  await is(id, 'done');
  assert.equal(spent(), before + 1);
  assert.deepEqual(bulk.asked.at(-1).params, { category_id: 'genshin_impact_login', offer_id: '60', fields: SECRET });
  assert.deepEqual(JSON.parse(state(id).sup_request).params.fields, { email: '$login', password: '$password', genshin_uid: UID });
  // Ради проверки цены почту и пароль никуда не отправляем, а ответ поставщика покупателю не показываем: в нём бывают эти же данные.
  assert.equal(shop.calls.filter(c => c.raw.includes(MAIL)).length, 1);
  assert.deepEqual([(await act(id)).state, await hasLogin(id), state(id).code], ['done', false, null]);
  assert.deepEqual((await story(id)).filter(k => k !== 'quotes'), ['paid', 'login_wait', 'login_sent', 'start', 'accepted', 'status']);
  await until(() => told('555').some(t => t.includes(id) && /выполнен/.test(t) && /сменить пароль/.test(t)), 'о выполнении не написали');
  await give(id, {}, 400);
  await clean(id);
});

test('Отказал один поставщик — покупаем у другого. Отказали оба — просим покупателя проверить данные', async () => {
  const id = await buy('login60');
  bulk.create = BULK_NO; fox.create = FOX_NO;
  await give(id);
  await again(id, /^Пополнить не получилось\. Проверьте почту и пароль/);
  assert.deepEqual([state(id).status, state(id).sup_status, (await act(id)).tries], ['paid', 'error', 1]);
  // Админ видит номер ошибки и догадку о причине, но не слова поставщика: в них бывают эти же данные.
  assert.equal(state(id).sup_error, 'Bulk Epin: отклонил заказ: ошибка 422, похоже, не подошли почта или пароль; FoxReload: не принял заказ: данные получателя не приняты');
  await until(() => told('555').some(t => t.includes(id) && /введите почту и пароль ещё раз/.test(t)), 'покупателю не написали');
  await until(() => shop.told.some(m => String(m.chat_id) !== '555' && m.text.includes(id) && /Покупателя попросили/.test(m.text)), 'админам не написали');
  assert.equal(await failed(id), false, 'ход за покупателем: админам делать нечего');
  await clean(id);
  fox.create = null;
  await give(id, { password: 'Втор0й/пароль' });
  await is(id, 'done');
  assert.deepEqual([state(id).sup_supplier, (await act(id)).tries], ['foxreload', 2]);
  assert.deepEqual(fox.asked.at(-1).items[0].note, { login: MAIL, password: 'Втор0й/пароль', genshin_uid: UID });
  assert.equal(fox.paid.length, 1);
  await clean(id, 'Втор0й/пароль');
});

test('Заказ приняли, но аккаунт не пополнили: просим данные ещё раз, а админ может сразу купить у другого', async () => {
  bulk.next = 'processing';
  const id = await buy('login60');
  await give(id);
  await is(id, 'processing');
  await give(id, {}, 409);
  await boss(`admin/orders/${id}/act`, { action: 'reset' }, 409);
  Object.assign([...bulk.orders.values()].at(-1), { status: 'cancelled', error: `Login failed: ${echo(MAIL, PASS)}` });
  await again(id, /^Пополнить не получилось/);
  assert.deepEqual([state(id).status, state(id).sup_status, state(id).sup_error, await hasLogin(id)], ['paid', 'cancelled', 'похоже, не подошли почта или пароль', true]);
  await clean(id);
  await boss(`admin/orders/${id}/supplier`, { supplier: 'foxreload' });
  await is(id, 'done');
  assert.deepEqual([state(id).sup_supplier, fox.asked.at(-1).items[0].note.password, (await act(id)).tries], ['foxreload', PASS, 1]);
  await clean(id);
});

test('Нет денег у самого дешёвого: заказ ждёт пополнения баланса, данные второй раз не спрашиваем', async () => {
  const id = await buy('login60'), before = spent();
  bulk.balance = 0.1;
  await give(id);
  await is(id, 'error', 'sup_status');
  assert.match(state(id).sup_error, /не хватает средств/);
  assert.deepEqual([(await act(id)).state, spent(), await failed(id)], ['queued', before, true]);
  await give(id, {}, 409);
  await boss(`admin/orders/${id}/supplier`, {}, 400);
  bulk.balance = 500;
  await boss(`admin/orders/${id}/supplier`, {});
  await is(id, 'done');
  assert.equal(bulk.asked.at(-1).params.fields.password, PASS);
});

test('Поставщик подорожал: предлагаем доплату, после неё покупаем с теми же данными', async () => {
  // Заодно Endfield: он есть только у Bulk Epin, и вместо UID поставщику нужен сервер.
  const id = await buy('o6', { gameId: 'arknights-endfield', extra: { server: 'Europe' } }), at = `orders/${id}/adjustment`;
  const a = await act(id);
  assert.deepEqual([a.service, a.warn], ['Gryphline', 'Правила Gryphline запрещают давать доступ к аккаунту другим.']);
  assert.match(a.tip, /выключите в игре проверку входа с нового устройства/);
  shop.times = 1.5;
  await give(id);
  await is(id, 'error', 'sup_status');
  const draft = (await admin(id)).adjustment;
  assert.deepEqual([draft.state, (await act(id)).state], ['draft', 'queued']);
  await boss('admin/' + at, { action: 'offer', version: draft.version });
  const mine = async () => (await ann('orders')).orders.find(o => o.id === id).adjustment, { version, amount } = await mine();
  sql('UPDATE users SET balance = 500 WHERE id = ?', shop.annId);
  await ann(at, { action: 'accept', version, amount });
  await is(id, 'done');
  assert.deepEqual([(await mine()).state, bulk.asked.at(-1).params.fields], ['paid', { email: MAIL, password: PASS, server: 'Europe' }]);
});

test('Связь оборвалась: повторяем тот же запрос, второй покупки не будет', async () => {
  bulk.create = 'drop';
  const id = await buy('login60');
  await give(id);
  await until(() => /^повторим/.test(state(id).sup_error), () => JSON.stringify(state(id)));
  assert.deepEqual([state(id).sup_status, (await act(id)).state], ['creating', 'queued']);
  await give(id, {}, 409);
  const first = bulk.asked.at(-1), before = spent();
  bulk.create = null;
  later(2);
  await is(id, 'done');
  assert.deepEqual([bulk.asked.at(-1), spent()], [first, before + 1]);
  await clean(id);
});

test('Сайт перезапустился посреди закупки: данные стёрты, но заказ не теряется и дважды не покупается', async () => {
  // Bulk Epin не ответил, FoxReload заказ создал или нет, но мы этого не узнали; на пятый заказ не хватило денег, а у последнего закупка ещё не началась.
  const [silent, made, lost, poor, early] = [await buy('login330'), await buy('login60'), await buy('login60'), await buy('login330'), await buy('loginmoon')];
  const cut = async id => { await give(id); await until(() => /^повторим/.test(state(id).sup_error), () => JSON.stringify(state(id))); };
  bulk.create = 'drop'; await cut(silent);
  await pick('foxreload');
  fox.create = 'drop-made'; await cut(made);
  fox.create = 'drop'; await cut(lost);
  bulk.balance = 0; await give(poor); await is(poor, 'error', 'sup_status');
  bulk.silent = true; fox.balance = 0;
  await give(early);
  assert.deepEqual([state(early).sup_status, (await act(early)).state], [null, 'queued']);
  await shop.stop('SIGKILL');
  Object.assign(bulk, { create: null, balance: 500, silent: false }); Object.assign(fox, { create: null, balance: 500 });
  const before = spent();
  await shop.boot();
  await is(made, 'done');
  for (const id of [lost, poor, early]) await again(id, /^Введите почту и пароль ещё раз: мы их не храним/);
  await is(silent, 'error', 'sup_status');
  assert.equal(spent(), before, 'сами ничего заново не купили');
  // Bulk Epin мог и купить: сначала проверяет админ, и только он разрешает прислать данные заново.
  assert.match(state(silent).sup_error, /Проверьте в кабинете поставщика заказ с ключом/);
  assert.equal((await act(silent)).state, 'queued');
  await give(silent, {}, 409);
  assert.match((await boss(`admin/orders/${silent}/supplier`, {}, 400)).error, /прошлая закупка могла пройти.*«Попросить ещё раз»/);
  assert.equal((await act(silent)).state, 'queued');
  await reset(silent, {}, 'CONFIRM');
  await reset(silent, { force: true });
  await again(silent, /^Пополнить не получилось/);
  for (const id of [silent, lost, poor, early]) { await give(id); await is(id, 'done'); }
  await pick(null);
  for (const id of [silent, made, lost, poor, early]) await clean(id);
});

test('После пяти неудачных попыток — через поддержку. Админ даёт новые попытки и стирает прежние данные', async () => {
  const id = await buy('login60');
  bulk.create = BULK_NO; fox.create = FOX_NO;
  for (let n = 1; n <= 5; n++) { await give(id); await until(async () => { const a = await act(id); return a.state === 'wait' && a.tries === n && a.error; }); }
  assert.match((await give(id, {}, 429)).error, new RegExp(id));
  const wrote = told('555').length;
  assert.equal(await hasLogin(id), true);
  await reset(id, { action: 'refresh' }, 400);
  await reset(id);
  assert.deepEqual([(await act(id)).tries, await hasLogin(id)], [0, false]);
  await until(() => told('555').length === wrote + 1, 'покупателю не написали');
  // Денег на балансе не хватило: закупки точно не было, подтверждать нечего.
  bulk.create = null; bulk.balance = 0;
  await give(id);
  await until(() => /не хватает средств/.test(state(id).sup_error), () => JSON.stringify(state(id)));
  await reset(id);
  await again(id, /Проверьте почту и пароль/);
  bulk.balance = 500;
  await give(id); await is(id, 'done');
  await reset(id, {}, 400);
});

test('Товар некому купить — на сайте «Нет в наличии», и заказ не создаётся', async () => {
  const auto = on => boss('admin/suppliers/auto', { gameId: 'genshin', packageId: 'login60', auto: on });
  await auto(false);
  assert.deepEqual([(await lot('login60')).soldOut, (await lot('c60')).soldOut], [true, undefined]);
  await ann('orders', { gameId: 'genshin', packageId: 'login60', account: UID, payMethod: 'SBP' }, 409);
  await auto(true);
  assert.equal((await lot('login60')).soldOut, undefined);
});

test('Корзина: почта и пароль нужны к каждому такому товару', async () => {
  const cart = { items: [{ gameId: 'genshin', packageId: 'login60', quantity: 2, account: UID, extra: {} }], payMethod: 'SBP', useBonus: false };
  const { quote, total } = await ann('cart/quote', cart), { orders: [a, b] } = await ann('cart/checkout', { ...cart, quote, expectedTotal: total, reqKey: 'login-cart-1' });
  await shop.paid(a.id);
  await until(async () => (await act(b.id)).state === 'wait' && state(b.id).status === 'paid', 'корзина не оплачена');
  await give(a.id);
  await is(a.id, 'done');
  assert.deepEqual([state(b.id).status, (await act(b.id)).state], ['paid', 'wait']);
  await give(b.id);
  await is(b.id, 'done');
});

test('Заказ завёл или отметил оплаченным админ: форма та же', async () => {
  const make = async status => (await boss('admin/orders', { userId: shop.annId, gameId: 'genshin', packageId: 'login60', account: UID, status })).order.id;
  const ready = await make('paid'), later = await make('pending');
  await give(later, {}, 400);
  await boss(`admin/orders/${later}/status`, { status: 'paid' });
  for (const id of [ready, later]) {
    assert.equal((await act(id)).state, 'wait');
    await give(id);
    await is(id, 'done');
  }
});

test('Оборванный запрос с паролем не попадает в журнал', async () => {
  const id = await buy('login60');
  const r = await fetch(`${shop.base}/api/orders/${id}/act`, { method: 'POST', body: JSON.stringify({ action: 'start', login: MAIL, password: PASS }).slice(0, -1),
    headers: { 'Content-Type': 'application/json', 'X-Vaigame': '1', 'User-Agent': 'login-test', Cookie: ann.sid } });
  assert.equal(r.status, 400);
  await clean(id);
});

test('Поставщик вернул почту и пароль в ошибке при проверке закупки: их нет нигде, даже частями', async () => {
  for (const [sid, sup] of [['bulkepin', bulk], ['foxreload', fox]]) {
    await pick(sid);
    sup.next = 'processing';
    const id = await buy('login60');
    await give(id);
    await is(id, 'processing');
    sup.get = { code: 400, out: () => ({ code: PASS, error: `bad_request ${echo(MAIL, PASS)}`, detail: `login ${echo(MAIL, PASS)}` }) };
    await until(() => /^не удаётся проверить: ошибка 400/.test(state(id).sup_error), () => JSON.stringify(state(id)));
    let shown; // кнопка «Проверить»: если фоновая проверка как раз идёт, ответ — 409
    await until(async () => (shown = await boss(`admin/orders/${id}/supplier`, { action: 'refresh' }, 502).catch(() => null)));
    assert.match(shown.error, /^[\w ]+: ошибка 400(, похоже, не подошли почта или пароль)?$/);
    await clean(id);
    sup.get = null;
    [...sup.orders.values()].at(-1).status = 'completed';
    await is(id, 'done');
    await clean(id);
  }
  await pick(null);
});

test('Поставщик ответил непонятно: к другому не идём и новую закупку без админа не начинаем', async () => {
  const id = await buy('login60'), others = fox.asked.length;
  bulk.create = { code: 409, out: () => ({ error: 'order with this idempotency_key already exists' }) };
  await give(id);
  await is(id, 'error', 'sup_status');
  assert.match(state(id).sup_error, /^Bulk Epin: ошибка 409\. Проверьте в кабинете поставщика заказ с ключом/);
  assert.deepEqual([fox.asked.length, (await act(id)).state, await failed(id)], [others, 'queued', true]);
  await reset(id, {}, 'CONFIRM');
  await reset(id, { force: true });
  bulk.create = null;
  await give(id);
  await is(id, 'done');
});

test('Товара нет у поставщиков: проверять почту и пароль не просим, купим позже с теми же данными', async () => {
  const id = await buy('login60');
  bulk.create = { code: 422, out: () => ({ error: 'OUT_OF_STOCK' }) }; fox.create = { code: 400, out: () => ({ code: 'OFFER_NOT_ENOUGH_QUANTITY' }) };
  await give(id);
  await is(id, 'error', 'sup_status');
  const a = await act(id);
  assert.deepEqual([a.state, a.error, await failed(id), await hasLogin(id)], ['queued', undefined, true, true]);
  bulk.create = null;
  await boss(`admin/orders/${id}/supplier`, {});
  await is(id, 'done');
});

test('Запоздавшая проверка прошлой закупки не трогает новую', async () => {
  const ids = [await buy('login60'), await buy('login60')], id = ids[1];
  bulk.next = fox.next = 'processing';
  for (const x of ids) { await give(x); await is(x, 'processing'); }
  const [first, second] = [...bulk.orders.values()].slice(-2);
  // Фоновая проверка взяла оба заказа и ждёт ответа по первому.
  sql(`UPDATE orders SET sup_updated_at = datetime('now', '+1 day') WHERE id = ?`, id);
  const h = hold(p => p === '/orders/' + first.id);
  await h.ready;
  // Тем временем по второму деньги вернулись, покупатель прислал данные ещё раз, и теперь его пополняет FoxReload.
  Object.assign(second, { status: 'refunded', error: 'CANCELLED. Your balance has been refunded.' });
  await boss(`admin/orders/${id}/supplier`, { action: 'refresh' });
  await again(id, /^Пополнить не получилось/);
  bulk.create = BULK_NO;
  const bought = fox.paid.length;
  await give(id);
  await until(() => state(id).sup_supplier === 'foxreload' && state(id).sup_status === 'processing', () => JSON.stringify(state(id)));
  const seen = shop.calls.length;
  h.open();
  await until(() => shop.calls.slice(seen).some(c => c.url === '/orders/' + first.id), 'следующий проход не начался');
  assert.deepEqual([state(id).sup_supplier, state(id).sup_status, (await act(id)).state, fox.paid.length], ['foxreload', 'processing', 'queued', bought + 1]);
  first.status = [...fox.orders.values()].at(-1).status = 'completed';
  for (const x of ids) await is(x, 'done');
});

test('Деньги вернули, пока FoxReload создавал закупку: её не оплачиваем', async () => {
  await pick('foxreload');
  const id = await buy('login60'), paid = fox.paid.length, h = hold((p, body) => p === '/fox/api/orders/' && body);
  await give(id);
  await h.ready;
  await boss(`admin/orders/${id}/status`, { status: 'refunded' }, 'CONFIRM');
  await boss(`admin/orders/${id}/status`, { status: 'refunded', force: true });
  h.open();
  await is(id, 'error', 'sup_status');
  assert.deepEqual([state(id).status, [...fox.orders.values()].at(-1).status, fox.paid.length], ['refunded', 'cancelled', paid]);
  await until(async () => !await hasLogin(id), 'данные закрытого заказа остались');
  await pick(null);
});

// Последняя проверка в файле: часы уходят на сутки вперёд, и новые заказы сайт сразу считает просроченными.
test('Заказ закрыли или прошли сутки — почта и пароль стёрты, даже если поставщиков отключили совсем', async () => {
  const [closed, old] = [await buy('login60'), await buy('login60')];
  bulk.balance = 0;
  await give(closed);
  await is(closed, 'error', 'sup_status');
  assert.equal(await hasLogin(closed), true);
  await boss(`admin/orders/${closed}/status`, { status: 'refunded' });
  await until(async () => !await hasLogin(closed), 'данные закрытого заказа остались');
  await give(closed, {}, 400);
  bulk.balance = 500;
  await shop.again({ BULKEPIN_API_KEY: '', FOXRELOAD_API_KEY: '' });
  await give(old);
  later(23 * 60);
  assert.equal(await hasLogin(old), true);
  later(65);
  await until(async () => !await hasLogin(old), 'данные лежат дольше суток');
  await again(old, /^Введите почту и пароль ещё раз/);
  await shop.again();
  assert.match((await boss(`admin/orders/${old}/supplier`, {}, 400)).error, /Ждём от покупателя почту и пароль/);
  await give(old);
  await is(old, 'done');
});
