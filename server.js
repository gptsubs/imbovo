// Vaigame — сервер магазина. Без зависимостей: Node.js 22.13+ (node:http, node:sqlite, node:crypto).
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
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'data', 'vaigame.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT UNIQUE,                     -- может отсутствовать у входа через Steam/Telegram
    name TEXT NOT NULL,
    pass_hash TEXT,                        -- NULL, если человек входит только через соцсети
    consent_at TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS identities (  -- привязанные способы входа: google, discord, steam, telegram
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (provider, subject)
  );
  CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);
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
  CREATE INDEX IF NOT EXISTS orders_status ON orders(status, created_at);
`);
migrate();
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
  const u = db.prepare(`SELECT u.id, u.email, u.name, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), Date.now());
  return u ? publicUser(u) : null;
}
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const publicUser = u => ({
  id: u.id, email: u.email || null, name: u.name,
  isAdmin: !!u.is_admin || (!!u.email && ADMIN_EMAILS.includes(u.email.toLowerCase())),
});
function setCookie(res, name, value, maxAge, cookiePath = '/') {
  const parts = [`${name}=${value}`, `Path=${cookiePath}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (COOKIE_SECURE) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), parts.join('; ')]);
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

// ───────── Быстрый вход: Google, Discord, Steam, Telegram ─────────
// Ключи берутся из .env. Провайдер без ключей просто не показывается на сайте.
const OAUTH = {
  google: {
    id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile', userUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    map: j => ({ subject: j.sub, email: j.email_verified ? j.email : null, name: j.name || j.given_name }),
  },
  discord: {
    id: process.env.DISCORD_CLIENT_ID, secret: process.env.DISCORD_CLIENT_SECRET,
    authUrl: 'https://discord.com/oauth2/authorize', tokenUrl: 'https://discord.com/api/oauth2/token',
    scope: 'identify email', userUrl: 'https://discord.com/api/users/@me',
    map: j => ({ subject: j.id, email: j.verified ? j.email : null, name: j.global_name || j.username }),
  },
};
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const STEAM_KEY = process.env.STEAM_API_KEY || '';
const STEAM_ON = process.env.STEAM_LOGIN !== 'off';
const callbackUrl = provider => `${PUBLIC_URL}/api/auth/${provider}/callback`;
const authDone = (ok, reason) => ({ redirect: `${PUBLIC_URL}/#/${ok ? 'auth-ok' : 'auth-error' + (reason ? '?' + encodeURIComponent(reason) : '')}` });

function newState(res) {
  const state = crypto.randomBytes(18).toString('base64url');
  setCookie(res, 'oauth_state', state, 600, '/api/auth');
  return state;
}
function checkState(req, res, state) {
  const saved = parseCookies(req).oauth_state;
  setCookie(res, 'oauth_state', '', 0, '/api/auth');
  return !!saved && !!state && saved.length === state.length && crypto.timingSafeEqual(Buffer.from(saved), Buffer.from(state));
}

// Находит пользователя по привязанному входу; если его нет — привязывает к аккаунту с тем же
// подтверждённым email или создаёт новый. Нажимая кнопку входа, человек соглашается с офертой и политикой
// (об этом сказано прямо под кнопками), поэтому согласие фиксируется временем создания.
function signInWith(res, provider, { subject, email, name }) {
  subject = String(subject);
  let userId = db.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').get(provider, subject)?.user_id;
  if (!userId) {
    email = email ? String(email).trim().toLowerCase() : null;
    userId = email && db.prepare('SELECT id FROM users WHERE email = ?').get(email)?.id;
    if (!userId) {
      const fallback = { google: 'Игрок', discord: 'Игрок', steam: 'Steam-игрок', telegram: 'Игрок' }[provider];
      userId = Number(db.prepare(`INSERT INTO users (email, name, consent_at) VALUES (?, ?, datetime('now'))`)
        .run(email, String(name || fallback).trim().slice(0, 40) || fallback).lastInsertRowid);
    }
    db.prepare('INSERT INTO identities (provider, subject, user_id) VALUES (?, ?, ?)').run(provider, subject, userId);
  }
  createSession(res, userId);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
}

async function oauthCallback(provider, req, res, url) {
  const cfg = OAUTH[provider];
  if (!checkState(req, res, url.searchParams.get('state'))) return authDone(false, 'Сессия входа устарела, попробуйте ещё раз');
  const code = url.searchParams.get('code');
  if (!code) return authDone(false, 'Вход отменён');
  const tr = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: cfg.id, client_secret: cfg.secret, code, grant_type: 'authorization_code', redirect_uri: callbackUrl(provider) }),
  });
  const tok = await tr.json();
  if (!tr.ok || !tok.access_token) { console.error(provider, 'token', tok); return authDone(false, 'Не удалось войти'); }
  const ur = await fetch(cfg.userUrl, { headers: { Authorization: `Bearer ${tok.access_token}` } });
  const info = await ur.json();
  if (!ur.ok) { console.error(provider, 'user', info); return authDone(false, 'Не удалось получить профиль'); }
  signInWith(res, provider, cfg.map(info));
  return authDone(true);
}

