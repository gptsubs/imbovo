// Магазин для проверок Steam: настоящий сервер на временной базе, а биржа, поставщики и платёжка ненастоящие.
// Закупка по биржевому курсу стоит дороже номинала, поэтому продавать один к одному нельзя.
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
import { topupPrice } from '../price-protection.mjs';

const ROOT = path.join(import.meta.dirname, '..'), UA = 'rate-test';
const RATES = { USD: 1, RUB: 82, KZT: 460, UAH: 45 };
const FOX = 'product_01kjp6vtkme90ba0r0dpdvkapv'; // «Steam, рубли» у FoxReload в suppliers.json
export const SHARE = 0.97 / 82; // Bulk Epin берёт за 1 ₽ на кошельке 97 % по своему курсу, $
export const FOX_USD = 0.0116;  // FoxReload дешевле на 2 %, но больше 15 000 ₽ за раз не продаёт
export const sbp = price => price + Math.ceil(price * 0.04);
export const TOPUP = { gameId: 'steam', account: 'gordon_f', amount: 1000, region: 'RUB', payMethod: 'SBP' };

export async function steamShop(env = {}) {
  // Курс биржи меняет тест: null — биржа не отвечает. fox — цена 1 ₽ у FoxReload из рублёвого
  // кошелька (он пуст), null — FoxReload пропал. bought — что купили.
  const s = { usdt: 86, fox: '1.05', bought: [] }, bills = new Map();
  const mock = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://mock'); let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    const send = (out, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); };
    const cost = p => p.amount / RATES[p.currency] * 0.97;
    if (u.pathname.startsWith('/fox/')) {
      if (!s.fox) return send({}, 404);
      // Кроме Steam, у него сейчас ничего нет.
      const currency = req.headers['x-currency'], item = { id: FOX, price: currency === 'rub' ? s.fox : String(FOX_USD), quantity: 1e6, orderMinQuantity: 1, orderMaxQuantity: 15000, currency };
      if (body) { s.bought.push({ currency, total: body.items[0].totalPrice }); return send({ id: 'fox-' + s.bought.length, status: 'completed', items: [] }); }
      if (u.pathname.endsWith('/balances/')) return send([{ currency: 'USD', available: 500 }, { currency: 'RUB', available: 0 }]);
      if (u.pathname.endsWith('/stock')) return send({ items: [item], nextCursor: null });
      return u.pathname.endsWith(FOX) ? send(item) : send({}, 404);
    }
    switch (u.pathname) {
      case '/rates': return s.usdt ? send({ code: 0, isWorking: 1, data: [{ symbol: 'USDT/RUB', askPrice: s.usdt, bidPrice: s.usdt }] }) : send({}, 502);
      case '/balance': return send({ balance: 500 });
      case '/offers': return send(u.searchParams.get('kind') === 'steam-topup' ? { rates: RATES } : { offers: [] });
      case '/quote': return send({ quote: { total_usd: cost(body.params), balance: 500, can_pay: true } });
      case '/orders': s.bought.push(body.params); return send({ order: { id: 'be-' + s.bought.length, status: 'completed', total_usd: cost(body.params), codes: [] } });
      case '/store/capabilities': return send({ is_active: true, payment_methods: [{ payment_method: 'SBP', is_active: true, system_fee_percent: 400, customer_fee_share_percent: 0 }] });
      case '/payments': {
        const id = 'pay-' + bills.size, { order_id, payload, amount } = body;
        bills.set(id, { id, order_id, payload, amount, currency: 'RUB', status: 'PENDING', payment_method: 'SBP', created_at: new Date().toISOString(), payment_url: 'https://pay.test/' + id });
        return send(bills.get(id));
      }
      case '/payments/status': return send(bills.get(u.searchParams.get('id')));
      case '/transactions': return send({ items: [], has_more: false });
      default: send({}, 404);
    }
  }).listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port, base = `http://127.0.0.1:${port}`, api = `http://127.0.0.1:${mock.address().port}`;
  await new Promise(done => probe.close(done));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaigame-steam-')), file = path.join(dir, 'shop.db');

  let server;
  s.until = async (ok, text) => {
    for (let i = 0; !(await ok()); i++) {
      assert.ok(i < 150 && server.exitCode === null, typeof text === 'function' ? text() : text);
      await new Promise(done => setTimeout(done, 100));
    }
  };
  s.boot = async (extra = {}) => {
    server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: ROOT, stdio: 'ignore', env: {
      PATH: process.env.PATH, HOME: dir, HOST: '127.0.0.1', PORT: String(port), DB_PATH: file, INDEXNOW: 'off', ADS_FILE: path.join(dir, 'нет.json'),
      PAYMENT_MODE: 'cispay', CISPAY_SHOP_ID: 'test', CISPAY_API_KEY: 'test', CISPAY_API_URL: api, NY_EVENT_START: '2026-12-17T00:00:00+03:00',
      BULKEPIN_API_KEY: 'test', BULKEPIN_API_URL: api, FOXRELOAD_API_URL: api + '/fox', EXCHANGE_RATE_URL: api + '/rates', BYPRICE_ACT_URL: api, ...env, ...extra } });
    await s.until(() => fetch(base + '/api/health').then(r => r.ok, () => false), 'сервер не запустился');
  };
  s.stop = async () => { server.kill(); await once(server, 'exit'); };
  s.close = async () => { await s.stop(); mock.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  s.sql = (text, ...a) => { const db = new DatabaseSync(file, { timeout: 5000 }); try { return db.prepare(text)[/^\s*select/i.test(text) ? 'all' : 'run'](...a); } finally { db.close(); } };
  s.page = async url => (await fetch(base + url)).text();

  async function enter(email) {
    const ask = (sid, url, body) => fetch(base + '/api/' + url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Vaigame': '1', 'User-Agent': UA, ...(sid && { Cookie: sid }) } });
    const sid = (await ask('', 'auth/enter', { email, password: 'надёжный-пароль', create: true, consent: true })).headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
    // status: чего ждём; текст — код ошибки.
    const call = async (url, body, want = 200) => {
      const r = await ask(sid, url, body), data = await r.json();
      assert.equal(typeof want === 'string' ? data.code : r.status, want, `${url}: ${r.status} ${JSON.stringify(data)}`);
      return data;
    };
    return Object.assign(call, { sid });
  }
  await s.boot();
  Object.assign(s, { boss: await enter('boss@example.test'), ann: await enter('ann@example.test') });
  s.sql(`UPDATE users SET is_admin=1, totp_on_at=?, totp_secret='JBSWY3DPEHPK3PXP' WHERE email='boss@example.test'`, Date.now());
  s.sql('UPDATE sessions SET adm_until=?, adm_seen=?, adm_net=?, adm_ua=? WHERE token_hash=?', Date.now() + 36e5, Date.now(), '127.0.0.1',
    ...[UA, s.boss.sid.slice(4)].map(x => crypto.createHash('sha256').update(x).digest('hex')));
  s.annId = s.sql(`SELECT id FROM users WHERE email='ann@example.test'`)[0].id;

  s.region = async cur => (await s.ann('catalog')).games.find(g => g.id === 'steam').custom.regions.find(r => r.cur === cur);
  // Цена 1000 ₽ на сайте.
  s.price = async (sum = 1000) => topupPrice(sum, await s.region('RUB'));
  // Обновить цены поставщиков: заодно запоминается закупка.
  s.look = () => s.boss('admin/suppliers?refresh=1');
  s.row = (d, cur) => d.rows.find(r => r.gameId === 'steam' && r.region === cur);
  s.state = id => s.sql('SELECT * FROM orders WHERE id=?', id)[0];
  // Деньги пришли: платёжка отвечает «оплачено» по последнему счёту, сайт узнаёт об этом при проверке заказа.
  s.paid = async id => {
    [...bills.values()].at(-1).status = 'PAID';
    await s.ann(`orders/${id}/sync`, {});
    await s.until(() => s.state(id).status === 'done', () => 'заказ не закуплен: ' + s.state(id).sup_error);
  };
  return s;
}
