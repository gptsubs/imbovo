// Неоплаченный заказ живёт сутки: что магазин закрывает сам, что оставляет, что после этого видят покупатель и админ.
// Настоящий сервер на временной базе, платёжка ненастоящая. Закрытие идёт при запуске, поэтому старим заказы и перезапускаем сервер.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(import.meta.dirname, '..'), UA = 'unpaid-test';
const wait = ms => new Promise(done => setTimeout(done, ms));
const bills = new Map(), asked = new Set();
const pay = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://pay'); let raw = '';
  for await (const chunk of req) raw += chunk;
  let out = { is_active: true, payment_methods: [{ payment_method: 'SBP', is_active: true, system_fee_percent: 400, customer_fee_share_percent: 0 }] };
  if (u.pathname === '/payments') {
    const { order_id, payload, amount } = JSON.parse(raw), id = 'pay-' + bills.size;
    bills.set(id, out = { id, order_id, payload, amount, currency: 'RUB', status: 'PENDING', payment_method: 'SBP', created_at: new Date().toISOString(), payment_url: 'https://pay.test/' + id });
  } else if (u.pathname === '/payments/status') {
    const { code, meanwhile, ...bill } = bills.get(u.searchParams.get('id')) || { code: 404 };
    meanwhile?.();
    asked.add(bill.id);
    res.statusCode = code || 200;
    out = code ? { detail: 'нет' } : bill;
  } else if (u.pathname === '/transactions') out = { items: [], has_more: false };
  res.end(JSON.stringify(out));
}).listen(0, '127.0.0.1');
await once(pay, 'listening');
const probe = net.createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port, base = `http://127.0.0.1:${port}`;
await new Promise(done => probe.close(done));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaigame-unpaid-')), file = path.join(dir, 'shop.db');
let server;
async function boot() {
  asked.clear();
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: ROOT, stdio: 'ignore', env: {
    PATH: process.env.PATH, HOME: dir, HOST: '127.0.0.1', PORT: String(port), DB_PATH: file, INDEXNOW: 'off', ADS_FILE: path.join(dir, 'нет.json'),
    PAYMENT_MODE: 'cispay', CISPAY_SHOP_ID: 'test', CISPAY_API_KEY: 'test', CISPAY_API_URL: `http://127.0.0.1:${pay.address().port}` } });
  for (let i = 0; !(await fetch(base + '/api/health').then(r => r.ok, () => false)); i++) {
    assert.ok(i < 100 && server.exitCode === null, 'сервер не запустился');
    await wait(100);
  }
}
const stop = async () => { server.kill(); await once(server, 'exit'); };
await boot();
test.after(async () => { await stop(); pay.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const sql = (text, ...a) => { const db = new DatabaseSync(file, { timeout: 5000 }); try { return db.prepare(text)[/^\s*select/i.test(text) ? 'all' : 'run'](...a); } finally { db.close(); } };
async function enter(email) {
  const ask = (sid, url, body) => fetch(base + '/api/' + url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'X-Vaigame': '1', 'User-Agent': UA, ...(sid && { Cookie: sid }) } });
  const sid = (await ask('', 'auth/enter', { email, password: 'надёжный-пароль', create: true, consent: true })).headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
  const call = async (url, body, status = 200) => { const r = await ask(sid, url, body), data = await r.json(); assert.equal(r.status, status, `${url}: ${JSON.stringify(data)}`); return data; };
  return Object.assign(call, { sid });
}
const [boss, ann, bob] = [await enter('boss@example.test'), await enter('ann@example.test'), await enter('bob@example.test')];
sql(`UPDATE users SET is_admin=1, totp_on_at=?, totp_secret='JBSWY3DPEHPK3PXP' WHERE email='boss@example.test'`, Date.now());
sql('UPDATE sessions SET adm_until=?, adm_seen=?, adm_net=?, adm_ua=? WHERE token_hash=?', Date.now() + 36e5, Date.now(), '127.0.0.1',
  ...[UA, boss.sid.slice(4)].map(s => crypto.createHash('sha256').update(s).digest('hex')));

