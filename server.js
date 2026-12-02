// Gemgrad — сервер магазина. Без зависимостей: Node.js 22.13+ (node:http, node:sqlite, node:crypto).
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
loadEnv(path.join(ROOT, '.env'));

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const COOKIE_SECURE = PUBLIC_URL.startsWith('https://');
const PAYMENT_MODE = process.env.PAYMENT_MODE || 'test'; // test | yookassa
const YK_SHOP = process.env.YOOKASSA_SHOP_ID || '';
const YK_SECRET = process.env.YOOKASSA_SECRET_KEY || '';
const SESSION_DAYS = 30;

if (PAYMENT_MODE === 'yookassa' && (!YK_SHOP || !YK_SECRET)) {
  console.error('PAYMENT_MODE=yookassa, но не заданы YOOKASSA_SHOP_ID / YOOKASSA_SECRET_KEY');
  process.exit(1);
}

const catalog = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'catalog.json'), 'utf8'));
const gamesById = new Map(catalog.games.map(g => [g.id, g]));

// ───────── База данных ─────────
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
const db = new DatabaseSync(process.env.DB_PATH || path.join(ROOT, 'data', 'gemgrad.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    pass_hash TEXT NOT NULL,
    consent_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    game_id TEXT NOT NULL,
    package_id TEXT,
    title TEXT NOT NULL,
    account TEXT NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    payment_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, created_at);
`);
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

// ───────── Пароли и сессии ─────────
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [, saltHex, hashHex] = stored.split(':');
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(sha(token), userId, Date.now() + SESSION_DAYS * 864e5);
  setCookie(res, 'sid', token, SESSION_DAYS * 86400);
}
function currentUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  return db.prepare(`SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), Date.now()) || null;
}
function setCookie(res, name, value, maxAge) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}
function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, v.join('=')]));
}

// Простое ограничение попыток входа/регистрации: 10 в минуту с одного IP.
const hits = new Map();
function rateLimited(req) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 10;
}

// ───────── Заказы ─────────
const publicOrder = o => o && ({
  id: o.id, gameId: o.game_id, title: o.title, account: o.account, amount: o.amount,
  status: o.status, createdAt: o.created_at,
});
const setStatus = (id, status, paymentId) => db.prepare(
  `UPDATE orders SET status = ?, payment_id = COALESCE(?, payment_id), updated_at = datetime('now') WHERE id = ?`
).run(status, paymentId ?? null, id);

// После оплаты заказ уходит в выдачу. Здесь подключается API поставщика доната;
// в тестовом режиме выдача имитируется через несколько секунд.
function fulfil(orderId) {
  setStatus(orderId, 'processing');
  setTimeout(() => setStatus(orderId, 'done'), 4000);
}

