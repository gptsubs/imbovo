// Магазин для проверок пополнения через вход в аккаунт: настоящий сервер на временной базе, а поставщики, платёжка,
// биржа и Telegram ненастоящие. Поставщики возвращают присланные почту и пароль обратно: сервер не должен их нигде оставить.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(import.meta.dirname, '..'), UA = 'login-test', SUP = JSON.parse(fs.readFileSync(path.join(ROOT, 'suppliers.json'), 'utf8'));
export const MAIL = 'paimon.hero@example.test', PASS = 'Tr0ub4dor&3 «кристалл"';
export const UID = '712345678';
// Как поставщик мог бы вернуть присланное в тексте ошибки: как есть, частями, в другой кодировке.
const forms = v => [v, JSON.stringify(v).slice(1, -1), encodeURIComponent(v), Buffer.from(v).toString('hex'), Buffer.from(v).toString('base64'), [...v].join(' '), v.slice(0, 7)];
export const echo = (...sent) => sent.flatMap(forms).join(' | ');
// Цены выдуманные, важен порядок: у Bulk Epin через вход дешевле всех. Остальные товары Endfield есть, но здесь их не покупают.
const BULK_UID = 1, BULK = { genshin_impact_global: { '60_genesis_crystals': BULK_UID },
  genshin_impact_login: { 60: 0.8, 330: 4, blessing_of_the_welkin_moon: 4 },
  arknight_endfield_login: { ...Object.fromEntries(Object.values(SUP.bulkepin.games['arknights-endfield'].packages).map(x => [x.offer_id, 0.5])), '4_2_origeometry': 1.8 } };
const FOX = { login60: 0.85, login330: 4.2, loginmoon: 4.2 };