// Steam: OpenID 2.0. Ответ перепроверяется запросом check_authentication к самому Steam.
const STEAM_OPENID = 'https://steamcommunity.com/openid/login';
async function steamCallback(req, res, url) {
  const p = url.searchParams;
  if (!checkState(req, res, p.get('state'))) return authDone(false, 'Сессия входа устарела, попробуйте ещё раз');
  if (p.get('openid.mode') !== 'id_res' || !String(p.get('openid.return_to') || '').startsWith(callbackUrl('steam'))) return authDone(false, 'Вход отменён');
  const check = new URLSearchParams();
  for (const [k, v] of p) if (k.startsWith('openid.')) check.set(k, v);
  check.set('openid.mode', 'check_authentication');
  const r = await fetch(STEAM_OPENID, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: check });
  const text = await r.text();
  const steamId = String(p.get('openid.claimed_id') || '').match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/)?.[1];
  if (!/is_valid\s*:\s*true/.test(text) || !steamId) return authDone(false, 'Steam не подтвердил вход');
  let name = null;
  if (STEAM_KEY) {
    try {
      const j = await (await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${STEAM_KEY}&steamids=${steamId}`)).json();
      name = j?.response?.players?.[0]?.personaname || null;
    } catch {}
  }
  signInWith(res, 'steam', { subject: steamId, email: null, name });
  return authDone(true);
}

// Telegram: данные приходят от oauth.telegram.org в адресе страницы, подпись проверяется токеном бота.
function verifyTelegram(data) {
  if (!TG_TOKEN || !data || typeof data !== 'object' || !data.hash) return null;
  const check = Object.keys(data).filter(k => k !== 'hash' && data[k] != null).sort().map(k => `${k}=${data[k]}`).join('\n');
  const secret = crypto.createHash('sha256').update(TG_TOKEN).digest();
  const hmac = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (hmac.length !== String(data.hash).length || !crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(String(data.hash)))) return null;
  if (Date.now() / 1000 - Number(data.auth_date) > 86400) return null;
  return data;
}

// ───────── API ─────────
const ORDER_STATUSES = ['pending', 'paid', 'processing', 'done', 'canceled', 'refunded'];
const routes = {
  'GET /api/health': () => ({ ok: true, paymentMode: PAYMENT_MODE }),

  // ───── Быстрый вход ─────
  'GET /api/auth/providers': () => ({
    google: !!(OAUTH.google.id && OAUTH.google.secret), discord: !!(OAUTH.discord.id && OAUTH.discord.secret),
    steam: STEAM_ON, telegram: !!TG_TOKEN,
  }),

  'GET /api/auth/:provider/start': ({ res, params }) => {
    const pr = params.provider;
    if (OAUTH[pr]?.id) {
      const q = new URLSearchParams({ client_id: OAUTH[pr].id, redirect_uri: callbackUrl(pr), response_type: 'code', scope: OAUTH[pr].scope, state: newState(res), prompt: pr === 'google' ? 'select_account' : 'none' });
      return { redirect: `${OAUTH[pr].authUrl}?${q}` };
    }
    if (pr === 'steam' && STEAM_ON) {
      const q = new URLSearchParams({
        'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'checkid_setup',
        'openid.return_to': `${callbackUrl('steam')}?state=${newState(res)}`, 'openid.realm': PUBLIC_URL,
        'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select', 'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
      });
      return { redirect: `${STEAM_OPENID}?${q}` };
    }
    if (pr === 'telegram' && TG_TOKEN) {
      const q = new URLSearchParams({ bot_id: TG_TOKEN.split(':')[0], origin: PUBLIC_URL, request_access: 'write', return_to: `${PUBLIC_URL}/` });
      return { redirect: `https://oauth.telegram.org/auth?${q}` };
    }
    return authDone(false, 'Этот способ входа пока не подключён');
  },

  'GET /api/auth/:provider/callback': async ({ req, res, params, url }) => {
    try {
      if (OAUTH[params.provider]?.id) return await oauthCallback(params.provider, req, res, url);
      if (params.provider === 'steam' && STEAM_ON) return await steamCallback(req, res, url);
    } catch (e) { console.error(e); return authDone(false, 'Не удалось войти'); }
    return authDone(false, 'Этот способ входа пока не подключён');
  },

  'POST /api/auth/telegram': ({ req, res, body }) => {
    if (rateLimited(req)) throw httpError(429, 'Слишком много попыток. Подождите минуту.');
    const d = verifyTelegram(body);
    if (!d) throw httpError(401, 'Telegram не подтвердил вход. Попробуйте ещё раз.');
    const name = [d.first_name, d.last_name].filter(Boolean).join(' ') || d.username;
    return { user: signInWith(res, 'telegram', { subject: d.id, email: null, name }) };
  },

  // ───── Админка ─────
  'GET /api/admin/stats': ({ user }) => {
    requireAdmin(user);
    const one = sql => db.prepare(sql).get();
    return {
      users: one('SELECT COUNT(*) n FROM users').n,
      usersToday: one(`SELECT COUNT(*) n FROM users WHERE created_at >= date('now')`).n,
      orders: one('SELECT COUNT(*) n FROM orders').n,
      ordersToday: one(`SELECT COUNT(*) n FROM orders WHERE created_at >= date('now')`).n,
      revenue: one(`SELECT COALESCE(SUM(amount),0) s FROM orders WHERE status IN ('paid','processing','done')`).s,
      revenueToday: one(`SELECT COALESCE(SUM(amount),0) s FROM orders WHERE status IN ('paid','processing','done') AND created_at >= date('now')`).s,
      byStatus: Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM orders GROUP BY status').all().map(r => [r.status, r.n])),
      topGames: db.prepare(`SELECT game_id gameId, COUNT(*) n, SUM(amount) s FROM orders WHERE status IN ('paid','processing','done') GROUP BY game_id ORDER BY s DESC LIMIT 5`).all(),
    };
  },

  'GET /api/admin/orders': ({ user, url }) => {
    requireAdmin(user);
    const status = url.searchParams.get('status') || '';
    const q = `%${(url.searchParams.get('q') || '').trim()}%`;
    const rows = db.prepare(`SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id
      WHERE (? = '' OR o.status = ?) AND (o.id LIKE ? OR o.account LIKE ? OR o.title LIKE ? OR COALESCE(u.email,'') LIKE ? OR u.name LIKE ?)
      ORDER BY o.created_at DESC LIMIT 200`).all(status, status, q, q, q, q, q);
    return { orders: rows.map(o => ({ ...publicOrder(o), userId: o.user_id, userName: o.name, userEmail: o.email, paymentId: o.payment_id, updatedAt: o.updated_at })) };
  },

  'POST /api/admin/orders/:id/status': ({ user, params, body }) => {
    requireAdmin(user);
    if (!ORDER_STATUSES.includes(body.status)) throw httpError(400, 'Неизвестный статус.');
    if (!db.prepare('SELECT 1 FROM orders WHERE id = ?').get(params.id)) throw httpError(404, 'Заказ не найден.');
    setStatus(params.id, body.status);
    return { ok: true };
  },

  'GET /api/admin/users': ({ user, url }) => {
    requireAdmin(user);
    const q = `%${(url.searchParams.get('q') || '').trim()}%`;
    const rows = db.prepare(`SELECT u.id, u.email, u.name, u.is_admin, u.created_at,
        (SELECT GROUP_CONCAT(provider) FROM identities i WHERE i.user_id = u.id) providers,
        (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) orders,
        (SELECT COALESCE(SUM(amount),0) FROM orders o WHERE o.user_id = u.id AND o.status IN ('paid','processing','done')) spent
      FROM users u WHERE COALESCE(u.email,'') LIKE ? OR u.name LIKE ? OR CAST(u.id AS TEXT) = ?
      ORDER BY u.created_at DESC LIMIT 200`).all(q, q, (url.searchParams.get('q') || '').trim());
    return { users: rows.map(u => ({ ...publicUser(u), createdAt: u.created_at, providers: u.providers ? u.providers.split(',') : [], password: undefined, orders: u.orders, spent: u.spent })) };
  },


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
    return { user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(Number(lastInsertRowid))) };
  },

  'POST /api/auth/login': ({ req, res, body }) => {
    if (rateLimited(req)) throw httpError(429, 'Слишком много попыток. Подождите минуту.');
    const email = String(body.email || '').trim().toLowerCase();
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!u || !u.pass_hash || !checkPassword(String(body.password || ''), u.pass_hash)) throw httpError(401, 'Неверный email или пароль.');
    createSession(res, u.id);
    return { user: publicUser(u) };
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
    const id = 'VG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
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
function requireAdmin(user) { requireUser(user); if (!user.isAdmin) throw httpError(403, 'Нет доступа.'); }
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
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };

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
    if (req.method === 'POST' && url.pathname !== '/api/payments/yookassa' && req.headers['x-vaigame'] !== '1') throw httpError(403, 'Запрос отклонён.');
    const body = req.method === 'POST' ? await readJson(req) : {};
    const data = await route.handler({ req, res, body, url, params: route.params, user: currentUser(req) });
    if (data && data.redirect) { res.writeHead(302, { Location: data.redirect, 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: status === 500 ? 'Ошибка сервера. Попробуйте ещё раз.' : e.message }));
  }
});