async function yookassa(method, urlPath, body) {
  const r = await fetch(`https://api.yookassa.ru/v3${urlPath}`, {
    method,
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${YK_SHOP}:${YK_SECRET}`).toString('base64'),
      'Content-Type': 'application/json',
      ...(method === 'POST' ? { 'Idempotence-Key': crypto.randomUUID() } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`ЮKassa ${r.status}: ${data.description || 'ошибка'}`);
  return data;
}

// ───────── API ─────────
const routes = {
  'GET /api/health': () => ({ ok: true, paymentMode: PAYMENT_MODE }),

  'GET /api/me': ({ user }) => ({ user }),

  'POST /api/auth/register': ({ req, res, body }) => {
    if (rateLimited(req)) throw httpError(429, 'Слишком много попыток. Подождите минуту.');
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim().slice(0, 40);
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError(400, 'Проверьте email.');
    if (!name) throw httpError(400, 'Укажите имя или ник.');
    if (password.length < 8) throw httpError(400, 'Пароль должен быть не короче 8 символов.');
    if (!body.consent) throw httpError(400, 'Нужно согласие с условиями и политикой конфиденциальности.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw httpError(409, 'Этот email уже зарегистрирован. Войдите.');
    const { lastInsertRowid } = db.prepare('INSERT INTO users (email, name, pass_hash, consent_at) VALUES (?, ?, ?, datetime(\'now\'))')
      .run(email, name, hashPassword(password));
    createSession(res, Number(lastInsertRowid));
    return { user: { id: Number(lastInsertRowid), email, name } };
  },

  'POST /api/auth/login': ({ req, res, body }) => {
    if (rateLimited(req)) throw httpError(429, 'Слишком много попыток. Подождите минуту.');
    const email = String(body.email || '').trim().toLowerCase();
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!u || !checkPassword(String(body.password || ''), u.pass_hash)) throw httpError(401, 'Неверный email или пароль.');
    createSession(res, u.id);
    return { user: { id: u.id, email: u.email, name: u.name } };
  },

  'POST /api/auth/logout': ({ req, res }) => {
    const token = parseCookies(req).sid;
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    setCookie(res, 'sid', '', 0);
    return { ok: true };
  },

  'GET /api/orders': ({ user }) => {
    requireUser(user);
    return { orders: db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(user.id).map(publicOrder) };
  },

  'POST /api/orders': ({ user, body }) => {
    requireUser(user);
    const game = gamesById.get(body.gameId);
    if (!game || game.partner) throw httpError(400, 'Такой игры нет в каталоге.');
    const account = String(body.account || '').trim().slice(0, 120);
    if (account.length < 2) throw httpError(400, `Заполните поле «${game.field.label}».`);
    let title, amount, packageId = null;
    if (game.custom) {
      const sum = Math.round(Number(body.amount));
      if (!(sum >= game.custom.min && sum <= game.custom.max)) throw httpError(400, `Сумма от ${game.custom.min} до ${game.custom.max} ₽.`);
      title = `${game.name}: пополнение на ${sum.toLocaleString('ru-RU')} ₽`;
      amount = Math.round(sum * (1 + game.custom.fee));
    } else {
      const pkg = game.packages.find(p => p.id === body.packageId);
      if (!pkg) throw httpError(400, 'Выберите пакет.');
      title = `${game.name}: ${pkg.title}`;
      amount = pkg.price;
      packageId = pkg.id;
    }
    const id = 'IM-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    db.prepare('INSERT INTO orders (id, user_id, game_id, package_id, title, account, amount) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, user.id, game.id, packageId, title, account, amount);
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(id)) };
  },

  'POST /api/orders/:id/pay': async ({ user, params }) => {
    requireUser(user);
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (o.status !== 'pending') throw httpError(400, 'Заказ уже оплачен.');
    if (PAYMENT_MODE === 'test') {
      setStatus(o.id, 'paid', 'test-' + o.id);
      fulfil(o.id);
      return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
    }
    const payment = await yookassa('POST', '/payments', {
      amount: { value: o.amount.toFixed(2), currency: 'RUB' },
      capture: true,
      confirmation: { type: 'redirect', return_url: `${PUBLIC_URL}/#/account` },
      description: `Заказ ${o.id}: ${o.title}`.slice(0, 128),
      metadata: { orderId: o.id },
    });
    setStatus(o.id, 'pending', payment.id);
    return { confirmationUrl: payment.confirmation.confirmation_url };
  },

  // ЮKassa присылает уведомления сюда. Статус платежа перепроверяется запросом к API,
  // поэтому подделать оплату, отправив запрос самостоятельно, нельзя.
  'POST /api/payments/yookassa': async ({ body }) => {
    const paymentId = body?.object?.id;
    if (PAYMENT_MODE !== 'yookassa' || !paymentId) return { ok: true };
    const p = await yookassa('GET', `/payments/${encodeURIComponent(paymentId)}`);
    const o = db.prepare('SELECT * FROM orders WHERE payment_id = ?').get(p.id);
    if (!o || o.status !== 'pending') return { ok: true };
    if (p.status === 'succeeded' && p.amount.value === o.amount.toFixed(2)) { setStatus(o.id, 'paid'); fulfil(o.id); }
    else if (p.status === 'canceled') setStatus(o.id, 'canceled');
    return { ok: true };
  },
};

function requireUser(user) { if (!user) throw httpError(401, 'Войдите в аккаунт.'); }
function httpError(status, message) { return Object.assign(new Error(message), { status }); }

function matchRoute(method, pathname) {
  for (const key of Object.keys(routes)) {
    const [m, pattern] = key.split(' ');
    if (m !== method) continue;
    const names = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)')) + '$');
    const hit = pathname.match(re);
    if (hit) return { handler: routes[key], params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(hit[i + 1])])) };
  }
  return null;
}

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 64 * 1024) throw httpError(413, 'Слишком большой запрос.'); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw httpError(400, 'Некорректный JSON.'); }
}

// ───────── Статика ─────────
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

function serveStatic(pathname, res) {
  const file = path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Не найдено');
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(file).pipe(res);
  });
}
function send(res, status, text) { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); }

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed');
    return serveStatic(url.pathname, res);
  }
  try {
    const route = matchRoute(req.method, url.pathname);
    if (!route) throw httpError(404, 'Нет такого метода API.');
    // Защита от CSRF: браузер не отправит этот заголовок с чужого сайта без CORS, а CORS мы не разрешаем.
    // Вебхук ЮKassa приходит без заголовка, но его данные перепроверяются через API.
    if (req.method === 'POST' && url.pathname !== '/api/payments/yookassa' && req.headers['x-gemgrad'] !== '1') throw httpError(403, 'Запрос отклонён.');
    const body = req.method === 'POST' ? await readJson(req) : {};
    const data = await route.handler({ req, res, body, params: route.params, user: currentUser(req) });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: status === 500 ? 'Ошибка сервера. Попробуйте ещё раз.' : e.message }));
  }
});

server.listen(PORT, () => console.log(`Gemgrad: ${PUBLIC_URL} (порт ${PORT}, оплата: ${PAYMENT_MODE})`));

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
