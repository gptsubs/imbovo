// Деньги CRM: каждый показатель сверяется с расчётом, написанным отдельно от кода магазина. Все суммы в проверках выдуманы.
import test from 'node:test';
import assert from 'node:assert/strict';
import { at, admin, DAY, HOUR, last, MIN, period, shop, utc, ago } from './crm-shop.mjs';

const P = period('07.12', '13.12', at('13.12 18:00'));
const money = async (s, p = P, x = {}) => s.crm.ledger({ period: p, ...x });
const total = (rows, f) => rows.reduce((n, r) => n + f(r), 0);

test('Результат по заказам: сумма строк равна итогу до копейки, реклама вычитается один раз', async t => {
  const s = shop(t, { spend: (from, to) => ({ sum: from === '2026-12-07' && to === '2026-12-13' ? 15037 : 0, at: '2026-12-13T14:00:00Z', days: [{ day: '2026-12-09', sum: 15037 }] }) });
  s.user(10, { src: 'ad' }); s.user(11, { src: 'ya' }); s.user(12, { src: 'ad' });
  // 1 040 ₽ с комиссией покупателя 40 ₽, платёжка удержала 41,60, закупка 902,35 → 96,05
  s.bought(s.paid(10, at('08.12 10:00'), at('08.12 10:02'), { amount: 1040, pay_fee: 40 }), at('08.12 10:02'), { cost: 902.35 });
  // 312 ₽, удержано 12,48, закупка 199,99 → 99,53
  s.bought(s.paid(11, at('09.12 12:00'), at('09.12 12:01'), { amount: 312, pay_fee: 12 }), at('09.12 12:01'), { cost: 199.99 });
  // 208 ₽, удержано 8,32, закупка 214,11 → −14,43
  s.bought(s.paid(12, at('10.12 09:00'), at('10.12 09:01'), { amount: 208, pay_fee: 8, game_id: 'mc', title: 'Minecraft: 330' }), at('10.12 09:01'), { cost: 214.11 });
  const d = await money(s), T = d.all;
  assert.deepEqual([T.orders, T.buyers, T.known, T.feeExact], [3, 3, 3, 3]);
  assert.deepEqual([T.paid, T.fee, T.cost, T.result, T.ads, T.after], [156000, 6240, 131645, 18115, 15037, 3078]);
  assert.equal(T.paid - T.back - T.fee - T.reward - T.cost, T.result);
  for (const by of ['game', 'item', 'source']) assert.equal(total(T.cuts[by], x => x.result), T.result, by);
  assert.equal(total(d.rows, r => r.result), T.result);
  // Крупнейший заказ и сценарий без него: реклама та же.
  assert.deepEqual([T.top.result, d.less.result, d.less.after, d.less.orders], [9953, 8162, -6875, 2]);
  // Обзор показывает те же числа.
  const o = await s.look(P);
  assert.deepEqual([o.money.cur.result, o.money.cur.after, o.money.cur.less.after], [18115, 3078, -6875]);
  const ad = o.sources.find(x => x.group === 'Яндекс Директ');
  assert.deepEqual([ad.buyers, ad.result, ad.ads, ad.after, ad.fresh, ad.perNew], [2, 8162, 15037, -6875, 2, 7519]);
});

test('Неизвестная закупка — не ноль: ручная выдача остаётся в обороте и не попадает в результат', async t => {
  const s = shop(t);
  s.user(10);
  s.bought(s.paid(10, at('08.12 10:00'), at('08.12 10:02'), { amount: 500 }), at('08.12 10:03'), { cost: 300 });
  s.status(s.paid(10, at('09.12 10:00'), at('09.12 10:02'), { amount: 700 }), 'done', at('09.12 11:00'));
  const T = (await money(s)).all;
  assert.deepEqual([T.orders, T.paid, T.known, T.knownPaid, T.result], [2, 120000, 1, 50000, 50000 - 2000 - 30000]);
  assert.deepEqual(T.unknown, { orders: 1, paid: 70000, waiting: 0 });
});

test('Повторное уведомление об оплате и вторая проверка счёта ничего не удваивают', async t => {
  const s = shop(t);
  s.user(10);
  const id = s.paid(10, at('08.12 10:00'), at('08.12 10:02')), bill = { id: 'inv-' + id, status: 'PAID', payload: id + '-t1', amount: 50000 };
  s.facts.told(bill); s.facts.told(bill); s.bill(id, { status: 'PAID', made: at('08.12 10:00'), paid: at('08.12 10:02') });
  s.bought(id, at('08.12 10:02'));
  const d = await money(s);
  assert.deepEqual([d.all.orders, d.all.paid, d.rows.length], [1, 50000, 1]);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM crm_invoices').get().n, 1);
  assert.equal(s.queue().length, 0);
});

