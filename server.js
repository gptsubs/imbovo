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
const PAYMENT_MODE = process.env.PAYMENT_MODE || 'test'; // test | cispay | yookassa
const FULFILLMENT_MODE = process.env.FULFILLMENT_MODE || (PAYMENT_MODE === 'test' ? 'auto_demo' : 'manual'); // manual | auto_demo
const YK_SHOP = process.env.YOOKASSA_SHOP_ID || '';
const YK_SECRET = process.env.YOOKASSA_SECRET_KEY || '';
const CISPAY_SHOP_ID = process.env.CISPAY_SHOP_ID || '';
const CISPAY_API_KEY = process.env.CISPAY_API_KEY || '';
const CISPAY_API_URL = (process.env.CISPAY_API_URL || 'https://api.cispay.app').replace(/\/$/, '');
const CISPAY_METHOD = process.env.CISPAY_METHOD || ''; // '' (выбор на странице) | SBP | CARD | CRYPTO
const CISPAY_ALLOW_SANDBOX = process.env.CISPAY_ALLOW_SANDBOX === 'true';
const SESSION_DAYS = 30;

if (PAYMENT_MODE === 'yookassa' && (!YK_SHOP || !YK_SECRET)) {
  console.error('PAYMENT_MODE=yookassa, но не заданы YOOKASSA_SHOP_ID / YOOKASSA_SECRET_KEY');
  process.exit(1);
}
if (PAYMENT_MODE === 'cispay' && (!CISPAY_SHOP_ID || !CISPAY_API_KEY)) {
  console.error('PAYMENT_MODE=cispay, но не заданы CISPAY_SHOP_ID / CISPAY_API_KEY');
  process.exit(1);
}

const catalog = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'catalog.json'), 'utf8'));
const gamesById = new Map(catalog.games.map(g => [g.id, g]));

// ───────── База данных ─────────
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'data', 'vaigame.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
const AVATAR_DIR = path.join(path.dirname(DB_PATH), 'avatars');
fs.mkdirSync(AVATAR_DIR, { recursive: true });
const AVATAR_FILE = /^u\d+-[a-f0-9]{12}\.(webp|png|jpg)$/;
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
  const u = db.prepare(`SELECT u.id, u.email, u.name, u.is_admin, u.is_banned, u.ban_reason, u.avatar FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), Date.now());
  if (!u || u.is_banned) return null;
  db.prepare(`UPDATE users SET last_seen_at = datetime('now') WHERE id = ?`).run(u.id);
  return publicUser(u);
}
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const publicUser = u => ({
  id: u.id, email: u.email || null, name: u.name, avatar: u.avatar ? `avatars/${u.avatar}` : null,
  isAdmin: !!u.is_admin || (!!u.email && ADMIN_EMAILS.includes(u.email.toLowerCase())),
});
function logAdmin(admin, action, target, details) {
  try {
    db.prepare('INSERT INTO admin_log (admin_name, action, target, details) VALUES (?, ?, ?, ?)')
      .run(admin?.name || admin?.email || 'admin', action, target ? String(target) : null, details ? String(details) : null);
  } catch {}
}

// ───────── Динамический каталог (оверрайды цен и скрытия из SQLite) ─────────
function getEffectiveCatalog({ includeHidden = false } = {}) {
  const ovRows = db.prepare('SELECT * FROM catalog_overrides').all();
  const ovMap = new Map(ovRows.map(r => [r.game_id, r]));
  const games = [];
  for (const base of catalog.games) {
    const ov = ovMap.get(base.id);
    const hidden = !!(ov && ov.hidden);
    if (!includeHidden && hidden) continue;
    let pkgOv = {};
    let customOv = null;
    try { if (ov?.packages_json) pkgOv = JSON.parse(ov.packages_json); } catch {}
    try { if (ov?.custom_json) customOv = JSON.parse(ov.custom_json); } catch {}

    const g = { ...base };
    if (includeHidden) {
      g.hidden = hidden;
      g.hasOverride = !!ov;
      g.updatedAt = ov?.updated_at || null;
      g.updatedBy = ov?.updated_by || null;
    }
    g.recordWarning = ov && ov.record_warning != null ? !!ov.record_warning : !!base.recordWarning;
    if (includeHidden) g.baseRecordWarning = !!base.recordWarning;
    if (base.custom) {
      g.custom = {
        ...base.custom,
        ...(customOv?.min != null ? { min: Number(customOv.min) } : {}),
        ...(customOv?.max != null ? { max: Number(customOv.max) } : {}),
        ...(customOv?.fee != null ? { fee: Number(customOv.fee) } : {}),
      };
      if (includeHidden) g.baseCustom = { ...base.custom };
    }
    const pkgs = [];
    for (const bp of base.packages || []) {
      const po = pkgOv[bp.id] || {};
      const pHidden = !!po.hidden;
      if (!includeHidden && pHidden) continue;
      const price = po.price != null && Number(po.price) > 0 ? Math.round(Number(po.price)) : bp.price;
      pkgs.push(includeHidden ? { ...bp, basePrice: bp.price, price, hidden: pHidden } : { ...bp, price });
    }
    if (!includeHidden && !base.custom && !base.partner && pkgs.length === 0) continue;
    g.packages = pkgs;
    games.push(g);
  }
  return { categories: catalog.categories, games };
}

function evaluatePromo(rawCode, baseAmount) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return null;
  const p = db.prepare('SELECT * FROM promos WHERE code = ?').get(code);
  if (!p || !p.active) throw httpError(400, 'Промокод не найден или неактивен.');
  if (p.max_uses != null && p.uses >= p.max_uses) throw httpError(400, 'Лимит использований промокода исчерпан.');
  if (baseAmount < (p.min_amount || 0)) throw httpError(400, `Промокод действует от ${p.min_amount} ₽.`);
  const discount = p.type === 'percent'
    ? Math.min(baseAmount - 1, Math.round(baseAmount * p.value / 100))
    : Math.min(baseAmount - 1, p.value);
  const safeDiscount = Math.max(0, discount);
  return { code: p.code, type: p.type, value: p.value, discount: safeDiscount, finalAmount: Math.max(1, baseAmount - safeDiscount) };
}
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
setInterval(() => {
  const now = Date.now();
  for (const [ip, list] of hits) {
    const fresh = list.filter(t => now - t < 60_000);
    if (fresh.length) hits.set(ip, fresh); else hits.delete(ip);
  }
  try { db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now); } catch {}
}, 10 * 60_000).unref();

// ───────── Заказы и платежи ─────────
const ORDER_STATUS_RU = { pending: 'Ждёт оплаты', paid: 'Оплачен', processing: 'Выдаётся', done: 'Выполнен', canceled: 'Отменён', refunded: 'Возврат' };
const publicOrder = o => o && ({
  id: o.id, gameId: o.game_id, title: o.title, account: o.account, amount: o.amount,
  status: o.status, createdAt: o.created_at,
  // Код отдаётся клиенту только после того, как он сам его открыл (POST /api/orders/:id/reveal).
  hasCode: !!o.code, codeRevealedAt: o.code_revealed_at || null,
  ...(o.code && o.code_revealed_at ? { code: o.code } : {}),
});
const adminOrderCode = o => ({ code: o.code || null, codeSetAt: o.code_set_at || null, codeRevealedAt: o.code_revealed_at || null, codeRevealIp: o.code_reveal_ip || null, codeRevealUa: o.code_reveal_ua || null });
const recordWarningFor = gameId => {
  const base = gamesById.get(gameId);
  const ov = db.prepare('SELECT record_warning FROM catalog_overrides WHERE game_id = ?').get(gameId);
  return ov && ov.record_warning != null ? !!ov.record_warning : !!base?.recordWarning;
};
const setStatus = (id, status, paymentId) => db.prepare(
  `UPDATE orders SET status = ?, payment_id = COALESCE(?, payment_id), updated_at = datetime('now') WHERE id = ?`
).run(status, paymentId ?? null, id);

// После оплаты: в тестовом режиме имитируем выдачу; в боевом (manual) — оставляем на ручную выдачу и шлём алерт админу в ТГ.
function onOrderPaid(orderId, paymentId) {
  // Атомарно и один раз: вебхук и фоновая сверка могут прийти одновременно.
  const r = db.prepare(`UPDATE orders SET status = 'paid', payment_id = COALESCE(?, payment_id), updated_at = datetime('now') WHERE id = ? AND status = 'pending'`)
    .run(paymentId ?? null, orderId);
  if (!r.changes) return;
  const o = db.prepare('SELECT o.*, u.name user_name, u.email user_email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?').get(orderId);
  if (o) {
    notifyAdminOrder(o).catch(e => console.error('tg admin notify:', e.message));
    notifyCustomerOrderStatus(o, 'paid').catch(e => console.error('tg customer notify:', e.message));
  }
  if (FULFILLMENT_MODE === 'auto_demo') {
    setStatus(orderId, 'processing');
    setTimeout(() => setStatus(orderId, 'done'), 4000);
  }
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

// cisPay Merchant API (https://api.cispay.app/docs): суммы в копейках, подпись вебхука HMAC-SHA256(X-Api-Key, rawBody).
async function cispay(method, urlPath, body) {
  const r = await fetch(`${CISPAY_API_URL}${urlPath}`, {
    method,
    headers: {
      'X-Shop-ID': CISPAY_SHOP_ID,
      'X-Api-Key': CISPAY_API_KEY,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = typeof data.detail === 'string' ? data.detail : Array.isArray(data.detail) ? data.detail.map(d => d.msg).join('; ') : data.message || 'ошибка';
    throw new Error(`cisPay ${r.status}: ${msg}`);
  }
  return data;
}

function verifyCispaySignature(rawBody, signature) {
  if (!CISPAY_API_KEY || !signature || !rawBody) return false;
  const expected = crypto.createHmac('sha256', CISPAY_API_KEY).update(rawBody).digest('hex');
  const got = String(signature).trim().toLowerCase();
  return expected.length === got.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got));
}

// Какие способы оплаты сейчас включены у магазина в cisPay — чтобы сайт не обещал того, чего нет.
let payMethods = null;
async function refreshPayMethods() {
  if (PAYMENT_MODE !== 'cispay') return;
  try {
    const c = await cispay('GET', '/store/capabilities');
    payMethods = (c.payment_methods || []).filter(m => m.is_active).map(m => m.payment_method);
    if (!c.is_active) console.error('cisPay: магазин неактивен — платежи будут отклоняться');
  } catch (e) { console.error('cisPay capabilities:', e.message); }
}

async function syncOrderWithGateway(o) {
  if (!o || o.status !== 'pending' || !o.payment_id) return o;
  if (PAYMENT_MODE === 'cispay') {
    const p = await cispay('GET', `/payments/status?id=${encodeURIComponent(o.payment_id)}`);
    if (p.status === 'PAID' && Number(p.amount) === Math.round(o.amount * 100) && (CISPAY_ALLOW_SANDBOX || !p.is_sandbox)) {
      onOrderPaid(o.id, p.id);
    } else if (p.status === 'REFUNDED') {
      setStatus(o.id, 'refunded');
    }
  } else if (PAYMENT_MODE === 'yookassa') {
    const p = await yookassa('GET', `/payments/${encodeURIComponent(o.payment_id)}`);
    if (p.status === 'succeeded' && p.amount.value === o.amount.toFixed(2)) onOrderPaid(o.id, p.id);
    else if (p.status === 'canceled') setStatus(o.id, 'canceled');
  }
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id);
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
const TG_BOT_USERNAME = (process.env.TELEGRAM_BOT_USERNAME || 'vaigame_bot').replace(/^@/, '');
const TG_SUPPORT_CHAT = (process.env.TELEGRAM_SUPPORT_CHAT_ID || '').trim();
const TG_WEBHOOK_SECRET = TG_TOKEN ? crypto.createHmac('sha256', TG_TOKEN).update('vaigame-tg-webhook').digest('hex').slice(0, 48) : '';
const STEAM_KEY = process.env.STEAM_API_KEY || '';
const STEAM_ON = process.env.STEAM_LOGIN !== 'off';
const callbackUrl = provider => `${PUBLIC_URL}/api/auth/${provider}/callback`;
const authDone = (ok, reason) => ({ redirect: `${PUBLIC_URL}/#/${ok ? 'auth-ok' : 'auth-error' + (reason ? '?' + encodeURIComponent(reason) : '')}` });

// ───────── Telegram-бот поддержки и уведомлений о заказах ─────────
// Кастомный эмодзи-пак Vaigame: https://t.me/addemoji/vaigame_ui_by_vaigame_bot
const TG_EMOJI = {
  vaigame:  { id: '5231182450410958271', fb: '✨' },
  orders:   { id: '5231137159980820852', fb: '📦' },
  operator: { id: '5231063832004175990', fb: '💬' },
  delivery: { id: '5231257105532495618', fb: '⚡' },
  pay:      { id: '5231183056001346102', fb: '💳' },
  safety:   { id: '5231062715312680134', fb: '🛡' },
  refund:   { id: '5231152527373807349', fb: '↩️' },
  site:     { id: '5230959137881369740', fb: '🌐' },
  cart:     { id: '5231477252671188729', fb: '🛒' },
  work:     { id: '5231061250728835883', fb: '⏳' },
  done:     { id: '5231377609429918784', fb: '✅' },
  cancel:   { id: '5231238959295670620', fb: '❌' },
};
const tgEmoji = k => {
  const e = TG_EMOJI[k];
  return e ? `<tg-emoji emoji-id="${e.id}">${e.fb}</tg-emoji>` : '';
};
const tgBtn = (k, label, extra = {}) => {
  const e = TG_EMOJI[k];
  return e ? { text: label, icon_custom_emoji_id: e.id, ...extra } : { text: label, ...extra };
};
function stripCustomIconsFromMarkup(rm) {
  if (!rm?.inline_keyboard) return rm;
  const byId = Object.fromEntries(Object.values(TG_EMOJI).map(e => [e.id, e.fb]));
  return {
    ...rm,
    inline_keyboard: rm.inline_keyboard.map(row => row.map(btn => {
      if (!btn.icon_custom_emoji_id) return btn;
      const { icon_custom_emoji_id, ...rest } = btn;
      const fb = byId[icon_custom_emoji_id];
      return { ...rest, text: fb ? `${fb} ${rest.text}` : rest.text };
    })),
  };
}

const escHtml = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
async function tgCall(method, payload) {
  if (!TG_TOKEN) return null;
  const send = async body => {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok && j.ok, status: r.status, j };
  };
  let res = await send(payload);
  // Если Telegram отклонил icon_custom_emoji_id (например, у владельца отключился Premium), повторяем с fallback-эмодзи.
  if (!res.ok && payload?.reply_markup?.inline_keyboard && /emoji|icon|button/i.test(res.j.description || '')) {
    res = await send({ ...payload, reply_markup: stripCustomIconsFromMarkup(payload.reply_markup) });
  }
  if (!res.ok) throw new Error(`TG ${method}: ${res.j.description || res.status}`);
  return res.j.result;
}

