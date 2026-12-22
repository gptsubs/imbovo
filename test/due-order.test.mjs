// «Заказ ждёт оплаты»: полоска под шапкой берёт последний неоплаченный заказ из /api/me.
// Настоящий сервер на пустой временной базе и ненастоящая платёжка.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const bills = new Map();
const pay = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://pay'); let raw = '';
  for await (const chunk of req) raw += chunk;
  let out = { is_active: true, payment_methods: [{ payment_method: 'SBP', is_active: true, system_fee_percent: 400, customer_fee_share_percent: 0 }] };
  if (u.pathname === '/payments') {
    const { order_id, payload, amount } = JSON.parse(raw), id = 'pay-' + bills.size;
    bills.set(id, out = { id, order_id, payload, amount, currency: 'RUB', status: 'PENDING', payment_url: 'https://pay.test/' + id });
  } else if (u.pathname === '/payments/status') out = bills.get(u.searchParams.get('id'));
  res.end(JSON.stringify(out));
}).listen(0, '127.0.0.1');
await once(pay, 'listening');
const probe = net.createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(done => probe.close(done));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaigame-due-'));
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: ROOT, stdio: 'ignore', env: {
  PATH: process.env.PATH, HOME: dir, HOST: '127.0.0.1', PORT: String(port), DB_PATH: path.join(dir, 'shop.db'), INDEXNOW: 'off',
  PAYMENT_MODE: 'cispay', CISPAY_SHOP_ID: 'test', CISPAY_API_KEY: 'test', CISPAY_API_URL: `http://127.0.0.1:${pay.address().port}` } });
const base = `http://127.0.0.1:${port}`;
for (let i = 0; ; i++) {
  if (await fetch(base + '/api/health').then(r => r.ok, () => false)) break;
  assert.ok(i < 100 && server.exitCode === null, 'сервер не запустился');
  await new Promise(done => setTimeout(done, 100));
}
test.after(async () => { server.kill(); await once(server, 'exit'); pay.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function buyer(email) {
  const send = (sid, url, body) => fetch(base + '/api/' + url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'X-Vaigame': '1', Cookie: sid } });
  const r = await send('', 'auth/enter', { email, password: 'надёжный-пароль', create: true, consent: true });
  const sid = r.headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
  return (url, body) => send(sid, url, body).then(x => x.json());
}

test('Последний неоплаченный заказ видит только его покупатель, после оплаты напоминания нет', async () => {
  const [ask, other] = [await buyer('first@example.ru'), await buyer('second@example.ru')];
  assert.equal((await ask('me')).due, null);
  const create = () => ask('orders', { gameId: 'roblox', packageId: 'r500', account: 'first@example.ru', payMethod: 'SBP' }).then(r => r.order);
  const old = await create(), order = await create();
  const { user, due } = await ask('me');
  assert.equal(user.email, 'first@example.ru');
  assert.deepEqual([due.id, due.status, due.amount, due.title], [order.id, 'pending', order.amount, order.title]);
  assert.notEqual(due.id, old.id);
  assert.equal((await other('me')).due, null);
  assert.equal((await fetch(base + '/api/me').then(r => r.json())).due, null);

  // Ушёл в банк и вернулся: счёт тот же, второй не выставлен. Заплатил — сверка с платёжкой убирает напоминание.
  const url = (await ask(`orders/${order.id}/pay`, {})).confirmationUrl;
  assert.equal((await ask(`orders/${order.id}/pay`, {})).confirmationUrl, url);
  assert.equal(bills.size, 1);
  assert.equal((await ask(`orders/${order.id}/sync`, {})).order.status, 'pending');
  bills.get('pay-0').status = 'PAID';
  assert.equal((await ask(`orders/${order.id}/sync`, {})).order.status, 'paid');
  assert.equal((await ask('me')).due, null);
});