// Назначить администратора: node server.js make-admin <email | id пользователя>
if (process.argv[2] === 'make-admin') {
  const who = String(process.argv[3] || '').trim().toLowerCase();
  const r = db.prepare('UPDATE users SET is_admin = 1 WHERE lower(email) = ? OR CAST(id AS TEXT) = ?').run(who, who);
  console.log(r.changes ? `Готово: ${who} теперь администратор.` : `Пользователь «${who}» не найден. Сначала войдите на сайт, потом повторите.`);
  process.exit(r.changes ? 0 : 1);
}

server.listen(PORT, process.env.HOST || undefined, () => console.log(`Vaigame: ${PUBLIC_URL} (порт ${PORT}, оплата: ${PAYMENT_MODE})`));

// Миграции базы. Версия хранится в PRAGMA user_version.
function migrate() {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version < 1) {
    // v1: email и пароль стали необязательными (вход через соцсети), появился флаг администратора.
    const cols = db.prepare('PRAGMA table_info(users)').all();
    const old = cols.find(c => c.name === 'pass_hash')?.notnull || !cols.some(c => c.name === 'is_admin');
    if (old) {
      db.exec(`
        PRAGMA foreign_keys = OFF;
        BEGIN;
        CREATE TABLE users_v1 (
          id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL, pass_hash TEXT,
          consent_at TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')));
        INSERT INTO users_v1 (id, email, name, pass_hash, consent_at, created_at)
          SELECT id, email, name, pass_hash, consent_at, created_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_v1 RENAME TO users;
        COMMIT;
        PRAGMA foreign_keys = ON;
      `);
    }
    db.exec('PRAGMA user_version = 1');
  }
}

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