function tgMainKeyboard() {
  return {
    inline_keyboard: [
      [tgBtn('orders', 'Мои заказы', { callback_data: 'faq:orders' }), tgBtn('operator', 'Написать оператору', { callback_data: 'faq:operator', style: 'primary' })],
      [tgBtn('delivery', 'Сроки выдачи', { callback_data: 'faq:delivery' }), tgBtn('pay', 'Способы оплаты', { callback_data: 'faq:pay' })],
      [tgBtn('safety', 'Безопасность', { callback_data: 'faq:safety' }), tgBtn('refund', 'Возврат средств', { callback_data: 'faq:refund' })],
      [tgBtn('vaigame', 'Открыть Vaigame', { url: PUBLIC_URL, style: 'primary' })],
    ],
  };
}

function tgAdminOrderKeyboard(orderId, status) {
  const row = [];
  if (status !== 'processing' && status !== 'done') row.push(tgBtn('work', 'В работу', { callback_data: `ord:processing:${orderId}` }));
  if (status !== 'done') row.push(tgBtn('done', 'Выполнен', { callback_data: `ord:done:${orderId}`, style: 'success' }));
  if (status !== 'canceled' && status !== 'done') row.push(tgBtn('cancel', 'Отменить', { callback_data: `ord:canceled:${orderId}`, style: 'danger' }));
  return row.length ? { inline_keyboard: [row] } : undefined;
}

function formatAdminOrderCard(o) {
  return [
    `${tgEmoji('cart')} <b>Заказ ${escHtml(o.id)}</b> · ${escHtml(ORDER_STATUS_RU[o.status] || o.status)}`,
    `<blockquote>Товар: <b>${escHtml(o.title)}</b>\nКуда: <code>${escHtml(o.account)}</code>\nСумма: <b>${Number(o.amount).toLocaleString('ru-RU')} ₽</b>\nКлиент: ${escHtml(o.user_name || '—')}${o.user_email ? ` (${escHtml(o.user_email)})` : ''}</blockquote>`,
    `${tgEmoji('site')} Админка: ${PUBLIC_URL}/admin.html`,
  ].join('\n');
}

// Срочное сообщение админам: в журнал сервера и в чат поддержки Telegram, если он задан.
function alertAdmin(text) {
  console.error('[ALERT]', text);
  if (TG_TOKEN && TG_SUPPORT_CHAT) tgCall('sendMessage', { chat_id: TG_SUPPORT_CHAT, text: `⚠️ ${text}` }).catch(e => console.error('tg alert:', e.message));
}

async function notifyAdminOrder(o) {
  if (!TG_TOKEN || !TG_SUPPORT_CHAT) return;
  await tgCall('sendMessage', {
    chat_id: TG_SUPPORT_CHAT,
    text: formatAdminOrderCard(o),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: tgAdminOrderKeyboard(o.id, o.status),
  });
}

async function notifyCustomerOrderStatus(o, status) {
  if (!TG_TOKEN || !o) return;
  const tgIdent = db.prepare(`SELECT subject FROM identities WHERE user_id = ? AND provider = 'telegram'`).get(o.user_id);
  if (!tgIdent) return;
  const msgs = {
    paid: `${tgEmoji('done')} <b>Оплата по заказу ${escHtml(o.id)} получена</b>\n<blockquote>${escHtml(o.title)} → <code>${escHtml(o.account)}</code>\nЗаказ передан в выдачу.</blockquote>`,
    processing: `${tgEmoji('work')} <b>Заказ ${escHtml(o.id)} взят в работу</b>\n<blockquote>${escHtml(o.title)} скоро будет зачислен на <code>${escHtml(o.account)}</code>.</blockquote>`,
    done: o.code
      ? `${tgEmoji('vaigame')} <b>Код по заказу ${escHtml(o.id)} готов!</b>\n<blockquote>${escHtml(o.title)}\nОткройте код на сайте в разделе «Мои покупки»: ${escHtml(PUBLIC_URL)}/#/account${recordWarningFor(o.game_id) ? "\n⚠️ Перед открытием кода включите запись экрана." : ""}</blockquote>`
      : `${tgEmoji('vaigame')} <b>Заказ ${escHtml(o.id)} выполнен!</b>\n<blockquote>${escHtml(o.title)} зачислен на <code>${escHtml(o.account)}</code>.\nСпасибо за покупку в Vaigame!</blockquote>`,
    canceled: `${tgEmoji('cancel')} <b>Заказ ${escHtml(o.id)} отменён</b>\n<blockquote>Если есть вопросы — напишите прямо в этот чат.</blockquote>`,
    refunded: `${tgEmoji('refund')} <b>Возврат по заказу ${escHtml(o.id)}</b>\n<blockquote>Средства возвращены тем же способом оплаты.</blockquote>`,
  };
  if (!msgs[status]) return;
  await tgCall('sendMessage', { chat_id: tgIdent.subject, text: msgs[status], parse_mode: 'HTML' });
}

async function notifyCustomerReviewReply(r, replyText) {
  if (!TG_TOKEN || !r || r.hidden || !replyText) return;
  const tgIdent = db.prepare(`SELECT subject FROM identities WHERE user_id = ? AND provider = 'telegram'`).get(r.user_id);
  if (!tgIdent) return;
  const o = db.prepare('SELECT title FROM orders WHERE id = ?').get(r.order_id);
  const text = [
    `${tgEmoji('vaigame')} <b>Модератор Vaigame ответил на ваш отзыв</b>`,
    o?.title ? `<i>${escHtml(o.title)}</i>` : '',
    `<blockquote>${escHtml(replyText)}</blockquote>`,
    `Открыть на сайте: ${escHtml(PUBLIC_URL)}/#/account`,
  ].filter(Boolean).join('\n');
  await tgCall('sendMessage', { chat_id: tgIdent.subject, text, parse_mode: 'HTML', disable_web_page_preview: true });
}

