// Журнал счетов CRM: что магазин помнит об ответах платёжки и как догоняет пропущенное.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ago, DAY, HOUR, MIN, shop, utc } from './crm-shop.mjs';
import { createFacts } from '../crm-facts.mjs';

const row = (s, id) => s.db.prepare('SELECT * FROM crm_invoices WHERE id=?').get(id);

test('Счёт не сдвигается назад: реестр и повторное уведомление отстают от проверки', t => {
  const s = shop(t), bill = { id: 'i1', payload: 'VG-00000001-t1', amount: 50000 }, note = (status, x = {}, full = false) => s.facts.note({ ...bill, status, ...x }, full);
  note('FAILED', {}, true); note('PENDING');
  assert.equal(row(s, 'i1').state, 'FAILED');
  note('PAID', { paid_at: new Date(ago(HOUR)).toISOString(), partial_refund_amount: 10000 }, true); note('PENDING'); note('FAILED');
  assert.equal(row(s, 'i1').state, 'PAID');
  note('PAID', { partial_refund_amount: 0 });                                 // реестр ещё не знает о частичном возврате
  assert.equal(row(s, 'i1').partial, 10000);
  note('REFUNDED'); s.facts.told({ ...bill, status: 'PAID' });
  assert.equal(row(s, 'i1').state, 'REFUNDED');
  // Оплата после «истёк» — обычное дело: вперёд счёт двигается всегда.
  s.facts.note({ id: 'i2', payload: 'VG-00000002-t1', status: 'EXPIRED' }); s.facts.note({ id: 'i2', payload: 'VG-00000002-t1', status: 'PAID' });
  assert.equal(row(s, 'i2').state, 'PAID');
});

test('Страница реестра — одна запись на диск, а знакомые строки не пишутся снова', t => {
  const s = shop(t); let n = 0;
  const facts = createFacts({ db: s.db, inTx: f => { n++; return f(); } }), items = [1, 2, 3].map(i => ({ id: 'r' + i, payload: `VG-0000000${i}-t1`, status: 'EXPIRED', amount: 100 }));
  const writes = () => s.db.prepare('SELECT total_changes() n').get().n;
  facts.heard('GET', '/transactions?limit=100&offset=0', { items });
  assert.deepEqual([n, s.db.prepare('SELECT COUNT(*) n FROM crm_invoices').get().n], [1, 3]);
  const before = writes();
  facts.heard('GET', '/transactions?limit=100&offset=0', { items });
  assert.equal(writes(), before);
});

test('Догоняем пропущенное: сбой на одном счёте не держит остальные, отказ платёжки останавливает', async t => {
  let time = Date.now();
  const s = shop(t), facts = createFacts({ db: s.db, inTx: s.inTx, now: () => time, gap: 0 }), asked = [], bad = new Map();
  const ask = async path => {
    if (path.startsWith('/transactions')) return { items: [], has_more: false };
    const id = path.split('=')[1]; asked.push(id);
    if (bad.has(id)) throw Object.assign(new Error('сбой'), { gatewayStatus: bad.get(id) });
    const data = { id, payload: ref.get(id) + '-t1', status: 'EXPIRED' };
    facts.heard('GET', path, data);
    return data;
  };
  s.user(10);
  const ref = new Map([1, 2, 3, 4, 5].map(i => ['p' + i, s.order(10, ago(i * HOUR), { payment_id: 'p' + i })]));
  const pass = async () => { asked.length = 0; await facts.catchUp(ask, 20); return [...asked]; };
  bad.set('p2', 500); bad.set('p4', 404);
  assert.deepEqual(await pass(), ['p1', 'p2', 'p3', 'p4', 'p5']);
  assert.deepEqual([row(s, 'p1').state, row(s, 'p2'), row(s, 'p3').state, row(s, 'p4').state], ['EXPIRED', undefined, 'EXPIRED', 'NONE']);
  assert.deepEqual(await pass(), []);                                          // сбойный отдыхает час, остальные уже известны
  time += 61 * MIN; bad.clear();
  assert.deepEqual(await pass(), ['p2']);
  // Три сбоя подряд или просьба притормозить — до следующего раза никого не спрашиваем.
  for (const i of [6, 7, 8, 9]) { ref.set('p' + i, s.order(10, ago(DAY + i * HOUR), { payment_id: 'p' + i })); bad.set('p' + i, 500); }
  await assert.rejects(pass()); assert.deepEqual(asked, ['p6', 'p7', 'p8']);
  time += 2 * HOUR; bad.set('p6', 429);
  await assert.rejects(pass()); assert.deepEqual(asked, ['p6']);
  assert.ok(utc(time));
});
