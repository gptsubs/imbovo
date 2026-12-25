import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { minimumPrice, buyerFee, covers, proceeds, cheapestCost, createPriceBook, foxPayment, topupLow, topupPrice, topupSteps } from '../price-protection.mjs';
import { priceCart } from '../cart.mjs';
import { planPurchase } from '../supplier-history.mjs';
import { createAdjustments, matchesCisInvoice } from '../order-adjustments.mjs';

test('Для возврата и повторного счёта должны совпасть все реквизиты платежа', () => {
  const o = { id: 'VG-TEST', payment_id: 'transaction' };
  const p = { id: o.payment_id, order_id: o.id + '-attempt', payload: o.id, amount: 49100, currency: 'RUB' };
  assert.ok(matchesCisInvoice(p, o, 491));
  assert.ok(matchesCisInvoice({ ...p, payload: null }, o, 491));
  for (const patch of [{ payload: 'other' }, { order_id: 'VG-TEST1-attempt' }, { id: 'other' },
    { amount: 491 }, { currency: 'USD' }, { is_sandbox: true }]) {
    assert.equal(matchesCisInvoice({ ...p, ...patch }, o, 491), false);
  }
  assert.equal(matchesCisInvoice(null, o, 491), false);
  assert.equal(matchesCisInvoice(p, o, 492), false);
});

test('Порог учитывает округление комиссии и копейки, не завышает цену. Его хватает и в корзине', () => {
  for (const [buyer, merchant] of [[4, 4], [0, 0], [0, 4], [3, 5.5], [7, 3.25]]) {
    const net = p => proceeds(p + Math.floor(p * buyer / 100), merchant);
    for (const cost of [0.001, 1, 23.99, 24, 24.01, 98, 447.4554, 471.36, 471.361, 482.4293, 56_400.06]) {
      const p = minimumPrice(cost, buyer, merchant);
      assert.ok(net(p) + 1e-9 >= cost);
      assert.ok(net(p - 1) < cost - 1e-9);
    }
    // Комиссию считают со всей корзины и делят между товарами: строке достаётся то больше рубля, то меньше.
    for (const costs of [[958.5, 958.5], [24.01, 482.4293, 471.36], Array(10).fill(101.3)]) {
      const { items } = priceCart(costs.map(cost => ({ price: minimumPrice(cost, buyer, merchant) })), { discount: 0, bonusAvailable: 0, feePct: buyer });
      items.forEach((l, i) => assert.ok(covers(proceeds(l.amount, merchant), costs[i]), `${buyer}/${merchant}: ${l.amount} ₽ при закупке ${costs[i]}`));
    }
  }
  assert.equal(minimumPrice(482.4293, 4, 4), 484);
  assert.equal(minimumPrice(471.36, 4, 4), 473);
  assert.throws(() => minimumPrice(Infinity, 4, 4));
  assert.throws(() => minimumPrice(15, 4, 100));
});

test('Порог витрины и закупка выбирают одну фактическую стоимость независимо от остатка денег', () => {
  const rub = { sid: 'a', cmpUsd: 5.3, costRub: 482.4293, payable: true };
  const usd = { sid: 'b', cmpUsd: 5.3821, costRub: 447.4554, payable: true };
  const err = { sid: 'c', costRub: 1, error: Error('сбой') };
  const quotes = [rub, usd, err];
  const args = { quotes, suppliers: ['a','b','c'], amount: 491, feePct: 4, maxLossPct: 0 };
  assert.equal(cheapestCost(quotes), usd);
  assert.deepEqual(planPurchase(args).go, [usd]);
  assert.deepEqual(planPurchase({ ...args, supplement: 12 }).go, [usd, rub]);
  const unfunded = { ...usd, payable: false };
  assert.equal(cheapestCost([unfunded, rub]), unfunded);
  assert.equal(cheapestCost([unfunded, usd]), usd);
  assert.equal(cheapestCost([{ ...usd, available: false }, rub]), rub);
  assert.equal(cheapestCost([{ ...usd, ready: false }, rub]), rub);
  assert.equal(cheapestCost([{ ...usd, payable: false }, { ...rub, payable: false }]).sid, 'b');
  assert.equal(cheapestCost([err, { costRub: null }, { costRub: -2 }]), null);
});