test('Комиссия корзины делится по строкам без потерянных копеек', async t => {
  const s = shop(t), when = at('08.12 10:00');
  s.user(10);
  const cart = 'VC-00000000000000A1', ids = [333, 333, 334].map((amount, i) => s.order(10, when, { amount, cart_id: cart, package_id: 'p' + i }));
  s.put('cart_payments', { id: cart, user_id: 10, req_key: 'k', digest: 'd', amount: 1000, gateway: 'cispay', status: 'paid', payment_id: 'inv-' + cart, paid_at: utc(when + MIN) });
  s.bill(cart, { status: 'PAID', made: when, paid: when + MIN, amount: 100000, fee: 4001 });
  for (const id of ids) { s.status(id, 'paid', when + MIN, { payment_id: 'inv-' + cart }); s.bought(id, when + 2 * MIN, { cost: 100 }); }
  const T = (await money(s)).all;
  assert.deepEqual([T.orders, T.buys, T.buyers, T.fee, T.result], [3, 1, 1, 4001, 100000 - 4001 - 30000]);
});

test('Возвраты: полный и частичный уменьшают результат, комиссия платёжки не возвращается', async t => {
  const s = shop(t);
  s.user(10); s.user(11); s.user(12);
  const full = s.paid(10, at('08.12 10:00'), at('08.12 10:02'), { amount: 500 });          // вернули всё, товар не закупали
  s.status(full, 'refunded', at('08.12 15:00'));
  const part = s.paid(11, at('09.12 10:00'), at('09.12 10:02'), { amount: 500, partial: 12550 }); // вернули 125,50
  s.bought(part, at('09.12 10:03'), { cost: 300 });
  const late = s.paid(12, at('10.12 10:00'), at('10.12 10:02'), { amount: 400 });          // товар купили, деньги вернули
  s.bought(late, at('10.12 10:03'), { cost: 250 }); s.status(late, 'refunded', at('11.12 10:00'));
  const d = await money(s), T = d.all, by = Object.fromEntries(d.rows.map(r => [r.id, r]));
  assert.deepEqual([by[full].back, by[full].cost, by[full].result], [50000, 0, -2000]);
  assert.deepEqual([by[part].back, by[part].result], [12550, 50000 - 12550 - 2000 - 30000]);
  assert.deepEqual([by[late].back, by[late].result], [40000, -1600 - 25000]);
  assert.deepEqual([T.paid, T.back, T.backs, T.result], [140000, 102550, 3, -2000 + 5450 - 26600]);
});

test('Платёжка уменьшила зачисление на сумму возврата: возврат не считается комиссией второй раз', async t => {
  const s = shop(t);
  s.user(10); s.user(11);
  // 500 ₽, комиссия 20, вернули 125,50 — зачислено 354,50
  const part = s.paid(10, at('08.12 10:00'), at('08.12 10:02'), { amount: 500, partial: 12550, fee: 2000 + 12550 });
  s.bought(part, at('08.12 10:03'), { cost: 300 });
  // 400 ₽ вернули целиком вместе с комиссией — зачислено 0
  const id = s.order(11, at('09.12 10:00'), { amount: 400 }), inv = s.bill(id, { status: 'PAID', made: at('09.12 10:00'), paid: at('09.12 10:02'), amount: 40000 });
  s.status(id, 'paid', at('09.12 10:02'), { payment_id: inv });
  s.bill(id, { status: 'REFUNDED', made: at('09.12 10:00'), paid: at('09.12 10:02'), amount: 40000, fee: 40000 }); s.status(id, 'refunded', at('09.12 12:00'));
  const d = await money(s), by = Object.fromEntries(d.rows.map(r => [r.id, r]));
  assert.deepEqual([by[part].fee, by[part].back, by[part].result], [2000, 12550, 50000 - 12550 - 2000 - 30000]);
  assert.deepEqual([by[id].fee, by[id].back, by[id].result], [0, 40000, 0]);
});