function getCustomerOrdersByTg(tgId) {
  const ident = db.prepare(`SELECT user_id FROM identities WHERE provider = 'telegram' AND subject = ?`).get(String(tgId));
  if (!ident) return [];
  return db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 5').all(ident.user_id);
}

async function handleTelegramUpdate(u) {
  if (!TG_TOKEN || !u) return;

  // 1) Нажатия на inline-кнопки
  if (u.callback_query) {
    const cq = u.callback_query;
    const chatId = String(cq.message?.chat?.id || '');
    const data = String(cq.data || '');

    // Админ меняет статус заказа прямо из Telegram
    if (data.startsWith('ord:') && TG_SUPPORT_CHAT && chatId === TG_SUPPORT_CHAT) {
      const [, nextStatus, orderId] = data.split(':');
      if (ORDER_STATUSES.includes(nextStatus) && orderId) {
        const o = db.prepare('SELECT o.*, u.name user_name, u.email user_email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?').get(orderId);
        if (o) {
          setStatus(orderId, nextStatus);
          o.status = nextStatus;
          await tgCall('answerCallbackQuery', { callback_query_id: cq.id, text: `${orderId}: ${ORDER_STATUS_RU[nextStatus]}` }).catch(() => {});
          await tgCall('editMessageText', {
            chat_id: chatId, message_id: cq.message.message_id,
            text: formatAdminOrderCard(o), parse_mode: 'HTML', disable_web_page_preview: true,
            reply_markup: tgAdminOrderKeyboard(o.id, nextStatus),
          }).catch(() => {});
          notifyCustomerOrderStatus(o, nextStatus).catch(() => {});
          return;
        }
      }
      await tgCall('answerCallbackQuery', { callback_query_id: cq.id, text: 'Заказ не найден' }).catch(() => {});
      return;
    }

    await tgCall('answerCallbackQuery', { callback_query_id: cq.id }).catch(() => {});
    const FAQ_ANSWERS = {
      delivery: `${tgEmoji('delivery')} <b>Сроки выдачи</b>\n<blockquote>Обычно 1–5 минут после оплаты (максимум до 24 часов). Статус заказа всегда виден в разделе «Мои покупки» на сайте.</blockquote>`,
      pay: `${tgEmoji('pay')} <b>Способы оплаты</b>\n<blockquote>СБП, банковские карты РФ и криптовалюта (USDT) через защищённую платёжную страницу.</blockquote>`,
      safety: `${tgEmoji('safety')} <b>Безопасность аккаунта</b>\n<blockquote>Пополняем только официальными способами — по ID, нику, логину или официальным кодом. Пароль от аккаунта никогда не спрашиваем.</blockquote>`,
      refund: `${tgEmoji('refund')} <b>Возврат средств</b>\n<blockquote>Если товар не был зачислен — вернём полную сумму. Напишите номер заказа (например, <code>VG-...</code>) оператору.</blockquote>`,
    };
    if (data === 'faq:operator') {
      db.prepare(`INSERT INTO tg_users (chat_id, awaiting_support, updated_at) VALUES (?, 1, datetime('now'))
        ON CONFLICT(chat_id) DO UPDATE SET awaiting_support = 1, updated_at = datetime('now')`).run(chatId);
      await tgCall('sendMessage', {
        chat_id: chatId, parse_mode: 'HTML',
        text: `${tgEmoji('operator')} <b>Чат с оператором</b>\n<blockquote>Напишите ваш вопрос одним или несколькими сообщениями (можно с номером заказа <code>VG-...</code> и скриншотом) — ответим прямо здесь.</blockquote>`,
      });
    } else if (data === 'faq:orders') {
      const list = getCustomerOrdersByTg(cq.from.id);
      const text = list.length
        ? `${tgEmoji('orders')} <b>Ваши последние заказы</b>\n<blockquote>` + list.map(o => `• <code>${escHtml(o.id)}</code> — ${escHtml(o.title)} (${Number(o.amount).toLocaleString('ru-RU')} ₽) · <b>${escHtml(ORDER_STATUS_RU[o.status] || o.status)}</b>`).join('\n') + '</blockquote>'
        : `${tgEmoji('orders')} <b>Мои заказы</b>\n<blockquote>Не нашли заказов, привязанных к этому Telegram. Если вы оформляли заказ через email/Google/Steam, пришлите номер <code>VG-...</code> — оператор проверит статус.</blockquote>`;
      await tgCall('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: tgMainKeyboard() });
    } else if (data.startsWith('faq:') && FAQ_ANSWERS[data.slice(4)]) {
      await tgCall('sendMessage', { chat_id: chatId, text: FAQ_ANSWERS[data.slice(4)], parse_mode: 'HTML', reply_markup: tgMainKeyboard() });
    }
    return;
  }

  // 2) Обычные сообщения
  const msg = u.message;
  if (!msg || !msg.chat) return;
  const chatId = String(msg.chat.id);
  const text = (msg.text || msg.caption || '').trim();

  // Команда /myid — помогает владельцу узнать ID чата/группы для TELEGRAM_SUPPORT_CHAT_ID
  if (/^\/myid(@\w+)?$/i.test(text)) {
    await tgCall('sendMessage', {
      chat_id: chatId, parse_mode: 'HTML',
      text: `${tgEmoji('vaigame')} ID этого чата: <code>${escHtml(chatId)}</code>\n<blockquote>Укажите его в <code>TELEGRAM_SUPPORT_CHAT_ID</code> на сервере, чтобы получать заказы и отвечать клиентам.</blockquote>`,
    });
    return;
  }

  // Ответ оператора из админского чата (Reply на пересланное сообщение клиента)
  if (TG_SUPPORT_CHAT && chatId === TG_SUPPORT_CHAT) {
    const replyTo = msg.reply_to_message?.message_id;
    if (!replyTo) return;
    const link = db.prepare('SELECT chat_id, order_id FROM tg_messages WHERE admin_msg_id = ?').get(replyTo);
    if (!link) return;
    if (msg.text) {
      await tgCall('sendMessage', {
        chat_id: link.chat_id, parse_mode: 'HTML',
        text: `${tgEmoji('vaigame')} <b>Поддержка Vaigame</b>${link.order_id ? ` · <code>${escHtml(link.order_id)}</code>` : ''}\n${escHtml(msg.text)}`,
      });
    } else {
      await tgCall('copyMessage', { chat_id: link.chat_id, from_chat_id: chatId, message_id: msg.message_id });
    }
    return;
  }

  // В приватном чате: /start, /start support, /start order_VG-...
  if (msg.chat.type !== 'private') return;
  if (/^\/start\b/i.test(text)) {
    const arg = text.split(/\s+/)[1] || '';
    if (arg.startsWith('order_')) {
      const orderId = arg.slice(6).replace(/[^A-Za-z0-9-]/g, '').slice(0, 24);
      db.prepare(`INSERT INTO tg_users (chat_id, active_order_id, awaiting_support, updated_at) VALUES (?, ?, 1, datetime('now'))
        ON CONFLICT(chat_id) DO UPDATE SET active_order_id = excluded.active_order_id, awaiting_support = 1, updated_at = datetime('now')`).run(chatId, orderId || null);
      await tgCall('sendMessage', {
        chat_id: chatId, parse_mode: 'HTML',
        text: `${tgEmoji('vaigame')} <b>Обращение по заказу</b> <code>${escHtml(orderId)}</code>\n<blockquote>Напишите ваш вопрос или отправьте код подтверждения / скриншот прямо сюда — оператор ответит в ближайшее время.</blockquote>`,
        reply_markup: tgMainKeyboard(),
      });
      return;
    }
    if (arg === 'support') {
      db.prepare(`INSERT INTO tg_users (chat_id, awaiting_support, updated_at) VALUES (?, 1, datetime('now'))
        ON CONFLICT(chat_id) DO UPDATE SET awaiting_support = 1, updated_at = datetime('now')`).run(chatId);
    }
    await tgCall('sendMessage', {
      chat_id: chatId, parse_mode: 'HTML',
      text: `${tgEmoji('vaigame')} <b>Vaigame · Поддержка 24/7</b>\n<blockquote>Выберите тему кнопкой ниже или просто напишите ваш вопрос (если по заказу — укажите номер <code>VG-...</code>).</blockquote>`,
      reply_markup: tgMainKeyboard(),
    });
    return;
  }

  // Любое другое сообщение клиента пересылаем в чат поддержки
  const orderMatch = text.match(/\bVG-[A-F0-9]{6,10}\b/i);
  const state = db.prepare('SELECT active_order_id FROM tg_users WHERE chat_id = ?').get(chatId);
  const orderId = orderMatch ? orderMatch[0].toUpperCase() : (state?.active_order_id || null);
  if (orderMatch) {
    db.prepare(`INSERT INTO tg_users (chat_id, active_order_id, awaiting_support, updated_at) VALUES (?, ?, 1, datetime('now'))
      ON CONFLICT(chat_id) DO UPDATE SET active_order_id = excluded.active_order_id, awaiting_support = 1, updated_at = datetime('now')`).run(chatId, orderId);
  }
  if (!TG_SUPPORT_CHAT) {
    await tgCall('sendMessage', {
      chat_id: chatId, parse_mode: 'HTML',
      text: `${tgEmoji('done')} <b>Сообщение получено!</b>\n<blockquote>Оператор скоро подключится. Пока можно выбрать частый вопрос ниже:</blockquote>`,
      reply_markup: tgMainKeyboard(),
    });
    return;
  }
  const fromName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || 'Клиент';
  const fromTag = msg.from?.username ? `@${msg.from.username}` : `id ${msg.from?.id}`;
  const header = `${tgEmoji('operator')} <b>${escHtml(fromName)}</b> (${escHtml(fromTag)})${orderId ? ` · заказ <code>${escHtml(orderId)}</code>` : ''}\n<i>Ответьте (Reply) на это сообщение, чтобы написать клиенту.</i>`;
  let sent;
  if (msg.text) {
    sent = await tgCall('sendMessage', { chat_id: TG_SUPPORT_CHAT, parse_mode: 'HTML', text: `${header}\n\n${escHtml(msg.text)}` });
  } else {
    await tgCall('sendMessage', { chat_id: TG_SUPPORT_CHAT, parse_mode: 'HTML', text: header });
    sent = await tgCall('copyMessage', { chat_id: TG_SUPPORT_CHAT, from_chat_id: chatId, message_id: msg.message_id });
  }
  if (sent?.message_id) {
    db.prepare('INSERT OR REPLACE INTO tg_messages (admin_msg_id, chat_id, order_id) VALUES (?, ?, ?)').run(sent.message_id, chatId, orderId);
  }
  await tgCall('sendMessage', { chat_id: chatId, parse_mode: 'HTML', text: `${tgEmoji('done')} Передали оператору, скоро ответим!` });
}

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

// Режим «привязать к текущему аккаунту»: метка ставится на старте входа и снимается в колбэке.
const PROVIDER_RU = { google: 'Google', discord: 'Discord', steam: 'Steam', telegram: 'Telegram' };
function takeLinkIntent(req, res) {
  const on = parseCookies(req).oauth_link === '1';
  if (on) setCookie(res, 'oauth_link', '', 0, '/api/auth');
  return on ? currentUser(req) : null;
}
const linkDone = (provider, error) => ({ redirect: `${PUBLIC_URL}/#/account?${error ? 'link_error=' + encodeURIComponent(error) : 'linked=' + provider}` });
function linkIdentity(user, provider, { subject, email }) {
  subject = String(subject);
  const owner = db.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').get(provider, subject)?.user_id;
  if (owner && owner !== user.id) throw httpError(409, `Этот аккаунт ${PROVIDER_RU[provider]} уже привязан к другому профилю Vaigame.`);
  if (!owner) {
    if (db.prepare('SELECT 1 FROM identities WHERE provider = ? AND user_id = ?').get(provider, user.id))
      throw httpError(409, `К профилю уже привязан другой аккаунт ${PROVIDER_RU[provider]}. Сначала отвяжите его.`);
    db.prepare('INSERT INTO identities (provider, subject, user_id) VALUES (?, ?, ?)').run(provider, subject, user.id);
  }
  // У профиля нет почты, а провайдер её подтвердил — сохраняем, если она не занята другим профилем.
  email = email ? String(email).trim().toLowerCase() : null;
  if (email && !user.email && !db.prepare('SELECT 1 FROM users WHERE email = ?').get(email))
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, user.id);
}
function finishProvider(req, res, provider, info) {
  const linkUser = takeLinkIntent(req, res);
  if (!linkUser) { signInWith(res, provider, info); return authDone(true); }
  try { linkIdentity(linkUser, provider, info); return linkDone(provider); }
  catch (e) { return linkDone(provider, e.status ? e.message : 'Не удалось привязать'); }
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
  const existingUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (existingUser?.is_banned) throw httpError(403, `Аккаунт заблокирован${existingUser.ban_reason ? ': ' + existingUser.ban_reason : '.'}`);
  createSession(res, userId);
  return publicUser(existingUser);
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
  return finishProvider(req, res, provider, cfg.map(info));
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
  return finishProvider(req, res, 'steam', { subject: steamId, email: null, name });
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

// ───────── Отзывы ─────────
const publicReview = r => ({
  id: r.id, rating: r.rating, text: r.text, gameId: r.game_id, title: r.title || null,
  userName: r.user_name || 'Покупатель', avatar: r.avatar ? `avatars/${r.avatar}` : null,
  createdAt: r.created_at, edited: r.updated_at !== r.created_at,
  reply: r.reply_text ? { text: r.reply_text, at: r.reply_at || null } : null,
});
// Фильтр по игре или категории каталога (category → список игр этой категории).
function reviewFilter(url) {
  const game = url.searchParams.get('game');
  const cat = url.searchParams.get('cat');
  if (game) return { where: 'r.game_id = ?', args: [game] };
  if (cat) {
    const ids = catalog.games.filter(g => g.cat === cat).map(g => g.id);
    if (!ids.length) return { where: '0', args: [] };
    return { where: `r.game_id IN (${ids.map(() => '?').join(',')})`, args: ids };
  }
  return { where: '1', args: [] };
}

// ───────── API ─────────
const ORDER_STATUSES = ['pending', 'paid', 'processing', 'done', 'canceled', 'refunded'];
const routes = {
  'GET /api/health': () => ({ ok: true, paymentMode: PAYMENT_MODE }),
  'GET /api/config': () => ({ paymentMode: PAYMENT_MODE, fulfillmentMode: FULFILLMENT_MODE, supportBot: TG_TOKEN ? TG_BOT_USERNAME : null, payMethods }),
  'GET /api/catalog': () => getEffectiveCatalog({ includeHidden: false }),
  'POST /api/promo/check': ({ body }) => {
    const amount = Math.round(Number(body.amount || 0));
    if (amount <= 0) throw httpError(400, 'Некорректная сумма.');
    return { valid: true, ...evaluatePromo(body.code, amount) };
  },

  // ───── Быстрый вход ─────
  'GET /api/auth/providers': () => ({
    google: !!(OAUTH.google.id && OAUTH.google.secret), discord: !!(OAUTH.discord.id && OAUTH.discord.secret),
    steam: STEAM_ON, telegram: !!TG_TOKEN,
  }),

  'GET /api/auth/:provider/start': ({ req, res, params, url, user }) => {
    const pr = params.provider;
    const linking = url.searchParams.get('link') === '1';
    if (linking && !user) return authDone(false, 'Войдите в аккаунт, чтобы привязать способ входа');
    setCookie(res, 'oauth_link', linking ? '1' : '', linking ? 600 : 0, '/api/auth');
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
    } catch (e) { console.error(e); return authDone(false, e.status === 403 ? e.message : 'Не удалось войти'); }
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
      bannedUsers: one('SELECT COUNT(*) n FROM users WHERE is_banned = 1').n,
      orders: one('SELECT COUNT(*) n FROM orders').n,
      ordersToday: one(`SELECT COUNT(*) n FROM orders WHERE created_at >= date('now')`).n,
      pendingFulfill: one(`SELECT COUNT(*) n FROM orders WHERE status IN ('paid','processing')`).n,
      hiddenGames: one('SELECT COUNT(*) n FROM catalog_overrides WHERE hidden = 1').n,
      activePromos: one('SELECT COUNT(*) n FROM promos WHERE active = 1').n,
      gameRequests: one('SELECT COUNT(*) n FROM game_requests').n,
      gameRequestsToday: one(`SELECT COUNT(*) n FROM game_requests WHERE created_at >= date('now')`).n,
      unrepliedReviews: one(`SELECT COUNT(*) n FROM reviews WHERE hidden = 0 AND (reply_text IS NULL OR reply_text = '')`).n,
      revenue: one(`SELECT COALESCE(SUM(amount),0) s FROM orders WHERE status IN ('paid','processing','done')`).s,
      revenueToday: one(`SELECT COALESCE(SUM(amount),0) s FROM orders WHERE status IN ('paid','processing','done') AND created_at >= date('now')`).s,
      byStatus: Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM orders GROUP BY status').all().map(r => [r.status, r.n])),
      topGames: db.prepare(`SELECT game_id gameId, COUNT(*) n, SUM(amount) s FROM orders WHERE status IN ('paid','processing','done') GROUP BY game_id ORDER BY s DESC LIMIT 5`).all(),
    };
  },

  'GET /api/admin/orders': ({ user, url }) => {
    requireAdmin(user);
    const status = url.searchParams.get('status') || '';
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const sql = status === 'queue'
      ? `SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.status IN ('paid','processing') ORDER BY o.created_at DESC LIMIT 500`
      : `SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE (? = '' OR o.status = ?) ORDER BY o.created_at DESC LIMIT 500`;
    const rows = (status === 'queue' ? db.prepare(sql).all() : db.prepare(sql).all(status, status))
      .filter(o => !q || [o.id, o.account, o.title, o.email || '', o.name || '', o.promo_code || ''].join(' ').toLowerCase().includes(q))
      .slice(0, 200);
    return { orders: rows.map(o => ({ ...publicOrder(o), ...adminOrderCode(o), userId: o.user_id, userName: o.name, userEmail: o.email, paymentId: o.payment_id, promoCode: o.promo_code || null, discount: o.discount || 0, updatedAt: o.updated_at })) };
  },

  'POST /api/admin/orders': ({ user, body }) => {
    requireAdmin(user);
    const targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(body.userId));
    if (!targetUser) throw httpError(404, 'Пользователь не найден.');
    const eff = getEffectiveCatalog({ includeHidden: true });
    const game = eff.games.find(g => g.id === body.gameId);
    if (!game) throw httpError(400, 'Игра не найдена.');
    const account = String(body.account || '').trim().slice(0, 120);
    if (account.length < 2) throw httpError(400, 'Укажите игровой аккаунт / ID.');
    const status = ORDER_STATUSES.includes(body.status) ? body.status : 'paid';
    let title, amount, packageId = null;
    if (game.custom || !body.packageId) {
      amount = Math.round(Number(body.amount));
      if (!(amount > 0 && amount <= 1_000_000)) throw httpError(400, 'Укажите корректную сумму.');
      title = body.title ? String(body.title).trim().slice(0, 120) : `${game.name}: пополнение на ${amount.toLocaleString('ru-RU')} ₽`;
    } else {
      const pkg = (game.packages || []).find(p => p.id === body.packageId);
      if (!pkg) throw httpError(400, 'Пакет не найден.');
      title = `${game.name}: ${pkg.title}`;
      amount = body.amount ? Math.round(Number(body.amount)) : pkg.price;
      packageId = pkg.id;
    }
    const id = 'VG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    db.prepare('INSERT INTO orders (id, user_id, game_id, package_id, title, account, amount, status, payment_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, targetUser.id, game.id, packageId, title, account, amount, status, 'manual-' + user.id);
    logAdmin(user, 'order.create', id, `${targetUser.name} · ${title} · ${amount} ₽ (${status})`);
    const created = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (status === 'paid' || status === 'done') notifyCustomerOrderStatus(created, status).catch(() => {});
    return { order: publicOrder(created) };
  },

  'POST /api/admin/orders/:id/status': ({ user, params, body }) => {
    requireAdmin(user);
    if (!ORDER_STATUSES.includes(body.status)) throw httpError(400, 'Неизвестный статус.');
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    setStatus(params.id, body.status);
    if (o.status !== body.status) {
      logAdmin(user, 'order.status', params.id, `${o.status} → ${body.status}`);
      notifyCustomerOrderStatus(o, body.status).catch(e => console.error('tg status notify:', e.message));
    }
    return { ok: true };
  },

  'POST /api/admin/orders/:id/code': ({ user, params, body }) => {
    requireAdmin(user);
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (o.code_revealed_at) throw httpError(400, 'Клиент уже открыл этот код — заменить его нельзя.');
    const code = String(body.code ?? '').trim().slice(0, 2000);
    if (!code) {
      db.prepare(`UPDATE orders SET code = NULL, code_set_at = NULL, updated_at = datetime('now') WHERE id = ?`).run(o.id);
      logAdmin(user, 'order.code', o.id, 'код удалён');
      return { ok: true };
    }
    if (['pending', 'canceled', 'refunded'].includes(o.status)) throw httpError(400, 'Код можно выдать только оплаченному заказу.');
    db.prepare(`UPDATE orders SET code = ?, code_set_at = datetime('now'), status = 'done', updated_at = datetime('now') WHERE id = ?`).run(code, o.id);
    logAdmin(user, 'order.code', o.id, o.code ? 'код заменён' : 'код выдан');
    if (o.status !== 'done' || !o.code) notifyCustomerOrderStatus({ ...o, code }, 'done').catch(e => console.error('tg code notify:', e.message));
    return { ok: true };
  },

  'GET /api/admin/users': ({ user, url }) => {
    requireAdmin(user);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const filter = url.searchParams.get('filter') || '';
    const rows = db.prepare(`SELECT u.id, u.email, u.name, u.is_admin, u.is_banned, u.ban_reason, u.admin_note, u.last_seen_at, u.created_at,
        (SELECT GROUP_CONCAT(provider) FROM identities i WHERE i.user_id = u.id) providers,
        (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) orders,
        (SELECT COALESCE(SUM(amount),0) FROM orders o WHERE o.user_id = u.id AND o.status IN ('paid','processing','done')) spent
      FROM users u ORDER BY u.created_at DESC LIMIT 500`).all()
      .map(u => ({
        ...publicUser(u),
        isBanned: !!u.is_banned, banReason: u.ban_reason || '', adminNote: u.admin_note || '',
        lastSeenAt: u.last_seen_at || null, createdAt: u.created_at,
        providers: u.providers ? u.providers.split(',') : [], orders: u.orders, spent: u.spent,
      }))
      .filter(u => {
        if (filter === 'banned' && !u.isBanned) return false;
        if (filter === 'admins' && !u.isAdmin) return false;
        return !q || [String(u.id), u.email || '', u.name || '', u.adminNote || ''].join(' ').toLowerCase().includes(q);
      })
      .slice(0, 200);
    return { users: rows };
  },

  'GET /api/admin/users/:id': ({ user, params }) => {
    requireAdmin(user);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(params.id));
    if (!u) throw httpError(404, 'Пользователь не найден.');
    const identities = db.prepare('SELECT provider, subject, created_at FROM identities WHERE user_id = ? ORDER BY created_at').all(u.id);
    const orders = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(u.id);
    const paidOrders = orders.filter(o => ['paid', 'processing', 'done'].includes(o.status));
    const spent = paidOrders.reduce((s, o) => s + o.amount, 0);
    const activeSessions = db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id = ? AND expires_at > ?').get(u.id, Date.now()).n;
    return {
      user: {
        ...publicUser(u),
        hasPassword: !!u.pass_hash,
        consentAt: u.consent_at,
        createdAt: u.created_at,
        lastSeenAt: u.last_seen_at || null,
        isBanned: !!u.is_banned,
        banReason: u.ban_reason || '',
        adminNote: u.admin_note || '',
        activeSessions,
        identities,
        stats: { totalOrders: orders.length, paidOrders: paidOrders.length, spent, avgCheck: paidOrders.length ? Math.round(spent / paidOrders.length) : 0 },
        orders: orders.map(o => ({ ...publicOrder(o), promoCode: o.promo_code || null, discount: o.discount || 0, paymentId: o.payment_id, updatedAt: o.updated_at })),
      },
    };
  },

  'POST /api/admin/users/:id': ({ user, params, body }) => {
    requireAdmin(user);
    const uid = Number(params.id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    if (!u) throw httpError(404, 'Пользователь не найден.');
    const changes = [];
    if (typeof body.isBanned === 'boolean') {
      if (uid === user.id && body.isBanned) throw httpError(400, 'Нельзя заблокировать самого себя.');
      const reason = body.isBanned ? String(body.banReason || '').trim().slice(0, 200) : null;
      db.prepare('UPDATE users SET is_banned = ?, ban_reason = ? WHERE id = ?').run(body.isBanned ? 1 : 0, reason, uid);
      if (body.isBanned) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);
      changes.push(body.isBanned ? `бан (${reason || 'без причины'})` : 'разбан');
    }
    if (typeof body.adminNote === 'string') {
      const note = body.adminNote.trim().slice(0, 500) || null;
      db.prepare('UPDATE users SET admin_note = ? WHERE id = ?').run(note, uid);
      changes.push('обновлена заметка');
    }
    if (typeof body.isAdmin === 'boolean') {
      if (uid === user.id && !body.isAdmin) throw httpError(400, 'Нельзя снять права админа с самого себя.');
      db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(body.isAdmin ? 1 : 0, uid);
      changes.push(body.isAdmin ? 'выдан админ' : 'снят админ');
    }
    if (changes.length) logAdmin(user, 'user.update', `#${uid} (${u.name})`, changes.join(', '));
    return { ok: true };
  },

  'GET /api/admin/catalog': ({ user }) => {
    requireAdmin(user);
    return getEffectiveCatalog({ includeHidden: true });
  },

  'POST /api/admin/catalog/:gameId': ({ user, params, body }) => {
    requireAdmin(user);
    const base = gamesById.get(params.gameId);
    if (!base) throw httpError(404, 'Игра не найдена.');
    if (body.reset) {
      db.prepare('DELETE FROM catalog_overrides WHERE game_id = ?').run(base.id);
      logAdmin(user, 'catalog.reset', base.id, `${base.name}: сброс к базовым ценам`);
      return { ok: true };
    }
    const prev = db.prepare('SELECT * FROM catalog_overrides WHERE game_id = ?').get(base.id);
    let pkgOv = {};
    let customOv = null;
    try { if (prev?.packages_json) pkgOv = JSON.parse(prev.packages_json); } catch {}
    try { if (prev?.custom_json) customOv = JSON.parse(prev.custom_json); } catch {}
    const hidden = typeof body.hidden === 'boolean' ? (body.hidden ? 1 : 0) : (prev ? prev.hidden : 0);
    if (body.packages && typeof body.packages === 'object') {
      for (const [pid, conf] of Object.entries(body.packages)) {
        if (!base.packages.some(p => p.id === pid)) continue;
        const next = { ...(pkgOv[pid] || {}) };
        if (conf.price !== undefined) {
          const pr = Math.round(Number(conf.price));
          if (!(pr > 0 && pr <= 1_000_000)) throw httpError(400, `Некорректная цена для пакета ${pid}.`);
          next.price = pr;
        }
        if (typeof conf.hidden === 'boolean') next.hidden = conf.hidden;
        pkgOv[pid] = next;
      }
    }
    if (body.custom && base.custom && typeof body.custom === 'object') {
      customOv = { ...(customOv || {}) };
      if (body.custom.fee !== undefined) {
        const fee = Number(body.custom.fee);
        if (!(fee >= 0 && fee <= 50)) throw httpError(400, 'Комиссия должна быть от 0% до 50%.');
        customOv.fee = fee;
      }
      if (body.custom.min !== undefined) {
        const mn = Math.round(Number(body.custom.min));
        if (!(mn >= 10 && mn <= 500_000)) throw httpError(400, 'Некорректная минимальная сумма.');
        customOv.min = mn;
      }
      if (body.custom.max !== undefined) {
        const mx = Math.round(Number(body.custom.max));
        if (!(mx >= 100 && mx <= 1_000_000)) throw httpError(400, 'Некорректная максимальная сумма.');
        customOv.max = mx;
      }
    }
    db.prepare(`INSERT INTO catalog_overrides (game_id, hidden, packages_json, custom_json, updated_at, updated_by)
      VALUES (?, ?, ?, ?, datetime('now'), ?)
      ON CONFLICT(game_id) DO UPDATE SET hidden = excluded.hidden, packages_json = excluded.packages_json,
        custom_json = excluded.custom_json, updated_at = datetime('now'), updated_by = excluded.updated_by`)
      .run(base.id, hidden, JSON.stringify(pkgOv), customOv ? JSON.stringify(customOv) : null, user.name || user.email);
    if (typeof body.recordWarning === 'boolean') {
      db.prepare('UPDATE catalog_overrides SET record_warning = ? WHERE game_id = ?').run(body.recordWarning ? 1 : 0, base.id);
      logAdmin(user, 'catalog.record_warning', base.id, `${base.name}: предупреждение о записи экрана ${body.recordWarning ? 'включено' : 'выключено'}`);
    }
    logAdmin(user, 'catalog.update', base.id, `${base.name}: ${hidden ? 'скрыта' : 'видна'}${body.packages ? ', обновлены цены/пакеты' : ''}${body.custom ? ', обновлена комиссия/лимиты' : ''}`);
    return { ok: true };
  },

  'GET /api/admin/promos': ({ user }) => {
    requireAdmin(user);
    return { promos: db.prepare('SELECT * FROM promos ORDER BY created_at DESC').all() };
  },

  'POST /api/admin/promos': ({ user, body }) => {
    requireAdmin(user);
    const action = body.action || 'create';
    const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    if (!code) throw httpError(400, 'Укажите код промокода (латиница и цифры).');
    if (action === 'delete') {
      db.prepare('DELETE FROM promos WHERE code = ?').run(code);
      logAdmin(user, 'promo.delete', code, 'удалён');
      return { ok: true };
    }
    if (action === 'toggle') {
      const p = db.prepare('SELECT active FROM promos WHERE code = ?').get(code);
      if (!p) throw httpError(404, 'Промокод не найден.');
      db.prepare('UPDATE promos SET active = ? WHERE code = ?').run(p.active ? 0 : 1, code);
      logAdmin(user, 'promo.toggle', code, p.active ? 'выключен' : 'включён');
      return { ok: true };
    }
    const type = body.type === 'fixed' ? 'fixed' : 'percent';
    const value = Math.round(Number(body.value));
    if (type === 'percent' && !(value >= 1 && value <= 90)) throw httpError(400, 'Процент скидки от 1 до 90.');
    if (type === 'fixed' && !(value >= 1 && value <= 100_000)) throw httpError(400, 'Скидка от 1 до 100 000 ₽.');
    const minAmount = Math.max(0, Math.round(Number(body.minAmount || 0)));
    const maxUses = body.maxUses ? Math.max(1, Math.round(Number(body.maxUses))) : null;
    db.prepare(`INSERT INTO promos (code, type, value, min_amount, max_uses, active, created_by)
      VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(code) DO UPDATE SET type = excluded.type, value = excluded.value, min_amount = excluded.min_amount, max_uses = excluded.max_uses, active = 1`)
      .run(code, type, value, minAmount, maxUses, user.name || user.email);
    logAdmin(user, 'promo.create', code, `${type === 'percent' ? value + '%' : value + ' ₽'}${minAmount ? ', от ' + minAmount + ' ₽' : ''}${maxUses ? ', лимит ' + maxUses : ''}`);
    return { ok: true };
  },

  'GET /api/admin/broadcast/count': ({ user }) => {
    requireAdmin(user);
    const ids = new Set([
      ...db.prepare('SELECT chat_id id FROM tg_users').all().map(r => String(r.id)),
      ...db.prepare(`SELECT subject id FROM identities WHERE provider = 'telegram'`).all().map(r => String(r.id)),
    ]);
    return { count: ids.size, botEnabled: !!TG_TOKEN };
  },

  'POST /api/admin/broadcast': async ({ user, body }) => {
    requireAdmin(user);
    if (!TG_TOKEN) throw httpError(400, 'Telegram-бот не подключён.');
    const text = String(body.text || '').trim();
    if (text.length < 3 || text.length > 3500) throw httpError(400, 'Текст рассылки от 3 до 3500 символов.');
    const ids = [...new Set([
      ...db.prepare('SELECT chat_id id FROM tg_users').all().map(r => String(r.id)),
      ...db.prepare(`SELECT subject id FROM identities WHERE provider = 'telegram'`).all().map(r => String(r.id)),
    ])];
    let sent = 0, failed = 0;
    for (const chatId of ids) {
      try {
        await tgCall('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
        sent++;
      } catch { failed++; }
      await new Promise(r => setTimeout(r, 40));
    }
    logAdmin(user, 'broadcast', `${sent}/${ids.length}`, text.slice(0, 120));
    return { total: ids.length, sent, failed };
  },

  'GET /api/admin/log': ({ user }) => {
    requireAdmin(user);
    return { logs: db.prepare('SELECT * FROM admin_log ORDER BY id DESC LIMIT 100').all() };
  },

  'GET /api/admin/game-requests': ({ user, url }) => {
    requireAdmin(user);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const topRows = db.prepare(`
      SELECT normalized_query normalizedQuery,
             MIN(query) displayQuery,
             COUNT(*) count,
             COUNT(DISTINCT user_id) uniqueUsers,
             MAX(created_at) lastAt
      FROM game_requests
      GROUP BY normalized_query
      ORDER BY count DESC, lastAt DESC
      LIMIT 200
    `).all().filter(r => !q || r.normalizedQuery.includes(q) || r.displayQuery.toLowerCase().includes(q));
    const itemRows = db.prepare(`
      SELECT r.id, r.user_id userId, r.query, r.normalized_query normalizedQuery, r.created_at createdAt,
             u.name userName, u.email userEmail
      FROM game_requests r
      JOIN users u ON u.id = r.user_id
      ORDER BY r.created_at DESC
      LIMIT 300
    `).all()
      .filter(r => !q || [r.query, r.normalizedQuery, r.userName || '', r.userEmail || '', String(r.userId)].join(' ').toLowerCase().includes(q))
      .slice(0, 200);
    return { top: topRows, items: itemRows };
  },

  'POST /api/admin/game-requests/delete': ({ user, body }) => {
    requireAdmin(user);
    if (body.id) {
      const row = db.prepare('SELECT query FROM game_requests WHERE id = ?').get(Number(body.id));
      db.prepare('DELETE FROM game_requests WHERE id = ?').run(Number(body.id));
      if (row) logAdmin(user, 'request.delete', `#${body.id}`, row.query);
      return { ok: true };
    }
    if (body.normalizedQuery) {
      const norm = String(body.normalizedQuery).trim().toLowerCase();
      const r = db.prepare('DELETE FROM game_requests WHERE normalized_query = ?').run(norm);
      logAdmin(user, 'request.clear', norm, `удалено запросов: ${r.changes}`);
      return { ok: true, deleted: r.changes };
    }
    throw httpError(400, 'Укажите запрос для удаления.');
  },

  'POST /api/game-requests': ({ user, body }) => {
    requireUser(user);
    const clean = String(body.query || '')
      .replace(/[\x00-\x1F\x7F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length < 2 || clean.length > 80) {
      throw httpError(400, 'Укажите название игры или сервиса (от 2 до 80 символов).');
    }
    const recent = db.prepare(`SELECT COUNT(*) n FROM game_requests WHERE user_id = ? AND created_at >= datetime('now', '-1 day')`).get(user.id).n;
    if (recent >= 3) {
      throw httpError(429, 'Вы уже отправили 3 запроса за сегодня. Попробуйте завтра');
    }
    const norm = clean.toLowerCase();
    const { lastInsertRowid } = db.prepare('INSERT INTO game_requests (user_id, query, normalized_query) VALUES (?, ?, ?)').run(user.id, clean, norm);
    return { ok: true, id: Number(lastInsertRowid), query: clean, remaining: Math.max(0, 2 - recent) };
  },


  'GET /api/me': ({ user }) => ({ user }),

  // ───── Отзывы ─────
  'GET /api/reviews': ({ url }) => {
    const f = reviewFilter(url);
    const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const st = db.prepare(`SELECT COUNT(*) n, AVG(rating) avg, SUM(rating=5) r5, SUM(rating=4) r4, SUM(rating=3) r3, SUM(rating=2) r2, SUM(rating=1) r1
      FROM reviews r WHERE r.hidden = 0 AND ${f.where}`).get(...f.args);
    const rows = db.prepare(`SELECT r.*, u.name user_name, u.avatar, o.title FROM reviews r
      JOIN users u ON u.id = r.user_id LEFT JOIN orders o ON o.id = r.order_id
      WHERE r.hidden = 0 AND ${f.where} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...f.args, limit, offset);
    return {
      total: st.n, avg: st.n ? Math.round(st.avg * 10) / 10 : null,
      dist: { 5: st.r5 || 0, 4: st.r4 || 0, 3: st.r3 || 0, 2: st.r2 || 0, 1: st.r1 || 0 },
      reviews: rows.map(publicReview),
    };
  },

  'POST /api/orders/:id/review': ({ req, user, params, body }) => {
    requireUser(user);
    if (rateLimited(req)) throw httpError(429, 'Слишком много попыток. Подождите минуту.');
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (o.status !== 'done') throw httpError(400, 'Отзыв можно оставить после выполнения заказа.');
    const rating = Math.round(Number(body.rating));
    if (!(rating >= 1 && rating <= 5)) throw httpError(400, 'Поставьте оценку от 1 до 5 звёзд.');
    const text = String(body.text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1000);
    db.prepare(`INSERT INTO reviews (order_id, user_id, game_id, rating, text) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET rating = excluded.rating, text = excluded.text, updated_at = datetime('now')`)
      .run(o.id, user.id, o.game_id, rating, text);
    return { review: { rating, text } };
  },

  'GET /api/admin/reviews': ({ user, url }) => {
    requireAdmin(user);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const filter = url.searchParams.get('filter') || '';
    const rows = db.prepare(`SELECT r.*, u.name user_name, u.email user_email, u.avatar, o.title FROM reviews r
      JOIN users u ON u.id = r.user_id LEFT JOIN orders o ON o.id = r.order_id ORDER BY r.created_at DESC LIMIT 500`).all()
      .filter(r => {
        if (filter === 'unreplied' && (r.hidden || r.reply_text)) return false;
        if (filter === 'replied' && !r.reply_text) return false;
        if (filter === 'hidden' && !r.hidden) return false;
        return !q || [r.text, r.reply_text || '', r.reply_by || '', r.user_name, r.user_email || '', r.order_id, r.game_id, r.title || ''].join(' ').toLowerCase().includes(q);
      });
    return {
      reviews: rows.map(r => ({
        ...publicReview(r),
        orderId: r.order_id,
        userId: r.user_id,
        userEmail: r.user_email,
        hidden: !!r.hidden,
        replyBy: r.reply_by || null,
      })),
    };
  },

  'POST /api/admin/reviews/:id': ({ user, params, body }) => {
    requireAdmin(user);
    const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(params.id);
    if (!r) throw httpError(404, 'Отзыв не найден.');
    if (body.delete) {
      db.prepare('DELETE FROM reviews WHERE id = ?').run(r.id);
      logAdmin(user, 'review.delete', r.order_id, `${r.rating}★ ${r.text.slice(0, 60)}`);
      return { ok: true };
    }
    if (typeof body.hidden === 'boolean') {
      db.prepare('UPDATE reviews SET hidden = ? WHERE id = ?').run(body.hidden ? 1 : 0, r.id);
      logAdmin(user, 'review.hide', r.order_id, body.hidden ? 'скрыт' : 'показан');
    }
    if ('reply' in body) {
      const clean = body.reply === null ? '' : String(body.reply).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
      if (clean.length > 1000) throw httpError(400, 'Ответ не должен быть длиннее 1000 символов.');
      if (!clean) {
        db.prepare('UPDATE reviews SET reply_text = NULL, reply_at = NULL, reply_by = NULL WHERE id = ?').run(r.id);
        logAdmin(user, 'review.reply.delete', r.order_id, '');
        return { ok: true, reply: null };
      }
      const isNew = !r.reply_text;
      const by = user.name || user.email || `admin#${user.id}`;
      db.prepare(`UPDATE reviews SET reply_text = ?, reply_at = datetime('now'), reply_by = ? WHERE id = ?`).run(clean, by, r.id);
      const saved = db.prepare('SELECT reply_text, reply_at, reply_by, hidden FROM reviews WHERE id = ?').get(r.id);
      logAdmin(user, isNew ? 'review.reply' : 'review.reply.edit', r.order_id, clean.slice(0, 120));
      if (isNew && !saved.hidden) {
        notifyCustomerReviewReply({ ...r, hidden: saved.hidden }, clean).catch(e => console.error('tg review reply notify:', e.message));
      }
      return { ok: true, reply: { text: saved.reply_text, at: saved.reply_at }, replyBy: saved.reply_by };
    }
    return { ok: true };
  },

  // ───── Профиль: аватарка и привязанные способы входа ─────
  'GET /api/me/profile': ({ user }) => {
    requireUser(user);
    const u = db.prepare('SELECT pass_hash, created_at FROM users WHERE id = ?').get(user.id);
    const ids = db.prepare('SELECT provider, created_at FROM identities WHERE user_id = ? ORDER BY created_at').all(user.id);
    return { user, hasPassword: !!u.pass_hash, createdAt: u.created_at, identities: ids.map(i => ({ provider: i.provider, linkedAt: i.created_at })) };
  },

  'POST /api/me/avatar': ({ user, body }) => {
    requireUser(user);
    const old = db.prepare('SELECT avatar FROM users WHERE id = ?').get(user.id)?.avatar;
    let file = null;
    if (body.image) {
      const m = String(body.image).match(/^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) throw httpError(400, 'Нужна картинка в формате JPG, PNG или WebP.');
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length < 64) throw httpError(400, 'Файл повреждён или это не картинка.');
      if (buf.length > 200 * 1024) throw httpError(400, 'Картинка слишком большая.');
      const magic = { webp: b => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP', png: b => b.readUInt32BE(0) === 0x89504e47, jpeg: b => b[0] === 0xff && b[1] === 0xd8 };
      if (!magic[m[1]](buf)) throw httpError(400, 'Файл повреждён или это не картинка.');
      file = `u${user.id}-${crypto.randomBytes(6).toString('hex')}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      fs.writeFileSync(path.join(AVATAR_DIR, file), buf);
    }
    db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(file, user.id);
    if (old && AVATAR_FILE.test(old)) fs.rm(path.join(AVATAR_DIR, old), { force: true }, () => {});
    return { user: publicUser({ ...user, avatar: file, is_admin: user.isAdmin }) };
  },

  'POST /api/me/name': ({ user, body }) => {
    requireUser(user);
    const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (name.length < 2) throw httpError(400, 'Имя — от 2 символов.');
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, user.id);
    return { user: { ...user, name } };
  },

  'POST /api/me/identities/telegram': ({ req, user, body }) => {
    requireUser(user);
    if (rateLimited(req)) throw httpError(429, 'Слишком много попыток. Подождите минуту.');
    const d = verifyTelegram(body);
    if (!d) throw httpError(401, 'Telegram не подтвердил вход. Попробуйте ещё раз.');
    linkIdentity(user, 'telegram', { subject: d.id, email: null });
    return { ok: true };
  },

  'POST /api/me/identities/:provider/unlink': ({ user, params }) => {
    requireUser(user);
    const pr = params.provider;
    if (!PROVIDER_RU[pr]) throw httpError(404, 'Неизвестный способ входа.');
    const u = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(user.id);
    const ids = db.prepare('SELECT provider FROM identities WHERE user_id = ?').all(user.id);
    if (!ids.some(i => i.provider === pr)) throw httpError(400, `${PROVIDER_RU[pr]} не привязан.`);
    if (ids.length <= 1 && !u.pass_hash) throw httpError(400, 'Это единственный способ входа — сначала привяжите другой, иначе вы потеряете доступ к профилю.');
    db.prepare('DELETE FROM identities WHERE user_id = ? AND provider = ?').run(user.id, pr);
    return { ok: true };
  },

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
    if (u.is_banned) throw httpError(403, `Аккаунт заблокирован${u.ban_reason ? ': ' + u.ban_reason : '.'}`);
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
    const revs = new Map(db.prepare('SELECT order_id, rating, text, hidden, reply_text, reply_at FROM reviews WHERE user_id = ?').all(user.id).map(r => [r.order_id, r]));
    return { orders: db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(user.id).map(o => {
      const r = revs.get(o.id);
      return {
        ...publicOrder(o),
        review: r ? {
          rating: r.rating,
          text: r.text,
          hidden: !!r.hidden,
          reply: r.reply_text ? { text: r.reply_text, at: r.reply_at || null } : null,
        } : null,
      };
    }) };
  },

  // Клиент открывает выданный код. Момент первого открытия фиксируется (время, IP, браузер) —
  // это доказательство в спорах «код уже был активирован».
  'POST /api/orders/:id/reveal': ({ user, params, body, req }) => {
    requireUser(user);
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (!o.code) throw httpError(400, 'Код по этому заказу ещё не выдан.');
    if (['canceled', 'refunded'].includes(o.status)) throw httpError(400, 'Заказ отменён, код недоступен.');
    if (!o.code_revealed_at) {
      if (recordWarningFor(o.game_id) && body.confirm !== true) throw httpError(400, 'Подтвердите, что включили запись экрана.');
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
      const ua = String(req.headers['user-agent'] || '').slice(0, 300);
      db.prepare(`UPDATE orders SET code_revealed_at = datetime('now'), code_reveal_ip = ?, code_reveal_ua = ?, updated_at = datetime('now') WHERE id = ? AND code_revealed_at IS NULL`).run(ip, ua, o.id);
    }
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
  },

  'POST /api/orders': ({ user, body }) => {
    requireUser(user);
    const eff = getEffectiveCatalog({ includeHidden: false });
    const game = eff.games.find(g => g.id === body.gameId);
    if (!game || game.partner) throw httpError(400, 'Такой игры нет в каталоге или она временно скрыта.');
    const account = String(body.account || '').trim().slice(0, 120);
    if (account.length < 2) throw httpError(400, `Заполните поле «${game.field.label}».`);
    let title, amount, packageId = null;
    if (game.custom) {
      const sum = Math.round(Number(body.amount));
      if (!(sum >= game.custom.min && sum <= game.custom.max)) throw httpError(400, `Сумма от ${game.custom.min} до ${game.custom.max} ₽.`);
      title = `${game.name}: пополнение на ${sum.toLocaleString('ru-RU')} ₽`;
      amount = Math.round(sum * (1 + (Number(game.custom.fee) || 0) / 100));
    } else {
      const pkg = game.packages.find(p => p.id === body.packageId);
      if (!pkg) throw httpError(400, 'Выберите пакет.');
      title = `${game.name}: ${pkg.title}`;
      amount = pkg.price;
      packageId = pkg.id;
    }
    let promoCode = null, discount = 0;
    if (body.promoCode) {
      const pr = evaluatePromo(body.promoCode, amount);
      if (pr) {
        promoCode = pr.code;
        discount = pr.discount;
        amount = pr.finalAmount;
        db.prepare('UPDATE promos SET uses = uses + 1 WHERE code = ?').run(promoCode);
      }
    }
    const id = 'VG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    db.prepare('INSERT INTO orders (id, user_id, game_id, package_id, title, account, amount, promo_code, discount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, user.id, game.id, packageId, title, account, amount, promoCode, discount);
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(id)) };
  },

  'POST /api/orders/:id/pay': async ({ user, params }) => {
    requireUser(user);
    let o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (o.status !== 'pending') throw httpError(400, 'Заказ уже оплачен.');
    if (PAYMENT_MODE === 'test') {
      onOrderPaid(o.id, 'test-' + o.id);
      return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
    }
    if (PAYMENT_MODE === 'cispay') {
      // Если ранее уже создавали платёж, проверим, не оплачен ли он уже.
      if (o.payment_id) {
        try {
          o = await syncOrderWithGateway(o);
          if (o.status !== 'pending') return { order: publicOrder(o) };
        } catch {}
      }
      // Уникальный order_id на каждую попытку оплаты (cisPay отклоняет дубликат order_id ошибкой 400).
      const attemptId = `${o.id}-${Date.now().toString(36)}`;
      const payload = {
        amount: Math.round(o.amount * 100),
        currency: 'RUB',
        order_id: attemptId,
        customer_id: String(user.id).slice(0, 40),
        redirect_success_url: `${PUBLIC_URL}/#/account?paid=${encodeURIComponent(o.id)}`,
        redirect_fail_url: `${PUBLIC_URL}/#/account?pay_failed=${encodeURIComponent(o.id)}`,
        description: `Заказ ${o.id}: ${o.title}`.slice(0, 128),
        payload: o.id,
        ...(CISPAY_METHOD ? { payment_method: CISPAY_METHOD } : {}),
      };
      const payment = await cispay('POST', '/payments', payload);
      setStatus(o.id, 'pending', payment.id);
      return { confirmationUrl: payment.payment_url };
    }
    const payment = await yookassa('POST', '/payments', {
      amount: { value: o.amount.toFixed(2), currency: 'RUB' },
      capture: true,
      confirmation: { type: 'redirect', return_url: `${PUBLIC_URL}/#/account?paid=${encodeURIComponent(o.id)}` },
      description: `Заказ ${o.id}: ${o.title}`.slice(0, 128),
      metadata: { orderId: o.id },
    });
    setStatus(o.id, 'pending', payment.id);
    return { confirmationUrl: payment.confirmation.confirmation_url };
  },

  'POST /api/orders/:id/sync': async ({ user, params }) => {
    requireUser(user);
    let o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    try { o = await syncOrderWithGateway(o); } catch (e) { console.error('sync:', e.message); }
    return { order: publicOrder(o) };
  },

  // cisPay присылает уведомления сюда. Проверяем HMAC-SHA256(X-Api-Key, rawBody) из заголовка X-Signature.
  'POST /api/payments/cispay': async ({ req, body, rawBody }) => {
    if (PAYMENT_MODE !== 'cispay') return { ok: true };
    if (!verifyCispaySignature(rawBody, req.headers['x-signature'])) {
      console.error('cisPay webhook: неверная подпись (ключ в .env не совпадает с ключом магазина или запрос поддельный)');
      throw httpError(401, 'Invalid signature');
    }
    console.log(`cisPay webhook: ${body?.event || body?.status} ${body?.order_id || ''} ${body?.amount != null ? Number(body.amount) / 100 + ' ₽' : ''}${body?.is_sandbox ? ' [песочница]' : ''}`);
    // События подписок имеют поле event — пропускаем их.
    if (body?.event) return { ok: true };
    if (body?.is_sandbox && !CISPAY_ALLOW_SANDBOX) return { ok: true };
    const orderId = body?.payload || String(body?.order_id || '').replace(/-[a-z0-9]+$/i, '');
    const o = (body?.id && db.prepare('SELECT * FROM orders WHERE payment_id = ?').get(body.id))
      || (orderId && db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
    if (!o) {
      if (body.status === 'PAID') alertAdmin(`cisPay: оплата ${body.id} (order_id ${body.order_id}, ${Number(body.amount) / 100} ₽) не нашла заказ на сайте. Проверьте вручную.`);
      return { ok: true };
    }
    const amountOk = Number(body.amount) === Math.round(o.amount * 100);
    if (body.status === 'PAID') {
      if (o.status === 'pending' && amountOk) onOrderPaid(o.id, body.id);
      // Повтор того же уведомления по уже оплаченному заказу — штатно, пропускаем.
      else if (!(body.id === o.payment_id && ['paid', 'processing', 'done'].includes(o.status))) {
        // Деньги пришли, но заказ не засчитан: вторая оплата (старая вкладка), заказ уже отменён или не та сумма.
        alertAdmin(`cisPay: по заказу ${o.id} (статус «${o.status}») пришла оплата ${body.id} на ${Number(body.amount) / 100} ₽` +
          (amountOk ? '' : `, а сумма заказа ${o.amount} ₽`) + '. Заказ не изменён — проверьте и при необходимости сделайте возврат в кабинете cisPay.');
      }
    } else if (body.status === 'REFUNDED' && body.id === o.payment_id && o.status !== 'refunded') {
      // Только возврат того платежа, которым заказ оплачен. Возврат лишней второй оплаты статус заказа не трогает.
      setStatus(o.id, 'refunded', body.id);
      notifyCustomerOrderStatus(o, 'refunded').catch(() => {});
    }
    return { ok: true };
  },

  // ЮKassa присылает уведомления сюда. Статус платежа перепроверяется запросом к API,
  // поэтому подделать оплату, отправив запрос самостоятельно, нельзя.
  'POST /api/payments/yookassa': async ({ body }) => {
    const paymentId = body?.object?.id;
    if (PAYMENT_MODE !== 'yookassa' || !paymentId) return { ok: true };
    const p = await yookassa('GET', `/payments/${encodeURIComponent(paymentId)}`);
    const o = db.prepare('SELECT * FROM orders WHERE payment_id = ?').get(p.id);
    if (!o || o.status !== 'pending') return { ok: true };
    if (p.status === 'succeeded' && p.amount.value === o.amount.toFixed(2)) onOrderPaid(o.id, p.id);
    else if (p.status === 'canceled') setStatus(o.id, 'canceled');
    return { ok: true };
  },

  // Вебхук Telegram-бота поддержки и уведомлений (@vaigame_bot).
  'POST /api/telegram/webhook': async ({ req, body }) => {
    if (!TG_TOKEN) return { ok: true };
    const got = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!got || got.length !== TG_WEBHOOK_SECRET.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(TG_WEBHOOK_SECRET))) {
      throw httpError(403, 'Invalid secret token');
    }
    await handleTelegramUpdate(body).catch(e => console.error('tg webhook:', e));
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

async function readRawBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 256 * 1024) throw httpError(413, 'Слишком большой запрос.'); chunks.push(c); }
  return Buffer.concat(chunks);
}
function parseJsonBuf(buf) {
  if (!buf || !buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw httpError(400, 'Некорректный JSON.'); }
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
      'Cache-Control': (ext === '.html' || ext === '.json') ? 'no-cache' : 'public, max-age=3600',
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
    if (url.pathname.startsWith('/avatars/')) {
      const name = url.pathname.slice(9);
      if (!AVATAR_FILE.test(name)) return send(res, 404, 'Не найдено');
      return fs.readFile(path.join(AVATAR_DIR, name), (err, buf) => {
        if (err) return send(res, 404, 'Не найдено');
        res.writeHead(200, { 'Content-Type': { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' }[name.split('.').pop()], 'Cache-Control': 'public, max-age=31536000, immutable' });
        res.end(buf);
      });
    }
    return serveStatic(url.pathname, res);
  }
  try {
    const route = matchRoute(req.method, url.pathname);
    if (!route) throw httpError(404, 'Нет такого метода API.');
    // Защита от CSRF: браузер не отправит этот заголовок с чужого сайта без CORS, а CORS мы не разрешаем.
    // Вебхуки платёжек и Telegram проверяются криптографическими подписями/токенами.
    const WEBHOOKS = new Set(['/api/payments/yookassa', '/api/payments/cispay', '/api/telegram/webhook']);
    if (req.method === 'POST' && !WEBHOOKS.has(url.pathname) && req.headers['x-vaigame'] !== '1') throw httpError(403, 'Запрос отклонён.');
    const rawBody = req.method === 'POST' ? await readRawBody(req) : Buffer.alloc(0);
    const body = req.method === 'POST' ? parseJsonBuf(rawBody) : {};
    const data = await route.handler({ req, res, body, rawBody, url, params: route.params, user: currentUser(req) });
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

// Зарегистрировать вебхук Telegram-бота поддержки: node server.js set-tg-webhook
if (process.argv[2] === 'set-tg-webhook') {
  if (!TG_TOKEN) { console.error('Не задан TELEGRAM_BOT_TOKEN'); process.exit(1); }
  const hookUrl = `${PUBLIC_URL}/api/telegram/webhook`;
  tgCall('setWebhook', { url: hookUrl, secret_token: TG_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'] })
    .then(() => { console.log(`Telegram webhook установлен: ${hookUrl}`); process.exit(0); })
    .catch(e => { console.error(e.message); process.exit(1); });
} else {
  server.listen(PORT, process.env.HOST || undefined, () => console.log(`Vaigame: ${PUBLIC_URL} (порт ${PORT}, оплата: ${PAYMENT_MODE}, выдача: ${FULFILLMENT_MODE})`));
  // Страховка от потерянных вебхуков: покупатель оплатил и закрыл вкладку, а уведомление не дошло.
  // Раз в 2 минуты сверяем с платёжкой неоплаченные заказы, по которым за последние 3 часа выставлялся счёт.
  refreshPayMethods();
  setInterval(refreshPayMethods, 3600e3).unref();
  if (PAYMENT_MODE !== 'test') {
    let busy = false;
    setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const rows = db.prepare(`SELECT * FROM orders WHERE status = 'pending' AND payment_id IS NOT NULL AND updated_at >= datetime('now', '-3 hours')`).all();
        for (const o of rows) await syncOrderWithGateway(o).catch(e => console.error('reconcile', o.id, e.message));
      } finally { busy = false; }
    }, 120e3).unref();
  }
}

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
  if (version < 2) {
    // v2: таблицы для Telegram-бота поддержки (связь ответов оператора с клиентом и активный заказ).
    db.exec(`
      CREATE TABLE IF NOT EXISTS tg_users (
        chat_id TEXT PRIMARY KEY,
        active_order_id TEXT,
        awaiting_support INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS tg_messages (
        admin_msg_id INTEGER PRIMARY KEY,
        chat_id TEXT NOT NULL,
        order_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      PRAGMA user_version = 2;
    `);
  }
  if (version < 3) {
    // v3: бан/заметки пользователей, оверрайды каталога (скрытие/цены), промокоды и журнал админки.
    const uCols = new Set(db.prepare('PRAGMA table_info(users)').all().map(c => c.name));
    if (!uCols.has('is_banned')) db.exec('ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0');
    if (!uCols.has('ban_reason')) db.exec('ALTER TABLE users ADD COLUMN ban_reason TEXT');
    if (!uCols.has('admin_note')) db.exec('ALTER TABLE users ADD COLUMN admin_note TEXT');
    if (!uCols.has('last_seen_at')) db.exec('ALTER TABLE users ADD COLUMN last_seen_at TEXT');
    const oCols = new Set(db.prepare('PRAGMA table_info(orders)').all().map(c => c.name));
    if (!oCols.has('promo_code')) db.exec('ALTER TABLE orders ADD COLUMN promo_code TEXT');
    if (!oCols.has('discount')) db.exec('ALTER TABLE orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0');
    db.exec(`
      CREATE TABLE IF NOT EXISTS catalog_overrides (
        game_id TEXT PRIMARY KEY,
        hidden INTEGER NOT NULL DEFAULT 0,
        packages_json TEXT,
        custom_json TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_by TEXT
      );
      CREATE TABLE IF NOT EXISTS promos (
        code TEXT PRIMARY KEY,
        type TEXT NOT NULL DEFAULT 'percent',
        value INTEGER NOT NULL,
        min_amount INTEGER NOT NULL DEFAULT 0,
        max_uses INTEGER,
        uses INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_by TEXT
      );
      CREATE TABLE IF NOT EXISTS admin_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        admin_name TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT,
        details TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      PRAGMA user_version = 3;
    `);
  }
  if (version < 4) {
    // v4: запросы на добавление игр в каталог с антиспам-индексами.
    db.exec(`
      CREATE TABLE IF NOT EXISTS game_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        query TEXT NOT NULL,
        normalized_query TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS game_requests_user_time ON game_requests(user_id, created_at);
      CREATE INDEX IF NOT EXISTS game_requests_norm ON game_requests(normalized_query);
      PRAGMA user_version = 4;
    `);
  }
  if (version < 5) {
    // v5: коды в заказах (скрыты до открытия клиентом) и флаг «запись экрана» у товара.
    db.exec(`
      ALTER TABLE orders ADD COLUMN code TEXT;
      ALTER TABLE orders ADD COLUMN code_set_at TEXT;
      ALTER TABLE orders ADD COLUMN code_revealed_at TEXT;
      ALTER TABLE orders ADD COLUMN code_reveal_ip TEXT;
      ALTER TABLE orders ADD COLUMN code_reveal_ua TEXT;
      ALTER TABLE catalog_overrides ADD COLUMN record_warning INTEGER;
      PRAGMA user_version = 5;
    `);
  }
  if (version < 6) {
    // v6: аватарка пользователя (имя файла в data/avatars).
    db.exec(`
      ALTER TABLE users ADD COLUMN avatar TEXT;
      PRAGMA user_version = 6;
    `);
  }
  if (version < 7) {
    // v7: отзывы — один на выполненный заказ, с модерацией (hidden).
    db.exec(`
      CREATE TABLE IF NOT EXISTS reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        game_id TEXT NOT NULL,
        rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
        text TEXT NOT NULL DEFAULT '',
        hidden INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS reviews_game ON reviews(game_id, created_at);
      CREATE INDEX IF NOT EXISTS reviews_time ON reviews(created_at);
      PRAGMA user_version = 7;
    `);
  }
  if (version < 8) {
    // v8: ответы модератора Vaigame на отзывы покупателей.
    const cols = new Set(db.prepare('PRAGMA table_info(reviews)').all().map(c => c.name));
    if (!cols.has('reply_text')) db.exec('ALTER TABLE reviews ADD COLUMN reply_text TEXT');
    if (!cols.has('reply_at')) db.exec('ALTER TABLE reviews ADD COLUMN reply_at TEXT');
    if (!cols.has('reply_by')) db.exec('ALTER TABLE reviews ADD COLUMN reply_by TEXT');
    db.exec('PRAGMA user_version = 8;');
  }
}

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