test('FoxReload выбирает более дешёвую валюту и сохраняет точную сумму', () => {
  const best = foxPayment('12.5985', '1141.7217', 83.436779, {usd: 0, rub: 3000});
  assert.equal(best.cur, 'usd');
  assert.equal(best.total, '12.5985');
  assert.equal(best.costRub, 12.5985 * 83.436779);
  assert.equal(best.payable, false);
  assert.equal(foxPayment('12.5000', '1000.0000', 80, {usd: 0, rub: 1000}).cur, 'rub');
  assert.equal(foxPayment(null, '100.0000', 80, null).payable, null);
  assert.equal(foxPayment('12.5000', null, 80, {}).cur, 'usd');
  assert.equal(foxPayment(null, null, 80, {}), null);
});

test('Дешёвый кошелёк FoxReload пуст: платим из второго, но не в минус', () => {
  // Рублями дешевле, а деньги есть только в долларах: заказ не должен ждать пополнения.
  const pay = (rub, balances) => { const { cur, other } = foxPayment('12.5000', rub, 80, balances); return [cur, other?.cur]; };
  assert.deepEqual(pay('990.0000', {usd: 50, rub: 5000}), ['rub', undefined]);
  assert.deepEqual(pay('990.0000', {usd: 50, rub: 0}), ['rub', 'usd']);
  assert.deepEqual(pay('990.0000', {usd: 5, rub: 0}), ['rub', undefined], 'денег нет нигде');
  assert.deepEqual(pay('900.0000', {usd: 50, rub: 0}), ['rub', 'usd']);
  assert.deepEqual(pay('900.0000', null), ['rub', undefined], 'балансов не знаем');
  const fox = { sid: 'foxreload', ...foxPayment('12.5000', '990.0000', 80, {usd: 50, rub: 0}) };
  const buy = ({ others = [], ...opts }) => {
    const { go, waiting, snapshot } = planPurchase({ quotes: [fox, ...others], suppliers: ['foxreload'], feePct: 0, maxLossPct: 0, ...opts });
    return [go[0]?.cur, waiting?.cur, snapshot.offers[0].reason];
  };
  assert.deepEqual(buy({ amount: 1000 }), ['usd', undefined, 'first']);
  assert.deepEqual(buy({ amount: 999 }), [undefined, 'rub', 'funds'], 'из второго вышел бы убыток — просим пополнить первый');
  assert.deepEqual(buy({ amount: 999, force: true }), ['usd', undefined, 'first'], 'админ решает сам');
  assert.deepEqual(buy({ amount: 989 }), [undefined, undefined, 'loss']);
  // Цену на сайте считали по другому поставщику: у него и покупаем, а не ждём пополнения рублей.
  const others = [{ sid: 'bulkepin', cur: 'usdt', costRub: 995, payable: true }];
  assert.deepEqual(buy({ amount: 996, others }), ['usdt', undefined, 'first']);
  assert.deepEqual(buy({ amount: 994, others }), [undefined, 'rub', 'funds']);
});

test('Цена Steam: запас 1 % к самой дешёвой закупке, и её хватает остальным поставщикам', () => {
  assert.equal(topupLow([1], [[0, 0]]), 1.01);
  assert.equal(topupLow([1, 1.005], [[0, 0]]), 1.01);
  assert.equal(topupLow([1.03, 1], [[0, 0]]), 1.03);
  assert.equal(topupLow([1, 1.03, 1.06], [[0, 0]]), 1.03, 'слишком дорогой не в счёт');
  assert.equal(topupLow([1], [[0, 0], [4, 4]]), 1.011619, 'по самому дорогому для магазина способу оплаты, округление вверх');
  assert.equal(topupLow([0], [[4, 4]]), 0);
});