test('Корзину вернули частично в кабинете платёжки: возврат делится по строкам без потерянных копеек', async t => {
  const s = shop(t), when = at('08.12 10:00'), cart = 'VC-00000000000000A2';
  s.user(10);
  const ids = [333, 333, 334].map((amount, i) => s.order(10, when, { amount, cart_id: cart, package_id: 'p' + i }));
  s.put('cart_payments', { id: cart, user_id: 10, req_key: 'k', digest: 'd', amount: 1000, gateway: 'cispay', status: 'paid', payment_id: 'inv-' + cart, paid_at: utc(when + MIN) });
  s.bill(cart, { status: 'PAID', made: when, paid: when + MIN, amount: 100000, fee: 4001, partial: 10001 });
  for (const id of ids) { s.status(id, 'paid', when + MIN, { payment_id: 'inv-' + cart }); s.bought(id, when + 2 * MIN, { cost: 100 }); }
  const d = await money(s);
  assert.deepEqual([d.all.back, d.all.fee, d.all.result], [10001, 4001, 100000 - 10001 - 4001 - 30000]);
  assert.deepEqual(d.rows.map(r => r.back).sort((a, b) => a - b), [3330, 3330, 3341]);
  // Возврат за одну строку магазин знает сам: остальным строкам достаётся только разница.
  s.put('cart_refunds', { order_id: ids[0], cart_id: cart, amount: 4000, target: 4000, confirmed: 1 });
  const again = await money(s), by = Object.fromEntries(again.rows.map(r => [r.id, r.back]));
  assert.equal(again.all.back, 10001);
  assert.ok(by[ids[0]] > 4000 && by[ids[1]] < 3330 && by[ids[2]] < 3341, JSON.stringify(by));
});

test('Доплата входит в заказ, а рядом видно, когда она пришла', async t => {
  const s = shop(t);
  s.user(10);
  const id = s.paid(10, at('08.12 10:00'), at('08.12 10:02'), { amount: 500 });
  s.put('order_adjustments', { order_id: id, state: 'paid', amount: 150, version: 'v' });
  s.put('balance_tx', { user_id: 10, amount: -150, balance_after: 0, kind: 'supplement', ref: id, created_at: utc(at('10.12 09:30')) });
  s.bought(id, at('10.12 09:31'), { cost: 600 });
  const d = await money(s), r = d.rows[0];
  assert.deepEqual([d.all.paid, r.extra, r.extraAt, r.result], [65000, 15000, new Date(at('10.12 09:30')).toISOString(), 65000 - 2000 - 60000]);
});

test('Баланс: пополнение — не выручка, покупка с баланса считается один раз и без комиссии', async t => {
  const s = shop(t);
  s.user(10);
  s.put('topups', { id: 'TU-0000000A', user_id: 10, amount: 1000, pay_fee: 40, total: 1040, status: 'paid', payment_id: 'inv-t', paid_at: utc(at('08.12 10:00')) });
  const id = s.order(10, at('08.12 11:00'), { amount: 600, pay_method: 'BALANCE' });
  s.put('balance_tx', { user_id: 10, amount: -600, balance_after: 400, kind: 'order', ref: id, created_at: utc(at('08.12 11:00')) });
  s.status(id, 'paid', at('08.12 11:00')); s.bought(id, at('08.12 11:01'), { cost: 500 });
  const d = await money(s);
  assert.deepEqual([d.all.orders, d.all.paid, d.all.fee, d.all.result], [1, 60000, 0, 10000]);
  assert.deepEqual(d.out.topups, { n: 1, sum: 100000, paid: 104000 });
});

test('Скидка уже внутри суммы, реферальное начисление — расход, снятое начисление — нет', async t => {
  const s = shop(t);
  s.user(10); s.user(11);
  const reward = (id, state) => s.put('ref_rewards', { order_id: id, referrer_id: 11, friend_id: 10, base: 480, pct: 5, amount: 24, state, available_at: 'x' });
  const a = s.paid(10, at('08.12 10:00'), at('08.12 10:01'), { amount: 480, discount: 20, ref_disc: 20 }), b = s.paid(10, at('09.12 10:00'), at('09.12 10:01'), { amount: 480 });
  s.bought(a, at('08.12 10:02'), { cost: 300 }); s.bought(b, at('09.12 10:02'), { cost: 300 });
  reward(a, 'hold'); reward(b, 'reversed');
  const T = (await money(s)).all;
  assert.deepEqual([T.paid, T.reward, T.result], [96000, 2400, 96000 - 3840 - 2400 - 60000]);
});

