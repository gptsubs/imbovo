// CRM на настоящем сервере: права, два менеджера сразу, поздняя оплата, выдача и перезапуск. База временная, платёжка ненастоящая.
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

const ROOT = path.join(import.meta.dirname, '..'), KEY = 'test', UA = 'crm-test', MIN = 60e3;
const bills = new Map(), past = min => new Date(Date.now() - min * MIN).toISOString();
let down = false;
const pay = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://pay'); let raw = '';
  for await (const chunk of req) raw += chunk;
  if (down === 'cut') return req.socket.destroy();
  if (down) { res.statusCode = 503; return res.end('{}'); }
  let out = { is_active: true, payment_methods: [{ payment_method: 'SBP', is_active: true, system_fee_percent: 400, customer_fee_share_percent: 0 }] };
  if (u.pathname === '/payments') {
    const { order_id, payload, amount } = JSON.parse(raw), id = 'pay-' + bills.size;
    bills.set(id, out = { id, order_id, payload, amount, currency: 'RUB', status: 'PENDING', payment_method: 'SBP', created_at: past(0), payment_url: 'https://pay.test/' + id });
  } else if (u.pathname === '/payments/status') out = bills.get(u.searchParams.get('id'));
  else if (u.pathname === '/transactions') out = { items: [...bills.values()], has_more: false };
  res.end(JSON.stringify(out));
}).listen(0, '127.0.0.1');
await once(pay, 'listening');
const probe = net.createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port, base = `http://127.0.0.1:${port}`;
await new Promise(done => probe.close(done));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaigame-crm-')), file = path.join(dir, 'shop.db');
let server;
async function boot() {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: ROOT, stdio: 'ignore', env: {
    PATH: process.env.PATH, HOME: dir, HOST: '127.0.0.1', PORT: String(port), DB_PATH: file, INDEXNOW: 'off', ADS_FILE: path.join(dir, 'нет.json'),
    PAYMENT_MODE: 'cispay', CISPAY_SHOP_ID: 'test', CISPAY_API_KEY: KEY, CISPAY_API_URL: `http://127.0.0.1:${pay.address().port}` } });
  for (let i = 0; !(await fetch(base + '/api/health').then(r => r.ok, () => false)); i++) {
    assert.ok(i < 100 && server.exitCode === null, 'сервер не запустился');
    await new Promise(done => setTimeout(done, 100));
  }
}
const stop = async () => { server.kill(); await once(server, 'exit'); };
await boot();
test.after(async () => { await stop(); pay.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const send = (sid, url, body) => fetch(base + '/api/' + url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Vaigame': '1', 'User-Agent': UA, ...(sid && { Cookie: sid }) } });
async function enter(email) {
  const r = await send('', 'auth/enter', { email, password: 'надёжный-пароль', create: true, consent: true });
  return r.headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
}
const sql = (text, ...a) => { const db = new DatabaseSync(file, { timeout: 5000 }); try { return db.prepare(text)[/^\s*select/i.test(text) ? 'all' : 'run'](...a); } finally { db.close(); } };
const asks = sid => async (url, body, status = 200) => { const r = await send(sid, url, body), data = await r.json(); assert.equal(r.status, status, `${url}: ${JSON.stringify(data)}`); return data; };
const sha = s => crypto.createHash('sha256').update(s).digest('hex'), now = Date.now();
const [bossSid, managerSid, plainSid, buyerSid] = [await enter('boss@example.test'), await enter('manager@example.test'), await enter('plain@example.test'), await enter('buyer@example.test')];
sql(`UPDATE users SET is_admin=1, totp_on_at=?, totp_secret='JBSWY3DPEHPK3PXP' WHERE email IN ('boss@example.test','manager@example.test','plain@example.test')`, now);
for (const sid of [bossSid, managerSid]) sql('UPDATE sessions SET adm_until=?, adm_seen=?, adm_net=?, adm_ua=? WHERE token_hash=?', now + 36e5, now, '127.0.0.1', sha(UA), sha(sid.slice(4)));
const boss = asks(bossSid), manager = asks(managerSid), buyer = asks(buyerSid);

test('В CRM пускает только админа с кодом из приложения: проверяет сервер, на каждом адресе', async () => {
  const routes = [...fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8').matchAll(/^ {2}'(GET|POST) \/api\/(admin\/crm[^']*)'/gm)].map(m => [m[1], m[2].replace(':id', '1')]);
  assert.ok(routes.length >= 16);
  for (const [method, url] of routes) {
    const body = method === 'POST' ? { title: 'x', case: 'payfail', do: 'delete', key: 'x', text: 'x' } : null;
    const got = await Promise.all(['', buyerSid, plainSid].map(async sid => { const r = await send(sid, url, body); return [r.status, (await r.json()).code || null]; }));
    assert.deepEqual(got.map(x => x[0]), [401, 403, 403], url);
    assert.equal(got[2][1], 'ADMIN_2FA', url);
  }
  assert.equal(sql('SELECT COUNT(*) n FROM crm_tasks')[0].n, 0);
});

test('Три попытки → одна задача → два менеджера сразу → поздняя оплата → выдача: один платёж, лишних задач нет', async () => {
  const make = async status => {
    const { order } = await buyer('orders', { gameId: 'roblox', packageId: 'r500', account: 'buyer@example.test', payMethod: 'SBP' });
    await buyer(`orders/${order.id}/pay`, {});
    const bill = [...bills.values()].at(-1);
    Object.assign(bill, { status, link_opened_at: past(180), charged_amount: bill.amount, sbp_qr_payload: 'qr' });
    await buyer(`orders/${order.id}/sync`, {});
    return { id: order.id, bill };
  };
  const tries = [await make('EXPIRED'), await make('FAILED'), await make('FAILED')], third = tries[2];
  sql(`UPDATE orders SET created_at=datetime('now', '-3 hours')`); sql(`UPDATE crm_invoices SET made_at=datetime('now', '-3 hours')`);

  const { rows } = await boss('admin/crm/unpaid?period=7d');
  assert.deepEqual([rows.length, rows[0].tries.length, rows[0].cat, rows[0].tries.map(x => x.state)], [1, 3, 'failed', ['EXPIRED', 'FAILED', 'FAILED']]);
  assert.equal((await boss('admin/crm?period=7d')).unpaid.n, 1);
  assert.equal(sql('SELECT COUNT(*) n FROM crm_tasks')[0].n, 0); // посмотрели — ничего не создалось
  const [c] = (await boss('admin/crm/queue')).items;

  // Два менеджера нажали одновременно, каждый по два раза.
  const got = await Promise.all([boss, manager, boss, manager].map(who => who('admin/crm/tasks', { case: c.key })));
  assert.deepEqual([new Set(got.map(x => x.task.id)).size, got.filter(x => !x.repeated).length], [1, 1]);
  const id = got[0].task.id;
  assert.deepEqual([got[0].task.sum, got[0].task.order, got[0].task.clientId > 0], [rows[0].sum, third.id, true]);
  assert.equal(sql('SELECT COUNT(*) n FROM crm_tasks')[0].n, 1);

  // Поздняя оплата третьей попытки: уведомление пришло дважды, а покупатель в это время обновлял страницу.
  Object.assign(third.bill, { status: 'PAID', paid_at: past(50), merchant_revenue: Math.round(third.bill.amount * 0.96), partial_refund_amount: 0 });
  const raw = JSON.stringify(third.bill), hook = () => fetch(base + '/api/payments/cispay', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'X-Signature': crypto.createHmac('sha256', KEY).update(raw).digest('hex') } });
  assert.deepEqual((await Promise.all([hook(), buyer(`orders/${third.id}/sync`, {}).then(() => ({ status: 200 })), hook()])).map(r => r.status), [200, 200, 200]);
  assert.deepEqual(sql(`SELECT id FROM orders WHERE status<>'pending'`).map(x => x.id), [third.id]);

  // Призыв связаться устарел: действие закрывает задачу по факту. Невыданный заказ — отдельный случай.
  const card = await manager('admin/crm/tasks/' + id);
  assert.deepEqual([card.task.ended?.result, card.live.cat], ['self', 'later']);
  const act = await manager('admin/crm/tasks/' + id, { do: 'contact', text: 'Предложить оплатить' });
  assert.deepEqual([act.task.state, act.task.result, act.log.some(x => x.what === 'contact')], ['done', 'self', false]);
  assert.match(act.ended, new RegExp(third.id));
  const queue = (await boss('admin/crm/queue')).items;
  assert.deepEqual(queue.map(x => x.key), ['deliver:' + third.id]);
  const issue = await manager('admin/crm/tasks', { case: queue[0].key });
  const early = await manager('admin/crm/tasks/' + issue.task.id, { do: 'finish', result: 'done' }, 409);
  assert.equal(early.code, 'NOT_DONE');

  // Перезапуск сервера ничего не теряет.
  await stop(); await boot();
  const list = await boss('admin/crm/tasks');
  assert.deepEqual(list.rows.map(t => [t.id, t.state]), [[issue.task.id, 'new'], [id, 'done']]);

  // Выдача подтверждена: случай ушёл, задача закрывается, второго платежа и второй выдачи нет.
  await boss(`admin/orders/${third.id}/status`, { status: 'done' });
  assert.equal((await boss('admin/crm/queue')).items.length, 0);
  assert.equal((await manager('admin/crm/tasks/' + issue.task.id, { do: 'take' })).task.result, 'done');
  const m = await boss('admin/crm/money?period=7d');
  assert.deepEqual([m.all.orders, m.all.paid, m.all.unknown.orders, m.rows[0].fee], [1, third.bill.amount, 1, third.bill.amount - third.bill.merchant_revenue]);
  assert.equal(sql(`SELECT COUNT(*) n FROM crm_order_log WHERE status IN ('paid','done')`)[0].n, 2);
  assert.equal((await boss('admin/crm/tasks')).counts.done, 2);
});

test('Метрика, расход на рекламу и платёжка недоступны — заказы, задачи и обзор работают', async () => {
  down = true;
  const o = await boss('admin/crm?period=7d&wait=1');
  assert.deepEqual([o.visits.state, o.money.cur.ads, o.money.cur.after, o.money.cur.orders], ['off', null, null, 1]);
  assert.equal(o.path.site, null);
  const { task } = await boss('admin/crm/tasks', { title: 'Своя задача', dueOn: '2099-01-01', req: 'press-12345' });
  assert.equal((await boss('admin/crm/tasks', { title: 'Своя задача', req: 'press-12345' })).task.id, task.id); // двойное нажатие
  assert.equal((await boss('admin/crm/tasks/' + task.id)).task.title, 'Своя задача');
  // Платёжка оборвала связь на создании счёта: покупатель увидел ошибку, и CRM знает почему.
  down = 'cut';
  const { order } = await buyer('orders', { gameId: 'roblox', packageId: 'r500', account: 'buyer@example.test', payMethod: 'SBP' });
  assert.ok((await send(buyerSid, `orders/${order.id}/pay`, {})).status >= 500);
  assert.deepEqual(sql('SELECT state FROM crm_invoices WHERE ref=?', order.id).map(x => x.state), ['REFUSED']);
  down = false;
});