test('Большую сумму Steam продают не все: цена считается по тем, кто продаёт её за один раз', () => {
  const steps = offers => topupSteps(offers, [[0, 0]]);
  assert.deepEqual(steps([[1, 15000], [1.02, null]]), [[15000, 1.02], [null, 1.0302]]);
  assert.deepEqual(steps([[1.02], [1, 15000], [1.03, 40000]]), [[15000, 1.03], [40000, 1.0302], [null, 1.0302]]);
  assert.deepEqual(steps([[1, 15000], [1.2]]), [[15000, 1.01], [null, 1.212]], 'дорогой не в счёт, пока сумму продаёт дешёвый');
  assert.deepEqual(steps([[1], [1.02, 15000]]), [[15000, 1.02], [null, 1.01]]);
  assert.deepEqual(steps([[1, 15000]]), [[null, 1.01]], 'больше не продаёт никто');
  assert.deepEqual(steps([[0]]), [[null, 0]]);
  const low = steps([[1, 15000], [1.02]]), price = sum => topupPrice(sum, { cur: 'RUB', rate: 1, low });
  assert.deepEqual([100, 15000, 15001, 50000].map(price), [102, 15300, 15455, 51510]);
});

test('Комиссию удерживают со всего платежа, включая надбавку покупателя', () => {
  assert.equal(proceeds(1000 + buyerFee(1000, 4), 4), 998.4);
  assert.equal(minimumPrice(1000, 4, 4), 1002);
});

test('Порядок завершения загрузки прайсов не меняет победителя. Свежая цена заказа приоритетнее кэша', () => {
  const db = new DatabaseSync(':memory:');
  const book = createPriceBook(db);
  const a = {sid:'a', costRub:800}, b = {sid:'b', costRub:600};
  const get = () => book.current('game','pack');
  book.update('game','pack', a, 300, 'catalog');
  book.update('game','pack', b, 100, 'catalog');
  assert.equal(get().sid, 'b');
  assert.equal(get().cost, 600);
  assert.equal(get().at, 300);
  for (const source of ['checkout','paid']) {
    book.update('game','pack', a, 400, source);
    for (const at of [200,400]) {
      book.update('game','pack', b, at, 'catalog');
      assert.equal(get().sid, 'a');
      assert.equal(get().source, source);
    }
  }
  book.update('game','pack', b, 410, 'catalog');
  assert.equal(get().cost,600);
  db.close();
});