test('Оформили вчера, оплатили сегодня: деньги — сегодня, доля оплативших — по дню заказа, разница названа', async t => {
  const s = shop(t), day1 = period('08.12', '08.12', at('10.12 12:00')), day2 = period('09.12', '09.12', at('10.12 12:00'));
  s.user(10, { at: at('01.12') });
  const id = s.paid(10, at('08.12 23:55'), at('09.12 00:05'), { amount: 500 });
  s.bought(id, at('09.12 00:06'));
  const [a, b] = [await s.look(day1), await s.look(day2)];
  assert.deepEqual([a.money.cur.orders, a.path.steps.map(x => x.orders)], [0, [1, 1, 1, 1]]);
  assert.deepEqual([b.money.cur.orders, b.money.cur.paid, b.path.steps.map(x => x.orders)], [1, 50000, [0, 0, 0, 0]]);
  const [x, y] = [await money(s, day1), await money(s, day2)];
  assert.deepEqual(x.stats, { orders: 1, paid: 50000, diff: [{ key: 'paidother', orders: -1, sum: -50000 }] });
  assert.deepEqual(y.stats, { orders: 0, paid: 0, diff: [{ key: 'paidnow', orders: 1, sum: 50000 }] });
});

test('Админы, проверочные оплаты и «Не клиент» не входят; блокировка сегодня не стирает вчерашнюю выручку', async t => {
  const s = shop(t);
  for (const id of [10, 11, 12]) s.user(id);
  s.bought(s.paid(1, at('08.12 09:00'), at('08.12 09:01'), { amount: 9000 }), at('08.12 09:02'));       // админ
  s.status(s.order(10, at('08.12 09:30'), { amount: 800, payment_id: 'test-1' }), 'done', at('08.12 09:31')); // проверочная
  s.bought(s.paid(11, at('08.12 10:00'), at('08.12 10:01'), { amount: 700 }), at('08.12 10:02'));       // «Не клиент»
  s.bought(s.paid(12, at('08.12 11:00'), at('08.12 11:01'), { amount: 500 }), at('08.12 11:02'));
  s.crm.update(11, { stage: 'skip' }, admin);
  const before = await money(s);
  s.run('UPDATE users SET is_banned=1 WHERE id=12');
  const d = await money(s);
  assert.deepEqual([d.all.paid, d.all.buyers], [50000, 1]);
  assert.equal(d.all.result, before.all.result);
  assert.deepEqual(d.out.skip, { n: 1, paid: 70000 });
  assert.deepEqual(d.stats.diff.sort((a, b) => a.key.localeCompare(b.key)), [{ key: 'admin', orders: -2, sum: -980000 }, { key: 'skip', orders: -1, sum: -70000 }]);
  assert.equal(d.stats.paid + total(d.stats.diff, x => x.sum), d.all.paid);
});

test('Два оплаченных заказа одного пакета — две продажи, а не одна', async t => {
  const s = shop(t);
  s.user(10);
  for (const h of ['10:00', '10:05']) s.bought(s.paid(10, at('08.12 ' + h), at('08.12 ' + h) + MIN), at('08.12 ' + h) + 2 * MIN);
  const d = await money(s), o = await s.look(P);
  assert.deepEqual([d.all.orders, d.all.buys, d.all.buyers, d.all.paid], [2, 2, 1, 100000]);
  assert.deepEqual([o.people.buyers, o.people.fresh, o.people.second, o.unpaid.n], [1, 1, 1, 0]);
});

test('Сравнение — до той же минуты прошлого периода; пустая база процентов не даёт', async t => {
  const s = shop(t), now = at('13.12 18:00');
  s.user(10);
  s.bought(s.paid(10, at('01.12 10:00'), at('01.12 10:01'), { amount: 300 }), at('01.12 10:02'), { cost: 200 });  // в сравнении
  s.bought(s.paid(10, at('06.12 17:59'), at('06.12 17:59'), { amount: 400 }), at('06.12 17:59'), { cost: 200 });  // ещё в сравнении
  s.bought(s.paid(10, at('06.12 18:01'), at('06.12 18:01'), { amount: 900 }), at('06.12 18:02'), { cost: 200 });  // уже нет
  s.bought(s.paid(10, at('08.12 10:00'), at('08.12 10:01'), { amount: 600 }), at('08.12 10:02'), { cost: 200 });
  const o = await s.look(period('07.12', '13.12', now));
  assert.deepEqual([o.money.prev.orders, o.money.prev.paid, o.money.prev.empty], [2, 70000, false]);
  assert.deepEqual(o.money.moves.map(x => [x.key, x.delta]), [['roblox', (60000 - 2400 - 20000) - (70000 - 2800 - 40000)]]);
  const empty = await s.look(period('01.12', '01.12', at('01.12 20:00')));
  assert.deepEqual([empty.money.prev.empty, empty.money.moves], [true, []]);
});

