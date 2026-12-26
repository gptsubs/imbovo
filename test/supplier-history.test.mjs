import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createSupplierHistory, planPurchase, supplierReason } from '../supplier-history.mjs';

const fox = { sid: 'foxreload', cur: 'rub', cmpUsd: 5.3, costRub: 485.1234, balanceUsd: 0, balanceRub: 750.1234,
  payable: true, body: { items: [{ note: 'recipient' }] } };
const bulk = { sid: 'bulkepin', cur: 'usd', cmpUsd: 5.4, costRub: 5.4 * 82.5, balanceUsd: 50, payable: true };
const plan = opts => planPurchase({ quotes: [bulk, fox], suppliers: ['bulkepin', 'foxreload'], pick: null, force: false,
  amount: 500, feePct: 4, rate: 82.5, maxLossPct: 0, ...opts });

test('Лимит ноль пропускает убыточный вариант, даже если его долларовая цена ниже', () => {
  const { go, snapshot } = plan();
  assert.deepEqual(go, [bulk]);
  assert.equal(snapshot.net, 480.00);
  assert.deepEqual(snapshot.offers.map(x => x.reason), ['first', 'loss']);
  assert.equal(snapshot.offers[1].balanceUsd, 0);
  assert.equal(snapshot.offers[1].balanceRub, 750.1234);
  assert.equal(snapshot.offers[1].profit.toFixed(2), '-5.12');
  assert.ok(!JSON.stringify(snapshot).includes('recipient'));
  assert.deepEqual(plan({ quotes: [fox] }).go, []);
  assert.equal(plan({ quotes: [{ ...fox, costRub: 480.00 }] }).go.length, 1);
  assert.equal(plan({ quotes: [{ ...fox, costRub: 480.0001 }] }).go.length, 0);
});

test('Приоритет у самой дешёвой закупки в рублях. Ручной запуск обходит только лимит убытка', () => {
  for (const opts of [{ force: true }, { maxLossPct: 5 }, { amount: 600 }]) {
    const { go, snapshot } = plan(opts);
    assert.deepEqual(go, [bulk, fox]);
    assert.deepEqual(snapshot.offers.map(x => x.reason), ['first', 'reserve']);
    const empty = { ...bulk, payable: false, balanceUsd: 0 };
    const stopped = plan({ ...opts, quotes: [fox, empty] });
    assert.deepEqual(stopped.go, []);
    assert.equal(stopped.waiting, empty);
    assert.equal(stopped.snapshot.strategy, 'cheapest');
    assert.deepEqual(stopped.snapshot.offers.map(x => [x.reason, x.selected]), [['funds', true], ['dearer', false]]);
  }
});

test('Резерв после отказа не перепрыгивает через более дешёвый вариант без денег', () => {
  const next = { ...fox, payable: false, balanceRub: 0 };
  const last = { ...bulk, sid: 'third', costRub: 510 };
  const { go, waiting, snapshot } = plan({ quotes: [last, next, bulk], amount: 600 });
  assert.deepEqual(go, [bulk]);
  assert.equal(waiting, next);
  assert.deepEqual(snapshot.offers.map(x => x.reason), ['first', 'funds', 'dearer']);
  assert.deepEqual(plan({quotes: [next, {...bulk, costRub: next.costRub}], amount: 600}).go.map(x=>x.sid), ['bulkepin']);
  assert.equal(plan({quotes: [next, last]}).snapshot.offers[0].reason, 'loss');
});

test('Распознаём подтверждённый отказ из-за средств, включая коды без текста', () => {
  for (const e of [{status: 402}, {code: 'INSUFFICIENT_BALANCE'}, {code:'BALANCE_NOT_ENOUGH'},
      'недостаточно средств', 'insufficient funds', 'not enough balance', 'Balance too low']) {
    assert.equal(supplierReason(e), 'funds');
  }
  for (const message of ['нет в наличии','OUT_OF_STOCK','Offer is sold out','This product is currently unavailable','offer not found']) assert.equal(supplierReason({message}), 'stock', message);
  assert.equal(supplierReason({message:'Service temporarily unavailable', transient:true}), 'unavailable');
  assert.equal(supplierReason({message:'Price has changed'}), 'price');
  assert.equal(supplierReason({message:'не ответил за 15 секунд', transient:true}), 'timeout');
});