export async function loginShop(env = {}) {
  // bulk/fox.create — что ответить на создание заказа: null — «принят»; { code, out(присланное) } — отказ; 'drop' — обрыв после того, как запрос дошёл.
  // next — в каком состоянии заказ после создания (оплаты). Дальше тест меняет его прямо в orders. silent — на цены не отвечает,
  // times — во сколько раз подорожал весь прайс у обоих. get — отказ вместо состояния заказа: { code, out(заказ) }.
  // hold(путь, тело) — придержать ответ: пусть сервер ждёт, пока тест делает своё.
  const s = {
    times: 1, hold: null,
    bulk: { balance: 500, create: null, get: null, next: 'completed', silent: false, orders: new Map(), asked: [] },
    fox: { balance: 500, create: null, get: null, pay: null, next: 'completed', orders: new Map(), asked: [], paid: [] },
    calls: [], told: [], // все запросы к поставщикам и платёжке; сообщения в Telegram
  };
  const bills = new Map(), foxPid = Object.fromEntries(Object.entries(SUP.foxreload.games.genshin.packages).map(([lot, x]) => [x.product, lot]));
  const mock = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://mock'); let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null, p = u.pathname;
    s.calls.push({ method: req.method, url: req.url, raw });
    await s.hold?.(p, body);
    const send = (out, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); };
    // Обрыв: поставщик запрос получил, а ответа мы не увидели.
    const answer = (how, ok, sent) => how === 'drop' ? req.socket.destroy() : how ? send(how.out(sent), how.code) : send(ok());
    if (p.startsWith('/tg/')) { s.told.push(body); return send({ ok: true, result: { message_id: s.told.length } }); }
    if (p.startsWith('/fox/')) {
      const cur = req.headers['x-currency'], x = p.slice(8);
      const item = pid => ({ id: pid, price: String(FOX[foxPid[pid]] * s.times), quantity: 100, orderMinQuantity: 1, orderMaxQuantity: 1, currency: cur });
      if (x === '/access/me/balances/') return send([{ currency: 'USD', available: s.fox.balance }, { currency: 'RUB', available: 0 }]);
      if (x === '/products/stock') return send({ items: cur === 'usd' ? Object.keys(foxPid).filter(pid => FOX[foxPid[pid]]).map(item) : [], nextCursor: null });
      if (x.startsWith('/products/')) { const pid = x.split('/')[2]; return cur === 'usd' && FOX[foxPid[pid]] ? send(item(pid)) : send({ code: 'NOT_FOUND' }, 404); }
      if (x === '/orders/' && req.method === 'GET') return send({ items: [...s.fox.orders.values()].filter(o => o.key === u.searchParams.get('idempotencyKey')) });
      if (x === '/orders/') {
        s.fox.asked.push(body);
        const make = () => {
          const line = body.items[0], id = 'fox-' + s.fox.orders.size;
          s.fox.orders.set(id, { id, key: body.idempotencyKey, status: 'active', currency: 'usd', price: line.totalPrice, items: [{ product: { id: line.itemId, deliveryType: 'direct_topup' }, quantity: 1, note: line.note, externalData: [`login: ${line.note.login}, password: ${line.note.password}`] }] });
          return s.fox.orders.get(id);
        };
        if (s.fox.create === 'drop-made') { make(); return req.socket.destroy(); }
        return answer(s.fox.create, make, body.items[0].note);
      }
      const [, , id, act] = x.split('/'), o = s.fox.orders.get(id);
      if (!o) return send({ code: 'NOT_FOUND' }, 404);
      if (act === 'cancel') o.status = 'cancelled';
      if (act === 'pay') return answer(s.fox.pay, () => { s.fox.paid.push(id); o.status = s.fox.next; return {}; });
      return answer(act ? null : s.fox.get, () => o, o);
    }
    if (p.startsWith('/orders/')) { const o = s.bulk.orders.get(p.slice(8)); return answer(s.bulk.get, () => ({ order: o }), o); }
    switch (p) {
      case '/rates': return send({ code: 0, isWorking: 1, data: [{ symbol: 'USDT/RUB', askPrice: 86, bidPrice: 86 }] });
      case '/balance': return send({ balance: s.bulk.balance });
      case '/offers': return s.bulk.silent ? null : send({ rates: { USD: 1, RUB: 82 },
        offers: Object.entries(BULK[u.searchParams.get('id')] || {}).map(([offer_id, usd]) => ({ offer_id, price_usd: usd * s.times })) });
      case '/quote': return send({ quote: { total_usd: BULK_UID, balance: s.bulk.balance, can_pay: true } });
      case '/orders': s.bulk.asked.push(body); return answer(s.bulk.create, () => {
        const id = 'be-' + s.bulk.orders.size, { category_id, offer_id, fields } = body.params;
        s.bulk.orders.set(id, { id, status: s.bulk.next, total_usd: BULK[category_id]?.[offer_id] ?? BULK_UID, codes: Object.values(fields || {}), fields });
        return { order: s.bulk.orders.get(id) };
      }, body.params.fields);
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaigame-login-')), file = path.join(dir, 'shop.db'), log = path.join(dir, 'server.log');
  // Часы сервера можно перевести вперёд, а проверка закупок идёт не раз в 10 секунд, а пять раз в секунду.
  const clock = path.join(dir, 'clock'), pre = path.join(dir, 'pre.mjs');
  fs.writeFileSync(clock, '0');
  fs.writeFileSync(pre, `import fs from 'node:fs';
    const now = Date.now, every = globalThis.setInterval, real = globalThis.fetch;
    Date.now = () => now() + Number(fs.readFileSync(${JSON.stringify(clock)}, 'utf8'));
    globalThis.setInterval = (f, ms, ...a) => every(f, ms === 10e3 ? 200 : ms, ...a);
    globalThis.fetch = (url, o) => real(String(url).replace(/^https:\\/\\/api\\.telegram\\.org\\/bot[^/]+/, ${JSON.stringify(api + '/tg')}), o);`);

  let server;
  s.until = async (ok, text = 'не дождались') => {
    for (let i = 0; !(await ok()); i++) {
      assert.ok(i < 200 && server.exitCode === null, typeof text === 'function' ? text() : text);
      await new Promise(done => setTimeout(done, 100));
    }
  };
  s.boot = async (extra = {}) => {
    const out = fs.openSync(log, 'a');
    server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', pathToFileURL(pre).href, 'server.js'], { cwd: ROOT, stdio: ['ignore', out, out], env: {
      PATH: process.env.PATH, HOME: dir, HOST: '127.0.0.1', PORT: String(port), DB_PATH: file, INDEXNOW: 'off', ADS_FILE: path.join(dir, 'нет.json'),
      PAYMENT_MODE: 'cispay', CISPAY_SHOP_ID: 'test', CISPAY_API_KEY: 'test', CISPAY_API_URL: api, NY_EVENT_START: '2026-12-17T00:00:00+03:00',
      BULKEPIN_API_KEY: 'test', BULKEPIN_API_URL: api, FOXRELOAD_API_KEY: 'test', FOXRELOAD_API_URL: api + '/fox', EXCHANGE_RATE_URL: api + '/rates', BYPRICE_ACT_URL: api,
      TELEGRAM_BOT_TOKEN: '1:test', TELEGRAM_BOT_USERNAME: 'vaigame_bot', TELEGRAM_SUPPORT_CHAT_ID: '-100', TELEGRAM_MANUAL_CHAT_ID: '-200', ...env, ...extra } });
    fs.closeSync(out);
    await s.until(() => fetch(base + '/api/health').then(r => r.ok, () => false), () => 'сервер не запустился: ' + fs.readFileSync(log, 'utf8').slice(-600));
  };
  s.stop = async (signal = 'SIGTERM') => { server.kill(signal); await once(server, 'exit'); };
  s.again = async extra => { await s.stop('SIGKILL'); await s.boot(extra); };
  s.close = async () => { await s.stop(); mock.close(); mock.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); };
  s.sql = (text, ...a) => { const db = new DatabaseSync(file, { timeout: 5000 }); try { return db.prepare(text)[/^\s*select/i.test(text) ? 'all' : 'run'](...a); } finally { db.close(); } };
  s.later = min => {
    fs.writeFileSync(clock, String(Number(fs.readFileSync(clock, 'utf8')) + min * 60e3));
    s.sql('UPDATE sessions SET adm_until=adm_until+?, adm_seen=adm_seen+? WHERE adm_until IS NOT NULL', min * 60e3, min * 60e3); // админ всё это время на сайте
  };
  s.base = base;
  s.log = () => fs.readFileSync(log, 'utf8');

  async function enter(email) {
    const ask = (sid, url, body) => fetch(base + '/api/' + url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Vaigame': '1', 'User-Agent': UA, Connection: 'close', ...(sid && { Cookie: sid }) } }); // сервер перезапускаем: старое соединение могло уже закрыться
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
  Object.assign(s, { boss: await enter('boss@example.test'), ann: await enter('ann@example.test'), eve: await enter('eve@example.test') });
  s.sql(`UPDATE users SET is_admin=1, totp_on_at=?, totp_secret='JBSWY3DPEHPK3PXP' WHERE email='boss@example.test'`, Date.now());
  s.sql('UPDATE sessions SET adm_until=?, adm_seen=?, adm_net=?, adm_ua=? WHERE token_hash=?', Date.now() + 9e8, Date.now() + 9e8, '127.0.0.1',
    ...[UA, s.boss.sid.slice(4)].map(x => crypto.createHash('sha256').update(x).digest('hex')));
  s.annId = s.sql(`SELECT id FROM users WHERE email='ann@example.test'`)[0].id;
  s.sql(`INSERT INTO identities(provider, subject, user_id) VALUES('telegram', '555', ?)`, s.annId);

  s.lot = async (lot, game = 'genshin') => (await s.ann('catalog')).games.find(g => g.id === game)?.packages.find(p => p.id === lot);
  s.state = id => s.sql('SELECT * FROM orders WHERE id=?', id)[0];
  s.act = async id => (await s.ann(`orders/${id}/act`)).order.act;
  s.admin = async id => (await s.boss('admin/orders?q=' + id)).orders.find(o => o.id === id);
  s.story = async id => (await s.boss(`admin/orders/${id}/supplier-history`)).events.map(e => e.kind);
  // Деньги пришли: платёжка отвечает «оплачено» по последнему счёту, сайт узнаёт об этом при проверке заказа.
  s.paid = async id => { [...bills.values()].at(-1).status = 'PAID'; await s.ann(`orders/${id}/sync`, {}); };
  s.buy = async (packageId, over = {}) => {
    const lot = await s.lot(packageId, over.gameId), price = lot.sale ?? lot.price;
    const { order } = await s.ann('orders', { gameId: 'genshin', packageId, account: UID, payMethod: 'SBP', expectedPrice: price, expectedTotal: price + Math.ceil(price * 0.04), ...over });
    await s.ann(`orders/${order.id}/pay`, {});
    await s.paid(order.id);
    return order.id;
  };
  s.give = (id, over = {}, want = 200, who = s.ann) => who(`orders/${id}/act`, { action: 'start', login: MAIL, password: PASS, ...over }, want);
  // Почта и пароль не должны остаться нигде, кроме самого запроса к поставщику.
  s.clean = async (id, ...also) => {
    const db = new DatabaseSync(file, { timeout: 5000 });
    let all = '';
    try { for (const { name } of db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all()) all += JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()); } finally { db.close(); }
    const seen = { база: all, 'файлы базы': [file, file + '-wal'].filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f, 'utf8')).join(''), журнал: s.log(), Telegram: JSON.stringify(s.told),
      покупатель: JSON.stringify([await s.ann(`orders/${id}/act`), await s.ann('orders')]),
      админка: JSON.stringify([await s.boss('admin/orders?q=' + id), await s.boss(`admin/orders/${id}/supplier-history`), await s.boss('admin/health')]) };
    for (const [where, text] of Object.entries(seen)) for (const v of [MAIL, PASS, ...also].flatMap(forms)) assert.ok(!text.includes(v), `${where}: осталось «${v}»`);
  };
  return s;
}