test('Старая закупка в долларах считается по курсу и помечена; оплата без счёта — комиссия по ставке', async t => {
  const s = shop(t);
  s.user(10);
  const id = s.order(10, at('08.12 10:00'), { amount: 500 });
  s.status(id, 'paid', at('08.12 10:01')); s.bought(id, at('08.12 10:02'), { cost: null, usd: 2.5 });
  const { all: T, rows } = await money(s);
  assert.deepEqual([T.fee, T.cost, T.result, T.costRate, T.feeExact], [2000, 20000, 28000, 1, 0]);
  assert.deepEqual([rows[0].feeBy, rows[0].costBy], ['rate', 'rate']);
});

test('Случайный магазин: итоги совпадают с отдельным расчётом в лоб', async t => {
  let seed = 7; // одна и та же «случайность» при каждом запуске
  const rnd = n => { seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) % n; };
  const s = shop(t), want = { paid: 0, back: 0, fee: 0, reward: 0, cost: 0, result: 0, n: 0, unknown: 0, buyers: new Set() };
  for (let id = 10; id < 40; id++) s.user(id, { src: ['ad', 'ya', null][rnd(3)] });
  for (let i = 0; i < 160; i++) {
    const uid = 10 + rnd(30), made = at('01.12 00:00') + rnd(20 * 24 * 60) * MIN, paid = made + rnd(3 * 24 * 60) * MIN, amount = 50 + rnd(3000), fee = Math.floor(amount * 4) + rnd(3), cost = 20 + rnd(300000) / 100;
    const kind = rnd(6), partial = kind === 4 ? rnd(amount * 100) : 0;
    if (kind === 0) { s.order(uid, made, { amount }); continue; }            // не оплачен
    const id = s.paid(uid, made, paid, { amount, fee, partial, game_id: ['roblox', 'mc', 'tg'][rnd(3)] });
    if (kind !== 1) s.bought(id, paid + MIN, { cost });                       // 1 — ждёт выдачи, закупка неизвестна
    if (kind === 5) s.status(id, 'refunded', paid + HOUR);
    const reward = kind === 2 ? 1 + rnd(40) : 0;
    if (reward) s.put('ref_rewards', { order_id: id, referrer_id: 10, friend_id: 11, base: 1, pct: 5, amount: reward, state: 'available', available_at: 'x' });
    const day = new Date(Math.floor(paid / 1000) * 1000 + 3 * HOUR).toISOString().slice(0, 10);
    if (day < '2026-12-07' || day > '2026-12-13') continue;
    want.n++; want.paid += amount * 100; want.buyers.add(uid);
    const back = kind === 5 ? amount * 100 : partial;
    want.back += back;
    if (kind === 1) { want.unknown += amount * 100; continue; }
    want.fee += fee; want.reward += reward * 100; want.cost += Math.round(cost * 100);
    want.result += amount * 100 - back - fee - reward * 100 - Math.round(cost * 100);
  }
  const T = (await money(s)).all;
  assert.ok(want.n > 30);
  assert.deepEqual([T.orders, T.paid, T.back, T.fee, T.reward, T.cost, T.result, T.unknown.paid, T.buyers], [want.n, want.paid, want.back, want.fee, want.reward, want.cost, want.result, want.unknown, want.buyers.size]);
  for (const by of ['game', 'item', 'source']) assert.equal(total(T.cuts[by], x => x.result), want.result, by);
});

test('Пустой магазин: обзор открывается, делить не на что', async t => {
  const s = shop(t), o = await s.look();
  assert.deepEqual([o.money.cur.paid, o.money.cur.after, o.money.cur.top, o.unpaid.n, o.queue.total, o.path.steps[0].orders], [0, null, null, 0, 0, 0]);
  assert.deepEqual([o.games, o.sources, o.weeks, o.focus.items], [[], [], [], []]);
  assert.equal((await money(s, last(7))).rows.length, 0);
  assert.ok(ago(0) > 0 && DAY > 0);
});