const LOT = { gameId: 'roblox', packageId: 'r500', payMethod: 'SBP' };
// bill — что платёжка ответит про счёт этого заказа; без него счёт не выставляли.
async function order(who, bill, hours = 25, extra = {}) {
  const { order: { id } } = await who('orders', { ...LOT, account: 'ann@example.test', ...extra });
  if (bill) await who(`orders/${id}/pay`, {}).then(() => Object.assign([...bills.values()].at(-1), bill));
  sql(`UPDATE orders SET created_at=datetime('now', ?) WHERE id=?`, `-${hours} hours`, id);
  return id;
}
const status = id => sql('SELECT status FROM orders WHERE id=?', id)[0].status;
const billOf = id => bills.get(sql('SELECT payment_id p FROM orders WHERE id=?', id)[0].p);
// Перезапуск и ожидание: платёжку спросили про все эти заказы, и всё, что должно было закрыться, закрылось.
async function nextDay(ids, closed) {
  await stop();
  const need = ids.map(billOf).filter(Boolean).map(b => b.id);
  await boot();
  for (let i = 0; need.some(id => !asked.has(id)) || closed.some(id => status(id) === 'pending'); i++) {
    assert.ok(i < 60, 'закрытие не дошло до всех заказов');
    await wait(100);
  }
  await wait(200);
}

// Бонусы в заказе: used списаны из начисления на 100, осталось left.
function bonus(id, left, used = 40) {
  const [{ uid }] = sql('SELECT user_id uid FROM orders WHERE id=?', id), now = Date.now();
  sql('INSERT OR IGNORE INTO ny_members(user_id,telegram,joined,rules) VALUES(?,?,?,?)', uid, 'tg-' + uid, now, '1');
  const credit = sql('INSERT INTO ny_credits(user_id,source,amount,remaining,issued,expires) VALUES(?,?,100,?,?,?)', uid, 'award:' + id, left, now, now + 9e8).lastInsertRowid;
  sql('INSERT INTO ny_uses(credit_id,order_id,amount) VALUES(?,?,?)', credit, id, used);
  sql('UPDATE orders SET ny_bonus=? WHERE id=?', used, id);
  return () => sql('SELECT remaining FROM ny_credits WHERE id=?', credit)[0].remaining;
}

const KEY = 'again-key-1';
let gone, kept, closed, waits, byAdmin;
test('Через сутки закрывается только заказ, по которому платить уже нельзя', async () => {
  // Записи о бонусах испорчены, закрыть этот заказ не выйдет. Он идёт первым, но остальным не мешает.
  const broken = await order(bob, { status: 'EXPIRED' }, 100);
  bonus(broken, 100);
  gone = [await order(ann, null, 25, { reqKey: KEY }), await order(ann, { status: 'EXPIRED' }), await order(ann, { status: 'FAILED' })];
  const lost = await order(bob, { code: 404 }, 73), silent = await order(bob, { status: 'EXPIRED', code: 503 }), late = await order(bob, { status: 'PAID' });
  waits = await order(bob, { status: 'PENDING' });
  const fresh = await order(bob, null, 23), works = await order(bob, { status: 'PENDING', payment_in_progress: true }), unsure = await order(bob, { code: 404 }),
    manual = await order(bob, null, 100), renewed = await order(bob, { status: 'EXPIRED' });
  sql(`UPDATE orders SET payment_id='manual-1' WHERE id=?`, manual); // завёл админ, оплата мимо сайта
  billOf(renewed).meanwhile = () => { // пока спрашивали про старый счёт, покупатель открыл новый
    bills.set('pay-new', { ...billOf(renewed), id: 'pay-new', status: 'PENDING', meanwhile: null });
    sql(`UPDATE orders SET payment_id='pay-new' WHERE id=?`, renewed);
  };
  kept = [broken, waits, fresh, works, unsure, manual, renewed];
  byAdmin = await order(bob, null, 1);
  await boss(`admin/orders/${byAdmin}/status`, { status: 'canceled' });

  const unpaid = async () => (await boss('admin/crm/unpaid?period=7d')).rows.filter(r => r.tries.some(t => gone.includes(t.id))).map(r => [r.cat, r.sum, r.tries.length]);
  for (const id of gone) await ann(`orders/${id}/sync`, {}); // чем кончились счета, CRM уже знает
  const before = await unpaid();
  assert.deepEqual(before.map(r => r[2]), [3]);
  await nextDay([broken, ...gone, lost, silent, late, waits, works, unsure, renewed], [...gone, lost]);

  assert.deepEqual([...gone, lost].map(status), Array(4).fill('canceled'));
  assert.deepEqual(kept.map(status), Array(7).fill('pending'));
  assert.equal(status(silent), 'pending'); // платёжка не ответила — спросим ещё раз
  assert.ok(['paid', 'processing', 'done'].includes(status(late))); // деньги пришли, а сайт об этом не знал
  assert.deepEqual(await unpaid(), before); // в CRM закрытие ничего не меняет

  delete billOf(silent).code;
  await nextDay([silent], [silent]);
  closed = [...gone, lost, silent];
  assert.equal(status(silent), 'canceled');
});