test('История не хранит данные получателя, объединяет повторы и не затирает свежий порог', () => {
  const db = new DatabaseSync(':memory:');
  const b = createPriceBook(db), now = Date.now(), lot = 'game|pkg|';
  const row = { lot, sid: 'x', usd: 1, rub: 91, cost: 91, currency: 'rub', available: true, payable: true,
    account: 'secret', order: { private: 'customer' }, stock: 13 };
  b.record({ ...row, at: now - 1000 });
  b.record({ ...row, at: now - 500, stock: 11 });
  b.record({ ...row, at: now, rub: 92, cost: 92 });
  b.record({ ...row, at: now - 1, rub: 40 });
  const h = b.history(lot);
  assert.equal(h.entries.length, 2);
  assert.deepEqual(h.entries.map(x => x.rub), [92, 91]);
  assert.equal(h.entries[1].seen, now - 500);
  assert.doesNotMatch(JSON.stringify(h), /secret|customer|account/);
  b.update('game','pkg',{ sid: 'x', costRub: 91 }, now, 'checkout');
  b.update('game','pkg',{ sid: 'x', costRub: 50 }, now - 10, 'catalog');
  assert.equal(createPriceBook(db).current('game','pkg').cost, 91);
  b.update('game','pkg',{ sid: 'x', costRub: 50 }, now + 10, 'catalog');
  assert.equal(b.current('game','pkg').cost, 50);
  b.prune(now + 91 * 86400_000);
  assert.equal(db.prepare('SELECT count(*) n FROM supplier_prices').get().n, 0);
  db.close();
});

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE orders (id TEXT PRIMARY KEY, user_id INTEGER, status TEXT, payment_id TEXT, package_id TEXT,
      sup_status TEXT, sup_attempts INTEGER, sup_order_id TEXT, code TEXT, amount INTEGER, updated_at TEXT);
    CREATE TABLE activations (order_id TEXT);
    CREATE TABLE balance_tx (kind TEXT, ref TEXT, amount INTEGER);
    INSERT INTO orders VALUES('a',1,'paid','bank','pkg','error',0,NULL,NULL,491,NULL)`);
  const get = () => db.prepare('SELECT * FROM orders').get(), busy = new Set(), events = [];
  const inTx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const balanceMove = (_, delta, kind, id) => db.prepare('INSERT INTO balance_tx VALUES(?,?,?)').run(kind, id, delta);
  const a = createAdjustments({ db, inTx, balanceMove, httpError: (_, msg) => Error(msg),
    history: { record: (...v) => events.push(v) }, busy });
  const version = () => a.row('a')?.version;
  return { db, get, busy, events, a, version, inTx };
}

test('Доплата требует решения администратора и подтверждения суммы покупателем. Дубли не списываются', () => {
  const { db, get, a, version, inTx } = fixture();
  a.propose('a', 12);
  assert.equal(a.display(get()), null);
  assert.throws(() => a.accept('a', version(), 12, 12));
  const first = version();
  a.offer('a', first, 12);
  assert.ok(a.locked('a'));
  assert.throws(() => a.requestRefund('a', first));
  assert.throws(() => a.accept('a', version(), 11, 12));
  assert.throws(() => a.accept('a', version(), 12, 13));
  assert.ok(a.accept('a', version(), 12, 10).changed);
  assert.equal(a.extra('a'), 0);
  const correct = version();
  assert.equal(a.accept('a', correct, 10, 10).paid, 10);
  assert.throws(() => a.accept('a', correct, 10, 10));
  assert.throws(() => a.requestRefund('a', correct));
  a.propose('a', 23);
  assert.equal(a.extra('a'), 10);
  assert.equal(get().amount, 491);
  assert.equal(inTx(() => a.close(get())), 10);
  assert.equal(inTx(() => a.close(get())), 0);
  assert.deepEqual(db.prepare('SELECT amount FROM balance_tx ORDER BY rowid').all().map(x => x.amount), [-10, 10]);
  db.close();
});

test('Запрос возврата останавливает выдачу, повторное подтверждение и доплату', () => {
  const { db, a, version, busy, events } = fixture();
  a.propose('a', 12);
  busy.add('a');
  assert.throws(() => a.offer('a', version(), 12));
  busy.clear();
  a.offer('a', version(), 12);
  const ver = version();
  a.requestRefund('a', ver);
  assert.equal(events.at(-1)[3], 'refund');
  assert.ok(a.locked('a'));
  assert.throws(() => a.accept('a', ver, 12, 12));
  assert.throws(() => a.withdraw('a', version()));
  const ref = version();
  a.refunding('a', ref);
  assert.throws(() => a.refunding('a', ref));
  assert.ok(a.locked('a'));
  db.close();
});

test('Если цена вернулась, денег не берём. После попытки закупки не предлагаем доплату', () => {
  const { db, a, version } = fixture();
  a.propose('a', 12); a.offer('a', version(), 12);
  assert.equal(a.accept('a', version(), 12, 0).paid, 0);
  assert.equal(a.locked('a'), false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM balance_tx').get().n, 0);
  for (const sql of ["sup_attempts=1", "sup_attempts=0, code='issued'", "code=NULL, sup_order_id='id'", "sup_order_id=NULL, status='done'"]) {
    db.exec('UPDATE orders SET ' + sql);
    a.propose('a', 12);
    assert.equal(a.row('a'), undefined);
  }
  db.close();
});