test('У исключённых и недоступных поставщиков видна причина, произвольные поля API не сохраняются', () => {
  const error = Object.assign(new Error('не ответил за 15 секунд · recipient'), { transient: true, secret: 'KEY' });
  const { snapshot } = plan({ suppliers: ['bulkepin', 'foxreload', 'byprice'], quotes: [{ sid: 'bulkepin', error }, fox] });
  assert.deepEqual(snapshot.offers.map(x => x.reason), ['loss', 'timeout', 'disabled']);
  assert.doesNotMatch(JSON.stringify(snapshot), /KEY|recipient|body/);
  assert.equal(plan({ pick: 'bulkepin', quotes: [bulk] }).snapshot.offers[1].reason, 'excluded');
});

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE orders(id TEXT PRIMARY KEY, status TEXT, sup_status TEXT, code TEXT);
    INSERT INTO orders VALUES ('VG-0123ABCD','paid','error',NULL), ('VG-1234ABCD','processing','completed','secret-code')`);
  const sent = [];
  const start = (sendNotice = async text => sent.push(text)) => createSupplierHistory(db, { sendNotice, publicUrl: 'https://example.test' });
  return { db, sent, start, history: start() };
}
const id = 'VG-0123ABCD';

test('История переживает перезапуск, не смешивает заказы и не меняет предыдущую попытку', () => {
  const { history, start } = fixture();
  history.record(id, 'quotes', plan().snapshot);
  history.record(id, 'start', { attempt: 1, sid: 'bulkepin' });
  history.record(id, 'declined', { attempt: 1, sid: 'bulkepin' });
  history.record(id, 'quotes', plan({ force: true, pick: 'foxreload', quotes: [fox] }).snapshot);
  history.record(id, 'start', { attempt: 2, sid: 'foxreload' });
  const events = start().list(id);
  assert.deepEqual(events.map(x => x.kind), ['quotes', 'start', 'declined', 'quotes', 'start']);
  assert.equal(events[0].offers[1].reason, 'loss');
  assert.equal(events[3].offers[0].reason, 'first');
  assert.ok(events.every(e => Number.isFinite(Date.parse(e.at))));
  assert.deepEqual(history.list('VG-1234ABCD'), []);
});

test('После сбоя Telegram доставка повторяется без утечки данных покупателя', async () => {
  const { db, sent, start } = fixture();
  const failed = start(async () => { throw Object.assign(new Error('offline'), { retryAfter: 60 }); });
  failed.record(id, 'exhausted', { private: 'secret-code' }, 'loss');
  await failed.flush();
  assert.equal(failed.list(id)[0].delivery, 'queued');
  const history = start();
  await history.flush();
  assert.equal(sent.length, 0);
  db.exec('UPDATE supplier_events SET retry_at=0');
  await Promise.all([history.flush(), history.flush()]);
  await history.flush();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /убытка/);
  assert.match(sent[0], /admin\.html#order=VG-0123ABCD/);
  assert.doesNotMatch(sent[0], /secret-code/);
  assert.equal(history.list(id)[0].delivery, 'sent');
});

test('Уведомления не уходят после выдачи, отмены, следующей попытки или получения кода', async () => {
  for (const status of ['done', 'canceled', 'refunded', 'paid']) {
    const { history, db, sent } = fixture();
    history.record(id, 'exhausted', {}, 'loss');
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, id);
    if (status === 'paid') history.record(id, 'start', { attempt: 2 });
    history.record('VG-1234ABCD', 'status', {}, 'missing');
    await history.flush();
    assert.deepEqual(sent, []);
    assert.equal(history.list(id)[0].delivery, 'obsolete');
  }
});