test('Покупатель видит «Не оплачен», а заплатить по старой цене уже не может', async () => {
  const seen = async who => new Map((await who('orders')).orders.map(o => [o.id, [o.status, !!o.unpaid]]));
  const all = new Map([...await seen(ann), ...await seen(bob)]);
  for (const id of closed) assert.deepEqual(all.get(id), ['canceled', true]);
  assert.deepEqual(all.get(byAdmin), ['canceled', false]); // отменил админ — «Отменён»
  for (const id of kept) assert.deepEqual(all.get(id), ['pending', false]);

  // Закрытый заказ и тот, что вот-вот закроется, нового счёта не получают. Счёт, открытый до срока, можно оплатить.
  const soon = await order(ann, { status: 'EXPIRED' }), count = bills.size;
  for (const id of [gone[1], soon]) {
    const no = await ann(`orders/${id}/pay`, {}, 409);
    assert.match(no.error, /не оплачен и закрыт/);
    assert.equal(no.code, 'PRICE_CHANGED');
  }
  assert.equal((await bob(`orders/${waits}/pay`, {})).confirmationUrl, billOf(waits).payment_url);
  assert.equal(bills.size, count);
  assert.doesNotMatch((await bob(`orders/${byAdmin}/pay`, {}, 400)).error, /не оплачен/);

  // Повтор старого нажатия (вкладка сутки спала) оформляет новый заказ, а не возвращает закрытый.
  const again = await ann('orders', { ...LOT, account: 'ann@example.test', reqKey: KEY });
  assert.deepEqual([again.order.status, again.repeat, gone.includes(again.order.id)], ['pending', undefined, false]);
  assert.equal((await ann('me')).due.id, again.order.id);
});

test('В админке «Не оплачен» и «Отменён» — разные статусы, а поставить «Не оплачен» руками нельзя', async () => {
  const ids = async s => (await boss('admin/orders?status=' + s)).orders.map(o => o.id).sort();
  assert.deepEqual(await ids('unpaid'), [...closed].sort());
  assert.deepEqual(await ids('canceled'), [byAdmin]);
  const { statuses } = (await boss('admin/stats?period=7d&detail=1')).detail;
  assert.deepEqual(['unpaid', 'canceled'].map(s => statuses.find(x => x.status === s)?.n), [closed.length, 1]);
  await boss(`admin/orders/${waits}/status`, { status: 'unpaid' }, 400);
  assert.equal(status(waits), 'pending');
});

test('Бонусы из закрытого заказа возвращаются', async () => {
  const id = await order(ann, { status: 'EXPIRED' }), left = bonus(id, 60);
  await nextDay([id], [id]);
  assert.equal(status(id), 'canceled');
  assert.equal(left(), 100);
});
