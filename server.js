// Vaigame — сервер магазина. Без зависимостей: Node.js 22.13+ (node:http, node:sqlite, node:crypto).
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { adminDevices } from './admin-device.mjs';
import { webSupportRoutes } from './support-web.mjs';
import { createSupport, ALBUM_DELAY } from './support.mjs';
import { serveSupportFile, SUPPORT_CHUNK } from './support-media.mjs';
import { winterPage, holidayPage } from './winter-page.mjs';
import { createCartPayments, priceCart, digestCart, CART_LIMIT } from './cart.mjs';
import { createWinter } from './winter.mjs';
import { createTelegramLogin } from './telegram-login.mjs';
import { createSupplierHistory, planPurchase, supplierReason } from './supplier-history.mjs';
import { createCodeStock } from './supplier-code-stock.mjs';
import { asPaid, buyerFee as payFeeRub, cheapestCost, covers, createPriceBook, foxPayment, minimumPrice, proceeds, topupPrice, topupSellers, topupSteps } from './price-protection.mjs';
import { createExchangeRate } from './exchange-rate.mjs';
import { createAdjustments, matchesCisInvoice } from './order-adjustments.mjs';
import { createBrawlInventory } from './gordstore.mjs';
import { activeOrigin, isLabOrigin } from './lab/origins.mjs';
import { fileURLToPath } from 'node:url';
import { createStockWatch, confirmedLot } from './stock-watch.mjs';
import { createCrm } from './crm.mjs';
import { createFacts } from './crm-facts.mjs';
import { createVisits, createSpend } from './crm-visits.mjs';
import { createMailer } from './mail.mjs';
import { createPasswordReset } from './password-reset.mjs';
import { createStorefront, withBoot } from './storefront.mjs';
import { renderWaiting, storefrontLinks, seoGames, gameBySlug, aliasOf, slugOf, renderLanding, renderHome, sitemapXml, fingerprint, homeFingerprint, llmsTxt, GIFTS, giftGames, renderGifts, giftsFingerprint } from './seo.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
// Тестовый процесс запускает только lab/gateway.mjs с пустым окружением.
const LAB_SOCKET = process.env.BUYER_LAB_SOCKET;
if (LAB_SOCKET) {
  if (!process.send || !path.isAbsolute(LAB_SOCKET) || process.env.PAYMENT_MODE!=='test' ||
      process.env.FULFILLMENT_MODE!=='auto_demo' || !isLabOrigin(process.env.PUBLIC_URL) ||
      !/\/owner-[1-9]\d*\/shop\.db$/.test(process.env.DB_PATH || '') ||
      Object.keys(process.env).some(k=>/TOKEN|SECRET|API_KEY|METRIKA|WEBHOOK/.test(k))) throw Error('Invalid lab configuration');
  globalThis.fetch=async()=>{ throw Error('Внешние запросы в тестовом магазине отключены.'); };
} else loadEnv(path.join(ROOT, '.env'));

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
// Яндекс Метрика: номер счётчика (код на страницах магазина) и токен API Метрики, которым сервер отправляет оплаты
// (офлайн-конверсии — на них учится стратегия Директа «оплата за конверсии»). Без номера Метрики на сайте нет,
// без токена оплаты не отправляются; откуда пришёл покупатель, сайт запоминает в любом случае.
const METRIKA_ID = /^\d{5,12}$/.test(process.env.METRIKA_ID || '') ? process.env.METRIKA_ID : '';
const METRIKA_TOKEN = process.env.METRIKA_TOKEN || '';
const METRIKA_API = (process.env.METRIKA_API_URL || 'https://api-metrika.yandex.net').replace(/\/$/, '');

if (PAYMENT_MODE === 'yookassa' && (!YK_SHOP || !YK_SECRET)) {
  console.error('PAYMENT_MODE=yookassa, но не заданы YOOKASSA_SHOP_ID / YOOKASSA_SECRET_KEY');
  process.exit(1);
}
if (PAYMENT_MODE === 'cispay' && (!CISPAY_SHOP_ID || !CISPAY_API_KEY)) {
  console.error('PAYMENT_MODE=cispay, но не заданы CISPAY_SHOP_ID / CISPAY_API_KEY');
  process.exit(1);
}

const snapshot = LAB_SOCKET && JSON.parse(fs.readFileSync(process.env.BUYER_LAB_CATALOG,'utf8'));
const catalog = snapshot?.catalog || JSON.parse(fs.readFileSync(path.join(PUBLIC, 'catalog.json'), 'utf8'));
const gamesById = new Map(catalog.games.map(g => [g.id, g]));

// ───────── База данных ─────────
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'data', 'vaigame.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
const AVATAR_DIR = path.join(path.dirname(DB_PATH), 'avatars');
fs.mkdirSync(AVATAR_DIR, { recursive: true });
const AVATAR_FILE = /^u\d+-[a-f0-9]{12}\.(webp|png|jpg)$/;
// Иконки ручных игр, добавленных в админке (рядом с базой, как аватарки).
const GAME_ICON_DIR = path.join(path.dirname(DB_PATH), 'game-icons');
fs.mkdirSync(GAME_ICON_DIR, { recursive: true });
const GAME_ICON_FILE = /^[a-z0-9-]{1,48}-[a-f0-9]{8}\.(webp|png|jpg)$/;
const IMG_TYPES = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' };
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

// Сеанс — случайный токен в cookie (HttpOnly, Secure, SameSite=Lax), в базе только его хеш.
// По каждому сеансу хранится, когда, откуда и с какого браузера вошли: покупатель видит свои устройства и может завершить любое.
// На https имя cookie с префиксом __Host-: её нельзя подложить с поддомена или по http.
const SID = COOKIE_SECURE ? '__Host-sid' : 'sid';
const clientIp = req => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
const uaOf = req => String(req.headers['user-agent'] || '').slice(0, 300);
// Сеть клиента: IPv4 — первые три числа (/24), IPv6 — первые четыре группы (/64).
const netOf = ip => {
  ip = String(ip).replace(/^::ffff:/, '');
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip.split('.').slice(0, 3).join('.');
};
// Повторное открытие без кода разрешено только по отдельной cookie доверия на том же IP.
const devices = adminDevices({db,secure:COOKIE_SECURE,setCookie});
const ADM_TTL = 12 * 3600e3, ADM_IDLE = 2 * 3600e3;
// Подключить приложение-аутентификатор можно только в свежем сеансе (вход не раньше часа назад) — с той же сети и браузера.
const FRESH_MS = 3600e3;

function createSession(req, res, userId, via) {
  const token = crypto.randomBytes(32).toString('base64url'), id = crypto.randomBytes(8).toString('hex');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, id, created_at, seen_at, ip, ua, via) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(sha(token), userId, now + SESSION_DAYS * 864e5, id, now, now, clientIp(req), uaOf(req), via || null);
  seenMark(userId, devOf(req, res), clientIp(req));
  setCookie(res, SID, token, SESSION_DAYS * 86400);
  if (SID !== 'sid' && parseCookies(req).sid) setCookie(res, 'sid', '', 0);
  const u = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(userId);
  secLog(userId, u?.is_admin ? 'admin.login' : 'login', req, via);
  return id;
}
function currentUser(req, res) {
  const c = parseCookies(req);
  const token = c[SID] || c.sid;
  if (!token) return null;
  const now = Date.now();
  const s = db.prepare(`SELECT s.token_hash, s.id sess_id, s.expires_at, s.created_at s_created, s.seen_at s_seen, s.ip s_ip, s.ua s_ua,
      s.adm_until, s.adm_seen, s.adm_net, s.adm_ua, u.totp_on_at,
      u.id, u.email, u.name, u.is_admin, u.is_banned, u.avatar, u.balance
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), now);
  if (!s || s.is_banned) return null;
  // Старая cookie «sid» (до __Host-) — переносим под новое имя.
  if (res && SID !== 'sid' && !c[SID]) {
    setCookie(res, SID, token, Math.max(60, Math.floor((s.expires_at - now) / 1000)));
    setCookie(res, 'sid', '', 0);
  }
  const ip = clientIp(req), ua = uaOf(req);
  const {allowed,remembered} = devices.check(s,c,ip,ua);
  const adm = allowed && s.adm_until > now && now - (s.adm_seen || 0) < ADM_IDLE;
  // Отметки «был в сети» — не чаще раза в минуту, чтобы не писать в базу на каждый запрос.
  // Фоновая проверка ответов в чате не должна удерживать админку открытой.
  const supportPoll=req.method==='GET' && /^\/api\/support(?:\?|$)/.test(req.url);
  if (!supportPoll && (!(now - (s.s_seen || 0) < 60e3) || (adm && !(now - s.adm_seen < 60e3)))) {
    db.prepare('UPDATE sessions SET seen_at = ?, seen_ip = ?, adm_seen = CASE WHEN ? THEN ? ELSE adm_seen END WHERE token_hash = ?')
      .run(now, ip, adm ? 1 : 0, now, s.token_hash);
    db.prepare(`UPDATE users SET last_seen_at = datetime('now') WHERE id = ?`).run(s.id);
    seenMark(s.id, res ? devOf(req, res) : null, ip);
  }
  // Служебные данные сеанса — неперечисляемое свойство: в ответы API (JSON) не попадает.
  return Object.defineProperty(publicUser(s), 'sess', {
    value: { hash: s.token_hash, id: s.sess_id, createdAt: s.s_created || 0, loginIp: s.s_ip, loginUa: s.s_ua, ip, ua, adm, remembered },
  });
}
const publicUser = u => ({
  id: u.id, email: u.email || null, name: u.name, avatar: u.avatar ? `avatars/${u.avatar}` : null,
  isAdmin: !!u.is_admin,
  balance: Number(u.balance) || 0,
});
// Журнал безопасности: входы, коды админки, завершённые сеансы. События админов видны и во вкладке «Журнал» админки.
function secLog(userId, event, req, details) {
  try {
    db.prepare('INSERT INTO security_log (user_id, event, ip, ua, details) VALUES (?, ?, ?, ?, ?)')
      .run(userId ?? null, event, req ? clientIp(req) : null, req ? uaOf(req) : null, details != null ? String(details).slice(0, 300) : null);
    if (event.startsWith('admin.') || event.startsWith('2fa.')) {
      const u = userId && db.prepare('SELECT name, email FROM users WHERE id = ?').get(userId);
      db.prepare('INSERT INTO admin_log (admin_name, action, target, details) VALUES (?, ?, ?, ?)')
        .run(u?.name || 'admin', 'security.' + event, req ? `${clientIp(req)} · ${deviceOf(uaOf(req))}` : null, details != null ? String(details).slice(0, 300) : null);
    }
  } catch (e) { console.error('secLog:', e.message); }
}
// Свежий сеанс: вход не раньше часа назад, с той же сети и того же браузера.
// Метка браузера: случайная cookie на 2 года. Вместе с IP запоминается в user_seen (сеансы удаляются при выходе,
// а это — нет): так видно, что «друг» зарегистрировался в том же браузере или с того же IP, где бывал пригласивший.
const DEV_COOKIE = 'vg_dev';
function devOf(req, res) {
  if (req._dev) return req._dev;
  let d = parseCookies(req)[DEV_COOKIE];
  if (!/^[\w-]{16,40}$/.test(d || '')) {
    d = crypto.randomBytes(16).toString('base64url');
    if (res) setCookie(res, DEV_COOKIE, d, 2 * 365 * 86400);
  }
  return (req._dev = d);
}
function seenMark(userId, dev, ip) {
  try {
    const up = db.prepare(`INSERT INTO user_seen (user_id, kind, val) VALUES (?, ?, ?) ON CONFLICT(user_id, kind, val) DO UPDATE SET at = datetime('now')`);
    if (dev) up.run(userId, 'dev', dev);
    if (ip) up.run(userId, 'ip', ip);
  } catch (e) { console.error('user seen:', e.message); }
}
const isFresh = user => Date.now() - (user.sess.createdAt || 0) < FRESH_MS
  && netOf(user.sess.loginIp || '') === netOf(user.sess.ip) && user.sess.loginUa === user.sess.ua;
function elevate(user, req) {
  const now = Date.now();
  db.prepare('UPDATE sessions SET adm_until = ?, adm_seen = ?, adm_net = ?, adm_ua = ? WHERE token_hash = ?')
    .run(now + ADM_TTL, now, clientIp(req), sha(uaOf(req)), user.sess.hash);
}
// Код из приложения: TOTP (RFC 6238) — SHA-1, 6 цифр, шаг 30 секунд, как в Google Authenticator и Яндекс Ключе.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) {
    val = ((val << 8) | b) & 0xffff; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return bits > 0 ? out + B32[(val << (5 - bits)) & 31] : out;
}
function b32decode(str) {
  let bits = 0, val = 0; const out = [];
  for (const ch of String(str).toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    val = ((val << 5) | B32.indexOf(ch)) & 0xffff; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpAt(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// Допускаем расхождение часов телефона ±30 секунд. Код, который уже вводили, повторно не принимается (lastStep).
function checkTotp(secret, code, lastStep) {
  code = String(code || '').replace(/\D/g, '');
  if (!secret || code.length !== 6) return 0;
  const now = Math.floor(Date.now() / 30e3);
  for (const step of [now, now - 1, now + 1]) {
    if (step > (lastStep || 0) && crypto.timingSafeEqual(Buffer.from(totpAt(secret, step)), Buffer.from(code))) return step;
  }
  return 0;
}
// Резервные коды на случай, если телефона нет под рукой: 8 штук, каждый — один раз. В базе только хеши.
const newBackupCodes = () => Array.from({ length: 8 }, () => b32encode(crypto.randomBytes(5)).replace(/(.{4})(.{4})/, '$1-$2'));
const backupHash = code => sha('vaigame-backup:' + String(code || '').toUpperCase().replace(/[^A-Z2-7]/g, ''));
// Тревоги безопасности: в чат поддержки и лично админам, у которых привязан Telegram.
function notifyAdmins(text) {
  console.error('[SECURITY]', text);
  if (!TG_TOKEN) return;
  const chats = new Set(db.prepare(`SELECT i.subject FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider = 'telegram' AND u.is_admin = 1`).all().map(r => r.subject));
  if (TG_SUPPORT_CHAT) chats.add(TG_SUPPORT_CHAT);
  for (const chat_id of chats) tgCall('sendMessage', { chat_id, text: `🔐 ${text}` }).catch(e => console.error('tg security alert:', e.message));
}
// «Chrome · Windows» из User-Agent — для списка устройств.
function deviceOf(ua) {
  ua = String(ua || '');
  const b = /YaBrowser/.test(ua) ? 'Яндекс Браузер' : /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Telegram/i.test(ua) ? 'Telegram' : 'Браузер';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${b} · ${os}` : b;
}
function logAdmin(admin, action, target, details) {
  try {
    db.prepare('INSERT INTO admin_log (admin_name, action, target, details) VALUES (?, ?, ?, ?)')
      .run(admin?.name || admin?.email || 'admin', action, target ? String(target) : null, details ? String(details) : null);
  } catch {}
}

// ───────── Ручные игры и товары (добавлены в админке, выдаются вручную) ─────────
// Игра из базы выглядит так же, как из catalog.json; её товары и ручные товары обычных игр лежат в custom_packages.
const manualGame = r => ({
  id: r.id, name: r.name, cur: r.cur, cat: r.cat, icon: null,
  iconUrl: r.icon ? `game-icons/${r.icon}` : 'assets/icon.svg', manual: true,
  ...(r.popular ? { popular: true } : {}), ...(r.fresh ? { fresh: true } : {}),
  field: { label: r.field_label, placeholder: r.field_placeholder || '' }, packages: [],
  ...(r.description ? { desc: r.description } : {}),
});
const manualGames = () => db.prepare('SELECT * FROM custom_games WHERE deleted_at IS NULL ORDER BY created_at').all().map(manualGame);
const allBaseGames = () => [...catalog.games, ...manualGames()];
function getBaseGame(id) {
  if (gamesById.has(id)) return gamesById.get(id);
  const r = db.prepare('SELECT * FROM custom_games WHERE id = ? AND deleted_at IS NULL').get(String(id));
  return r ? manualGame(r) : null;
}
const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const slugify = s => String(s).toLowerCase().replace(/[а-яё]/g, ch => TRANSLIT[ch] ?? '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'game';
// Адрес страницы (#/game/<id>) из названия; занятые id (в том числе удалённых игр — на них ссылаются старые заказы) пропускаем.
function newGameId(name) {
  const base = slugify(name);
  let id = base;
  for (let n = 2; gamesById.has(id) || db.prepare('SELECT 1 FROM custom_games WHERE id = ?').get(id); n++) id = `${base}-${n}`;
  return id;
}
// Картинка из data:URL (сжата в браузере): проверяем формат по сигнатуре и размер.
function decodeImage(dataUrl, maxBytes) {
  const m = String(dataUrl).match(/^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw httpError(400, 'Нужна картинка в формате JPG, PNG или WebP.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 64) throw httpError(400, 'Файл повреждён или это не картинка.');
  if (buf.length > maxBytes) throw httpError(400, 'Картинка слишком большая.');
  const magic = { webp: b => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP', png: b => b.readUInt32BE(0) === 0x89504e47, jpeg: b => b[0] === 0xff && b[1] === 0xd8 };
  if (!magic[m[1]](buf)) throw httpError(400, 'Файл повреждён или это не картинка.');
  return { buf, ext: m[1] === 'jpeg' ? 'jpg' : m[1] };
}
function saveGameIcon(id, dataUrl) {
  const img = decodeImage(dataUrl, 200 * 1024);
  const file = `${id}-${crypto.randomBytes(4).toString('hex')}.${img.ext}`;
  fs.writeFileSync(path.join(GAME_ICON_DIR, file), img.buf);
  return file;
}
const removeGameIcon = file => { if (file && GAME_ICON_FILE.test(file)) fs.rm(path.join(GAME_ICON_DIR, file), { force: true }, () => {}); };
const cleanText = (v, min, max, label) => {
  const t = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (t.length < min || t.length > max) throw httpError(400, `${label}: от ${min} до ${max} символов.`);
  return t;
};
// Описание для покупателя: до 400 символов, переносы строк сохраняем (не больше одной пустой строки подряд).
const DESC_MAX = 400;
const cleanDesc = (v, label) => {
  const t = String(v ?? '').replace(/\r\n?/g, '\n').split('\n').map(s => s.replace(/[ \t ]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length > DESC_MAX) throw httpError(400, `${label}: описание — не длиннее ${DESC_MAX} символов.`);
  return t;
};
// Поля ручной игры: при создании обязательны, при изменении берутся из прежней записи.
function manualGameFields(body, prev) {
  const pick = (k, col) => body[k] !== undefined ? body[k] : prev?.[col];
  const f = {
    name: cleanText(pick('name', 'name'), 2, 60, 'Название'),
    cur: cleanText(pick('cur', 'cur'), 2, 40, 'Подпись под иконкой'),
    cat: String(pick('cat', 'cat') || ''),
    fieldLabel: cleanText(pick('fieldLabel', 'field_label') || 'ID игрока', 2, 40, 'Поле получателя'),
    fieldPlaceholder: String(pick('fieldPlaceholder', 'field_placeholder') ?? '').trim().replace(/\s+/g, ' ').slice(0, 60),
    popular: body.popular !== undefined ? !!body.popular : !!prev?.popular,
    fresh: body.fresh !== undefined ? !!body.fresh : !!prev?.fresh,
    desc: cleanDesc(pick('desc', 'description'), 'Игра'),
  };
  if (!catalog.categories.some(c => c.id === f.cat)) throw httpError(400, 'Выберите категорию.');
  return f;
}
function manualPkgFields(conf, label) {
  const title = cleanText(conf.title, 2, 80, `${label}: название`);
  const price = Math.round(Number(conf.price));
  if (!(price > 0 && price <= 1_000_000)) throw httpError(400, `${label}: цена от 1 до 1 000 000 ₽.`);
  return { title, price, desc: cleanDesc(conf.desc, label) };
}
// Игры из catalog.json: название, подпись, категорию, поле получателя, метки, иконку и описание можно заменить в админке (meta_json).
const META_KEYS = ['name', 'cur', 'cat', 'fieldLabel', 'fieldPlaceholder', 'popular', 'fresh'];
const baseMetaOrig = b => ({ name: b.name, cur: b.cur, cat: b.cat, fieldLabel: b.field.label, fieldPlaceholder: b.field.placeholder || '', popular: !!b.popular, fresh: !!b.fresh });
function applyGameMeta(g, meta) {
  if (meta.name) g.name = meta.name;
  if (meta.cur) g.cur = meta.cur;
  if (meta.cat && catalog.categories.some(c => c.id === meta.cat)) g.cat = meta.cat;
  if (meta.fieldLabel || meta.fieldPlaceholder != null) {
    g.field = { ...g.field, ...(meta.fieldLabel ? { label: meta.fieldLabel } : {}), ...(meta.fieldPlaceholder != null ? { placeholder: meta.fieldPlaceholder } : {}) };
  }
  for (const k of ['popular', 'fresh']) if (meta[k] != null) { if (meta[k]) g[k] = true; else delete g[k]; }
  if (meta.icon) g.iconUrl = `game-icons/${meta.icon}`;
  if (meta.desc != null) { if (meta.desc) g.desc = meta.desc; else delete g.desc; } // '' — убрать описание из каталога
}
const parseJson = (s, def) => { try { return (s && JSON.parse(s)) || def; } catch { return def; } };
// Пустые записи о товаре (виден, цена и тексты не заданы) не храним — иначе игра выглядит «изменённой».
const pkgOvUsed = o => !!o && (o.price != null || !!o.hidden || !!o.title || o.desc !== undefined);
// Карточка игры из catalog.json: храним только то, что отличается от каталога. resetMeta — вернуть всё как в каталоге.
function saveBaseGameMeta(user, base, body) {
  if (body.delete === true) throw httpError(400, 'Игру из основного каталога нельзя удалить — её можно скрыть.');
  const prev = db.prepare('SELECT meta_json FROM catalog_overrides WHERE game_id = ?').get(base.id);
  const meta = parseJson(prev?.meta_json, {});
  const orig = baseMetaOrig(base);
  let next = {};
  if (body.resetMeta !== true) {
    const cur = { ...orig, ...meta };
    const f = manualGameFields(body, { name: cur.name, cur: cur.cur, cat: cur.cat, field_label: cur.fieldLabel, field_placeholder: cur.fieldPlaceholder, popular: cur.popular, fresh: cur.fresh, description: meta.desc ?? base.desc ?? '' });
    for (const k of META_KEYS) if (f[k] !== orig[k]) next[k] = f[k];
    if (f.desc !== (base.desc || '')) next.desc = f.desc;
    if (body.icon === undefined && meta.icon) next.icon = meta.icon;
    else if (body.icon) next.icon = saveGameIcon(base.id, body.icon);
  }
  const json = Object.keys(next).length ? JSON.stringify(next) : null;
  db.prepare(`INSERT INTO catalog_overrides (game_id, hidden, packages_json, meta_json, updated_at, updated_by) VALUES (?, 0, '{}', ?, datetime('now'), ?)
    ON CONFLICT(game_id) DO UPDATE SET meta_json = excluded.meta_json, updated_at = datetime('now'), updated_by = excluded.updated_by`)
    .run(base.id, json, user.name || user.email);
  if (meta.icon && meta.icon !== next.icon) removeGameIcon(meta.icon);
  logAdmin(user, 'game.update', base.id, body.resetMeta === true ? `${base.name}: карточка как в каталоге` : `${next.name || base.name}: изменена карточка (${Object.keys(next).join(', ') || 'как в каталоге'})`);
  return { ok: true };
}
const newPkgId = () => 'm' + crypto.randomBytes(4).toString('hex');

// ───────── Динамический каталог (оверрайды цен и скрытия из SQLite) ─────────
function getEffectiveCatalog({ includeHidden = false } = {}) {
  if (snapshot) return snapshot.catalog;
  const ovRows = db.prepare('SELECT * FROM catalog_overrides').all();
  const ovMap = new Map(ovRows.map(r => [r.game_id, r]));
  const pc = pricingCtx();
  const floors = getSetting('sup_auto', '1') === '1' ? priceBook.floors() : new Map();
  const fees = protectionFees();
  // Ручные товары: и у ручных игр, и добавленные к обычным.
  const extraPkgs = new Map();
  for (const r of db.prepare('SELECT * FROM custom_packages WHERE deleted_at IS NULL ORDER BY sort, created_at').all()) {
    if (!extraPkgs.has(r.game_id)) extraPkgs.set(r.game_id, []);
    extraPkgs.get(r.game_id).push(r);
  }
  const games = [];
  for (const base of allBaseGames()) {
    const ov = ovMap.get(base.id);
    const hidden = !!(ov && ov.hidden);
    if (!includeHidden && hidden) continue;
    const pkgOv = parseJson(ov?.packages_json, {});
    const customOv = parseJson(ov?.custom_json, null);
    const meta = base.manual ? {} : parseJson(ov?.meta_json, {});

    const g = { ...base };
    applyGameMeta(g, meta);
    if (includeHidden) {
      g.hidden = hidden;
      // «Изменена»: цены, видимость, тексты товаров или лимиты (это сбрасывает «Сброс»); тексты карточки — отдельно.
      g.hasOverride = hidden || Object.values(pkgOv).some(pkgOvUsed) || !!(customOv && Object.keys(customOv).length);
      if (!base.manual) { g.metaOverride = Object.keys(meta).length > 0; g.orig = { ...baseMetaOrig(base), iconUrl: 'assets/games/' + base.icon }; }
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
      if (base.custom.regions) g.custom.regions = steamRegions(g, base.custom.regions, fees);
      if (includeHidden) g.baseCustom = { ...base.custom };
    }
    const pkgs = [];
    for (const bp of base.packages || []) {
      const po = pkgOv[bp.id] || {};
      const pHidden = !!po.hidden;
      if (!includeHidden && pHidden) continue;
      // Цена: закреплённая вручную → по наценке от себестоимости (если включено) → базовая из каталога.
      const manual = po.price != null && Number(po.price) > 0 ? Math.round(Number(po.price)) : null;
      const auto = pc.auto && supplierSpec(base.id, bp.id) ? markupPriceFor(pc, base.id, supCosts.get(`${base.id}/${bp.id}`)) : null;
      const price = manual ?? auto ?? bp.price;
      const floor = floors.get(priceBook.keyOf(base.id, bp.id));
      const sale = !hidden && !pHidden && floor ? protectedPrice(price, floor.cost, fees) : price;
      // Название и описание товара — свои из админки или из каталога ('' в админке — без описания).
      const desc = po.desc !== undefined ? po.desc : bp.desc || '';
      const texts = { title: po.title || bp.title, ...(desc ? { desc } : {}) };
      // Нет ни у одного поставщика — на сайте «Нет в наличии» (см. «Требует внимания»). Через вход в аккаунт пополняет только
      // автозакуп: почту и пароль покупателя админ не видит, вручную такой заказ не выполнить.
      const out = lotSoldOut(base.id, bp.id) || (bp.act === 'login' && !LAB_SOCKET && !loginSellable(base.id, bp.id)) ? { soldOut: true } : {};
      // Редактор работает с установленной ценой, иначе сохранение названия
      // закрепит и временное повышение, когда поставщик уже подешевел.
      pkgs.push(includeHidden ? { ...bp, ...texts, baseTitle: bp.title, basePrice: bp.price, price, sale, hidden: pHidden, autoPrice: auto, pinned: manual != null, ...out }
        : { ...bp, ...texts, price: sale, ...out });
    }
    for (const cp of extraPkgs.get(base.id) || []) {
      if (!includeHidden && cp.hidden) continue;
      const desc = cp.description ? { desc: cp.description } : {};
      pkgs.push(includeHidden ? { id: cp.id, title: cp.title, ...desc, price: cp.price, basePrice: cp.price, hidden: !!cp.hidden, manual: true } : { id: cp.id, title: cp.title, ...desc, price: cp.price });
    }
    if (!includeHidden && !base.custom && !base.partner && pkgs.length === 0) continue;
    g.packages = pkgs;
    games.push(g);
  }
  if (!includeHidden) return { categories: catalog.categories, games };
  // Для админки: удалённые ручные игры — только чтобы у старых заказов были название и иконка.
  const archived = db.prepare('SELECT * FROM custom_games WHERE deleted_at IS NOT NULL').all().map(r => ({ ...manualGame(r), deleted: true }));
  return { categories: catalog.categories, games, archived };
}

function orderLine(eff, body, recipient=true) {
  const game = eff.games.find(g => g.id === body.gameId);
  if (!game || game.partner) throw httpError(400, 'Такой игры нет в каталоге или она временно скрыта.');
  let account = '';
  const data = {}, pkg = game.custom ? null : game.packages.find(p => p.id === body.packageId);
  if (recipient) {
    account = String(body.account || '').trim().slice(0, 120);
    if (account.length < 2) throw httpError(400, `Заполните поле «${game.field.label}».`);
    if (game.field.format === 'tg') {
      const u = tgUsername(account);
      if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u)) throw httpError(400, 'Укажите username в Telegram: латиница, цифры и _, например @username.');
      account = '@' + u;
    }
    if (game.field.format === 'steam' && !/^[A-Za-z0-9_]{3,64}$/.test(account)) {
      throw httpError(400, 'Логин Steam пишется латиницей, цифрами и _. Нужен логин для входа, а не ник в профиле.');
    }
    // Доп. поля получателя (сервер, зона): в account — для людей, в account_data — для поставщика.
    data.account = account;
    const shown = [account];
    for (const f of game.extra || []) {
      if (pkg?.act === 'login' && f.login === false) continue; // при входе в аккаунт сервер Genshin поставщику не нужен
      const v = String(body.extra?.[f.key] ?? '').trim().slice(0, 60);
      if (!v) throw httpError(400, `Заполните поле «${f.label}».`);
      if (f.options) {
        const opt = f.options.find(([val]) => val === v);
        if (!opt) throw httpError(400, `Выберите «${f.label}» из списка.`);
        shown.push(opt[1]);
      } else {
        if (f.pattern && !new RegExp(f.pattern).test(v)) throw httpError(400, `Проверьте поле «${f.label}».`);
        shown.push(`${f.label} ${v}`);
      }
      data[f.key] = v;
    }
    account = shown.join(' · ').slice(0, 160);
  }
  let title, amount, packageId = null;
  if (game.custom) {
    const regions = game.custom.regions || [];
    const region = regions.find(r => r.cur === (body.region || 'RUB')) || (body.region && body.region !== 'RUB' ? null : { cur: 'RUB', sign: '₽', rate: 1 });
    if (!region) throw httpError(400, 'Пополнение для этого региона сейчас недоступно. Попробуйте позже или выберите другой регион.');
    const [min, max] = region.cur === 'RUB' ? [game.custom.min, game.custom.max] : [region.min, region.max];
    const sum = Math.round(Number(body.amount));
    if (!(sum >= min && sum <= max)) throw httpError(400, `Сумма от ${min.toLocaleString('ru-RU')} до ${max.toLocaleString('ru-RU')} ${region.sign}.`);
    title = `${game.name}: пополнение на ${sum.toLocaleString('ru-RU')} ${region.sign}${region.cur === 'RUB' ? '' : ` (${region.label})`}`;
    amount = topupPrice(sum, region, Number(game.custom.fee) || 0);
    data.sum = sum;
    data.currency = region.cur;
  } else {
    if (!pkg) throw httpError(400, 'Выберите пакет.');
    // Активация на сайте: если у ByPrice кончились активации этого товара, не берём деньги за то, что не сможем выполнить.
    if (pkg.act && bpSoldOut(supplierSpec(game.id, pkg.id, 'byprice')?.product)) throw httpError(409, 'Этот товар сейчас закончился. Загляните чуть позже.');
    // Нет ни у одного поставщика — денег не берём: товар вернётся на сайт сам, когда появится.
    if (pkg.soldOut) throw httpError(409, 'Этого товара сейчас нет в наличии. Загляните чуть позже или выберите другой.');
    packageId = pkg.id;
    title = game.name + ': ' + pkg.title;
    amount = pkg.price;
  }
  return { game, pkg, title, amount, packageId, account, data };
}

function evaluatePromo(rawCode, baseAmount) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return null;
  const p = db.prepare('SELECT * FROM promos WHERE code = ?').get(code);
  if (!p || !p.active) throw httpError(400, 'Промокод не найден или неактивен.');
  // Использованием считается оплаченный заказ и неоплаченный не старше 30 минут (пока жив счёт):
  // брошенные заказы не съедают лимит, а одновременные оплаты не выходят за него.
  if (p.max_uses != null) {
    const taken = db.prepare(`SELECT COUNT(DISTINCT coalesce(cart_id,id)) n FROM orders WHERE promo_code = ? AND (status IN ('paid', 'processing', 'done') OR (status = 'pending' AND created_at > datetime('now', '-30 minutes')))`).get(p.code).n;
    if (taken >= p.max_uses) throw httpError(400, 'Лимит использований промокода исчерпан.');
  }
  if (baseAmount < (p.min_amount || 0)) throw httpError(400, `Промокод действует от ${p.min_amount} ₽.`);
  const discount = p.type === 'percent'
    ? Math.min(baseAmount - 1, Math.round(baseAmount * p.value / 100))
    : Math.min(baseAmount - 1, p.value);
  const safeDiscount = Math.max(0, discount);
  return { code: p.code, type: p.type, value: p.value, discount: safeDiscount, finalAmount: Math.max(1, baseAmount - safeDiscount) };
}
function setCookie(res, name, value, maxAge, cookiePath = '/', sameSite = 'Lax') {
  const parts = [`${name}=${value}`, `Path=${cookiePath}`, 'HttpOnly', 'SameSite='+sameSite, `Max-Age=${maxAge}`];
  if (COOKIE_SECURE) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), parts.join('; ')]);
}
function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, v.join('=')]));
}

// ───────── Откуда пришёл покупатель ─────────
// metrika.js кладёт в cookie vg_src (90 дней) последний значимый переход: метки рекламной ссылки (utm_*, yclid Директа),
// сайт, с которого перешли, ссылку приглашения и страницу входа. Сервер сохраняет его в заказ и (один раз) в пользователя.
// _ym_uid — номер посетителя в Метрике (ClientID): по нему и по yclid Метрика свяжет оплату с визитом и рекламой.
const SRC_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'yclid', 'ref', 'land', 'at'];
function srcClean(raw) {
  const s = raw && typeof raw === 'object' ? raw : parseJson(raw, null);
  if (!s || typeof s !== 'object') return null;
  const out = {};
  for (const k of SRC_KEYS) {
    const v = s[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, k === 'ref' ? 150 : k === 'land' ? 100 : 80);
  }
  if (out.yclid && !/^\d{5,30}$/.test(out.yclid)) delete out.yclid;
  if (out.ref && !/^https?:\/\//.test(out.ref)) delete out.ref;
  if (s.inv) out.inv = 1;
  delete out.at; // время перехода — с часов посетителя; храним только если есть что-то ещё
  if (!Object.keys(out).length) return null;
  if (typeof s.at === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(s.at)) out.at = s.at.slice(0, 24);
  return out;
}
function srcFromCookie(req) {
  const raw = parseCookies(req).vg_src;
  if (!raw || raw.length > 4000) return null;
  try { return srcClean(decodeURIComponent(raw)); } catch { return null; }
}
const ymClientId = req => { const v = parseCookies(req)._ym_uid; return /^\d{5,30}$/.test(v || '') ? v : null; };
const srcHost = s => { try { return new URL(s.ref).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
// Группа для статистики: реклама Директа, другие метки, поиск, соцсети, другие сайты, прямой заход.
// Поисковики присылают только адрес сайта (yandex.ru/, google.com/) — фразу поиска смотрят в Метрике и Вебмастере.
// ИИ-ассистенты: ChatGPT добавляет к ссылкам utm_source=chatgpt.com, остальных видно по сайту, с которого перешли.
const AI_SRC = [[/^(chatgpt\.com|chat\.openai\.com|chatgpt|openai(\.com)?)$/, 'ChatGPT'], [/^(perplexity(\.ai)?)$/, 'Perplexity'],
  [/^((chat\.)?deepseek(\.com)?)$/, 'DeepSeek'], [/^(alice\.yandex\.ru|alice)$/, 'Алиса'], [/^(giga\.chat|gigachat)$/, 'GigaChat'],
  [/^(gemini\.google\.com|bard\.google\.com|gemini)$/, 'Gemini'], [/^(claude(\.ai)?)$/, 'Claude'], [/^(copilot\.microsoft\.com|copilot)$/, 'Copilot'],
  [/^(grok\.com|grok)$/, 'Grok'], [/^(chat\.qwen\.ai|qwen)$/, 'Qwen'], [/^(kimi\.(com|ai)|kimi\.moonshot\.cn|kimi)$/, 'Kimi'],
  [/^(chat\.mistral\.ai|mistral)$/, 'Mistral'], [/^(poe\.com|poe)$/, 'Poe'], [/^(meta\.ai)$/, 'Meta AI']];
const aiName = v => { const s = String(v || '').toLowerCase().replace(/^www\./, ''); return s ? AI_SRC.find(([re]) => re.test(s))?.[1] || null : null; };
function srcGroup(s) {
  if (!s) return 'Прямой заход или нет данных';
  const u = String(s.utm_source || '').toLowerCase();
  const paid = !s.utm_medium || /^(cpc|ppc|cpm|cpa|paid|paidsearch|display|context|direct)$/i.test(String(s.utm_medium));
  if (s.yclid || (paid && /^(yandex|yandex[_-]?direct|direct|ya[_-]?direct)$/.test(u))) return 'Яндекс Директ';
  const h = srcHost(s), ai = aiName(u) || aiName(h);
  if (ai) return `ИИ-ассистент: ${ai}`;
  if (u) return `Метка: ${u.slice(0, 40)}`;
  if (s.inv) return 'Приглашение друга';
  if (/^(yandex\.[a-z]{2,3}(\.[a-z]{2})?|ya\.ru)$/.test(h)) return 'Поиск Яндекса';
  if (/^google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(h)) return 'Google';
  if (/^(bing\.com|duckduckgo\.com|(search\.)?yahoo\.com|go\.mail\.ru|(nova\.)?rambler\.ru|ecosia\.org|search\.brave\.com|startpage\.com|qwant\.com)$/.test(h)) return 'Другие поисковики';
  if (/(^|\.)(t\.me|telegram\.(org|me))$/.test(h)) return 'Telegram';
  if (/(^|\.)(vk\.com|vk\.ru|vkontakte\.ru)$/.test(h)) return 'ВКонтакте';
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(h)) return 'YouTube';
  return h || 'Прямой заход или нет данных';
}
// Подробности для карточки заказа: кампания и фраза, сайт и страница, на которую пришли.
function srcDetail(s) {
  if (!s) return '';
  const parts = [];
  if (s.utm_campaign) parts.push(`кампания ${s.utm_campaign}`);
  if (s.utm_term) parts.push(`«${s.utm_term}»`);
  if (s.ref) parts.push(s.ref.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''));
  if (s.land && s.land !== '/') parts.push(`вход: ${s.land}`);
  return parts.join(' · ');
}
const srcInfo = raw => { const s = srcClean(raw); return s ? { group: srcGroup(s), detail: srcDetail(s), at: s.at || null } : null; };
// Новый аккаунт: откуда он пришёл, запоминаем один раз (для «Откуда приходят» — регистрации по источникам).
function srcBind(userId, req) {
  try {
    const s = srcFromCookie(req);
    if (s) db.prepare('UPDATE users SET src = ? WHERE id = ? AND src IS NULL').run(JSON.stringify(s), userId);
  } catch (e) { console.error('src bind:', e.message); }
}

// Ограничение частоты запросов с одного IP: у каждого действия свой счётчик (вход, промокоды, заказы, пополнения…).
// IP берётся из X-Forwarded-For, который nginx перезаписывает адресом клиента (подделать его нельзя).
const hits = new Map();
function rateLimited(req, bucket = 'auth', max = 10) {
  const key = bucket + ':' + clientIp(req);
  const now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < 60_000);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}
const tooMany = () => httpError(429, 'Слишком много попыток. Подождите минуту.');
// Неверный пароль: после 8 ошибок вход в аккаунт закрыт на 15 минут с любого IP.
// Неверный код админки: 5 ошибок из одной сети закрывают вход из этой сети, 20 из любых — весь вход в админку (тоже на 15 минут).
// Так украденная cookie в чужой сети не может заблокировать настоящего админа.
const fails = new Map();
function failGuard(...keys) {
  for (const key of keys) {
    const f = fails.get(key);
    if (f && f.until > Date.now()) throw httpError(429, `Слишком много неверных попыток. Попробуйте через ${Math.ceil((f.until - Date.now()) / 60e3)} мин.`);
  }
}
const tfaKeys = (user, req) => ['2fa:' + user.id + ':' + netOf(clientIp(req)), '2fa:' + user.id];
function tfaFail(user, req) {
  const [net, all] = tfaKeys(user, req);
  return failNote(net, 5) | failNote(all, 20);
}
const tfaOk = (user, req) => tfaKeys(user, req).forEach(k => fails.delete(k));
function failNote(key, max) {
  const now = Date.now();
  let f = fails.get(key);
  if (!f || now - f.first > 15 * 60e3) f = { n: 0, first: now, until: 0 };
  f.n++;
  if (f.n >= max) f.until = now + 15 * 60e3;
  fails.set(key, f);
  return f.n >= max;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, list] of hits) {
    const fresh = list.filter(t => now - t < 60_000);
    if (fresh.length) hits.set(ip, fresh); else hits.delete(ip);
  }
  for (const [k, f] of fails) if (now - f.first > 15 * 60e3 && !(f.until > now)) fails.delete(k);
  for (const [h, t] of tgSeen) if (t < now) tgSeen.delete(h);
  try { db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now); } catch {}
}, 10 * 60_000).unref();

// ───────── Заказы и платежи ─────────
const ORDER_STATUS_RU = { pending: 'Ждёт оплаты', unpaid: 'Не оплачен', paid: 'Оплачен', processing: 'Выдаётся', done: 'Выполнен', canceled: 'Отменён', refunded: 'Возврат' };
// «Не оплачен» — заказ, который закрыл сам магазин, не дождавшись оплаты. В базе он «canceled», как и отменённый админом:
// для денег, бонусов и выдачи разницы нет, она только в том, что видят покупатель и админ. o — строка orders.
const SEEN_STATUS = `CASE WHEN o.status = 'canceled'
  AND EXISTS (SELECT 1 FROM crm_order_log l WHERE l.order_id = o.id AND l.was = 'pending' AND l.status = 'canceled')
  AND NOT EXISTS (SELECT 1 FROM supplier_events e WHERE e.order_id = o.id AND e.kind = 'manual_status') THEN 'unpaid' ELSE o.status END`;
const seenStatus = o => o.status === 'canceled' ? db.prepare(`SELECT ${SEEN_STATUS} s FROM orders o WHERE o.id = ?`).get(o.id).s : o.status;
const publicOrder = o => o && ({
  id: o.id, gameId: o.game_id, packageId: o.package_id || null, title: o.title, account: o.account, amount: o.amount,
  fee: o.pay_fee || 0, payMethod: o.pay_method || null, refDisc: o.ref_disc || 0,
  ...(o.cart_id ? carts.details(o.cart_id) : {}),
  bonus: o.ny_bonus || 0, winterPrize: o.ny_award || null,
  status: o.status, createdAt: o.created_at, statusAt: o.updated_at || o.created_at,
  ...(seenStatus(o) === 'unpaid' ? { unpaid: true } : {}),
  adjustment: adjustments.display(o),
  // Код отдаётся клиенту только после того, как он сам его открыл (POST /api/orders/:id/reveal).
  hasCode: !!o.code, codeRevealedAt: o.code_revealed_at || null,
  ...(o.code && o.code_revealed_at ? { code: o.code } : {}),
  // Товар активируется на нашем сайте (ByPrice): шаг активации — без кода и без ключей заявки.
  act: publicAct(o),
});
const adminOrderCode = o => ({ code: o.code || null, codeSetAt: o.code_set_at || null, codeRevealedAt: o.code_revealed_at || null, codeRevealIp: o.code_reveal_ip || null, codeRevealUa: o.code_reveal_ua || null });
const recordWarningFor = gameId => {
  const base = getBaseGame(gameId);
  const ov = db.prepare('SELECT record_warning FROM catalog_overrides WHERE game_id = ?').get(gameId);
  return ov && ov.record_warning != null ? !!ov.record_warning : !!base?.recordWarning;
};
// После каждой смены статуса — сверка начисления пригласившему (refTouch: сразу после текущей транзакции).
const setStatus = (id, status, paymentId) => {
  const r = db.prepare(`UPDATE orders SET status = ?, payment_id = COALESCE(?, payment_id), updated_at = datetime('now') WHERE id = ?`)
    .run(status, paymentId ?? null, id);
  refTouch(id);
  return r;
};
// Сменить статус, только если заказ всё ещё в одном из ожидаемых: отмена админом не перезапишется выдачей.
const moveStatus = (id, from, to) => {
  const ok = db.prepare(`UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`)
    .run(to, id, ...from).changes > 0;
  if (ok) refTouch(id);
  return ok;
};

// После оплаты: в тестовом режиме имитируем выдачу; в боевом (manual) — оставляем на ручную выдачу и шлём алерт админу в ТГ.
function markPaid(orderId, paymentId, at, cartId = null) {
  if (lab && paymentId?.startsWith('test-')) {
    paymentId='sim-'+orderId;
    at=winter.paidAt(paymentId);
  }
  // Атомарно и один раз: вебхук и фоновая сверка могут прийти одновременно.
  const r = db.prepare(`UPDATE orders SET status = 'paid', payment_id = COALESCE(?, payment_id), updated_at = datetime('now'),
    ny_paid_at=CASE WHEN game_id<>'steam' AND amount>coalesce(pay_fee,0) AND coalesce(payment_id,'') NOT LIKE 'manual-%'
      AND NOT EXISTS(SELECT 1 FROM users WHERE id=orders.user_id AND is_admin=1) THEN ? END
    WHERE id = ? AND status = 'pending' AND cart_id IS ?`).run(paymentId ?? null,at,orderId,cartId);
  return !!r.changes;
}
function onOrderPaid(orderId, paymentId) {
  if (markPaid(orderId,paymentId,winter.paidAt(paymentId))) void dispatchPaid(orderId);
}
function dispatchPaid(orderId) {
  const o = db.prepare('SELECT o.*, u.name user_name, u.email user_email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?').get(orderId);
  if (o?.promo_code && !o.cart_id) db.prepare('UPDATE promos SET uses = uses + 1 WHERE code = ?').run(o.promo_code); // в админке — число оплат
  if (lab) return lab.dispatch(orderId);
  if (o) {
    notifyAdminOrder(o).catch(e => console.error('tg admin notify:', e.message));
    notifyCustomerOrderStatus(o, 'paid').catch(e => console.error('tg customer notify:', e.message));
    try { if (o.amount>0) ymQueue(o); } catch (e) { console.error('metrika queue:', o.id, e.message); }
  }
  if (FULFILLMENT_MODE === 'auto_demo') {
    moveStatus(orderId, ['paid'], 'processing');
    setTimeout(() => moveStatus(orderId, ['processing'], 'done'), 4000);
  } else {
    // Боевой режим: если товар привязан к поставщику и автозакуп включён — закупаем сразу.
    supplierHistory.record(orderId, 'paid');
    return startFulfill(orderId);
  }
}
const startFulfill = orderId => supplierFulfill(orderId).catch(e => {
  console.error('supplier fulfill:', orderId, e.message);
  // Не перезаписываем начатую закупку: после сбоя её продолжит фоновая проверка.
  const current = db.prepare('SELECT id, title, status, sup_status, sup_supplier, sup_attempts FROM orders WHERE id = ?').get(orderId);
  if (current?.status === 'paid' && !current.sup_status) supplierFail(current, 'Не удалось запустить закупку. Проверьте заказ вручную.');
  else supplierHistory.record(orderId, 'check_failed', { sid: current?.sup_supplier, reason: 'error' });
});

// ───────── Баланс ─────────
// Деньги на балансе — в целых рублях. Каждое движение — одной транзакцией: users.balance + строка в balance_tx.
// Уникальный индекс balance_tx(kind, ref) не даёт дважды зачислить пополнение, дважды списать или дважды вернуть оплату заказа.
const TOPUP_MIN = 100, TOPUP_MAX = 50_000;
function inTx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
// Только внутри inTx. delta > 0 — зачисление, < 0 — списание (в минус баланс не уходит). Возвращает новый остаток.
function balanceMove(userId, delta, kind, ref, note = null, adminId = null) {
  const r = delta < 0
    ? db.prepare('UPDATE users SET balance = balance + ? WHERE id = ? AND balance + ? >= 0').run(delta, userId, delta)
    : db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(delta, userId);
  if (!r.changes) throw httpError(400, delta < 0 ? 'На балансе не хватает денег.' : 'Пользователь не найден.');
  const after = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId).balance;
  db.prepare('INSERT INTO balance_tx (user_id, amount, balance_after, kind, ref, note, admin_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, delta, after, kind, ref ?? null, note ?? null, adminId ?? null);
  return after;
}
const balanceOf = userId => db.prepare('SELECT balance FROM users WHERE id = ?').get(userId)?.balance ?? 0;
const balanceHistory = (userId, limit = 30) => db.prepare(`SELECT t.*, o.title order_title FROM balance_tx t
    LEFT JOIN orders o ON o.id = t.ref AND t.kind IN ('order', 'refund','supplement','supplement_return') WHERE t.user_id = ? ORDER BY t.id DESC LIMIT ?`).all(userId, limit)
  .map(t => ({ amount: t.amount, balanceAfter: t.balance_after, kind: t.kind, ref: t.ref, title: t.order_title || null, note: t.note || null, at: t.created_at }));
const publicTopup = t => t && ({ id: t.id, amount: t.amount, fee: t.pay_fee, total: t.total, payMethod: t.pay_method, status: t.status, createdAt: t.created_at, paidAt: t.paid_at || null });

// Пополнение оплачено: отмечаем и зачисляем ровно один раз (вебхук и фоновая сверка могут прийти одновременно).
function onTopupPaid(topupId, paymentId) {
  return inTx(() => {
    const r = db.prepare(`UPDATE topups SET status = 'paid', payment_id = COALESCE(?, payment_id), paid_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ? AND status = 'pending'`).run(paymentId ?? null, topupId);
    if (!r.changes) return false;
    const t = db.prepare('SELECT * FROM topups WHERE id = ?').get(topupId);
    balanceMove(t.user_id, t.amount, 'topup', t.id);
    return true;
  });
}

// Заказ, оплаченный с баланса: при отмене или возврате деньги сами возвращаются на баланс — один раз.
// Вернуть такой заказ обратно в работу после возврата нельзя: товар оказался бы бесплатным.
const balanceRefunded = orderId => !!db.prepare(`SELECT 1 FROM balance_tx WHERE kind = 'refund' AND ref = ?`).get(orderId);
function changeOrderStatus(o, next, confirmedRefund = false, insideTx = false) {
  if (o.cart_id && o.status==='pending' && next!==o.status) {
    throw httpError(409,'Корзина ожидает общую оплату. Статус изменится после проверки счёта.');
  }
  if (o.cart_id && ['refunded','canceled'].includes(o.status) && !['refunded','canceled'].includes(next)) {
    throw httpError(409,'Эта позиция корзины закрыта. Для повторной покупки нужен новый заказ.');
  }
  if ((o.ny_bonus || o.ny_award) && ['canceled','refunded'].includes(o.status) && !['canceled','refunded'].includes(next)) {
    throw httpError(409, 'Заказ закрыт. Повторно выдать приз или использовать возвращённые бонусы нельзя.');
  }
  if (adjustments.locked(o.id) && !(confirmedRefund && next === 'refunded')) {
    throw httpError(409, 'По заказу предложена доплата или запрошен возврат. Сначала завершите этот шаг в админке.');
  }
  if (['closed', 'returned'].includes(adjustments.row(o.id)?.state) && !['canceled', 'refunded'].includes(next)) {
    throw httpError(409, 'Заказ закрыт. Возобновить выдачу после возврата нельзя.');
  }
  const back = o.pay_method === 'BALANCE' && balanceRefunded(o.id);
  if (back && next !== o.status && !['canceled', 'refunded'].includes(next)) {
    throw httpError(400, `Деньги за заказ ${o.id} уже вернулись на баланс покупателя — вернуть заказ в работу нельзя. Оформите новый.`);
  }
  const update = () => {
    setStatus(o.id, next);
    if (o.status !== next) supplierHistory.record(o.id, 'manual_status', { status: next });
    const returned = ['canceled', 'refunded'].includes(next) ? adjustments.close(o) : 0;
    const charged = o.pay_method === 'BALANCE' && !back && ['canceled', 'refunded'].includes(next)
      && db.prepare(`SELECT amount FROM balance_tx WHERE kind = 'order' AND ref = ?`).get(o.id);
    if (!charged) return returned;
    balanceMove(o.user_id, -charged.amount, 'refund', o.id);
    return -charged.amount + returned;
  };
  return insideTx ? update() : inTx(update);
}

// ───────── Программа «Пригласи друга» ─────────
// Друг приходит по ссылке /?ref=КОД (или /r/КОД) либо вводит код в поле промокода и получает разовую скидку на покупку.
// Пригласивший получает процент с каждой покупки друга — навсегда и только за прямых друзей (без «друзей друзей»).
// Начисление появляется, когда заказ выполнен: N дней оно «ждёт» (заказ могут вернуть), потом зачисляется
// на реферальный баланс. Его можно перевести на баланс сайта (только в эту сторону), а блогеры выводят деньги заявкой.
// Игры из списка исключений (по умолчанию Steam) в программе не участвуют: ни скидки, ни начислений.
const REF_COOKIE = 'vg_ref';
const REF_DEF = { pct: 5, discPct: 5, discMax: 200, holdDays: 7, minUsd: 10 };
const REF_METHODS_DEF = [{ id: 'sbp', name: 'СБП', hint: 'Номер телефона и банк получателя' }];
const REF_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без похожих I/1, O/0
const REF_BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|vkshare|slack|skype|embed|curl|wget|python|headless/i;
const normCode = s => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);

function refCfg() {
  const num = (k, def, min, max) => { const raw = getSetting(k), v = Number(raw); return raw != null && raw !== '' && Number.isFinite(v) && v >= min && v <= max ? v : def; };
  const list = (k, def) => { const v = parseJson(getSetting(k), null); return Array.isArray(v) ? v : def; };
  return {
    on: getSetting('ref_on', '1') === '1',
    pct: num('ref_pct', REF_DEF.pct, 0, 50),
    discPct: num('ref_disc_pct', REF_DEF.discPct, 0, 50),
    discMax: num('ref_disc_max', REF_DEF.discMax, 0, 100_000),
    holdDays: num('ref_hold_days', REF_DEF.holdDays, 0, 90),
    minUsd: num('ref_min_usd', REF_DEF.minUsd, 1, 10_000),
    gamesOff: list('ref_games_off', ['steam']),
    methods: list('ref_payout_methods', REF_METHODS_DEF),
  };
}
// Минимальный вывод: $N в рублях по текущему курсу (тот же, что для закупок у поставщика).
const refMinRub = cfg => Math.ceil(cfg.minUsd * usdRate());
const refGameNames = cfg => cfg.gamesOff.map(id => getBaseGame(id)?.name || id);

const refOwner = code => code ? db.prepare('SELECT id, name, is_banned, ref_off, ref_code, ref_pct, ref_disc_pct, ref_disc_max FROM users WHERE ref_code = ?').get(code) : null;
const refUserRow = id => id ? db.prepare('SELECT id, name, is_banned, ref_off, ref_code, ref_pct, ref_disc_pct, ref_disc_max FROM users WHERE id = ?').get(id) : null;
const refActive = u => !!u && !u.is_banned && !u.ref_off;
const refCodeTaken = code => !!db.prepare('SELECT 1 FROM users WHERE ref_code = ?').get(code) || !!db.prepare('SELECT 1 FROM promos WHERE code = ?').get(code);
// Был ли у покупателя хоть один оплаченный заказ (в т.ч. потом возвращённый) — тогда он уже не «новый».
const hasPaidOrders = userId => !!db.prepare(`SELECT 1 FROM orders WHERE user_id = ? AND amount>0 AND status IN ('paid', 'processing', 'done', 'refunded') LIMIT 1`).get(userId);
// Скидка друга — на один заказ: её держит оплаченный заказ с этой скидкой или неоплаченный, пока жив его счёт
// (30 минут от создания заказа или последней попытки оплаты). Старый неоплаченный заказ оплатить со скидкой
// не дадим, если она уже ушла в другой заказ (см. POST /api/orders/:id/pay).
const refDiscHolder = userId => db.prepare(`SELECT id, status FROM orders WHERE user_id = ? AND ref_disc > 0
  AND (status IN ('paid', 'processing', 'done') OR (status = 'pending' AND (created_at > datetime('now', '-30 minutes') OR pay_at > ?)))
  ORDER BY status = 'pending' LIMIT 1`).get(userId, Date.now() - 30 * 60e3);
const refDiscUsed = userId => !!refDiscHolder(userId);
// «Иван Петров» → «Ив***»: друзей пригласивший видит без полных имён.
const maskName = s => { const t = String(s || '').trim(); return t ? (t.length > 3 ? t.slice(0, 2) : t.slice(0, 1)) + '***' : 'Друг'; };

// Код приглашения создаётся при первом обращении: 6 символов, не совпадает с промокодами.
function refCodeOf(userId) {
  const cur = db.prepare('SELECT ref_code FROM users WHERE id = ?').get(userId)?.ref_code;
  if (cur) return cur;
  for (let i = 0; i < 30; i++) {
    const code = Array.from(crypto.randomBytes(6), b => REF_ABC[b % REF_ABC.length]).join('');
    if (refCodeTaken(code)) continue;
    try {
      db.prepare('UPDATE users SET ref_code = ? WHERE id = ? AND ref_code IS NULL').run(code, userId);
      return db.prepare('SELECT ref_code FROM users WHERE id = ?').get(userId)?.ref_code;
    } catch { /* тот же код только что занял другой — пробуем следующий */ }
  }
  throw httpError(500, 'Не удалось создать код приглашения. Попробуйте ещё раз.');
}

// Привязать покупателя к пригласившему: один раз, только пока у него нет оплаченных заказов, себя — нельзя.
// Тот же браузер или IP, что у пригласившего, не запрещаем (общий компьютер, один Wi-Fi), а отмечаем для админа.
function refBind(userId, owner, via, req, res) {
  if (!refCfg().on || !refActive(owner) || owner.id === userId || hasPaidOrders(userId)) return false;
  const seen = (kind, val) => !!val && !!db.prepare('SELECT 1 FROM user_seen WHERE user_id = ? AND kind = ? AND val = ?').get(owner.id, kind, val);
  const flag = seen('dev', devOf(req, res)) ? 'same_browser' : seen('ip', clientIp(req)) ? 'same_ip' : null;
  // ref_via = 'off' — админ отвязал покупателя: заново он не привязывается.
  const r = db.prepare(`UPDATE users SET ref_by = ?, ref_at = datetime('now'), ref_via = ?, ref_flag = ? WHERE id = ? AND ref_by IS NULL AND ref_via IS NULL`)
    .run(owner.id, via, flag, userId);
  if (r.changes && res) setCookie(res, REF_COOKIE, '', 0);
  return r.changes > 0;
}
// Новый аккаунт после перехода по ссылке приглашения (cookie держится 30 дней).
function refBindFromCookie(userId, req, res) {
  const owner = refOwner(normCode(parseCookies(req)[REF_COOKIE]));
  return owner ? refBind(userId, owner, 'link', req, res) : false;
}
// Переход по ссылке приглашения: запоминаем код в cookie и считаем переход (повтор из того же браузера и боты — не считаем).
function refVisit(req, res, raw) {
  try {
    const code = normCode(raw);
    if (!code || !refCfg().on || REF_BOT_UA.test(uaOf(req))) return;
    const owner = refOwner(code);
    if (!refActive(owner) || normCode(parseCookies(req)[REF_COOKIE]) === code) return;
    if (currentUser(req, null)?.id === owner.id) return;
    setCookie(res, REF_COOKIE, code, 30 * 86400);
    db.prepare(`INSERT INTO ref_clicks (user_id, day, n) VALUES (?, date('now'), 1) ON CONFLICT(user_id, day) DO UPDATE SET n = n + 1`).run(owner.id);
  } catch (e) { console.error('ref visit:', e.message); }
}

// Какая скидка ждёт покупателя по приглашению (для «Ваш заказ»): гость — по cookie, вошедший — по привязке или cookie.
function refOfferFor(req, user) {
  const cfg = refCfg();
  if (!cfg.on) return null;
  let owner = null, bound = false;
  if (user) {
    const me = db.prepare('SELECT ref_by, ref_via FROM users WHERE id = ?').get(user.id);
    if (me?.ref_by) { owner = refUserRow(me.ref_by); bound = true; } else if (me?.ref_via === 'off') return null;
  }
  if (!bound) {
    owner = refOwner(normCode(parseCookies(req)[REF_COOKIE]));
    if (owner && user && (owner.id === user.id || hasPaidOrders(user.id))) return null;
  }
  if (!refActive(owner) || (user && refDiscUsed(user.id))) return null;
  return { code: owner.ref_code, pct: owner.ref_disc_pct ?? cfg.discPct, max: owner.ref_disc_max ?? cfg.discMax, gamesOff: cfg.gamesOff, bound };
}
const refDiscount = (amount, pct, max) => Math.max(0, Math.min(amount - 1, max, Math.round(amount * pct / 100)));

// Можно ли покупателю ввести этот код приглашения (гостю — да, проверим при заказе). Текст ошибки или null.
function refTypedError(user, owner) {
  if (!refCfg().on || !refActive(owner)) return 'Этот код приглашения сейчас не действует.';
  if (!user) return null;
  if (owner.id === user.id) return 'Это ваш код приглашения — отправьте его друзьям.';
  const me = db.prepare('SELECT ref_by, ref_via FROM users WHERE id = ?').get(user.id);
  if (me.ref_by && me.ref_by !== owner.id) return 'Вы уже пришли по приглашению другого человека — второй код не применяется.';
  if (!me.ref_by && me.ref_via === 'off') return 'Скидка по приглашению для вашего аккаунта недоступна.';
  if (!me.ref_by && hasPaidOrders(user.id)) return 'Код приглашения действует только до первой оплаченной покупки.';
  const holder = refDiscHolder(user.id);
  if (holder) return holder.status === 'pending' ? `Скидка друга уже учтена в заказе ${holder.id} — он ждёт оплаты.` : 'Скидка друга уже использована.';
  return null;
}
// Код приглашения в поле промокода: проверка без привязки (привязка — при оформлении заказа). На играх без программы
// (Steam) код принимаем без скидки: друг привяжется, а скидка подождёт покупки в другой игре.
function refCheckTyped(user, owner, gameId, amount) {
  const err = refTypedError(user, owner);
  if (err) throw httpError(400, err);
  const cfg = refCfg(), pct = owner.ref_disc_pct ?? cfg.discPct, max = owner.ref_disc_max ?? cfg.discMax;
  const excluded = cfg.gamesOff.includes(gameId);
  const discount = excluded ? 0 : refDiscount(amount, pct, max);
  return { valid: true, kind: 'ref', code: owner.ref_code, type: 'percent', value: pct, max, discount, finalAmount: Math.max(1, amount - discount),
    excluded, gameName: excluded ? getBaseGame(gameId)?.name || null : null };
}

// Оформление заказа: привязка по коду из поля промокода или по ссылке, разовая скидка, кому начислить процент.
// typed — владелец введённого кода: ошибки по нему показываем покупателю; по ссылке всё проверяется молча.
function refForOrder(req, res, user, game, typed) {
  const cfg = refCfg(), none = { refUser: null, pct: 0, max: 0 };
  if (!cfg.on) { if (typed) throw httpError(400, 'Программа «Пригласи друга» сейчас не действует.'); return none; }
  const off = cfg.gamesOff.includes(game.id);
  if (typed) {
    const err = refTypedError(user, typed);
    if (err) throw httpError(400, err);
    refBind(user.id, typed, 'code', req, res);
  } else if (!db.prepare('SELECT ref_by FROM users WHERE id = ?').get(user.id)?.ref_by) {
    refBindFromCookie(user.id, req, res);
  }
  const owner = refUserRow(db.prepare('SELECT ref_by FROM users WHERE id = ?').get(user.id)?.ref_by);
  if (off || !refActive(owner)) return none;
  if (refDiscUsed(user.id)) return { refUser: owner.id, pct: 0, max: 0 };
  return { refUser: owner.id, pct: owner.ref_disc_pct ?? cfg.discPct, max: owner.ref_disc_max ?? cfg.discMax };
}

// Только внутри inTx. В минус реферальный баланс уходит только при отмене начисления (заказ вернули после вывода)
// и при ручной правке админом; такой минус гасится следующими начислениями.
function refMove(userId, delta, kind, ref, note = null, adminId = null, allowNegative = false) {
  const r = delta < 0 && !allowNegative
    ? db.prepare('UPDATE users SET ref_balance = ref_balance + ? WHERE id = ? AND ref_balance + ? >= 0').run(delta, userId, delta)
    : db.prepare('UPDATE users SET ref_balance = ref_balance + ? WHERE id = ?').run(delta, userId);
  if (!r.changes) throw httpError(400, delta < 0 ? 'На реферальном балансе не хватает денег.' : 'Пользователь не найден.');
  const after = db.prepare('SELECT ref_balance FROM users WHERE id = ?').get(userId).ref_balance;
  db.prepare('INSERT INTO ref_tx (user_id, amount, balance_after, kind, ref, note, admin_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, delta, after, kind, ref ?? null, note ?? null, adminId ?? null);
  return after;
}

// Сверка начисления по заказу с его статусом. Вызывается после каждой смены статуса (refTouch) и раз в 10 минут (refSweep).
// Выполнен — начисление «ждёт» N дней; отменён или возвращён — начисление снимается (уже зачисленное — списывается).
function refSync(orderId) {
  const o = db.prepare('SELECT id, user_id, game_id, account, status, amount, pay_fee, ref_user FROM orders WHERE id = ?').get(orderId);
  if (!o?.ref_user) return;
  const rw = db.prepare('SELECT * FROM ref_rewards WHERE order_id = ?').get(o.id);
  if (o.status === 'done') {
    if (rw && rw.state !== 'reversed') return;
    const cfg = refCfg(), r = refUserRow(o.ref_user);
    const base = Math.max(0, o.amount - (o.pay_fee || 0));
    const pct = r?.ref_pct ?? cfg.pct;
    const amount = Math.round(base * pct / 100);
    // Пригласившего заблокировали или выключили ему программу — заказ отмечаем, но не начисляем (и потом не доначисляем).
    const skip = !r ? 'пригласивший не найден' : r.is_banned ? 'пригласивший заблокирован' : r.ref_off ? 'программа выключена для пригласившего' : amount <= 0 ? 'начисление 0 ₽' : null;
    const hold = `+${cfg.holdDays} days`;
    inTx(() => {
      if (rw) {
        db.prepare(`UPDATE ref_rewards SET state = ?, gen = gen + 1, base = ?, pct = ?, amount = ?, note = ?, created_at = datetime('now'),
            available_at = datetime('now', ?), released_at = NULL, reversed_at = NULL WHERE order_id = ? AND state = 'reversed' AND gen = ?`)
          .run(skip ? 'skipped' : 'hold', base, pct, skip ? 0 : amount, skip, hold, o.id, rw.gen);
      } else {
        db.prepare(`INSERT OR IGNORE INTO ref_rewards (order_id, referrer_id, friend_id, base, pct, amount, state, note, available_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?))`)
          .run(o.id, o.ref_user, o.user_id, base, pct, skip ? 0 : amount, skip ? 'skipped' : 'hold', skip, hold);
      }
    });
    // Друг покупает на тот же аккаунт в игре, на который покупал сам пригласивший, — похоже на приглашение самого себя.
    if (o.account && db.prepare(`SELECT 1 FROM orders WHERE user_id = ? AND game_id = ? AND lower(trim(account)) = lower(trim(?)) LIMIT 1`).get(o.ref_user, o.game_id, o.account)) {
      db.prepare(`UPDATE users SET ref_flag = 'same_account' WHERE id = ? AND ref_by = ? AND (ref_flag IS NULL OR ref_flag = 'same_ip')`).run(o.user_id, o.ref_user);
    }
    if (!skip && !cfg.holdDays) refRelease(o.ref_user);
  } else if (['canceled', 'refunded'].includes(o.status) && rw && ['hold', 'available'].includes(rw.state)) {
    inTx(() => {
      const u = db.prepare(`UPDATE ref_rewards SET state = 'reversed', reversed_at = datetime('now') WHERE order_id = ? AND state = ? AND gen = ?`)
        .run(o.id, rw.state, rw.gen);
      if (u.changes && rw.state === 'available') refMove(rw.referrer_id, -rw.amount, 'reversal', `${o.id}:${rw.gen}`, null, null, true);
    });
  }
}
// Сверка — сразу после текущей транзакции смены статуса, отдельно от неё: сбой в программе не откатит статус заказа.
const refQueue = new Set();
function refTouch(orderId) {
  if (!orderId) return;
  refQueue.add(orderId);
  if (refQueue.size > 1) return;
  setImmediate(() => {
    for (const id of [...refQueue]) {
      refQueue.delete(id);
      try { refSync(id); } catch (e) { console.error('ref sync', id, e.message); }
    }
  });
}
// Ожидание прошло, заказ всё ещё выполнен — зачисляем. Пока программа выключена для пригласившего (или он в ЧС), начисления ждут.
function refRelease(onlyUserId = null) {
  const due = db.prepare(`SELECT r.* FROM ref_rewards r JOIN orders o ON o.id = r.order_id JOIN users u ON u.id = r.referrer_id
    WHERE r.state = 'hold' AND r.available_at <= datetime('now') AND o.status = 'done' AND u.ref_off = 0 AND u.is_banned = 0
    ${onlyUserId ? 'AND r.referrer_id = ?' : ''} ORDER BY r.available_at LIMIT 500`).all(...(onlyUserId ? [onlyUserId] : []));
  for (const r of due) {
    try {
      inTx(() => {
        const u = db.prepare(`UPDATE ref_rewards SET state = 'available', released_at = datetime('now') WHERE order_id = ? AND state = 'hold' AND gen = ?`).run(r.order_id, r.gen);
        if (u.changes) refMove(r.referrer_id, r.amount, 'reward', `${r.order_id}:${r.gen}`);
      });
    } catch (e) { console.error('ref release', r.order_id, e.message); }
  }
}
// Страховка: переходы статусов, которые не дошли до сверки (сервер перезапустили между шагами), и зачисление после ожидания.
function refSweep() {
  const ids = db.prepare(`SELECT o.id FROM orders o LEFT JOIN ref_rewards r ON r.order_id = o.id
    WHERE o.ref_user IS NOT NULL AND ((o.status = 'done' AND (r.order_id IS NULL OR r.state = 'reversed'))
      OR (o.status IN ('canceled', 'refunded') AND r.state IN ('hold', 'available'))) LIMIT 500`).all();
  for (const { id } of ids) { try { refSync(id); } catch (e) { console.error('ref sweep', id, e.message); } }
  refRelease();
  db.prepare(`DELETE FROM user_seen WHERE at < datetime('now', '-365 days')`).run();
}

// Сообщение всем админам: лично тем, у кого привязан Telegram, и в чат поддержки. tag — пометка в журнале сервера.
function tellAdmins(text, tag = 'REF') {
  console.log(`[${tag}]`, text);
  if (!TG_TOKEN) return;
  const chats = new Set(db.prepare(`SELECT i.subject FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider = 'telegram' AND u.is_admin = 1`).all().map(r => r.subject));
  if (TG_SUPPORT_CHAT) chats.add(TG_SUPPORT_CHAT);
  for (const chat_id of chats) tgCall('sendMessage', { chat_id, text }).catch(e => console.error(`tg ${tag.toLowerCase()} notify:`, e.message));
}
// Сообщение пользователю в Telegram, если он его привязал.
function tellUser(userId, html) {
  if (!TG_TOKEN) return;
  const chat = db.prepare(`SELECT subject FROM identities WHERE user_id = ? AND provider = 'telegram'`).get(userId)?.subject;
  if (chat) tgCall('sendMessage', { chat_id: chat, text: html, parse_mode: 'HTML' }).catch(e => console.error('tg ref user:', e.message));
}

const WD_STATUS_RU = { pending: 'На проверке', processing: 'В работе', paid: 'Выплачено', rejected: 'Отклонено', canceled: 'Отменено' };
const publicWithdrawal = w => w && ({ id: w.id, amount: w.amount, method: w.method, details: w.details, status: w.status, note: w.note || null, createdAt: w.created_at, decidedAt: w.decided_at || null });
// История реферального баланса: у начислений — от какого друга (пользователю — без полного имени и номера заказа),
// у вывода — номер заявки. Админ видит всё.
function refHistory(userId, limit = 30, admin = false) {
  return db.prepare(`SELECT t.*, f.name friend_name, f.id friend_id FROM ref_tx t
      LEFT JOIN ref_rewards r ON t.kind IN ('reward', 'reversal') AND r.order_id = substr(t.ref, 1, instr(t.ref, ':') - 1)
      LEFT JOIN users f ON f.id = r.friend_id
    WHERE t.user_id = ? ORDER BY t.id DESC LIMIT ?`).all(userId, limit)
    .map(t => ({ amount: t.amount, balanceAfter: t.balance_after, kind: t.kind,
      ref: admin || t.kind.startsWith('withdraw') ? (t.kind === 'transfer' ? null : t.ref) : null,
      friend: t.friend_name != null ? (admin ? `${t.friend_name} #${t.friend_id}` : maskName(t.friend_name)) : null,
      note: t.note || null, at: t.created_at }));
}
const refBalances = userId => {
  const u = db.prepare('SELECT ref_balance, balance FROM users WHERE id = ?').get(userId);
  return { refBalance: u.ref_balance, balance: u.balance };
};

// Товары, на которых процент пригласившему больше прибыли магазина (по последней известной себестоимости у поставщика).
// Прибыль считается так же, как в «Поставщиках»: цена + комиссия способа оплаты, минус доля платёжки и себестоимость.
function refLossLots(pct) {
  const cfg = refCfg(), rate = usdRate();
  const opt = payOptions()[0] || null;
  const cust = opt ? opt.fee : 0, shop = shopFeeFor(opt?.method);
  const net = price => (price + payFeeRub(price, cust)) * (1 - shop / 100);
  let total = 0;
  const losing = [];
  for (const g of getEffectiveCatalog({ includeHidden: false }).games) {
    if (g.partner || g.custom || cfg.gamesOff.includes(g.id)) continue;
    for (const p of g.packages) {
      const cost = supCosts.get(`${g.id}/${p.id}`);
      if (!(cost > 0)) continue;
      total++;
      const profit = Math.round(net(p.price) - cost * rate), reward = Math.round(p.price * pct / 100);
      if (reward > profit) losing.push({ game: g.name, title: p.title, price: p.price, profit, reward });
    }
  }
  losing.sort((a, b) => (a.profit - a.reward) - (b.profit - b.reward));
  return { pct, total, losing: losing.length, examples: losing.slice(0, 6) };
}

async function yookassa(method, urlPath, body, requestId) {
  const r = await fetch(`https://api.yookassa.ru/v3${urlPath}`, {
    method,
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${YK_SHOP}:${YK_SECRET}`).toString('base64'),
      'Content-Type': 'application/json',
      ...(method === 'POST' ? { 'Idempotence-Key': requestId || crypto.randomUUID() } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`ЮKassa ${r.status}: ${data.description || 'ошибка'}`);
  return data;
}

// cisPay Merchant API (https://api.cispay.app/docs): суммы в копейках, подпись вебхука HMAC-SHA256(X-Api-Key, rawBody).
async function cispay(method, urlPath, body, signal) {
  // Счёт не создался, ответила платёжка отказом или не ответила совсем: покупателю нечего оплачивать, и CRM должна это видеть.
  const failed = () => { if (method === 'POST' && urlPath === '/payments') payFacts.refused(body?.payload); };
  const r = await fetch(`${CISPAY_API_URL}${urlPath}`, {
    method, signal,
    headers: {
      'X-Shop-ID': CISPAY_SHOP_ID,
      'X-Api-Key': CISPAY_API_KEY,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(e => { failed(); throw e; });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = typeof data.detail === 'string' ? data.detail : Array.isArray(data.detail) ? data.detail.map(d => d.msg).join('; ') : data.message || 'ошибка';
    failed();
    throw Object.assign(new Error(`cisPay ${r.status}: ${msg}`),{ gatewayStatus:r.status });
  }
  payFacts.heard(method, urlPath, data); // что стало со счётом — для CRM, на оплату не влияет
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
// [{ method, active, sysFee: комиссия cisPay в %, custShare: какую долю этой комиссии (в %) cisPay сам добавляет покупателю }]
let payCaps = null;
async function refreshPayMethods() {
  if (PAYMENT_MODE !== 'cispay') return;
  try {
    const c = await cispay('GET', '/store/capabilities');
    payCaps = (c.payment_methods || []).map(m => ({
      method: m.payment_method, active: !!m.is_active,
      sysFee: (Number(m.system_fee_percent) || 0) / 100, custShare: (Number(m.customer_fee_share_percent) || 0) / 100,
    }));
    payMethods = payCaps.filter(m => m.active).map(m => m.method);
    if (!c.is_active) console.error('cisPay: магазин неактивен — платежи будут отклоняться');
  } catch (e) { console.error('cisPay capabilities:', e.message); }
}

const matchesInvoice = (p, row, total) => matchesCisInvoice(p, row, total, CISPAY_ALLOW_SANDBOX);
async function syncOrderWithGateway(o) {
  if (o?.cart_id && o.status==='pending') {
    await carts.sync(o.cart_id);
    return db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
  }
  if (!o || o.status !== 'pending' || !o.payment_id) return o;
  let gw = null; // что сейчас со счётом у платёжки: PENDING, IN_PROGRESS (карта уже в обработке), PAID, EXPIRED…
  if (PAYMENT_MODE === 'cispay') {
    const p = await cispay('GET', `/payments/status?id=${encodeURIComponent(o.payment_id)}`);
    if (!matchesInvoice(p, o, o.amount)) throw httpError(409, 'Проверьте реквизиты платежа в поддержке.');
    gw = p.payment_in_progress ? 'IN_PROGRESS' : p.status;
    if (p.status === 'PAID') {
      onOrderPaid(o.id, p.id);
    } else if (p.status === 'REFUNDED') {
      setStatus(o.id, 'refunded');
    }
  } else if (PAYMENT_MODE === 'yookassa') {
    const p = await yookassa('GET', `/payments/${encodeURIComponent(o.payment_id)}`);
    gw = p.status;
    if (p.status === 'succeeded' && p.amount.value === o.amount.toFixed(2)) onOrderPaid(o.id, p.id);
    else if (p.status === 'canceled') setStatus(o.id, 'canceled');
  }
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id);
  if (row) Object.defineProperty(row, 'gw', { value: row.payment_id === o.payment_id ? gw : null }); // пока спрашивали, заказу могли выставить новый счёт
  return row;
}

async function syncTopupWithGateway(t) {
  if (!t || t.status !== 'pending' || !t.payment_id || PAYMENT_MODE !== 'cispay') return t;
  const p = await cispay('GET', `/payments/status?id=${encodeURIComponent(t.payment_id)}`);
  if (p.status === 'PAID' && matchesInvoice(p, t, t.total)) onTopupPaid(t.id, p.id);
  return db.prepare('SELECT * FROM topups WHERE id = ?').get(t.id);
}

// ───────── Поставщики: автозакуп ─────────
// Что у кого закупать, лежит в suppliers.json (только сервер, не в public/ — поставщиков не светим).
// Поставщиков пять: Bulk Epin (баланс в $), FoxReload (балансы в ₽ и $), LootCodes (баланс в $), ByPrice (USDT; коды Roblox Plus
// и Fortnite активируются у нас на сайте) и ReSellCodes (баланс в $, каталог как у Bulk Epin). Если товар есть у нескольких,
// покупаем там, где дешевле (или только у выбранного в админке). При нехватке баланса ждём пополнения.
// К резерву переходим при других отказах до списания.
// Поток: оплата → цена у каждого сейчас (проверка на убыток и баланс) → заказ у поставщика с ключом идемпотентности →
// опрос раз в 10 с → completed: коды в заказ и «Выполнен»; failed: заказ остаётся «Оплачен», тревога админу.
// Если поставщик уже мог списать деньги, к другому сами не идём: решает админ.
const SUPPLIERS = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'suppliers.json'), 'utf8')); } catch { return {}; }
})();
const SUP_IDS = Object.keys(SUPPLIERS).filter(id => !id.startsWith('_'));
const BULKEPIN_KEY = process.env.BULKEPIN_API_KEY || '';
const readBrawlInventory = createBrawlInventory(process.env.GORDSTORE_API_KEY);
const BULKEPIN_URL = (process.env.BULKEPIN_API_URL || 'https://bulkepin.com/api/public/v1').replace(/\/$/, '');
const FOXRELOAD_KEY = process.env.FOXRELOAD_API_KEY || '';
const FOXRELOAD_URL = (process.env.FOXRELOAD_API_URL || 'https://public-api.foxreload.com').replace(/\/$/, '');
const LOOTCODES_KEY_ID = process.env.LOOTCODES_KEY_ID || '';
const LOOTCODES_SECRET = process.env.LOOTCODES_SECRET || '';
const LOOTCODES_URL = (process.env.LOOTCODES_API_URL || 'https://wholesale-api.lootcodes.com').replace(/\/$/, '');
const LOOTCODES_ON = !!(LOOTCODES_KEY_ID && LOOTCODES_SECRET);
// ByPrice: магазин кодов (Bearer-токен, суммы в micro-USDT) и отдельный сайт активации, где ключ — сам купленный код.
const BYPRICE_TOKEN = process.env.BYPRICE_API_TOKEN || '';
const BYPRICE_URL = (process.env.BYPRICE_API_URL || 'https://287.bypriceactivate.pro/api/v1/store').replace(/\/$/, '');
const BYPRICE_ACT_URL = (process.env.BYPRICE_ACT_URL || 'https://bypriceactivate.pro').replace(/\/$/, '');
// ReSellCodes (resell.codes): каталог тот же, что у Bulk Epin (те же id категорий и позиций), но своё API и свой баланс в $.
const RESELL_KEY = process.env.RESELLCODES_API_KEY || '';
const RESELL_URL = (process.env.RESELLCODES_API_URL || 'https://resell.codes/api/v1').replace(/\/$/, '');
const SUP_KEY_PREFIX = process.env.SUP_KEY_PREFIX || 'vaigame'; // ключи идемпотентности; у копии сайта для проверок — свой
const PAY_FEE_PCT = Number(process.env.PAY_FEE_PCT ?? 4); // комиссия платёжки, для расчёта маржи
const SUP_ACTIVE = ['creating', 'pending', 'processing'];

const getSetting = (k, def = null) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? def;
const setSetting = (k, v) => db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(k, v == null ? null : String(v));

// transient — временный сбой, можно повторить; unknown — запрос мог дойти и выполниться (обрыв, 5xx, неполный ответ).
// own — та же причина нашими словами: в тексте поставщика могли вернуться данные покупателя (loginError).
class SupplierError extends Error {
  constructor(msg, { status = 0, code = '', transient = false, unknown = false, own = msg } = {}) { super(msg); Object.assign(this, { status, code, transient, unknown, own }); }
}

async function bulkepin(method, urlPath, body) {
  let r;
  try {
    r = await fetch(BULKEPIN_URL + urlPath, {
      method,
      headers: { 'X-API-Key': BULKEPIN_KEY, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SupplierError(`поставщик не ответил (${e.name === 'TimeoutError' ? 'таймаут' : e.message})`, { transient: true });
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.ok === false) {
    const own = ({ 402: 'не хватает денег на балансе поставщика', 403: 'кошелёк у поставщика заблокирован', 401: 'неверный API-ключ поставщика' })[r.status];
    throw new SupplierError(own || data.error || data.message || `ошибка ${r.status}`,
      { status: r.status, code: data.code || '', transient: r.status === 429 || r.status >= 500, own: own || `ошибка ${r.status}` });
  }
  return data;
}

// FoxReload: ошибка — { code, detail }. Валюта заказа — заголовок X-Currency при создании, /pay списывает с баланса в ней.
const FOX_ERR = {
  NOT_AUTHENTICATED: 'неверный API-ключ', PERMISSION_DENIED: 'нет доступа: проверьте ключ и разрешённые IP',
  BALANCE_NOT_ENOUGH: 'не хватает денег на балансе', OFFER_PRICE_NOT_MATCHED: 'цена изменилась, пока оформляли заказ',
  OFFER_NOT_ENOUGH_QUANTITY: 'нет в наличии', PRODUCT_TEMPORARILY_UNAVAILABLE: 'товар временно недоступен',
  ORDER_ITEM_NOTE_FIELD_MISSING: 'не хватает данных получателя', ORDER_ITEM_NOTE_FIELD_UNKNOWN: 'лишнее поле в данных получателя',
  ORDER_ITEM_NOTE_FIELD_INVALID: 'данные получателя в неверном формате', ORDER_ITEM_NOTE_FIELD_REJECTED: 'данные получателя не приняты',
  ORDER_ITEM_QUANTITY_TOO_LOW: 'сумма меньше минимальной', ORDER_ITEM_QUANTITY_TOO_HIGH: 'сумма больше максимальной',
  ORDER_CREATION_TIMEOUT: 'не успел создать заказ', TOO_MANY_REQUESTS: 'слишком много запросов', CATALOG_BUSY: 'каталог занят',
  NOT_FOUND: 'не найдено', ORDER_PAYMENT_NOT_POSSIBLE: 'заказ нельзя оплатить', ORDER_PAYMENT_ALREADY_CREATED: 'заказ уже оплачен',
  MOCK_ORDER_LIMIT_REACHED: 'кончился лимит тестовых заказов', ORDER_ALREADY_EXISTS: 'заказ с этим ключом уже есть',
};
async function foxreload(method, urlPath, { body, currency } = {}) {
  let r;
  try {
    r = await fetch(FOXRELOAD_URL + urlPath, {
      method,
      headers: {
        'X-API-Key': FOXRELOAD_KEY, Accept: 'application/json', 'X-Language': 'ru',
        ...(currency ? { 'X-Currency': currency } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SupplierError(`поставщик не ответил (${e.name === 'TimeoutError' ? 'таймаут' : e.message})`, { transient: true });
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const code = typeof data?.code === 'string' ? data.code : '';
    const detail = typeof data?.detail === 'string' ? data.detail
      : Array.isArray(data?.detail) ? data.detail.map(d => d?.msg).filter(Boolean).join('; ') : '';
    const own = FOX_ERR[code] || `ошибка ${r.status}`;
    const msg = FOX_ERR[code] ? own + (detail && code.startsWith('ORDER_ITEM_') ? ` (${detail})` : '') : detail || own;
    throw new SupplierError(msg, { status: r.status, code, transient: r.status === 429 || r.status >= 500, own });
  }
  return data;
}
// Закупка нашего заказа o у FoxReload.
const foxGetOrder = (o, id = o.sup_order_id) => foxreload('GET', `/api/orders/${encodeURIComponent(id)}`).catch(loginError(o));
// Она же по нашему ключу идемпотентности (если создание оборвалось, а заказ у них появился).
async function foxByKey(o) {
  const r = await foxreload('GET', `/api/orders/?idempotencyKey=${encodeURIComponent(o.sup_key)}&limit=1`).catch(loginError(o));
  const s = Array.isArray(r?.items) ? r.items[0] : null;
  return s ? foxGetOrder(o, s.id) : null;
}

// LootCodes: каждый запрос подписан HMAC-SHA256 секретом ключа: «v1, время, nonce, МЕТОД путь?запрос, sha256 тела».
// Ошибка — { error: { code, message, details } }. Цены и баланс — в центах USD.
const LC_ERR = {
  INSUFFICIENT_BALANCE: 'не хватает денег на балансе', PRICE_CHANGED: 'цена изменилась, пока оформляли заказ', OUT_OF_STOCK: 'нет в наличии',
  RECIPIENT_INVALID: 'данные получателя не приняты', UNKNOWN_VARIANT: 'товар пропал у поставщика', UNKNOWN_PRODUCT: 'товар пропал у поставщика',
  SIGNATURE_INVALID: 'неверный ключ или подпись запроса', TIMESTAMP_SKEW: 'часы сервера расходятся с поставщиком', NONCE_REUSED: 'повтор запроса отклонён',
  KEY_REVOKED: 'API-ключ отозван', AUTH_REQUIRED: 'нет API-ключа', FORBIDDEN_SCOPE: 'у API-ключа нет нужного права',
  TEST_KEY_NOT_ALLOWED: 'тестовый ключ не может покупать', IP_NOT_ALLOWED: 'адреса сервера нет в списке разрешённых IP',
  PARTNER_LIMIT: 'превышен лимит закупок', PARTNER_SUSPENDED: 'аккаунт у поставщика приостановлен', FIAT_NOT_ENABLED: 'оплата в этой валюте не включена',
  IDEMPOTENCY_CONFLICT: 'с этим ключом заказа уже создан другой заказ', RATE_LIMITED: 'слишком много запросов', NOT_FOUND: 'не найдено',
  ORDER_NOT_READY: 'коды ещё не готовы', ORDER_FAILED: 'заказ не выполнен', NOT_A_KEY_ORDER: 'это не заказ кодов', VALIDATION_ERROR: 'поставщик не принял запрос',
};
// Отказы, после которых у LootCodes точно нет ни заказа, ни удержания денег (по документации): только после них идём к другому поставщику.
const LC_NO_HOLD = new Set(['VALIDATION_ERROR', 'SIGNATURE_INVALID', 'KEY_REVOKED', 'AUTH_REQUIRED', 'INSUFFICIENT_BALANCE', 'FORBIDDEN_SCOPE',
  'TEST_KEY_NOT_ALLOWED', 'IP_NOT_ALLOWED', 'PARTNER_LIMIT', 'PARTNER_SUSPENDED', 'FIAT_NOT_ENABLED', 'PRICE_CHANGED', 'OUT_OF_STOCK',
  'PAYLOAD_TOO_LARGE', 'UNSUPPORTED_MEDIA_TYPE', 'RECIPIENT_INVALID', 'UNKNOWN_VARIANT', 'UNKNOWN_PRODUCT']);
let lcPauseUntil = 0; // после 429 — пауза, сколько попросил LootCodes (Retry-After)
async function lootcodes(method, urlPath, { body, idem, etag, onEtag } = {}) {
  const wait = lcPauseUntil - Date.now();
  if (wait > 0) throw new SupplierError(`слишком много запросов — пауза ещё ${Math.ceil(wait / 1000)} с`, { status: 429, code: 'RATE_LIMITED', transient: true });
  const raw = body ? JSON.stringify(body) : '';
  const ts = String(Math.floor(Date.now() / 1000)), nonce = crypto.randomUUID();
  const sign = ['v1', ts, nonce, `${method} ${urlPath}`, crypto.createHash('sha256').update(raw).digest('hex')].join('\n');
  let r;
  try {
    r = await fetch(LOOTCODES_URL + urlPath, {
      method,
      headers: {
        'X-LC-Key': LOOTCODES_KEY_ID, 'X-LC-Timestamp': ts, 'X-LC-Nonce': nonce,
        'X-LC-Signature': crypto.createHmac('sha256', LOOTCODES_SECRET).update(sign).digest('hex'), Accept: 'application/json',
        ...(raw ? { 'Content-Type': 'application/json' } : {}), ...(idem ? { 'Idempotency-Key': idem } : {}), ...(etag ? { 'If-None-Match': etag } : {}),
      },
      body: raw || undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SupplierError(`поставщик не ответил (${e.name === 'TimeoutError' ? 'таймаут' : e.message})`, { transient: true });
  }
  if (r.status === 304) return null; // прайс не изменился
  if (r.status === 429) lcPauseUntil = Date.now() + Math.min(Math.max(Number(r.headers.get('retry-after')) || 10, 1), 300) * 1000;
  // Ответ не дочитан или это не JSON (обрыв, страница прокси) — исход неизвестен, как при сбое связи: заказ повторим с тем же ключом.
  let data;
  try { data = JSON.parse(await r.text()); } catch {
    throw new SupplierError(`поставщик прислал неполный ответ (HTTP ${r.status})`, { status: r.status, transient: true });
  }
  if (!r.ok) {
    const err = data?.error || {};
    const code = typeof err.code === 'string' ? err.code : '';
    const msg = LC_ERR[code] ? LC_ERR[code] + (code === 'RECIPIENT_INVALID' && err.message ? ` (${err.message})` : '') : err.message || `ошибка ${r.status}`;
    const e = new SupplierError(msg, { status: r.status, code, transient: r.status === 429 || r.status >= 500 || code === 'TIMESTAMP_SKEW' || code === 'NONCE_REUSED' });
    e.details = err.details || null;
    throw e;
  }
  if (onEtag) onEtag(r.headers.get('etag'));
  return data;
}

// ByPrice, магазин: ошибка — { error: { code, message } }. Повтор POST /orders с тем же Idempotency-Key и телом
// возвращает тот же заказ без второго списания (так написано в документации).
const BP_ERR = {
  VALIDATION_ERROR: 'поставщик не принял запрос', UNAUTHORIZED: 'неверный API-токен', INSUFFICIENT_SCOPE: 'у API-токена нет нужного права',
  NOT_FOUND: 'не найдено', IDEMPOTENCY_CONFLICT: 'с этим ключом заказа уже создан другой заказ', INSUFFICIENT_BALANCE: 'не хватает денег на балансе',
  STOCK_UNAVAILABLE: 'нет в наличии', CONFLICT: 'заказ у поставщика в другом состоянии', PAYLOAD_TOO_LARGE: 'слишком большой запрос',
  RATE_LIMITED: 'слишком много запросов', INTERNAL_ERROR: 'сбой у поставщика', SERVICE_UNAVAILABLE: 'поставщик временно недоступен', MAINTENANCE: 'у поставщика техработы',
};
// Отказы, после которых заказа у ByPrice нет и деньги не списаны: только после них идём к другому поставщику.
const BP_NO_HOLD = new Set(['VALIDATION_ERROR', 'UNAUTHORIZED', 'INSUFFICIENT_SCOPE', 'NOT_FOUND', 'INSUFFICIENT_BALANCE', 'STOCK_UNAVAILABLE', 'PAYLOAD_TOO_LARGE']);
let bpPauseUntil = 0; // после 429 — пауза, сколько попросил ByPrice (Retry-After)
async function byprice(method, urlPath, { body, idem } = {}) {
  const wait = bpPauseUntil - Date.now();
  if (wait > 0) throw new SupplierError(`слишком много запросов — пауза ещё ${Math.ceil(wait / 1000)} с`, { status: 429, code: 'RATE_LIMITED', transient: true });
  let r;
  try {
    r = await fetch(BYPRICE_URL + urlPath, {
      method,
      headers: {
        Authorization: `Bearer ${BYPRICE_TOKEN}`, Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}), ...(idem ? { 'Idempotency-Key': idem } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SupplierError(`поставщик не ответил (${e.name === 'TimeoutError' ? 'таймаут' : e.message})`, { transient: true });
  }
  if (r.status === 429) bpPauseUntil = Date.now() + Math.min(Math.max(Number(r.headers.get('retry-after')) || 10, 1), 300) * 1000;
  // Ответ не дочитан или это не JSON (обрыв, страница прокси) — исход неизвестен: заказ повторим с тем же ключом.
  let data;
  try { data = JSON.parse(await r.text()); } catch {
    throw new SupplierError(`поставщик прислал неполный ответ (HTTP ${r.status})`, { status: r.status, transient: true });
  }
  if (!r.ok) {
    const code = typeof data?.error?.code === 'string' ? data.error.code : '';
    throw new SupplierError(BP_ERR[code] || (typeof data?.error?.message === 'string' && data.error.message) || `ошибка ${r.status}`,
      { status: r.status, code, transient: r.status === 429 || r.status >= 500 });
  }
  return data;
}

// ByPrice, сайт активации: Bearer не нужен — ключ сам код. Ответы без обёртки data, ошибки — { error }, { detail } или { ok: false, error_code }.
// Пока у них обновляется воркер, шлюз отвечает «принято, ждите» со ссылкой /_queue/… — ждём настоящий ответ по ней (до 3 минут).
async function bpAct(method, urlPath, body) {
  const once = async (m, p, b) => {
    let r;
    try {
      r = await fetch(BYPRICE_ACT_URL + p, {
        method: m, headers: { Accept: 'application/json', ...(b ? { 'Content-Type': 'application/json' } : {}) },
        body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(100_000), // вход в Roblox с проверкой может идти больше минуты
      });
    } catch (e) {
      throw new SupplierError(e.name === 'TimeoutError' ? 'сервис активации слишком долго не отвечает' : 'сервис активации недоступен', { transient: true });
    }
    let data = null;
    try { data = JSON.parse(await r.text()); } catch { /* страница прокси или пустое тело */ }
    return { r, data };
  };
  let { r, data } = await once(method, urlPath, body);
  for (const t0 = Date.now(); data?.accepted === true && typeof data.status_url === 'string' && data.status_url.startsWith('/_queue/') && Date.now() - t0 < 180e3;) {
    if (data.status === 'expired' || data.status === 'unknown') break;
    await new Promise(res => setTimeout(res, Math.min(Math.max(Number(r.headers.get('retry-after')) || 2, 1), 15) * 1000));
    ({ r, data } = await once('GET', data.status_url));
  }
  if (data?.accepted === true && String(data.status_url || '').startsWith('/_queue/')) {
    throw new SupplierError('сервис активации обновляется — попробуйте через минуту', { status: r.status, transient: true });
  }
  if (!r.ok || !data || data.ok === false) {
    const msg = typeof data?.error === 'string' ? data.error : typeof data?.detail === 'string' ? data.detail
      : !data ? `сервис активации ответил не так, как ожидалось (HTTP ${r.status})` : `ошибка ${r.status}`;
    const e = new SupplierError(msg, { status: r.status, code: typeof data?.error_code === 'string' ? data.error_code : '', transient: !data || r.status === 429 || r.status >= 500 });
    e.data = data;
    throw e;
  }
  return data;
}

// ReSellCodes: ошибка — { error: { type, message } }, суммы — строки в $ с 4 знаками. Лимит на аккаунт — 30 запросов в минуту
// и 5000 в день (берём из заголовков X-RateLimit-*: поднимут лимит — сами пойдём быстрее), поэтому запросы идут через очередь:
// цены для админки — до половины лимита в минуту, опрос заказов — до 80%, закупка — до лимита без двух (она ждёт место
// до 20 секунд, опрос не ждёт). Ключа идемпотентности у них нет.
const RS_ERR = { unauthorized: 'неверный API-ключ', forbidden: 'аккаунт у поставщика заблокирован', not_found: 'не найдено',
  rate_limited: 'слишком много запросов', invalid_request: 'поставщик не принял запрос', server_error: 'сбой у поставщика' };
const rsHits = []; // когда были запросы за последнюю минуту
const rsLim = { minute: 30, dayLeft: null, dayAt: 0, pauseUntil: 0 };
async function rsSlot(prio) {
  for (;;) {
    const now = Date.now();
    while (rsHits.length && now - rsHits[0] >= 60e3) rsHits.shift();
    // Дневной лимит почти исчерпан — цены для админки не обновляем, остаток бережём для закупок (раз в час пробуем снова).
    if (prio === 'bg' && rsLim.dayLeft != null && rsLim.dayLeft < 1000 && now - rsLim.dayAt < 3600e3) {
      throw new SupplierError('почти кончился дневной лимит запросов — цены обновим позже', { transient: true });
    }
    const cap = Math.max(1, prio === 'bg' ? Math.floor(rsLim.minute * 0.5) : prio === 'poll' ? Math.floor(rsLim.minute * 0.8) : rsLim.minute - 2);
    if (now >= rsLim.pauseUntil && rsHits.length < cap) { rsHits.push(now); return; }
    const wait = Math.max(rsLim.pauseUntil - now, rsHits.length >= cap ? 60e3 - (now - rsHits[0]) + 50 : 0, 100);
    if (prio === 'poll' || (prio === 'order' && wait > 20e3)) {
      throw new SupplierError(`слишком много запросов — пауза ещё ${Math.ceil(wait / 1000)} с`, { status: 429, code: 'rate_limited', transient: true });
    }
    await new Promise(r => setTimeout(r, Math.min(wait, 5000)));
  }
}
async function resell(method, urlPath, { body, prio = 'order' } = {}) {
  await rsSlot(prio);
  let r;
  try {
    r = await fetch(RESELL_URL + urlPath, {
      method,
      headers: { Authorization: `Bearer ${RESELL_KEY}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SupplierError(`поставщик не ответил (${e.name === 'TimeoutError' ? 'таймаут' : e.message})`, { transient: true, unknown: true });
  }
  const minute = Number(r.headers.get('x-ratelimit-limit-minute')), day = r.headers.get('x-ratelimit-remaining-day');
  if (minute > 0) rsLim.minute = minute;
  if (day != null && day !== '' && Number.isFinite(Number(day))) Object.assign(rsLim, { dayLeft: Number(day), dayAt: Date.now() });
  if (r.status === 429) rsLim.pauseUntil = Date.now() + Math.min(Math.max(Number(r.headers.get('retry-after')) || 10, 1), 300) * 1000;
  // Ответ не дочитан или это не JSON (обрыв, страница прокси) — исход неизвестен: заказ мог создаться.
  let data;
  try { data = JSON.parse(await r.text()); } catch {
    throw new SupplierError(`поставщик прислал неполный ответ (HTTP ${r.status})`, { status: r.status, transient: true, unknown: r.status !== 429 });
  }
  if (!r.ok) {
    const type = typeof data?.error?.type === 'string' ? data.error.type : '';
    const text = typeof data?.error?.message === 'string' ? data.error.message.trim().slice(0, 200) : '';
    const msg = type === 'invalid_request' && text ? `${RS_ERR.invalid_request}: ${text}` : RS_ERR[type] || text || `ошибка ${r.status}`;
    throw new SupplierError(msg, { status: r.status, code: type, transient: r.status === 429 || r.status >= 500, unknown: r.status >= 500 });
  }
  return data;
}

const supplierName = id => SUPPLIERS[id]?.name || id;
const supplierReady = id => (id === 'bulkepin' && !!BULKEPIN_KEY) || (id === 'foxreload' && !!FOXRELOAD_KEY) || (id === 'lootcodes' && LOOTCODES_ON)
  || (id === 'byprice' && !!BYPRICE_TOKEN) || (id === 'resellcodes' && !!RESELL_KEY);
const anySupplierReady = () => SUP_IDS.some(supplierReady);

// У кого и что закупать для товара: по записи на каждого поставщика, у которого он есть. Пусто — выдаётся вручную.
function supplierSpecs(gameId, packageId) {
  const out = [];
  for (const sid of SUP_IDS) {
    const g = SUPPLIERS[sid]?.games?.[gameId];
    if (!g) continue;
    const { packages, ...base } = g;
    if (!packages) out.push({ supplier: sid, ...base }); // произвольная сумма (Steam)
    else if (packageId && packages[packageId]) out.push({ supplier: sid, ...base, ...packages[packageId] });
  }
  return out;
}
const supplierSpec = (gameId, packageId, sid = null) => supplierSpecs(gameId, packageId).find(s => !sid || s.supplier === sid) || null;

// Настройки товара: автозакуп (по умолчанию включён) и у кого покупать (null — у кого дешевле).
// Название товара для журнала: «Roblox: 50 Robux (Код Global)», у Steam — «Steam (все регионы)».
const lotLabel = (game, pid) => pid ? `${game.name}: ${(game.packages || []).find(p => p.id === pid)?.title || pid}` : `${game.name} (все регионы)`;
function supplierLot(gameId, packageId) {
  const r = db.prepare('SELECT auto, pick FROM supplier_auto WHERE game_id = ? AND package_id = ?').get(gameId, packageId || '');
  return { auto: r ? !!r.auto : true, pick: r?.pick && SUP_IDS.includes(r.pick) ? r.pick : null };
}
// Автозакуп включён глобально и для конкретного товара.
const supplierAutoOn = (gameId, packageId) => getSetting('sup_auto', '1') === '1' && supplierLot(gameId, packageId).auto;
// Товар через вход в аккаунт продаём, только если его купит автозакуп.
const loginSellable = (gameId, packageId) => {
  const { pick } = supplierLot(gameId, packageId);
  return supplierAutoOn(gameId, packageId) && supplierSpecs(gameId, packageId).some(s => supplierReady(s.supplier) && (!pick || pick === s.supplier));
};

// Курсы валют у Bulk Epin: по ним пересчитываем сумму пополнения Steam в доллары.
let supplierRates = null; // { RUB: 83.09, KZT: 458.5, UAH: 45.2, USD: 1 } — сколько единиц валюты за $1
try { supplierRates = JSON.parse(getSetting('sup_rates') || 'null'); } catch {}
let supplierRubRate = Number(supplierRates?.RUB) || null;
function setSupplierRates(r) {
  if (!r || !(Number(r.RUB) > 0)) return;
  supplierRates = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)]).filter(([, v]) => v > 0));
  supplierRubRate = supplierRates.RUB;
  if (getSetting('sup_rates') !== JSON.stringify(supplierRates)) setSetting('sup_rates', JSON.stringify(supplierRates));
}
// Курс доллара для цен и закупок, ₽: заданный в админке, иначе биржевой с расходами на обмен. Биржа ещё ни разу не ответила —
// курс Bulk Epin: он ниже настоящего (около курса Центробанка), поэтому только на первое время.
const exchange = createExchangeRate({ url: process.env.EXCHANGE_RATE_URL || undefined, near: () => supplierRubRate,
  load: () => parseJson(getSetting('usd_market'), null), save: state => setSetting('usd_market', JSON.stringify(state)) });
const exchangeFee = () => Number(getSetting('usd_fee')) || 0;
const autoRate = () => exchange.rate() ? Math.round(exchange.rate() * (100 + exchangeFee())) / 100 : supplierRubRate || 85;
const usdRate = () => Number(getSetting('usd_rate')) || autoRate();
const supMaxLossPct = () => Number(getSetting('sup_max_loss', '0'));
const rubText = n => `${Number(n).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`;
const usdText = n => `$${Number(n).toFixed(2)}`;

const supLastTry = new Map(); // id заказа → время последней попытки создать его у поставщика
const supBusy = new Set(); // заказы, по которым прямо сейчас идёт запрос к поставщику
const tgUsername = s => String(s || '').trim().replace(/^https?:\/\/(www\.)?(t|telegram)\.me\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0];

function orderData(o) {
  let d = null;
  try { d = JSON.parse(o.account_data || 'null'); } catch {}
  return { account: o.account, ...(d || {}) };
}
// Сумма пополнения Steam в валюте кошелька (у старых заказов — из названия).
const steamSum = (o, data) => Number(data.sum) || Number(String(o.title).match(/на ([\d\s ]+) ₽/)?.[1]?.replace(/\D/g, ''));

// Тело заказа Bulk Epin по нашему заказу.
function bulkepinRequest(spec, o) {
  const data = orderData(o);
  const title = String(o.title).slice(0, 300);
  const fields = {};
  for (const [key, src] of Object.entries(spec.fields || {})) {
    const v = LOGIN_SRC[src] ? src : String(data[src] ?? '').trim();
    if (!v) throw new SupplierError(`в заказе не заполнено поле «${src}», нужное поставщику`);
    fields[key] = v;
  }
  const base = { kind: spec.kind, title, quantity: 1 };
  switch (spec.kind) {
    case 'topups':
      return { ...base, product_key: spec.category_id, params: { category_id: spec.category_id, offer_id: spec.offer_id, fields } };
    case 'giftcards':
      return { ...base, product_key: spec.category_id, params: { category_id: spec.category_id, card_id: spec.card_id } };
    case 'telegram-stars':
      return { ...base, product_key: 'telegram-stars', params: { telegram_username: tgUsername(fields.telegram_username), quantity: spec.quantity } };
    case 'telegram-premium':
      return { ...base, product_key: 'telegram-premium', params: { telegram_username: tgUsername(fields.telegram_username), months: spec.months } };
    case 'steam-topup': {
      const sum = steamSum(o, data);
      if (!(sum > 0)) throw new SupplierError('не удалось определить сумму пополнения');
      return { ...base, product_key: 'steam-topup', params: { steamLogin: fields.steamLogin, currency: data.currency || spec.currency || 'RUB', amount: sum } };
    }
  }
  throw new SupplierError(`неизвестный тип товара у поставщика: ${spec.kind}`);
}

// Строка заказа FoxReload: товары-кандидаты (у Steam — основной и резервный), количество и данные получателя (note).
function foxItem(spec, o) {
  const data = orderData(o);
  const note = {};
  for (const [field, src] of Object.entries(spec.note || {})) {
    let v = LOGIN_SRC[src] ? src : String(data[src] ?? '').trim();
    if (field === 'username') v = tgUsername(v);
    if (!v) throw new SupplierError(`в заказе не заполнено поле «${src}»`);
    if (spec.int?.includes(field)) {
      if (!/^\d{1,15}$/.test(v)) throw new SupplierError(`в поле «${src}» должно быть число`);
      v = Number(v);
    }
    note[field] = v;
  }
  // Поштучный товар (Telegram Stars: 1 шт. = 1 звезда) — количество из записи товара в suppliers.json.
  if (!spec.currencies) return { products: [spec.product], quantity: spec.quantity || 1, note };
  // Steam: количество — сумма пополнения в валюте кошелька.
  const cur = String(data.currency || 'RUB').toUpperCase();
  const sum = steamSum(o, data);
  if (!Number.isInteger(sum) || sum <= 0) throw new SupplierError('не удалось определить сумму пополнения');
  if (!spec.currencies[cur]?.length) throw new SupplierError(`нет пополнения в валюте ${cur}`);
  return { products: spec.currencies[cur], quantity: sum, note };
}

// Сумма строки FoxReload: цена × количество, округление до 4 знаков (половина — вверх). FoxReload сверяет её с totalPrice.
function decMul(price, qty) {
  const m = String(price ?? '').trim().match(/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
  if (!m || !Number.isInteger(qty) || qty < 1) return null;
  let digits = m[1] + (m[2] || ''), scale = (m[2] || '').length - Number(m[3] || 0);
  if (scale < 0) { digits += '0'.repeat(-scale); scale = 0; }
  let v = BigInt(digits) * BigInt(qty); // в единицах 10^-scale
  if (scale > 4) { const d = 10n ** BigInt(scale - 4); v = (v + d / 2n) / d; } else v *= 10n ** BigInt(4 - scale);
  const s = v.toString().padStart(5, '0');
  return `${s.slice(0, -4)}.${s.slice(-4)}`;
}

// Получатель пополнения LootCodes по полям, которые сейчас требует вариант (recipient_spec): все значения — строки,
// из вариантов (options) — только точное значение, иначе — целиком по шаблону. Не подходит — поставщику не отправляем.
function lcRecipient(spec, o, need) {
  const data = orderData(o), out = {};
  for (const f of Array.isArray(need) ? need : []) {
    const src = spec.recipient?.[f.key], name = f.label || f.key;
    const raw = spec.fixed?.[f.key] ?? (src ? String(data[src] ?? '').trim() : '');
    if (!raw) throw new SupplierError(src ? `в заказе не заполнено поле «${src}» (${name})` : `поставщик просит поле «${name}», его нет в заказе — проверьте привязку товара`);
    let v = raw;
    if (src && spec.values?.[f.key]) {
      v = Object.hasOwn(spec.values[f.key], raw) ? spec.values[f.key][raw] : '';
      if (!v) throw new SupplierError(`«${raw}» нет у поставщика для поля «${name}»`);
    }
    if (spec.tg) v = '@' + tgUsername(v);
    const opts = Array.isArray(f.options) ? f.options.map(x => String(x?.value ?? x)) : null;
    let okv = opts ? opts.includes(v) : true;
    if (okv && !opts && f.pattern) { try { okv = new RegExp(`^(?:${f.pattern})$`, 'u').test(v); } catch { /* шаблон не разобрать — проверит поставщик */ } }
    if (okv && f.number) okv = (f.number.integer ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/).test(v) && (f.number.min == null || Number(v) >= f.number.min) && (f.number.max == null || Number(v) <= f.number.max);
    if (!okv) throw new SupplierError(`«${v}» не подходит поставщику для поля «${name}»${f.hint ? ` (${f.hint})` : ''}`);
    out[f.key] = v;
  }
  return out;
}

// Временный сбой у поставщика: автозакуп пробует ещё дважды (через 5 и 10 с), ручной запуск сразу показывает ошибку.
async function withRetry(fn, force) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (e.transient && !force && i < 2) { await new Promise(r => setTimeout(r, 5000 * (i + 1))); continue; }
      throw e;
    }
  }
}

// Свободный баланс LootCodes в центах. Кто спрашивает, пока запрос уже идёт, ждёт его же (у кошелька лимит 60 запросов в минуту);
// готовый ответ не храним — баланс меняется с каждым заказом и пополнением.
let lcWalletP = null;
function lcWallet() {
  if (lcWalletP) return lcWalletP;
  lcWalletP = lootcodes('GET', '/v1/wallet').then(w => {
    const c = Number(w?.available_cents) || 0;
    lcCache.balance = c / 100;
    return c;
  }).finally(() => { lcWalletP = null; });
  lcWalletP.catch(() => {}); // ошибку разбирает тот, кто спросил
  return lcWalletP;
}

// Сколько можно потратить у ByPrice, в micro-USDT: свой баланс плюс доступный кредит. Как у LootCodes — один запрос на всех.
let bpWalletP = null;
function bpWallet() {
  if (bpWalletP) return bpWalletP;
  bpWalletP = byprice('GET', '/wallet').then(w => {
    const m = Number(w?.data?.purchasing_power_micro) || 0;
    bpCache.balance = m / 1e6;
    return m;
  }).finally(() => { bpWalletP = null; });
  bpWalletP.catch(() => {});
  return bpWalletP;
}
// Сколько активаций ByPrice примет прямо сейчас (их сайт активации, без токена): число или null, если не знаем.
async function bpActStock(product) {
  const roblox = product.startsWith('roblox_');
  const r = await bpAct('GET', roblox ? '/api/roblox/stock' : '/api/fortnite/stock');
  const x = roblox ? r : r?.products?.[product];
  const n = x && Number.isFinite(Number(x.available)) ? Number(x.available) : x?.in_stock === false ? 0 : null;
  if (n != null) bpCache.stock.set(product, { available: n, at: Date.now() });
  return n;
}

// Сколько можно потратить у FoxReload: { rub, usd }.
async function foxBalances() {
  const list = await foxreload('GET', '/api/access/me/balances/');
  const b = { rub: 0, usd: 0 };
  for (const x of Array.isArray(list) ? list : []) {
    const c = String(x?.currency || '').toLowerCase();
    if (c in b) b[c] = Number(x.available) || 0;
  }
  foxCache.balances = b;
  return b;
}

// Баланс ReSellCodes в $. Из /me берём только balance_usd и статус (остальное — данные их аккаунта, не храним).
// Запрос — один на всех, кто ждёт; ответ годен 30 секунд (у них лимит запросов), после закупки спрашиваем заново. fresh — не из кэша.
let rsBalP = null;
const rsBalFresh = () => !!rsCache.balAt && Date.now() - rsCache.balAt < 30e3;
function rsBalance(prio = 'order', fresh = false) {
  if (!fresh && rsBalFresh()) return Promise.resolve(rsCache.balance);
  if (rsBalP) return rsBalP;
  rsBalP = resell('GET', '/me', { prio }).then(me => {
    if (typeof me?.status === 'string' && me.status !== 'ACTIVE') throw new SupplierError('аккаунт у поставщика заблокирован', { status: 403 });
    const b = Number(me?.balance_usd);
    rsCache.balance = Number.isFinite(b) ? b : null;
    rsCache.balAt = Date.now();
    return rsCache.balance;
  }).finally(() => { rsBalP = null; });
  rsBalP.catch(() => {});
  return rsBalP;
}
const rsSteamDiscount = () => { const d = Number(SUPPLIERS.resellcodes?.steamDiscount); return d >= 0 && d < 0.5 ? d : 0.03; };
// Категории нет (404): ReSellCodes сейчас не продаёт эту игру — у них категории пропадают и возвращаются, привязка при этом верная.
const rsMissing = e => { throw e.status === 404 ? new SupplierError('сейчас не продаёт эту игру', { status: 404 }) : e; };
// Поля пополнения ReSellCodes — по тем, что сейчас просит категория (fields): все значения — строки, у списка — только из его вариантов.
function rsFields(spec, o, need) {
  const data = orderData(o), out = {};
  const list = Array.isArray(need) && need.length ? need : Object.keys(spec.fields || {}).map(key => ({ key }));
  for (const f of list) {
    const src = spec.fields?.[f.key], name = f.label || f.key;
    if (!src) throw new SupplierError(`поставщик просит поле «${name}», его нет в заказе — проверьте привязку товара`);
    const v = String(data[src] ?? '').trim();
    if (!v) throw new SupplierError(`в заказе не заполнено поле «${src}» (${name})`);
    const opts = Array.isArray(f.options) ? f.options.map(x => String(x?.value ?? x)) : null;
    if (opts?.length && !opts.includes(v)) throw new SupplierError(`«${v}» нет у поставщика для поля «${name}»`);
    out[f.key] = v.slice(0, 200);
  }
  return out;
}
// Цена у ReSellCodes сейчас и тело заказа. Списание — ровно по цене каталога (поля «не дороже» у них нет; если цена
// изменится до выполнения, заказ вернётся с price_changed и деньгами).
async function rsQuote(spec, o, force, rate, preview = false) {
  const prio = preview ? 'poll' : 'order';
  const get = p => withRetry(() => resell('GET', p, { prio }), force);
  const data = orderData(o);
  const cached = (!force || preview) && rsBalFresh(), balP = rsBalance(prio, force && !preview).catch(() => null);
  const tgUser = () => {
    if (preview) return null;
    const u = tgUsername(data[spec.fields?.telegram_username || 'account']);
    if (!u) throw new SupplierError('в заказе не указан Telegram-юзернейм');
    return u;
  };
  let usd, name = null, req;
  switch (spec.kind) {
    case 'giftcards': {
      const c = await get(`/gift-cards/categories/${encodeURIComponent(spec.category_id)}/cards`).catch(rsMissing);
      const x = (Array.isArray(c?.offers) ? c.offers : []).find(x => x?.card_id === spec.card_id);
      if (!x) throw new SupplierError('товар пропал у поставщика', { status: 404 });
      if (!(Number(x.stock) >= 1) || Number(x.min_quantity) > 1 || Number(x.max_quantity) < 1) throw new SupplierError('нет в наличии');
      usd = Number(x.price_usd); name = x.name || null;
      req = { type: 'gift_card', path: '/gift-cards/order', order: { category_id: spec.category_id, card_id: spec.card_id, quantity: 1 } };
      break;
    }
    case 'topups': {
      const c = await get(`/top-ups/categories/${encodeURIComponent(spec.category_id)}/offers`).catch(rsMissing);
      const x = (Array.isArray(c?.offers) ? c.offers : []).find(x => x?.offer_id === spec.offer_id);
      if (!x) throw new SupplierError('товар пропал у поставщика', { status: 404 });
      usd = Number(x.price_usd); name = x.name || null;
      // В заказе пополнения у них нет id категории и позиции — только названия (catName, name): по ним и ищем заказ после обрыва.
      req = { type: 'game_topup', path: '/top-ups/order', catName: typeof c.name === 'string' ? c.name : null,
        order: { category_id: spec.category_id, offer_id: spec.offer_id, fields: preview ? {} : rsFields(spec, o, c.fields) } };
      break;
    }
    case 'telegram-stars': {
      const user = tgUser(), p = await get('/telegram/stars'), n = Number(spec.quantity), min = Number(p?.min) || 50, max = Number(p?.max) || 0;
      if (!(n >= min) || (max && n > max)) throw new SupplierError(`столько звёзд не продаёт: от ${min}${max ? ` до ${max}` : ''}`);
      usd = Math.round(Number(p?.price_per_star) * n * 1e4) / 1e4; name = `${n} Stars`;
      req = { type: 'telegram_stars', path: '/telegram/stars/buy', order: { telegram_username: user, quantity: n } };
      break;
    }
    case 'telegram-premium': {
      const user = tgUser(), p = await get('/telegram/premium');
      const plan = (Array.isArray(p?.plans) ? p.plans : []).find(x => Number(x?.months) === Number(spec.months));
      if (!plan) throw new SupplierError('товар пропал у поставщика', { status: 404 });
      usd = Number(plan.price_usd); name = `Premium ${spec.months} мес.`;
      req = { type: 'telegram_premium', path: '/telegram/premium/buy', order: { telegram_username: user, months: Number(spec.months) } };
      break;
    }
    case 'steam-topup': {
      // Сумма — в валюте кошелька; списание — сумма в $ по их курсу минус скидка (3%, видна только в кабинете — берём из suppliers.json).
      const cur = String(data.currency || 'RUB').toUpperCase(), sum = steamSum(o, data);
      const login = String(data[spec.fields?.steam_login || 'account'] ?? '').trim();
      if (!(sum > 0) || (cur === 'USD' ? Math.round(sum * 100) !== sum * 100 : !Number.isInteger(sum))) throw new SupplierError('не удалось определить сумму пополнения');
      if (!login) throw new SupplierError('в заказе не указан логин Steam');
      const rate = Number((await get('/steam-topup/rates'))?.rates?.[cur]);
      if (!(rate > 0)) throw new SupplierError(`нет пополнения в валюте ${cur}`);
      if (sum / rate < 0.15) throw new SupplierError('сумма меньше минимальной ($0.15)');
      // Логин проверяем до оплаты — это бесплатно. Проверка не ответила — не мешает: поставщик проверит логин сам.
      const chk = await resell('POST', '/steam-topup/check-login', { body: { steam_login: login } }).catch(() => null);
      if (chk?.can_refill === false) throw new SupplierError('на этот логин Steam пополнение не пройдёт — проверьте логин в заказе');
      usd = Math.round(sum / rate * (1 - rsSteamDiscount()) * 1e4) / 1e4; name = `Steam, ${cur}`;
      req = { type: 'steam_topup', path: '/steam-topup/order', order: { steam_login: login, currency: cur, amount: String(sum) } };
      break;
    }
    default: throw new SupplierError(`неизвестный тип товара у поставщика: ${spec.kind}`);
  }
  if (!(usd > 0)) throw new SupplierError('не назвал цену');
  let bal = await balP;
  // По кэшу денег не хватает — спросим заново: баланс могли только что пополнить.
  let cachedBalance = cached;
  if (cached && bal != null && bal < usd) {
    try { bal = await rsBalance(prio, true); cachedBalance = false; } catch { /* остаётся кэш */ }
  }
  return { sid: 'resellcodes', cur: 'usd', cmpUsd: usd, costUsd: usd, costRub: usd * rate, costText: usdText(usd), payable: bal == null || bal >= usd,
    balanceUsd: bal, cachedBalance,
    body: { ...req, name } };
}

// Цена закупки у одного поставщика сейчас: { sid, cur, cmpUsd, costRub, costUsd, costText, payable, body }.
// Сравниваем суммы к списанию в рублях по единому курсу на момент запроса.
async function supplierQuote(spec, o, force, rate, preview = false) {
  const sid = spec.supplier;
  if (sid === 'bulkepin') {
    const body = bulkepinRequest(spec, o);
    let q;
    const listed = async () => { const x = await bulkListQuote(spec, rate); return { total_usd: x.cmpUsd, balance: x.balanceUsd }; };
    // Через вход в аккаунт — сразу по прайсу: ради проверки цены почту и пароль покупателя никуда не отправляем.
    if (viaLogin(o)) q = await withRetry(listed, force);
    else try { q = (await withRetry(() => bulkepin('POST', '/quote', body), force)).quote; }
    catch (e) {
      // Если вместо can_pay=false вернули отказ по балансу, сверяем цену
      // фиксированного лота по прайсу. Покупку по такому ответу не запускаем.
      if (e.transient || supplierReason(e) !== 'funds' || spec.kind === 'steam-topup') throw e;
      q = { ...await listed(), can_pay: false };
    }
    const usd = Number(q?.total_usd);
    if (!(usd > 0)) throw new SupplierError('не назвал цену');
    return { sid, cur: 'usd', cmpUsd: usd, costUsd: usd, costRub: usd * rate, costText: usdText(usd), payable: q.can_pay !== false && (q.balance == null || Number(q.balance) >= usd),
      balanceUsd: q.balance == null ? null : Number(q.balance),
      body };
  }
  if (sid === 'lootcodes') {
    // Цена, остаток и поля получателя — у самого варианта; баланс — свободный (за вычетом удержаний под другие заказы).
    // Баланс не узнали — не беда: в случае нехватки LootCodes откажет до удержания (402), и заказ дождётся пополнения.
    const [v, avail] = await Promise.all([
      withRetry(() => lootcodes('GET', `/v1/products/${encodeURIComponent(spec.variant)}`), force)
        .catch(e => { throw e.status === 404 ? new SupplierError('товар пропал у поставщика', { status: 404 }) : e; }),
      lcWallet().catch(() => null),
    ]);
    const topup = !!spec.recipient;
    if (v.delivery_kind !== (topup ? 'direct_topup' : 'code')) throw new SupplierError(`товар у поставщика стал другим (${v.delivery_kind || 'без типа'}) — проверьте привязку`);
    const cents = Number(v.unit_price_cents);
    if (!(cents > 0)) throw new SupplierError('не назвал цену');
    if (!(Number(v.available_quantity) >= 1) || Number(v.min_quantity) > 1) throw new SupplierError('нет в наличии');
    const usd = cents / 100;
    const body = topup
      ? { path: '/v1/topups/orders', order: { lines: [{ variant_id: spec.variant, recipient: preview ? {} : lcRecipient(spec, o, v.recipient_spec), max_unit_price_cents: cents }] } }
      : { path: '/v1/orders', order: { items: [{ variant_id: spec.variant, quantity: 1, max_unit_price_cents: cents }] } };
    return { sid, cur: 'usd', cmpUsd: usd, costUsd: usd, costRub: usd * rate, costText: usdText(usd), payable: avail == null || avail >= cents,
      balanceUsd: avail == null ? null : avail / 100,
      body };
  }
  if (sid === 'byprice') {
    // Цена — для нашего токена (бывает своя), баланс — с учётом кредита. Активации на их стороне кончились —
    // код не покупаем: покупатель не смог бы его активировать, а деньги остались бы у поставщика.
    const [p, power, free] = await Promise.all([
      withRetry(() => byprice('GET', `/products/${encodeURIComponent(spec.product)}`), force)
        .catch(e => { throw e.status === 404 ? new SupplierError('товар пропал у поставщика', { status: 404 }) : e; }),
      bpWallet().catch(() => null),
      actKindOf(o.game_id, o.package_id) ? bpActStock(spec.product).catch(() => null) : null,
    ]);
    const d = p?.data || {};
    if (d.active === false) throw new SupplierError('товар выключен у поставщика');
    const micro = Number(d.price_micro_usdt);
    if (!(micro > 0)) throw new SupplierError('не назвал цену');
    if (free === 0) throw new SupplierError('у поставщика кончились активации — код не покупаем, пока они не появятся');
    const usd = micro / 1e6;
    return { sid, cur: 'usd', cmpUsd: usd, costUsd: usd, costRub: usd * rate, costText: usdText(usd), payable: power == null || power >= micro,
      balanceUsd: power == null ? null : power / 1e6,
      body: { items: [{ product_key: spec.product, quantity: 1 }], allow_backorder: false } };
  }
  if (sid === 'resellcodes') return rsQuote(spec, o, force, rate, preview);
  if (sid !== 'foxreload') throw new SupplierError('неизвестный поставщик');
  const item = preview ? { products: [spec.product], quantity: spec.quantity || 1, note: {} } : foxItem(spec, o);
  const bal = await withRetry(foxBalances, force).catch(() => null);
  const get = async (pid, cur) => {
    const p = await withRetry(() => foxreload('GET', `/api/products/${encodeURIComponent(pid)}`, { currency: cur }), force);
    return String(p?.currency).toLowerCase() === cur && p.price != null ? p : null;
  };
  let why = 'нет в наличии';
  for (const pid of item.products) {
    // Сбой одной валюты не отменяет полученную цену в другой.
    const results = await Promise.allSettled([get(pid, 'usd'), get(pid, 'rub')]);
    const [pu, pr] = results.map(r => r.value);
    const p = pu || pr;
    if (!p) {
      const failed = results.find(r => r.status === 'rejected' && r.reason?.status !== 404);
      if (failed) throw failed.reason;
      why = 'товар пропал у поставщика';
      continue;
    }
    const usdT = pu && foxTotal(foxStockRow(pu), item.quantity), rubT = pr && foxTotal(foxStockRow(pr), item.quantity);
    const pay = foxPayment(usdT, rubT, rate, bal);
    if (!pay) {
      if (!(p.quantity >= item.quantity)) why = 'нет в наличии';
      else if (item.quantity < (p.orderMinQuantity || 1) || (p.orderMaxQuantity && item.quantity > p.orderMaxQuantity)) why = 'сумма вне пределов поставщика';
      else why = 'не назвал цену';
      continue;
    }
    const quote = ({ cur, total, costRub, cmpUsd, payable }) => ({
      sid, cur, cmpUsd, costRub, payable,
      quoteUsd: usdT ? Number(usdT) : null, quoteRub: rubT ? Number(rubT) : null,
      balanceUsd: bal?.usd ?? null, balanceRub: bal?.rub ?? null,
      costUsd: cur === 'usd' ? Number(total) : null,
      costText: cur === 'usd' ? usdText(total) : rubText(total),
      body: { items: [{ itemId: pid, quantity: item.quantity, totalPrice: total, ...(Object.keys(item.note).length ? { note: item.note } : {}) }] },
    });
    return pay.other ? { ...quote(pay), other: quote(pay.other) } : quote(pay);
  }
  throw new SupplierError(why);
}

// До оплаты запрашиваем только прайсы и баланс. /quote у Bulk Epin требует
// данные получателя, поэтому оставляем его для уже оплаченного заказа.
async function bulkListQuote(s, rate) {
  const url = '/offers?kind=' + s.kind + (s.category_id ? '&id=' + encodeURIComponent(s.category_id) : '');
  const [list, bal] = await Promise.all([bulkepin('GET', url), bulkepin('GET', '/balance').catch(() => null)]);
  let usd;
  if (s.kind === 'telegram-stars') usd = Number(list.price_per_star_usd) * s.quantity;
  else {
    const item = list.offers?.find(x => s.kind === 'telegram-premium'
      ? Number(x.months) === Number(s.months) : (x.offer_id || x.card_id) === (s.offer_id || s.card_id));
    if (!item || (item.stock != null && item.stock < 1)) throw new SupplierError('нет в наличии');
    usd = Number(item.price_usd);
  }
  if (!(usd > 0)) throw new SupplierError('не назвал цену');
  return { sid: 'bulkepin', cmpUsd: usd, cur: 'usd', costRub: usd * rate,
    balanceUsd: bal?.balance == null ? null : Number(bal.balance), payable: bal?.balance == null ? null : usd <= Number(bal.balance) };
}

function rememberPrices(o, quotes, rate, at, source) {
  const lot = priceBook.keyOf(o.game_id, o.package_id);
  const best = cheapestCost(quotes);
  if (!best) return null;
  inTx(() => {
    for (const q of quotes) if (!q.error) priceBook.record({
      lot: lot + '|', sid: q.sid, at, source: 'quote', available: true, payable: q.payable, rate,
      usd: q.sid === 'foxreload' ? q.quoteUsd : q.cmpUsd, rub: q.quoteRub, currency: q.cur, cost: q.costRub,
    });
    priceBook.update(o.game_id, o.package_id, cheapestCost(asPaid(quotes)), at, source);
  });
  seoCache.at = 0; // страница игры сразу показывает новую цену
  return best;
}

// Повтор создания после изменения суммы может использовать проверенный
// прайс до 10 секунд. Перед списанием и выставлением счёта проверяем заново.
const pricingRequests = new Map();
async function checkBeforePay(o, { refresh = false } = {}) {
  if (!o.package_id || !supplierAutoOn(o.game_id, o.package_id)) return null;
  const { pick } = supplierLot(o.game_id, o.package_id);
  const specs = supplierSpecs(o.game_id, o.package_id).filter(s => supplierReady(s.supplier) && (!pick || s.supplier === pick));
  if (!specs.length) return null;
  const rate = usdRate(), at = Date.now(), key = priceBook.keyOf(o.game_id, o.package_id);
  const previous = priceBook.current(o.game_id, o.package_id);
  if (!refresh && previous?.source === 'checkout' && at - previous.at < 10_000) return previous.cost;
  const id = key + '|' + (pick || '') + '|' + rate;
  if (pricingRequests.has(id)) return pricingRequests.get(id);
  const run = async () => {
    const quotes = [];
    const all = Promise.all(specs.map(async s => {
      try {
        const [q] = asPaid([s.supplier === 'bulkepin' ? await bulkListQuote(s, rate) : await supplierQuote(s, o, true, rate, true)]);
        if (!(q.costRub > 0 && Number.isFinite(q.costRub))) throw new SupplierError('не назвал цену');
        quotes.push({ sid: q.sid, cur: q.cur, cmpUsd: q.cmpUsd, costRub: q.costRub, quoteUsd: q.quoteUsd, quoteRub: q.quoteRub,
          payable: q.balanceUsd == null && q.balanceRub == null ? null : q.payable });
      } catch (error) { quotes.push({ sid: s.supplier, error }); }
    }));
    let timer;
    try { await Promise.race([all, new Promise(r => { timer = setTimeout(r, 5500); })]); }
    finally { clearTimeout(timer); }
    if (!supplierAutoOn(o.game_id, o.package_id) || supplierLot(o.game_id, o.package_id).pick !== pick || rate !== usdRate()) {
      throw httpError(409, 'Условия изменились. Проверьте сумму ещё раз.', 'PRICE_CHANGED');
    }
    const best = rememberPrices(o, quotes, rate, at, 'checkout');
    if (best) return best.costRub;
    if (quotes.length === specs.length && quotes.every(q => supplierReason(q.error) === 'stock')) {
      throw httpError(409, 'Этот товар закончился. Выберите другой или загляните позже.');
    }
    throw httpError(503, 'Не удалось проверить цену. Деньги не списаны. Повторите через минуту.');
  };
  const request = run().finally(() => pricingRequests.delete(id));
  pricingRequests.set(id, request);
  return request;
}

// sure — закупка точно не прошла. Иначе исход неизвестен: перед новой закупкой админ смотрит в кабинете поставщика.
function supplierFail(o, msg, { alert = true, exhausted = null, sure = !!exhausted } = {}) {
  db.prepare(`UPDATE orders SET sup_status = 'error', sup_error = ?, sup_updated_at = datetime('now') WHERE id = ?`).run(String(msg).slice(0, 500), o.id);
  if (viaLogin(o) && actRow(o.id)) actSave(o.id, { info: { ...actInfo(actRow(o.id)), unsure: !sure } });
  supplierHistory.record(o.id, exhausted ? 'exhausted' : 'stopped',
    exhausted ? { reason: exhausted } : { sid: o.sup_supplier, attempt: o.sup_attempts, reason: supplierReason(msg) },
    alert ? exhausted || 'stopped' : null);
  supLastTry.delete(o.id);
  if (alert) alertAdmin(`Автозакуп ${o.id} (${o.title}): ${msg}. Выдайте вручную или повторите закупку в админке.`);
  return { error: msg };
}
// Недостаток наших средств — повод пополнить конкретный кошелёк, а не менять поставщика.
function supplierFunds(o, { sid, cur, costUsd, costRub, balanceUsd, balanceRub }) {
  const rub = cur === 'rub', amount = rub ? costRub : costUsd, balance = rub ? balanceRub : balanceUsd;
  const money = n => Number(n).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
    + (rub ? ' ₽' : sid === 'byprice' ? ' USDT' : ' USD');
  const need = amount > 0 ? `. Для заказа нужно ${money(amount)}` : '';
  const short = balance != null && balance < amount
    ? `, есть ${money(balance)}. Пополните на ${money(Math.ceil((amount - balance) * 100 - 1e-9) / 100)} или больше`
    : '. Проверьте и пополните баланс';
  return supplierFail(o, `${supplierName(sid)}: не хватает средств на балансе${need}${short}`, { exhausted: 'funds' });
}

// Только подтверждённый отказ до списания или после возврата. Неопределённый исход сюда не попадает.
function supplierDeclined(o, inPlan, msg, error = msg) {
  const reason = supplierReason(error);
  // Отказали на запрос с почтой и паролем покупателя, и не из-за денег, цены или наличия — похоже, дело в них.
  const login = !!error?.withLogin && ['details', 'error'].includes(reason);
  if (!inPlan && reason !== 'funds' && !login) return supplierFail(o, `${supplierName(o.sup_supplier)}: ${msg}`, { sure: true });
  supplierHistory.record(o.id, 'declined', { sid: o.sup_supplier, attempt: o.sup_attempts, reason });
  if (reason === 'funds') return supplierFunds(o, {
    sid: o.sup_supplier, cur: o.sup_cur, costUsd: o.sup_cost_usd, costRub: o.sup_cost_rub,
  });
  if (!inPlan) return loginRefused(o, `${supplierName(o.sup_supplier)}: ${msg}`);
  db.prepare(`UPDATE orders SET sup_status = 'error', sup_error = ?, sup_updated_at = datetime('now') WHERE id = ? AND sup_status = 'creating'`)
    .run(String(msg).slice(0, 500), o.id);
  supLastTry.delete(o.id);
  return { fallback: msg, login };
}
// Сбой связи: заказ остаётся «creating», фоновая проверка повторит через минуту с тем же ключом.
function supplierRetry(o, msg) {
  const error = `повторим: ${msg}`.slice(0, 500);
  db.prepare('UPDATE orders SET sup_error = ? WHERE id = ?').run(error, o.id);
  if (o.sup_error !== error) supplierHistory.record(o.id, 'retry', { sid: o.sup_supplier, attempt: o.sup_attempts, reason: supplierReason(msg) });
  return { retry: msg };
}

// Цены у всех поставщиков сразу. Когда готова первая, остальных ждём не дольше 15 секунд: медленный поставщик
// не задерживает закупку у других (цену спрашиваем только для сравнения — денег это не стоит).
async function quoteAll(specs, o, force, rate) {
  const out = specs.map(s => ({ sid: s.supplier, error: new SupplierError('не ответил за 15 секунд', { transient: true }) }));
  let first;
  const firstOk = new Promise(r => { first = r; });
  const all = Promise.all(specs.map((spec, i) => supplierQuote(spec, o, force, rate)
    .then(q => { out[i] = q; first(); }, error => { out[i] = { sid: spec.supplier, error }; })));
  await Promise.race([all, firstOk.then(() => Promise.race([all, new Promise(r => setTimeout(r, 15e3).unref())]))]);
  return out.slice(); // опоздавшие ответы сюда уже не попадут
}

// Заказ LootCodes по нашему ключу (он же partner_reference): прошлая попытка могла создать его, а мы не узнали номер.
async function lcByRef(key) {
  const r = await lootcodes('GET', `/v1/orders?partner_reference=${encodeURIComponent(key)}`);
  if (!Array.isArray(r?.data)) throw new SupplierError('непонятный ответ на поиск заказа');
  return r.data.find(x => x?.partner_reference === key && x.order_id) || null;
}

// Закупить товар у поставщика по оплаченному заказу. force — ручной запуск из админки (без проверки «автозакуп выкл.» и убытка),
// only — только у этого поставщика (иначе — как настроено для товара: у выбранного или у того, у кого дешевле).
async function supplierFulfill(orderId, { force = false, only = null } = {}) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o) return { error: 'заказ не найден' };
  if (adjustments.locked(orderId)) return { skipped: 'Закупка приостановлена до решения покупателя или возврата.' };
  if (!['paid', 'processing'].includes(o.status)) return { skipped: 'Заказ не в статусе «Оплачен»/«В работе».' };
  if (o.sup_status === 'completed') return { skipped: 'Заказ уже закуплен у поставщика.' };
  if (SUP_ACTIVE.includes(o.sup_status) || supBusy.has(o.id)) return { skipped: 'Закупка уже идёт.' };
  // Пополнить через вход в аккаунт без почты и пароля нельзя: просим их у покупателя, закупка начнётся, когда они придут.
  const login = viaLogin(o);
  if (login && !gameLogins.has(o.id)) {
    if (loginUnsure(o)) return { skipped: 'Почты и пароля покупателя у сервера уже нет, а прошлая закупка могла пройти. Проверьте её в кабинете поставщика. Если не прошла, нажмите «Попросить ещё раз».' };
    loginAsk(o, LOGIN_LOST);
    return { skipped: 'Ждём от покупателя почту и пароль от аккаунта. Закупка начнётся сама, как только они появятся.' };
  }
  const all = supplierSpecs(o.game_id, o.package_id);
  const skip = (reason, skipped) => {
    supplierHistory.record(o.id, 'skipped', { reason, force }, force ? null : 'manual');
    return { skipped };
  };
  if (!all.length) return skip('manual', 'Этот товар не привязан к поставщику — выдаётся вручную.');
  const pick = only || supplierLot(o.game_id, o.package_id).pick;
  const specs = pick ? all.filter(s => s.supplier === pick) : all;
  if (!specs.length) return skip('unmapped', `Этого товара нет у ${supplierName(pick)}.`);
  const ready = specs.filter(s => supplierReady(s.supplier));
  if (!ready.length) return skip('disabled', `Не задан API-ключ поставщика ${specs.map(s => supplierName(s.supplier)).join(', ')}.`);
  if (!force && !supplierAutoOn(o.game_id, o.package_id)) return skip('off', 'Автозакуп для товара выключен.');

  supBusy.add(o.id);
  try {
    // Админ повторяет закупку с теми же данными — у покупателя их пока не спрашиваем.
    if (login && actRow(o.id)?.state === 'wait') actSave(o.id, { state: 'queued', info: {} });
    // Сначала проверяем уже оплаченные коды. Прямой выбор поставщика
    // оператором и заказы с начатой закупкой в этот путь не попадают.
    const gift = !force && !only && specs.find(s=>s.supplier==='resellcodes' && s.kind==='giftcards');
    const useStock = () => {
      if (!gift) return null;
      const used = codeStock.claim(o,gift);
      if (used) {
        refTouch(o.id);
        notifyCustomerOrderStatus(db.prepare('SELECT * FROM orders WHERE id=?').get(o.id),'done').catch(()=>{});
      }
      return used;
    };
    const fromStock = useStock();
    if (fromStock) return fromStock;
    // Прошлая попытка у LootCodes закончилась без номера заказа (конфликт ключа, незнакомая ошибка, закупку остановили):
    // сначала ищем её заказ по ключу — если он у них есть, берём его, а не покупаем второй раз.
    if (o.sup_supplier === 'lootcodes' && o.sup_status === 'error' && o.sup_key && !o.sup_order_id && LOOTCODES_ON) {
      let lo;
      try { lo = await lcByRef(o.sup_key); } catch (e) {
        return { error: `не удалось проверить у LootCodes прошлую попытку ${o.sup_key}: ${e.message}. Повторите чуть позже` };
      }
      if (lo && lo.status !== 'failed') {
        const won = db.prepare(`UPDATE orders SET sup_status = 'processing', sup_order_id = ?, sup_error = NULL, sup_updated_at = datetime('now')
          WHERE id = ? AND sup_status = 'error' AND sup_order_id IS NULL`).run(lo.order_id, o.id);
        if (!won.changes) return { skipped: 'Закупка уже идёт.' };
        logAdmin({ name: 'Автозакуп' }, 'suppliers.found', o.id, `LootCodes: нашёлся заказ ${lo.order_id} прошлой попытки ${o.sup_key} — второй не покупали`);
        supplierHistory.record(o.id, 'found', { sid: o.sup_supplier, attempt: o.sup_attempts });
        supplierAccepted(o, lo.order_id);
        let so;
        try { so = await lcState({ kind: lcKind(o), ...lo }); } catch { so = { ...lcNorm({ kind: lcKind(o), ...lo }), status: 'processing' }; }
        await applySupplierOrder(o.id, so);
        return { ok: true, found: true, supplierOrderId: lo.order_id };
      }
    }
    // Прошлая попытка ушла к ReSellCodes, но чем кончилась, так и не узнали (за 10 минут заказ у них не нашёлся): ищем ещё раз —
    // если он всё же появился, берём его, а не покупаем второй раз (у кого бы ни покупали теперь).
    const rsReq = o.sup_supplier === 'resellcodes' && o.sup_status === 'error' && !o.sup_order_id && RESELL_KEY ? parseJson(o.sup_request, {}) : null;
    if (rsReq?.sent) {
      let ro;
      try { ro = await rsExclusive(() => rsSearch(o, rsReq)); } catch (e) {
        return { error: `не удалось проверить у ReSellCodes прошлую попытку: ${e.message}. Повторите чуть позже` };
      }
      if (ro) {
        const won = db.prepare(`UPDATE orders SET sup_status = 'creating', sup_error = NULL, sup_updated_at = datetime('now')
          WHERE id = ? AND sup_status = 'error' AND sup_order_id IS NULL`).run(o.id);
        if (!won.changes) return { skipped: 'Закупка уже идёт.' };
        logAdmin({ name: 'Автозакуп' }, 'suppliers.found', o.id, `ReSellCodes: нашёлся заказ №${ro.number} прошлой попытки — второй не покупали`);
        supplierHistory.record(o.id, 'found', { sid: o.sup_supplier, attempt: o.sup_attempts });
        const r = await rsAccept(o, ro, false);
        return r.error ? r : { ok: true, found: true, supplierOrderId: String(ro.number) };
      }
    }
    // Сначала цена, затем возможность оплатить именно это предложение.
    const rate = usdRate(), quoteAt = Date.now();
    const quotes = await quoteAll(ready, o, force, rate);
    // Пока загружали цены, отдельная закупка могла завершиться.
    if (gift && supplierAutoOn(o.game_id,o.package_id) && !adjustments.locked(o.id) && supplierLot(o.game_id,o.package_id).pick===pick) {
      const arrived = useStock();
      if (arrived) return arrived;
    }
    if (o.package_id && !force) rememberPrices(o, quotes, rate, quoteAt, 'paid');
    const { go, waiting, snapshot } = planPurchase({ quotes, suppliers: all.map(s => s.supplier), pick, force,
      amount: o.amount, feePct: shopFeeFor(o.pay_method), rate, maxLossPct: supMaxLossPct(), supplement: adjustments.extra(o.id), sponsored: o.ny_budget + o.ny_bonus,
      overrun: o.package_id ? 0 : o.ny_budget / 4 }); // приз «100 ₽ в Steam» обходится дороже 100 ₽
    supplierHistory.record(o.id, 'quotes', snapshot);
    const why = [];
    for (const offer of snapshot.offers) {
      const q = quotes.find(x => x.sid === offer.sid);
      if (!q) continue;
      const nm = supplierName(q.sid);
      if (q.error) why.push(`${nm}: ${q.error.transient ? 'не удалось узнать цену — ' : ''}${q.error.message}`);
      else if (offer.reason === 'loss') why.push(`${nm}: закупка в убыток — ${q.costText}, после комиссии остаётся ${rubText(snapshot.net)}, убыток ${rubText(-offer.profit)}`);
    }
    let refused = false;
    for (let i = 0; i < go.length; i++) {
      const r = await supplierStart(o.id, go[i], i < go.length - 1 || !!waiting);
      if (!r.fallback) return r;
      refused ||= r.login;
      why.push(`${supplierName(go[i].sid)}: ${r.fallback}`);
    }
    if (refused) return loginRefused(o, why.join('; '));
    if (waiting) return supplierFunds(o, waiting);
    const exhausted = !go.length && snapshot.offers[0]?.reason === 'loss' ? 'loss' : 'exhausted';
    const failure = supplierFail(o, why.join('; ') || 'нет подходящего поставщика', { exhausted });
    if (exhausted === 'loss' && !force && !o.ny_award && o.amount>0) {
      const best = cheapestCost(asPaid(quotes));
      if (best?.payable) adjustments.propose(o.id, Math.ceil(best.costRub - snapshot.net - 1e-9));
    }
    return failure;
  } finally { supBusy.delete(o.id); }
}

// Занять заказ под закупку у поставщика из supplierQuote и создать у него заказ. more — после него есть кого попробовать.
async function supplierStart(orderId, q, more) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const attempt = (o.sup_attempts || 0) + 1;
  const key = `${SUP_KEY_PREFIX}-${o.id}-${attempt}`;
  // Ключ идемпотентности: у Bulk Epin и FoxReload — в теле, у LootCodes — в заголовке (и как partner_reference — для поиска в их кабинете),
  // у ByPrice — только в заголовке. У ReSellCodes ключа нет — у нас он только метка попытки.
  const req = q.sid === 'foxreload' ? { cur: q.cur, body: { ...q.body, idempotencyKey: key } }
    : q.sid === 'lootcodes' ? { path: q.body.path, order: { partner_reference: key, ...q.body.order } }
    : q.sid === 'byprice' ? { order: q.body } : q.sid === 'resellcodes' ? { ...q.body } : { ...q.body, idempotency_key: key };
  const claimed = db.prepare(`UPDATE orders SET sup_supplier = ?, sup_status = 'creating', sup_key = ?, sup_request = ?, sup_attempts = ?, sup_order_id = NULL,
      sup_error = NULL, sup_cost_usd = ?, sup_cost_rub = ?, sup_cur = ?, sup_started_at = datetime('now'), sup_updated_at = datetime('now')
    WHERE id = ? AND (sup_status IS NULL OR sup_status NOT IN ('creating', 'pending', 'processing'))`)
    .run(q.sid, key, JSON.stringify(req), attempt, q.costUsd ?? null, Math.round(q.costRub * 100) / 100, q.cur, o.id);
  if (!claimed.changes) return { skipped: 'Закупка уже идёт.' };
  supplierHistory.record(o.id, 'start', { sid: q.sid, attempt, cur: q.cur, costUsd: q.costUsd, costRub: q.costRub });
  return supplierCreate(o.id, { inPlan: true, more });
}

// Как найти в кабинете поставщика заказ этой попытки: по нашему ключу, а у ReSellCodes ключа нет — среди последних заказов.
const supWhere = o => o.sup_supplier === 'resellcodes' ? 'среди последних заказов' : `с ключом ${o.sup_key}`;

// Создать (и у FoxReload — оплатить) заказ у поставщика. Повтор после обрыва — с тем же ключом: поставщик вернёт тот же заказ.
// inPlan — вызов из supplierFulfill: отказ до списания денег отдаём ему ({ fallback }), он попробует следующего поставщика.
// more — следующий есть: тогда и при сбое связи с FoxReload (до оплаты) сразу уходим к нему.
async function supplierCreate(orderId, { inPlan = false, more = false } = {}) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o || o.sup_status !== 'creating') return { skipped: 'state' };
  const nm = supplierName(o.sup_supplier);
  if (!['paid', 'processing'].includes(o.status)) {
    if (o.sup_supplier === 'foxreload') foxDrop(o).catch(() => {});
    alertAdmin(`Заказ ${o.id} (${o.title}) перевели в «${ORDER_STATUS_RU[o.status] || o.status}», пока шла закупка у ${nm} — закупку остановили. Связь с поставщиком обрывалась: проверьте в его кабинете, не создан ли заказ ${supWhere(o)}.`);
    return supplierFail(o, `заказ в статусе «${ORDER_STATUS_RU[o.status] || o.status}» — закупку остановили. Проверьте в кабинете ${nm} заказ ${supWhere(o)}`, { alert: false });
  }
  supLastTry.set(o.id, Date.now());
  return o.sup_supplier === 'foxreload' ? foxCreate(o, inPlan, more) : o.sup_supplier === 'lootcodes' ? lcCreate(o, inPlan)
    : o.sup_supplier === 'byprice' ? bpCreate(o, inPlan) : o.sup_supplier === 'resellcodes' ? rsCreate(o, inPlan, more) : bulkepinCreate(o, inPlan);
}

// Bulk Epin: создание заказа сразу списывает деньги.
async function bulkepinCreate(o, inPlan) {
  const req = JSON.parse(o.sup_request);
  let r;
  // Повторить тот же запрос не с чем, а заказ мог и создаться: искать его по ключу Bulk Epin не умеет — смотрит админ.
  if (!loginFill(o, req.params.fields)) {
    return supplierFail(o, `Bulk Epin: сайт перезапустился во время закупки, почта и пароль покупателя стёрты. Проверьте в кабинете поставщика заказ с ключом ${o.sup_key}`);
  }
  try { r = await bulkepin('POST', '/orders', req).catch(loginError(o, true)); } catch (e) {
    if (e.transient) return supplierRetry(o, e.message);
    // Отказы из документации (нет денег, неверные данные) — заказ не создан, деньги не списаны. Другой ответ, например 409, этого не обещает.
    if (e instanceof SupplierError && [400, 401, 402, 403, 404, 422].includes(e.status)) {
      return supplierDeclined(o, inPlan, `отклонил заказ: ${e.message}`, e);
    }
    return supplierFail(o, `Bulk Epin: ${e.message}. Проверьте в кабинете поставщика заказ с ключом ${o.sup_key}`);
  }
  // Статус не пишем здесь — переход из 'creating' целиком обрабатывает applySupplierOrder (в т.ч. сразу «completed»).
  const usd = Number(r.order.total_usd) || null;
  db.prepare(`UPDATE orders SET sup_order_id = ?, sup_cost_usd = COALESCE(?, sup_cost_usd), sup_cost_rub = COALESCE(?, sup_cost_rub), sup_error = NULL,
    sup_updated_at = datetime('now') WHERE id = ?`).run(r.order.id, usd, usd && Math.round(usd * usdRate() * 100) / 100, o.id);
  supplierAccepted(o, r.order.id);
  await applySupplierOrder(o.id, beNorm(r.order));
  return { ok: true, supplierOrderId: r.order.id };
}

// FoxReload: заказ создаётся неоплаченным (status active) — это бесплатно; деньги списывает только /pay.
async function foxCreate(o, inPlan, more) {
  const req = JSON.parse(o.sup_request);
  const giveUp = (msg, error) => supplierDeclined(o, inPlan, msg, error);
  let fo;
  if (!o.sup_order_id) {
    // Почта и пароль покупателя стёрты (сайт перезапустился во время закупки): создать заказ заново нельзя, но он мог успеть появиться.
    const lost = !loginFill(o, req.body.items[0].note);
    let exists = lost;
    if (!lost) try { fo = await foxreload('POST', '/api/orders/', { body: req.body, currency: req.cur }).catch(loginError(o, true)); } catch (e) {
      if (e.code !== 'ORDER_ALREADY_EXISTS') {
        // До оплаты денег не списано: при отказе — к следующему поставщику; при сбое связи — тоже, если он есть, иначе повторим.
        if (e.transient && !(inPlan && more)) return supplierRetry(o, e.message);
        if (e.transient) await foxDropOrphan(o);
        return giveUp(`не принял заказ: ${e.message}`, e);
      }
      exists = true;
    }
    if (exists) {
      try { fo = await foxByKey(o); } catch (e) { return supplierRetry(o, e.message); }
      if (!fo && lost) return loginRefused(o, 'FoxReload: сайт перезапустился до создания заказа', LOGIN_LOST);
      const it = fo?.items?.[0], want = req.body.items[0];
      if (!fo || it?.product?.id !== want.itemId || Number(it?.quantity) !== want.quantity) {
        return supplierFail(o, `FoxReload: заказ с ключом ${o.sup_key} уже есть, но он не на этот товар — проверьте в кабинете поставщика`);
      }
    }
    db.prepare(`UPDATE orders SET sup_order_id = ?, sup_updated_at = datetime('now') WHERE id = ?`).run(fo.id, o.id);
  } else {
    try { fo = await foxGetOrder(o); } catch (e) { return supplierRetry(o, e.message); }
  }
  if (fo.status === 'cancelled') return giveUp(`заказ отменён: ${(viaLogin(o) ? '' : foxNorm(fo).error) || 'не оплачен'}`);
  const cancel = () => foxreload('POST', `/api/orders/${encodeURIComponent(fo.id)}/cancel`).catch(() => {});
  if (fo.status === 'active') {
    // Пока FoxReload создавал закупку, покупателю могли вернуть деньги. За закрытый заказ не платим.
    const { status } = db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id);
    if (!['paid', 'processing'].includes(status)) {
      await cancel();
      return supplierFail(o, `FoxReload: заказ уже в статусе «${ORDER_STATUS_RU[status] || status}» — закупку не оплатили`, { alert: false, sure: true });
    }
    try { await foxreload('POST', `/api/orders/${encodeURIComponent(fo.id)}/pay`).catch(loginError(o)); } catch (e) {
      // Обрыв связи: неизвестно, прошла ли оплата. Следующая проверка посмотрит заказ и, если он не оплачен, оплатит.
      if (e.transient) return supplierRetry(o, e.message);
      if (e.code !== 'ORDER_PAYMENT_ALREADY_CREATED') {
        let now;
        try { now = await foxGetOrder(o, fo.id); } catch (e2) { return supplierRetry(o, e2.message); }
        if (now.status === 'active' || now.status === 'cancelled') {
          // Оплата не прошла (например, не хватило баланса) — деньги не списаны. Неоплаченный заказ отменяем.
          if (now.status === 'active') await cancel();
          return giveUp(e.message, e);
        }
        fo = now;
      }
    }
    try { fo = await foxGetOrder(o, fo.id); } catch { /* статус узнаем при следующей проверке */ }
  }
  // Оплата прошла: дальше — как с любым принятым заказом.
  db.prepare(`UPDATE orders SET sup_error = NULL WHERE id = ?`).run(o.id);
  supplierAccepted(o, fo.id);
  const n = foxNorm(fo);
  if (n.status === 'creating') n.status = 'processing';
  await applySupplierOrder(o.id, n);
  return { ok: true, supplierOrderId: fo.id };
}

// Отменить у FoxReload наш неоплаченный заказ этой попытки (если он есть). Оплаченный не трогаем.
async function foxDrop(o) {
  const fo = o.sup_order_id ? await foxGetOrder(o) : await foxByKey(o);
  if (fo?.status === 'active') await foxreload('POST', `/api/orders/${encodeURIComponent(fo.id)}/cancel`);
}
// Связь оборвалась на создании заказа: он мог у FoxReload создаться (неоплаченным — денег это не стоит).
// Отменяем его до перехода к другому поставщику; не вышло за 10 секунд — ещё раз через минуту.
// Если FoxReload недоступен и тогда, неоплаченный заказ он сам отменит через 30 минут.
async function foxDropOrphan(o) {
  const done = foxDrop(o).then(() => true, () => false);
  const ok = await Promise.race([done, new Promise(r => setTimeout(r, 10e3, false))]);
  if (!ok) setTimeout(() => foxDrop(o).catch(e => console.error(`foxreload: не отменён заказ с ключом ${o.sup_key}:`, e.message)), 60e3).unref();
}

// LootCodes: создание заказа сразу удерживает деньги на балансе. Повтор после обрыва — с тем же Idempotency-Key: вернёт тот же заказ.
async function lcCreate(o, inPlan) {
  const req = JSON.parse(o.sup_request);
  let lo;
  try { lo = await lootcodes('POST', req.path, { body: req.order, idem: o.sup_key }); } catch (e) {
    // Сбой связи, 5xx, 429, неполный ответ: заказ мог создаться — повторим с тем же ключом, LootCodes вернёт его же.
    if (e.transient) return supplierRetry(o, e.message);
    // Отказ до удержания денег (нет денег, цена выросла, нет в наличии, получатель не прошёл проверку) — заказа нет.
    if (e instanceof SupplierError && LC_NO_HOLD.has(e.code)) {
      return supplierDeclined(o, inPlan, `отклонил заказ: ${e.message}`, e);
    }
    // Конфликт ключа (заказ с ним у них уже есть) или незнакомая ошибка: к другому не идём — решает админ.
    // Повторная закупка сначала поищет заказ этой попытки по ключу (supplierFulfill).
    return supplierFail(o, `LootCodes: ${e.message}. Проверьте в кабинете поставщика заказ ${o.sup_key}`);
  }
  if (!lo?.order_id) return supplierRetry(o, 'не вернул номер заказа'); // повтор с тем же ключом вернёт заказ, если он есть
  const usd = Number(lo.total_cents) > 0 ? Number(lo.total_cents) / 100 : null;
  db.prepare(`UPDATE orders SET sup_order_id = ?, sup_cost_usd = COALESCE(?, sup_cost_usd), sup_cost_rub = COALESCE(?, sup_cost_rub), sup_error = NULL,
    sup_updated_at = datetime('now') WHERE id = ?`).run(lo.order_id, usd, usd && Math.round(usd * usdRate() * 100) / 100, o.id);
  // failed уже в ответе на создание (товар кончился, пока оформляли): удержание снято, денег не списано — можно к другому.
  if (lo.status === 'failed') {
    const why = lo.failure_reason || 'без объяснения причины';
    return supplierDeclined(o, inPlan, `не выполнил заказ: ${why}`);
  }
  supplierAccepted(o, lo.order_id);
  let so;
  lo = { kind: lcKind(o), ...lo };
  try { so = await lcState(lo); } catch { so = { ...lcNorm(lo), status: 'processing' }; } // коды заберёт следующая проверка
  await applySupplierOrder(o.id, so);
  return { ok: true, supplierOrderId: lo.order_id };
}

// ByPrice: создание заказа сразу списывает деньги и обычно тут же отдаёт код. Повтор после обрыва — с тем же Idempotency-Key.
async function bpCreate(o, inPlan) {
  const req = JSON.parse(o.sup_request);
  let r;
  try { r = await byprice('POST', '/orders', { body: req.order, idem: o.sup_key }); } catch (e) {
    // Сбой связи, 5xx, 429, неполный ответ: заказ мог создаться — повторим с тем же ключом, ByPrice вернёт его же.
    if (e.transient) return supplierRetry(o, e.message);
    // Отказ до списания (нет денег, нет товара, неверный запрос или токен) — заказа нет.
    if (e instanceof SupplierError && BP_NO_HOLD.has(e.code)) {
      return supplierDeclined(o, inPlan, `отклонил заказ: ${e.message}`, e);
    }
    return supplierFail(o, `ByPrice: ${e.message}. Проверьте в кабинете поставщика, нет ли заказа по ${o.id}`);
  }
  const bo = r?.data;
  if (!bo?.public_id) return supplierRetry(o, 'не вернул номер заказа'); // повтор с тем же ключом вернёт заказ, если он есть
  const usd = Number(bo.total_micro) > 0 ? Number(bo.total_micro) / 1e6 : null;
  db.prepare(`UPDATE orders SET sup_order_id = ?, sup_cost_usd = COALESCE(?, sup_cost_usd), sup_cost_rub = COALESCE(?, sup_cost_rub), sup_error = NULL,
    sup_updated_at = datetime('now') WHERE id = ?`).run(bo.public_id, usd, usd && Math.round(usd * usdRate() * 100) / 100, o.id);
  supplierAccepted(o, bo.public_id);
  let so;
  try { so = await bpState(bo); } catch { so = { ...bpNorm(bo), status: 'processing' }; } // код заберёт следующая проверка
  await applySupplierOrder(o.id, so);
  return { ok: true, supplierOrderId: bo.public_id };
}

// ReSellCodes: создание заказа сразу списывает деньги, а ключа идемпотентности у них нет — повтор после обрыва купил бы второй раз.
// Поэтому: заказы к ним — по одному; перед созданием запоминаем номер их последнего заказа (mark) и время отправки (sent).
// Исход неизвестен (обрыв, 5xx, неполный ответ, сервер перезапустился посреди запроса) — заново не отправляем, а ищем свой заказ
// в их списке: номер больше mark, тот же товар и получатель, не привязан к другому нашему заказу. Нашёлся — берём его;
// нет 10 минут — решает админ (повторная закупка сначала ещё раз поищет).
let rsLock = Promise.resolve();
function rsExclusive(fn) {
  const p = rsLock.then(fn, fn);
  rsLock = p.catch(() => {});
  return p;
}
const RS_SETTLE_MS = 10 * 60e3;
const rsSave = (id, req) => db.prepare('UPDATE orders SET sup_request = ? WHERE id = ?').run(JSON.stringify(req), id);
async function rsCreate(o, inPlan, more) {
  return rsExclusive(async () => {
    o = db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id);
    if (!o || o.sup_status !== 'creating') return { skipped: 'state' };
    const req = parseJson(o.sup_request, {});
    if (!req.path || !req.order) return supplierFail(o, 'ReSellCodes: нет данных заказа для поставщика — повторите закупку');
    if (req.sent) return rsSettle(o, req);
    // Ничего не отправлено: при отказе или сбое — к следующему поставщику (если он есть), иначе повторим позже.
    const notSent = (e, what) => e.transient
      ? (inPlan && more ? supplierDeclined(o, inPlan, `временно недоступен: ${e.message}`, e) : supplierRetry(o, e.message))
      : supplierDeclined(o, inPlan, `отклонил ${what}: ${e.message}`, e);
    let mark;
    try {
      const r = await resell('GET', '/orders?limit=1');
      if (!Array.isArray(r?.data)) throw new SupplierError('непонятный ответ на список заказов', { transient: true });
      mark = Number(r.data[0]?.number) || 0;
    } catch (e) { return notSent(e, 'запрос'); }
    // Отметку «отправлен» пишем до запроса: если сервер упадёт посреди него, следующая проверка будет искать, а не покупать снова.
    rsSave(o.id, { ...req, mark, sent: Date.now() });
    let ro;
    try { ro = await resell('POST', req.path, { body: req.order }); } catch (e) {
      if (e.unknown) return supplierRetry(o, `${e.message} — ищем заказ у поставщика`);
      // Отказ (4xx) или лимит запросов (429) — заказа нет, денег не списано.
      rsSave(o.id, { ...req, mark, sent: null });
      return notSent(e, 'заказ');
    } finally { rsCache.balAt = 0; }
    if (!(Number(ro?.number) > 0)) return supplierRetry(o, 'не вернул номер заказа — ищем его у поставщика');
    return rsAccept(o, ro, inPlan);
  });
}
// Исход отправленного заказа неизвестен: ищем его у поставщика.
async function rsSettle(o, req) {
  let found;
  try { found = await rsSearch(o, req); } catch (e) { return supplierRetry(o, `не удалось проверить, создан ли заказ: ${e.message}`); }
  if (found) {
    logAdmin({ name: 'Автозакуп' }, 'suppliers.found', o.id, `ReSellCodes: связь обрывалась на создании, заказ нашёлся — №${found.number}, второй не покупали`);
    return rsAccept(o, found, false);
  }
  if (Date.now() - Number(req.sent) < RS_SETTLE_MS) return supplierRetry(o, 'связь оборвалась при создании заказа — ищем его у поставщика');
  return supplierFail(o, 'ReSellCodes не ответил на создание заказа, и за 10 минут заказ у них не появился — скорее всего, он не создан. '
    + 'Проверьте последние заказы в кабинете ReSellCodes. Кнопка «Закупить» сначала ещё раз поищет его и второй раз не купит, если найдёт');
}
// Наш заказ у ReSellCodes, отправленный после mark: номер больше, тот же товар и получатель, не занят другим нашим заказом.
async function rsSearch(o, req) {
  const taken = new Set(db.prepare(`SELECT sup_order_id FROM orders WHERE sup_supplier = 'resellcodes' AND sup_order_id IS NOT NULL AND id != ?
    UNION SELECT supplier_order FROM supplier_code_stock WHERE supplier='resellcodes'`)
    .all(o.id).map(r => String(r.sup_order_id)));
  const mark = Number(req.mark) || 0, nums = [];
  let cursor = null;
  for (let page = 0; page < 5; page++) {
    const r = await resell('GET', `/orders?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    if (!Array.isArray(r?.data)) throw new SupplierError('непонятный ответ на список заказов');
    for (const x of r.data) if (Number(x?.number) > mark && !taken.has(String(x.number)) && (x.channel == null || x.channel === 'api')) nums.push(Number(x.number));
    if (!r.has_more || r.next_cursor == null || r.data.some(x => Number(x?.number) <= mark)) break;
    cursor = r.next_cursor;
  }
  // В списке не всё о заказе — каждого кандидата (их единицы) смотрим целиком, от старых к новым.
  for (const n of [...new Set(nums)].sort((a, b) => a - b).slice(0, 10)) {
    const x = await resell('GET', `/orders/${n}`);
    if (rsSame(x, req)) return x;
  }
  return null;
}
const rsUser = s => String(s ?? '').trim().replace(/^@/, '').toLowerCase();
const rsText = s => String(s ?? '').trim().toLowerCase();
function rsSame(x, req) {
  const b = req.order || {};
  if (!x || x.type !== req.type) return false;
  switch (req.type) {
    case 'gift_card': return x.category_id === b.category_id && x.card_id === b.card_id && Number(x.quantity) === b.quantity;
    case 'game_topup': return !!x.offer_name && rsText(x.offer_name) === rsText(req.name)
      && (!req.catName || !x.category_name || rsText(x.category_name) === rsText(req.catName))
      && !!x.fields && typeof x.fields === 'object' && Object.entries(b.fields || {}).every(([k, v]) => String(x.fields[k] ?? '').trim() === v);
    case 'steam_topup': return rsUser(x.steam_login) === rsUser(b.steam_login) && x.currency === b.currency && Number(x.amount) === Number(b.amount);
    case 'telegram_stars': return rsUser(x.telegram_username) === rsUser(b.telegram_username) && Number(x.stars) === b.quantity;
    case 'telegram_premium': return rsUser(x.telegram_username) === rsUser(b.telegram_username) && Number(x.months) === b.months;
  }
  return false;
}
// Заказ у ReSellCodes есть: привязываем. Деньги вернулись сразу (refund) — можно к другому поставщику.
async function rsAccept(o, ro, inPlan) {
  const so = rsNorm(ro);
  if (codeStock.reservedForAnother(so.id,o.id)) {
    return supplierFail(o, 'ReSellCodes вернул номер отдельной закупки из резерва. Проверьте заказ вручную.');
  }
  db.prepare(`UPDATE orders SET sup_order_id = ?, sup_cost_usd = COALESCE(?, sup_cost_usd), sup_cost_rub = COALESCE(?, sup_cost_rub), sup_error = NULL,
    sup_updated_at = datetime('now') WHERE id = ?`).run(so.id, so.costUsd, so.costUsd && Math.round(so.costUsd * usdRate() * 100) / 100, o.id);
  if (so.status === 'refunded') {
    return supplierDeclined(o, inPlan, `вернул деньги, не выполнив заказ №${so.id}: ${so.error || 'без объяснения причины'}`);
  }
  supplierAccepted(o, so.id);
  await applySupplierOrder(o.id, so);
  return { ok: true, supplierOrderId: so.id };
}

// Поставщик принял заказ (деньги у него списаны): наш заказ — «В работе». У товара с активацией на сайте
// покупателю напишем, когда придёт код: тогда уже можно активировать.
function supplierAccepted(o, supOrderId) {
  supplierHistory.record(o.id, 'accepted', { sid: o.sup_supplier, attempt: o.sup_attempts, supplierOrderId: String(supOrderId) });
  if (moveStatus(o.id, ['paid'], 'processing') && (viaLogin(o) || !actKindOf(o.game_id, o.package_id))) notifyCustomerOrderStatus(o, 'processing').catch(() => {});
  const now = db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id)?.status;
  if (!['paid', 'processing'].includes(now)) {
    alertAdmin(`Заказ ${o.id} (${o.title}) перевели в «${ORDER_STATUS_RU[now] || now}», пока ${supplierName(o.sup_supplier)} создавал закупку ${supOrderId}. Если товар придёт, он останется у заказа для вас — покупателю код не откроется. При необходимости отмените закупку в кабинете поставщика.`);
  }
}

// Заказ поставщика в общем виде: { id, status (как у Bulk Epin), raw, codes, error, costUsd }.
const beNorm = so => ({ id: so.id, status: so.status, raw: so.status, codes: so.codes, error: so.error || null, costUsd: so.total_usd ?? null });
const FOX_STATUS = { active: 'creating', paid: 'processing', processing: 'processing', action_required: 'processing', completed: 'completed', failed: 'failed', refunded: 'refunded', cancelled: 'cancelled' };
function foxNorm(fo) {
  const items = Array.isArray(fo.items) ? fo.items : [];
  const cancel = { payment_failure: 'оплата не прошла', payment_expiration: 'не оплачен вовремя', user_request: 'отменён' }[fo.cancelReason];
  return {
    id: fo.id, status: FOX_STATUS[fo.status] || 'processing', raw: fo.status,
    codes: items.flatMap(i => Array.isArray(i.externalData) ? i.externalData : []),
    codeDelivery: items.some(i => i.product?.deliveryType === 'code'),
    error: items.map(i => i.error).filter(Boolean).join('; ') || cancel || null,
    costUsd: String(fo.currency).toLowerCase() === 'usd' ? Number(fo.price) || null : null,
    costRub: String(fo.currency).toLowerCase() === 'rub' ? Number(fo.price) || null : null,
  };
}
// LootCodes: review — ещё в работе (у пополнения после проверки — отмена, failed). Выполненный заказ пополнения со строкой
// не delivered, как и заказ кодов, выданный не целиком, — возврат денег на баланс. Коды — отдельным запросом.
// «Выдано» — только подтверждённое: строки пополнения delivered, коды получены. Иначе заказ ещё в работе — проверим снова.
const LC_STATUS = { processing: 'processing', review: 'processing', completed: 'completed', failed: 'failed' };
// Тип заказа LootCodes по нашему запросу — если в ответе его нет.
const lcKind = o => { try { return JSON.parse(o.sup_request).path === '/v1/orders' ? 'keys' : 'topup'; } catch { return undefined; } };
function lcNorm(lo, keys = null) {
  const items = Array.isArray(lo.items) ? lo.items : [];
  let status = LC_STATUS[lo.status] || 'processing', error = lo.failure_reason || null;
  if (status === 'completed') {
    const bad = lo.kind === 'topup' ? items.filter(i => i.line_status !== 'delivered') : items.filter(i => i.delivered_quantity != null && i.delivered_quantity < i.quantity);
    if (bad.length) { status = 'refunded'; error = bad.map(i => i.line_failure_reason).filter(Boolean).join('; ') || 'выдал не всё — деньги за невыданное вернул на баланс'; }
    else if (!items.length) { status = 'processing'; error = null; } // строк в ответе нет — что выдано, неизвестно
  }
  const cents = Number(lo.total_cents);
  return {
    id: lo.order_id, status, raw: lo.status, codes: (keys || []).map(k => typeof k?.key === 'string' ? k.key.trim() : '').filter(Boolean),
    codeDelivery: lo.kind === 'keys', error, costUsd: status === 'completed' && cents > 0 ? cents / 100 : null,
  };
}
async function lcState(lo) {
  const n = lcNorm(lo);
  if (lo.kind !== 'keys' || n.status !== 'completed') return n;
  let r;
  try { r = await lootcodes('GET', `/v1/orders/${encodeURIComponent(lo.order_id)}/keys`); } catch (e) {
    if (e.code === 'ORDER_NOT_READY') return { ...n, status: 'processing' };
    throw e;
  }
  const s = lcNorm(lo, Array.isArray(r?.keys) ? r.keys : []);
  // Кодов меньше, чем куплено (или нет совсем, только ссылка активации) — не «выдано»: спросим ещё раз при следующей проверке.
  const want = (lo.items || []).reduce((t, i) => t + (Number(i.delivered_quantity ?? i.quantity) || 0), 0);
  return s.codes.length >= Math.max(1, want) ? s : { ...s, status: 'processing', error: null };
}
// ByPrice: paid и awaiting_stock — ещё выдаёт, manual_review — проверяет вручную, fulfilled — коды готовы.
// «Выдано» — только когда коды на руках: в ответе их нет — берём выдачу отдельным запросом (до выдачи она отвечает 409).
const BP_STATUS = { paid: 'processing', awaiting_stock: 'processing', manual_review: 'processing', fulfilled: 'completed', cancelled: 'cancelled' };
function bpNorm(bo) {
  const codes = (Array.isArray(bo.deliveries) ? bo.deliveries : [])
    .filter(d => d && (d.status == null || d.status === 'ready') && typeof d.code === 'string' && d.code.trim()).map(d => d.code.trim());
  const want = (Array.isArray(bo.items) ? bo.items : []).reduce((t, i) => t + (Number(i.quantity) || 0), 0) || 1;
  let status = BP_STATUS[bo.status] || 'processing';
  if (status === 'completed' && codes.length < want) status = 'processing';
  const usd = Number(bo.total_micro) > 0 ? Number(bo.total_micro) / 1e6 : null;
  return { id: bo.public_id, status, raw: bo.status, codes, codeDelivery: true, error: bo.status === 'cancelled' ? 'заказ отменён у поставщика' : null, costUsd: usd };
}
async function bpState(bo) {
  const n = bpNorm(bo);
  if (bo.status !== 'fulfilled' || n.status === 'completed') return n;
  let d;
  try { d = await byprice('GET', `/orders/${encodeURIComponent(bo.public_id)}/deliveries`); } catch (e) {
    if (e.status === 409) return n;
    throw e;
  }
  return bpNorm({ ...bo, deliveries: Array.isArray(d?.data) ? d.data : [] });
}
// ReSellCodes: created и processing — в работе, completed — выдан (коды — в codes, ключи игр — в keys), refund — деньги вернулись,
// failed — не выполнен (деньги обычно возвращаются тоже; если нет — через их поддержку). «Выдано» у кодов — только когда все коды на руках.
const RS_STATUS = { created: 'processing', processing: 'processing', completed: 'completed', failed: 'failed', refund: 'refunded' };
const RS_FAIL = {
  out_of_stock: 'товар кончился', stock_short: 'в наличии меньше, чем заказано', price_changed: 'цена изменилась до выполнения',
  offer_gone: 'товар больше не продаётся', account_problem: 'аккаунт, логин или ID получателя не принят', region_restricted: 'аккаунт или регион не подходит',
  limit_exceeded: 'превышен лимит по количеству или частоте', timed_out: 'не выполнен вовремя', cancelled: 'заказ отменён', declined: 'заказ отклонён',
};
function rsNorm(ro) {
  const codes = [...(Array.isArray(ro.codes) ? ro.codes : []), ...(Array.isArray(ro.keys) ? ro.keys : [])]
    .map(c => typeof c === 'string' ? c.trim() : String(c?.code || c?.key || '').trim()).filter(Boolean);
  const want = ['gift_card', 'game_key'].includes(ro.type) ? Math.max(1, Number(ro.quantity) || 1) : 0;
  let status = RS_STATUS[ro.status] || 'processing';
  if (status === 'completed' && want && codes.length < want) status = 'processing'; // кодов ещё нет (или не все) — спросим снова
  const why = ro.fail_code ? RS_FAIL[ro.fail_code] || ro.fail_code : typeof ro.status_reason === 'string' ? ro.status_reason.slice(0, 200) : '';
  const error = status === 'failed' ? `${why || 'не выполнен'}; если деньги не вернутся на баланс ReSellCodes — напишите в их поддержку про заказ №${ro.number}`
    : status === 'refunded' ? why || 'не выполнен' : null;
  const usd = Number(ro.charged_usd);
  return { sid:'resellcodes', id: String(ro.number), status, raw: ro.status, codes, codeDelivery: want > 0, error, costUsd: usd > 0 ? usd : null };
}
// prio — для ReSellCodes: фоновая проверка не ждёт места в лимите запросов, проверка по кнопке в админке ждёт.
const supplierGet = async (o, prio = 'poll') => { const so = await supplierAsk(o, prio); return viaLogin(o) ? loginOrder(o, so) : so; };
async function supplierAsk(o, prio) {
  if (o.sup_supplier === 'resellcodes') return rsNorm(await resell('GET', `/orders/${encodeURIComponent(o.sup_order_id)}`, { prio }));
  if (o.sup_supplier === 'byprice') return bpState((await byprice('GET', `/orders/${encodeURIComponent(o.sup_order_id)}`))?.data || {});
  if (o.sup_supplier === 'foxreload') return foxNorm(await foxGetOrder(o));
  if (o.sup_supplier === 'lootcodes') return lcState({ kind: lcKind(o), ...await lootcodes('GET', `/v1/orders/${encodeURIComponent(o.sup_order_id)}`) });
  return beNorm((await bulkepin('GET', `/orders/${encodeURIComponent(o.sup_order_id)}`).catch(loginError(o))).order);
}

// Применить состояние заказа поставщика (в общем виде) к нашему заказу.
async function applySupplierOrder(orderId, so) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o || !so) return;
  // Не применять запоздавший ответ к заказу, который уже передали другому поставщику.
  if (so.sid==='resellcodes' && (o.sup_supplier!==so.sid || o.sup_order_id!==so.id || codeStock.reservedForAnother(so.id,o.id))) return;
  const spec = supplierSpec(o.game_id, o.package_id, o.sup_supplier), login = viaLogin(o);
  if (login) so = loginOrder(o, so);
  // Товар активируется у нас на сайте (ByPrice): код покупателю не выдаём, а кладём в активацию — с ним сервер и активирует.
  const act = o.sup_supplier === 'byprice' ? actKindOf(o.game_id, o.package_id) : null;
  const hasCode = act ? !!actRow(o.id) : !!o.code;
  // Выполнен у поставщика, а кода в заказе так и нет: при новой проверке (кнопка в админке) — ещё раз, вдруг код уже есть.
  const again = o.sup_status === 'completed' && so.status === 'completed' && !hasCode && ['paid', 'processing'].includes(o.status);
  // Заказ у поставщика в работе или выполнен — прошлая ошибка (например, «не удаётся проверить») больше не актуальна.
  const clearErr = SUP_ACTIVE.includes(so.status) || so.status === 'completed' ? 1 : 0;
  if (o.sup_status === so.status && !again) { // ничего не поменялось — только отметка времени опроса
    db.prepare(`UPDATE orders SET sup_updated_at = datetime('now'), sup_error = CASE WHEN ? THEN NULL ELSE sup_error END WHERE id = ?`).run(clearErr, o.id);
    return;
  }
  const nm = supplierName(o.sup_supplier);
  const needCode = spec?.kind === 'giftcards' || !!spec?.code || !!so.codeDelivery;
  const got = so.status !== 'completed' ? [] : (Array.isArray(so.codes) ? so.codes : [])
    .map(c => typeof c === 'string' ? c : c && (c.code || c.pin || c.key || c.value || c.link) || '')
    .map(c => String(c).trim()).filter(Boolean);
  // У FoxReload в externalData бывают и не коды (данные о пополнении): покупателю — только у товаров с кодом, остальное — в журнал.
  const codes = o.sup_supplier === 'foxreload' && !needCode ? [] : got;
  // Статус закупки и код — вместе: не бывает «выполнен» без записанного кода, который поставщик уже прислал.
  let actNew = false;
  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE orders SET sup_status = ?, sup_cost_usd = COALESCE(?, sup_cost_usd), sup_updated_at = datetime('now'),
      sup_error = CASE WHEN ? THEN NULL ELSE sup_error END WHERE id = ?`).run(so.status, so.costUsd ?? null, clearErr, o.id);
    if (codes.length && act) {
      actNew = db.prepare('INSERT OR IGNORE INTO activations (order_id, kind, code) VALUES (?, ?, ?)').run(o.id, act, codes[0].slice(0, 200)).changes > 0;
    } else if (codes.length && !o.code) {
      db.prepare(`UPDATE orders SET code = ?, code_set_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`).run(codes.join('\n').slice(0, 2000), o.id);
    }
    const missingCode = so.status === 'completed' && needCode && !codes.length && !hasCode;
    supplierHistory.record(o.id, 'status', {
      sid: o.sup_supplier, attempt: o.sup_attempts,
      status: [...SUP_ACTIVE, 'completed', 'failed', 'refunded', 'cancelled'].includes(so.status) ? so.status : 'unknown',
      costUsd: Number(so.costUsd) || null, costRub: Number(so.costRub) || null,
      missingCode,
      reason: so.error ? supplierReason(so.error) : null,
    }, missingCode && !again ? 'missing' : !login && ['failed', 'cancelled', 'refunded'].includes(so.status) ? 'failed' : null);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (!SUP_ACTIVE.includes(so.status)) for (const k of [o.id, 'slow:' + o.id, 'act:' + o.id, 'stuck:' + o.id, 'err:' + o.id]) supLastTry.delete(k);
  if (so.status === 'completed') {
    if (o.sup_supplier === 'foxreload' && !needCode && got.length) logAdmin({ name: 'Автозакуп' }, 'suppliers.data', o.id, `FoxReload, заказ ${so.id}: ${got.join(' | ')}`.slice(0, 1000));
    if (!['paid', 'processing'].includes(o.status)) {
      alertAdmin(`${nm} выдал товар по заказу ${o.id}, но он уже в статусе «${o.status}». Проверьте вручную.`);
      return;
    }
    if (needCode && !codes.length && !hasCode) {
      alertAdmin(`${nm} завершил заказ ${o.id} (${o.title}), но не прислал код. Посмотрите заказ ${so.id} в кабинете поставщика и выдайте код вручную.`);
      return;
    }
    // Код для активации у нас: дальше покупатель входит в свой аккаунт в «Моих покупках». Заказ «В работе», пока активация не пройдёт.
    if (act) {
      moveStatus(o.id, ['paid'], 'processing');
      if (actNew) notifyCustomerOrderStatus(o, 'processing').catch(() => {});
      return;
    }
    if (login && actRow(o.id)) actSave(o.id, { state: 'done', info: {} });
    gameLogins.delete(o.id);
    if (moveStatus(o.id, ['paid', 'processing'], 'done')) notifyCustomerOrderStatus(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id), 'done').catch(() => {});
  } else if (['failed', 'cancelled', 'refunded'].includes(so.status)) {
    db.prepare('UPDATE orders SET sup_error = ? WHERE id = ?').run(String(so.error || `статус у поставщика: ${so.status}`).slice(0, 500), o.id);
    moveStatus(o.id, ['processing'], 'paid');
    // Причину поставщики не называют, а чаще всего дело в данных для входа — просим покупателя их проверить.
    const asked = login && loginAsk(o, LOGIN_FAILED, 'login');
    alertAdmin(`Автозакуп ${o.id} (${o.title}) не прошёл у ${nm}: ${so.error || so.status}. Деньги поставщик вернёт на баланс. ${asked ? LOGIN_ASKED : 'Выдайте вручную, повторите закупку или верните деньги покупателю.'}`);
  }
}

// ───────── Комиссия платёжной системы и цены от себестоимости ─────────
// Комиссию за способ оплаты платит покупатель: она добавляется к цене при оформлении (по умолчанию — столько, сколько берёт cisPay).
const PAY_ORDER = ['SBP', 'CARD', 'CRYPTO'];
const PAY_LABEL = { SBP: 'СБП', CARD: 'Карта', CRYPTO: 'USDT' };
// Сколько процентов от платежа cisPay удерживает с магазина.
function shopFeePct(method) {
  const c = payCaps?.find(m => m.method === method);
  return c ? Math.round(c.sysFee * (1 - c.custShare / 100) * 100) / 100 : PAY_FEE_PCT;
}
// Комиссия для покупателя, %: задана в админке или равна удержанию cisPay.
function custFeePct(method) {
  const v = getSetting('pay_fee_' + method);
  return v != null && v !== '' && Number(v) >= 0 ? Number(v) : shopFeePct(method);
}
// Способы оплаты, которые можно выбрать на сайте, и комиссия покупателя по каждому.
function payOptions() {
  if (!payCaps) return [];
  return PAY_ORDER.map(m => payCaps.find(c => c.method === m && c.active)).filter(Boolean)
    .map(c => ({ method: c.method, label: PAY_LABEL[c.method], fee: custFeePct(c.method) }));
}
// С баланса — без комиссии: её покупатель уже заплатил при пополнении.
const shopFeeFor = method => ['BALANCE','BONUS','GIFT'].includes(method) ? 0 : method ? shopFeePct(method) : payOptions()[0] ? shopFeePct(payOptions()[0].method) : PAY_FEE_PCT;
const priceBook = createPriceBook(db);
function protectionFees() {
  const fees = payOptions().map(m => [m.fee, shopFeeFor(m.method)]);
  if (!fees.length) fees.push([0, shopFeeFor(null)]);
  return [[0, 0], ...fees]; // баланс магазина и способы, доступные на витрине
}
const protectedPrice = (price, cost, fees = protectionFees()) => Math.max(price,
  ...fees.map(([buyer, shop]) => minimumPrice(cost, buyer, shop)));

// Цены по наценке: себестоимость у поставщика × курс × (1 + наценка), округление вверх до …9 ₽.
const supCosts = new Map(); // 'игра/пакет' → последняя известная цена у поставщика, $
for (const r of db.prepare('SELECT game_id, package_id, cost_usd FROM supplier_costs').all()) supCosts.set(`${r.game_id}/${r.package_id}`, r.cost_usd);
const roundUp9 = x => { const n = Math.ceil(x - 1e-9); return n + (19 - (n % 10)) % 10; };
function pricingCtx() {
  return {
    auto: getSetting('price_auto', '0') === '1',
    global: Number(getSetting('markup_pct', '20')),
    markups: new Map(db.prepare('SELECT game_id, pct FROM price_markup').all().map(r => [r.game_id, r.pct])),
    rate: usdRate(),
  };
}
const markupPriceFor = (pc, gameId, costUsd) => costUsd > 0 ? roundUp9(costUsd * pc.rate * (1 + (pc.markups.get(gameId) ?? pc.global) / 100)) : null;
function saveSupplierCosts() {
  const up = db.prepare(`INSERT INTO supplier_costs (game_id, package_id, cost_usd, updated_at) VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(game_id, package_id) DO UPDATE SET cost_usd = excluded.cost_usd, updated_at = excluded.updated_at`);
  db.exec('BEGIN');
  try {
    for (const g of catalog.games) {
      for (const p of g.packages || []) {
        const spec = supplierSpec(g.id, p.id, 'bulkepin');
        if (!spec) continue;
        const info = supplierOfferInfo(spec, p);
        const c = info.offersError ? null : info.costUsd;
        if (c > 0) { up.run(g.id, p.id, c); supCosts.set(`${g.id}/${p.id}`, c); }
      }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); console.error('supplier costs:', e.message); }
}

// Закупка пополнения Steam у каждого поставщика: $ за единицу валюты кошелька и сколько он продаёт за один раз (null — без предела),
// { 'steam|RUB': { foxreload: [0.01, 15000], bulkepin: [0.011, null] } }. В долларах цена сразу идёт за курсом,
// а в настройках переживает перезапуск, пока прайсы загружаются.
const topupCosts = () => parseJson(getSetting('topup_costs'), null) || {};
const steamSample = cur => ({ RUB: 1000, KZT: 5000, UAH: 500, USD: 10 })[cur] || 1000;
const faceUsd = cur => supplierRates?.[cur] > 0 ? 1 / supplierRates[cur] : 0; // единица валюты без скидки поставщика
function captureTopup(gameId, cur, rate, offers) {
  const live = offers.filter(x => x.available && x.costRub > 0 && offerState(x) === 'ok');
  if (!live.length) return; // не ответил никто — остаёмся на том, что знали
  const now = Object.fromEntries(live.map(x => [x.sid, [+(x.costRub / rate / steamSample(cur)).toFixed(8), x.max ?? null]]));
  const costs = JSON.stringify({ ...topupCosts(), [gameId + '|' + cur]: now });
  if (costs !== getSetting('topup_costs')) setSetting('topup_costs', costs);
}
// То же в рублях по сегодняшнему курсу. Прайсов ещё не видели — считаем без скидки поставщика. Закупать не у кого — ноль.
// Автозакупка тут ни при чём: вручную пополнение покупают по той же цене.
function topupOffers(gameId, cur) {
  if (!supplierSpecs(gameId, '').some(s => supplierReady(s.supplier))) return [[0]];
  const known = Object.values(topupCosts()[gameId + '|' + cur] || {}), rate = usdRate();
  return (known.length ? known : [[faceUsd(cur)]]).map(([usd, max]) => [usd * rate, max]);
}
const topupCost = (gameId, cur, sum) => Math.min(...topupSellers(topupOffers(gameId, cur), sum)) * sum || 0;

// Steam: регионы аккаунта. rate — рублей за единицу валюты кошелька по курсу магазина, без курса доступна только Россия.
// low — ступени, ниже которых закупка в минус (topupPrice). Порог ниже цены по курсу ничего не меняет, а каталог открытый: его не показываем.
function steamRegions({ id, custom }, regions, fees) {
  return regions.map(r => {
    const rate = r.cur === 'RUB' ? 1 : +(usdRate() * faceUsd(r.cur)).toFixed(6), price = rate * (1 + (Number(custom.fee) || 0) / 100);
    const low = topupSteps(topupOffers(id, r.cur), fees).map(([max, x]) => [max, x > price ? x : 0]);
    return rate && { ...r, rate, low: low.some(([, x]) => x) ? low : undefined };
  }).filter(Boolean);
}

// Курс поставщика (₽ за $1) — для оценки себестоимости при автозакупе. Обновляем раз в час.
async function refreshSupplierRate() {
  if (!BULKEPIN_KEY) return;
  try {
    const r = await bulkepin('GET', '/offers?kind=steam-topup');
    setSupplierRates(r.rates);
  } catch (e) { console.error('bulkepin rate:', e.message); }
}

// Кэш цен и остатков Bulk Epin для таблицы в админке (поставщик ограничивает частоту запросов).
const supCache = { at: 0, okAt: 0, balance: null, error: null, offers: new Map(), starUsd: null, premium: new Map(), steamSample: 1000, steamUsd: null, steamRatio: null };
let supCacheBusy = null;
function refreshSupplierCache(force = false) {
  if (!BULKEPIN_KEY) return Promise.resolve();
  if (Date.now() - supCache.at < (force ? 60_000 : 10 * 60_000)) return Promise.resolve();
  if (supCacheBusy) return supCacheBusy;
  supCacheBusy = (async () => {
    supCache.error = null;
    try {
      const [bal, steam, stars, prem] = await Promise.all([
        bulkepin('GET', '/balance'), bulkepin('GET', '/offers?kind=steam-topup'),
        bulkepin('GET', '/offers?kind=telegram-stars'), bulkepin('GET', '/offers?kind=telegram-premium'),
      ]);
      supCache.balance = Number(bal.balance);
      setSupplierRates(steam.rates);
      supCache.starUsd = Number(stars.price_per_star_usd) || null;
      for (const o of prem.offers || []) supCache.premium.set(Number(o.months), Number(o.price_usd));
      // Цена пополнения Steam на 1000 ₽ (quote ничего не списывает и логин не проверяет).
      const q = await bulkepin('POST', '/quote', { kind: 'steam-topup', product_key: 'steam-topup', title: 'price check', quantity: 1,
        params: { steamLogin: 'vaigame_price_check', currency: 'RUB', amount: supCache.steamSample } });
      supCache.steamUsd = Number(q.quote.total_usd);
      // Какую долю от суммы пополнения берёт поставщик (≈0,98) — одинаково для всех валют Steam.
      if (supplierRates?.RUB) supCache.steamRatio = supCache.steamUsd / (supCache.steamSample / supplierRates.RUB);
      const cats = new Set();
      for (const g of Object.values(SUPPLIERS.bulkepin?.games || {})) {
        if (!['topups', 'giftcards'].includes(g.kind)) continue;
        cats.add(`${g.kind}:${g.category_id}`);
        for (const p of Object.values(g.packages || {})) if (p.category_id) cats.add(`${g.kind}:${p.category_id}`);
      }
      const list = [...cats];
      for (let i = 0; i < list.length; i += 10) {
        await Promise.all(list.slice(i, i + 10).map(async c => {
          const [kind, id] = c.split(':');
          try {
            const r = await bulkepin('GET', `/offers?kind=${kind}&id=${encodeURIComponent(id)}`);
            supCache.offers.set(c, { list: r.offers || [], error: null });
          } catch (e) {
            supCache.offers.set(c, { list: supCache.offers.get(c)?.list || null, error: e.message });
          }
        }));
      }
      saveSupplierCosts();
      supCache.okAt = Date.now(); // последнее удачное обновление — по нему «Требует внимания» решает, свежие ли данные
    } catch (e) {
      supCache.error = e.message;
    } finally {
      supCache.at = Date.now() - (supCache.error ? 9 * 60_000 : 0); // после ошибки пробуем снова через минуту
      supCacheBusy = null;
    }
  })();
  return supCacheBusy;
}

// Позиция Bulk Epin для товара: что это, цена в $, остаток.
function supplierOfferInfo(spec, p) {
  switch (spec.kind) {
    case 'telegram-stars':
      return { ref: `telegram-stars × ${spec.quantity}`, offerName: `${spec.quantity} Stars на @username`, costUsd: supCache.starUsd != null ? supCache.starUsd * spec.quantity : null, stock: null, available: supCache.starUsd != null };
    case 'telegram-premium': {
      const c = supCache.premium.get(Number(spec.months));
      return { ref: `telegram-premium × ${spec.months} мес.`, offerName: `Premium ${spec.months} мес. на @username`, costUsd: c ?? null, stock: null, available: c != null };
    }
    case 'steam-topup':
      return { ref: `steam-topup, ${spec.currency || 'RUB'}`, offerName: 'Пополнение по логину', costUsd: supCache.steamUsd, stock: null, available: supCache.steamUsd != null };
    default: {
      const id = spec.offer_id || spec.card_id;
      const entry = supCache.offers.get(`${spec.kind}:${spec.category_id}`);
      const o = entry?.list?.find(x => (x.offer_id || x.card_id) === id);
      return {
        ref: `${spec.category_id} / ${id}`, offerName: o?.name || null, costUsd: o?.price_usd ?? null, stock: o?.stock ?? null,
        available: !!o && (o.stock == null || o.stock > 0), missing: !!entry?.list && !o, offersError: entry?.error || null,
      };
    }
  }
}

// Кэш FoxReload для таблицы в админке: балансы, цены и остатки товаров из suppliers.json.
// Обходим категории этих товаров (одна-две страницы на категорию), а пропавшие из них товары спрашиваем по одному.
const foxCache = { at: 0, okAt: 0, error: null, balances: null, prices: new Map(), usdRate: null }; // prices: id товара → { rub: {...}, usd: {...}, at } или { missing: true, at }
let foxCacheBusy = null;
function foxProductIds() {
  const s = new Set();
  for (const g of Object.values(SUPPLIERS.foxreload?.games || {})) {
    for (const p of Object.values(g.packages || {})) s.add(p.product);
    for (const l of Object.values(g.currencies || {})) for (const id of l) s.add(id);
  }
  return s;
}
const foxStockRow = p => ({ price: p.price, qty: Number(p.quantity) || 0, min: p.orderMinQuantity || 1, max: p.orderMaxQuantity || null, cur: String(p.currency || '').toLowerCase() });
function refreshFoxCache(force = false) {
  if (!FOXRELOAD_KEY || !SUPPLIERS.foxreload) return Promise.resolve();
  if (Date.now() - foxCache.at < (force ? 60_000 : 10 * 60_000)) return Promise.resolve();
  if (foxCacheBusy) return foxCacheBusy;
  foxCacheBusy = (async () => {
    foxCache.error = null;
    try {
      const bal = await foxBalances();
      const want = foxProductIds(), prices = new Map();
      let fails = 0, lastErr = null;
      for (const cur of ['usd', 'rub']) {
        for (const cat of SUPPLIERS.foxreload.cats || []) {
          let cursor = null, pages = 0;
          try {
            do {
              const r = await foxreload('GET', `/api/products/stock?categoryId=${encodeURIComponent(cat)}&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { currency: cur });
              for (const p of r?.items || []) {
                if (!want.has(p.id)) continue;
                const e = prices.get(p.id) || {};
                e[cur] = foxStockRow(p);
                e.at = Date.now();
                prices.set(p.id, e);
              }
              cursor = r?.nextCursor || null;
              await new Promise(r => setTimeout(r, 150)); // у FoxReload лимит 5 запросов в секунду с адреса
            } while (cursor && ++pages < 10);
          } catch (e) { fails++; lastErr = e; if (e.status === 429) await new Promise(r => setTimeout(r, 2000)); }
        }
      }
      for (const id of [...want].filter(id => !prices.has(id)).slice(0, 30)) {
        try {
          const e = {};
          for (const cur of ['usd', 'rub']) e[cur] = foxStockRow(await foxreload('GET', `/api/products/${encodeURIComponent(id)}`, { currency: cur }));
          e.at = Date.now();
          prices.set(id, e);
        } catch (e) { if (e.status === 404) prices.set(id, { missing: true, at: Date.now() }); }
      }
      // Категория не ответила — держим её старые цены.
      for (const [id, v] of foxCache.prices) if (!prices.has(id)) prices.set(id, v);
      foxCache.prices = prices;
      // Курс доллара у FoxReload (₽ за $ в их ценах) — для решения, в чём пополнять баланс. Нет долларовых цен — спросим один товар.
      const ratios = [...prices.values()].filter(v => v.rub && v.usd && Number(v.usd.price) > 0).map(v => Number(v.rub.price) / Number(v.usd.price)).sort((a, b) => a - b);
      if (!ratios.length) {
        const [id, v] = [...prices].find(([, v]) => v.rub && Number(v.rub.price) > 0) || [];
        if (id) {
          try {
            const p = await foxreload('GET', `/api/products/${encodeURIComponent(id)}`, { currency: 'usd' });
            if (String(p?.currency).toLowerCase() === 'usd' && Number(p.price) > 0) ratios.push(Number(v.rub.price) / Number(p.price));
          } catch { /* курс — справочно, без него обойдёмся */ }
        }
      }
      if (ratios.length) foxCache.usdRate = Math.round(ratios[Math.floor(ratios.length / 2)] * 100) / 100;
      if (fails) foxCache.error = `не все цены обновились: ${lastErr.message}`;
      const asked = 2 * (SUPPLIERS.foxreload.cats || []).length;
      if (!asked || fails < asked) foxCache.okAt = Date.now(); // ответила хоть одна категория
    } catch (e) {
      foxCache.error = e.message;
    } finally {
      foxCache.at = Date.now() - (foxCache.error ? 9 * 60_000 : 0);
      foxCacheBusy = null;
    }
  })();
  return foxCacheBusy;
}

function foxTotal(x, qty) {
  return x && x.qty >= qty && qty >= x.min && (!x.max || qty <= x.max) ? decMul(x.price, qty) : null;
}

// Позиция FoxReload для товара (qty — сумма Steam в валюте кошелька, у поштучного товара — его количество):
// цена в той валюте, которой заплатим при закупке.
function foxOfferInfo(spec, { cur = 'RUB', qty = spec.quantity || 1 } = {}) {
  const ids = spec.currencies ? spec.currencies[cur] || [] : [spec.product];
  if (!ids.length) return { ref: '', offerName: `Нет пополнения в ${cur}`, cmpUsd: null, costRub: null, stock: null, available: false };
  // У Steam — первый товар, в пределы которого помещается сумма (основной, потом резервный).
  const currency = (e, cur) => e?.[cur]?.cur === cur ? e[cur] : null;
  const wallet = (usd, rub) => { const p = foxPayment(usd, rub, usdRate(), foxCache.balances); return p && asPaid([p])[0]; };
  const payment = e => wallet(foxTotal(currency(e, 'usd'), qty), foxTotal(currency(e, 'rub'), qty));
  const pid = ids.find(id => payment(foxCache.prices.get(id))) || ids[0];
  const e = foxCache.prices.get(pid), pay = payment(e);
  const usdT = decMul(currency(e, 'usd')?.price, qty), rubT = decMul(currency(e, 'rub')?.price, qty);
  // Последнюю цену показываем и у распроданного товара, но он не участвует в выборе.
  const price = pay || wallet(usdT, rubT);
  const x = e?.[price?.cur] || e?.usd || e?.rub;
  return {
    ref: pid, offerName: spec.name || (spec.currencies ? `Steam Wallet, ${cur}` : null),
    cmpUsd: price?.cmpUsd ?? null, quoteRub: rubT ? Number(rubT) : null, quoteUsd: usdT ? Number(usdT) : null,
    payCur: price?.cur, costUsd: price?.cur === 'usd' ? Number(usdT) : null, costRub: price?.costRub ?? null,
    payable: pay?.payable ?? null,
    stock: x ? x.qty : null, max: x ? Math.min(x.qty, x.max || Infinity) : null, available: !!pay, missing: !!e?.missing,
    offersError: !e && foxCache.error ? foxCache.error : null,
  };
}

// Кэш LootCodes для таблицы в админке: свободный баланс и цены вариантов из suppliers.json.
// Прайс целиком — одним запросом (с ETag: не изменился — 304, без тела); вариантов, которых в нём нет, спрашиваем по одному.
// prices: вариант → { cents, qty, min } или { missing: true }; у спрошенных по одному — ещё at (когда спросили).
// okAt — последнее удачное обновление (его и показываем), tryAt — последняя попытка (чаще раза в минуту не спрашиваем).
const lcCache = { okAt: 0, tryAt: 0, error: null, balance: null, etag: null, prices: new Map() };
let lcCacheBusy = null;
function lcVariantIds() {
  const s = new Set();
  for (const g of Object.values(SUPPLIERS.lootcodes?.games || {})) for (const p of Object.values(g.packages || {})) if (p.variant) s.add(p.variant);
  return s;
}
const lcStockRow = v => ({ cents: Number(v.unit_price_cents) || null, qty: Number(v.available_quantity) || 0, min: Number(v.min_quantity) || 1 });
function refreshLcCache(force = false) {
  if (!LOOTCODES_ON || !SUPPLIERS.lootcodes) return Promise.resolve();
  const now = Date.now();
  // Сами — раз в 10 минут (после ошибки — через минуту), по кнопке — не чаще раза в минуту.
  if (now - lcCache.tryAt < 60_000 || (!force && now - lcCache.okAt < 10 * 60_000)) return lcCacheBusy || Promise.resolve();
  if (lcCacheBusy) return lcCacheBusy;
  lcCache.tryAt = now;
  lcCacheBusy = (async () => {
    lcCache.error = null;
    try {
      await lcWallet();
      const want = lcVariantIds();
      let etag = null;
      const list = await lootcodes('GET', '/v1/pricelist', { etag: lcCache.prices.size ? lcCache.etag : null, onEtag: t => { etag = t; } });
      if (list) { // null — прайс не изменился с прошлого раза
        const prices = new Map();
        for (const v of Array.isArray(list.items) ? list.items : []) if (want.has(v.variant_id)) prices.set(v.variant_id, lcStockRow(v));
        // Спрошенное по одному (кончилось, пропало) за последний час — не теряем, иначе спрашивали бы заново при каждой смене прайса.
        for (const [id, e] of lcCache.prices) if (!prices.has(id) && e.at && Date.now() - e.at < 3600e3) prices.set(id, e);
        lcCache.prices = prices;
        lcCache.etag = etag;
      }
      // В прайсе только то, что можно заказать: остальное — по одному (по 5 сразу, не больше 30 за раз): сначала ещё не спрошенное,
      // спрошенное — раз в час. Так очередь идёт по кругу, и одни и те же пропавшие варианты не занимают все 30 мест.
      const t = Date.now(), seen = id => lcCache.prices.get(id)?.at || 0;
      const todo = [...want].filter(id => !lcCache.prices.has(id) || (seen(id) && t - seen(id) > 3600e3)).sort((a, b) => seen(a) - seen(b)).slice(0, 30);
      for (let i = 0; i < todo.length; i += 5) {
        await Promise.all(todo.slice(i, i + 5).map(async id => {
          try { lcCache.prices.set(id, { ...lcStockRow(await lootcodes('GET', `/v1/products/${encodeURIComponent(id)}`)), at: Date.now() }); }
          catch (e) { if (e.status === 404) lcCache.prices.set(id, { missing: true, at: Date.now() }); else throw e; }
        }));
      }
      lcCache.okAt = Date.now();
    } catch (e) {
      lcCache.error = e.message;
    } finally {
      lcCacheBusy = null;
    }
  })();
  return lcCacheBusy;
}
// Позиция LootCodes для товара: цена в $, остаток, хватает ли свободного баланса.
function lcOfferInfo(spec) {
  const e = lcCache.prices.get(spec.variant);
  const usd = e?.cents > 0 ? e.cents / 100 : null;
  return {
    ref: spec.variant, offerName: spec.name || null, cmpUsd: usd, payCur: 'usd', costUsd: usd, costRub: usd != null ? usd * usdRate() : null,
    payable: usd == null || lcCache.balance == null ? null : usd <= lcCache.balance,
    stock: e && !e.missing ? e.qty : null, available: usd != null && e.qty >= 1 && e.min <= 1, missing: !!e?.missing,
    offersError: !e && lcCache.error ? lcCache.error : null,
  };
}

// Кэш ByPrice для таблицы в админке и проверки при оформлении: баланс (с кредитом), цены товаров из suppliers.json
// и сколько активаций их сайт примет сейчас. prices: товар → { usd, active } или { missing: true }; stock: товар → { available, at }.
const bpCache = { at: 0, okAt: 0, error: null, balance: null, prices: new Map(), stock: new Map(), stockAt: 0 };
let bpCacheBusy = null, bpStockBusy = null;
const bpProducts = () => new Set(Object.values(SUPPLIERS.byprice?.games || {}).flatMap(g => Object.values(g.packages || {}).map(p => p.product)).filter(Boolean));
// Наличие активаций — с их открытого сайта (без токена): раз в 5 минут, у тех товаров, что у нас продаются.
function refreshBpStock(force = false) {
  const want = [...bpProducts()];
  if (!want.length) return Promise.resolve();
  if (bpStockBusy) return bpStockBusy;
  if (Date.now() - bpCache.stockAt < (force ? 30_000 : 5 * 60_000)) return Promise.resolve();
  bpStockBusy = (async () => {
    const set = (p, x) => { if (x) bpCache.stock.set(p, { available: Number.isFinite(Number(x.available)) ? Number(x.available) : x.in_stock === false ? 0 : null, at: Date.now() }); };
    const jobs = [];
    // У Roblox Plus — свой ответ на один товар, у Fortnite — один ответ на все товары.
    if (want.some(p => p.startsWith('roblox_'))) jobs.push(bpAct('GET', '/api/roblox/stock').then(r => { for (const p of want) if (p.startsWith('roblox_')) set(p, r); }));
    if (want.some(p => !p.startsWith('roblox_'))) jobs.push(bpAct('GET', '/api/fortnite/stock').then(r => { for (const p of want) set(p, r?.products?.[p]); }));
    for (const x of await Promise.allSettled(jobs)) if (x.status === 'rejected') console.error('byprice stock:', x.reason?.message);
    bpCache.stockAt = Date.now();
  })().finally(() => { bpStockBusy = null; });
  return bpStockBusy;
}
function refreshBpCache(force = false) {
  if (!BYPRICE_TOKEN || !SUPPLIERS.byprice) return Promise.resolve();
  if (Date.now() - bpCache.at < (force ? 60_000 : 10 * 60_000)) return Promise.resolve();
  if (bpCacheBusy) return bpCacheBusy;
  bpCacheBusy = (async () => {
    bpCache.error = null;
    try {
      const want = bpProducts();
      const [, list] = await Promise.all([bpWallet(), byprice('GET', '/products?limit=200'), refreshBpStock(force)]);
      const prices = new Map();
      for (const p of Array.isArray(list?.data) ? list.data : []) {
        if (want.has(p.product_key)) prices.set(p.product_key, { usd: Number(p.price_micro_usdt) > 0 ? Number(p.price_micro_usdt) / 1e6 : null, active: p.active !== false });
      }
      for (const id of want) if (!prices.has(id)) prices.set(id, { missing: true });
      bpCache.prices = prices;
      bpCache.okAt = Date.now();
    } catch (e) {
      bpCache.error = e.message;
    } finally {
      bpCache.at = Date.now() - (bpCache.error ? 9 * 60_000 : 0); // после ошибки — снова через минуту
      bpCacheBusy = null;
    }
  })();
  return bpCacheBusy;
}
// Активаций нет — по свежим (до 15 минут) данным. Не знаем — не мешаем покупке: перед закупкой проверим ещё раз.
const bpSoldOut = product => { const s = bpCache.stock.get(product); return !!s && s.available === 0 && Date.now() - s.at < 15 * 60_000; };
// Позиция ByPrice для товара в админке: цена в $, остаток активаций, хватает ли баланса.
function bpOfferInfo(spec) {
  const e = bpCache.prices.get(spec.product), s = bpCache.stock.get(spec.product);
  const usd = e?.usd ?? null;
  return {
    ref: spec.product, offerName: spec.name || null, cmpUsd: usd, payCur: 'usd', costUsd: usd, costRub: usd != null ? usd * usdRate() : null,
    payable: usd == null || bpCache.balance == null ? null : usd <= bpCache.balance,
    stock: s?.available ?? null, available: usd != null && e.active && !(s && s.available === 0), missing: !!e?.missing,
    offersError: !e && bpCache.error ? bpCache.error : null,
  };
}

// Кэш ReSellCodes для таблицы в админке: баланс, курсы Steam, цены Stars и Premium, позиции категорий из suppliers.json.
// Запросов десятки, а лимит у них — 30 в минуту на аккаунт: обновляем раз в час (по кнопке — не чаще раза в 10 минут),
// с низким приоритетом (закупки идут вперёд). offers: 'kind:категория' → { list, at } или { missing: true, at }.
// okAt — последнее удачное обновление (по нему «Внимание» решает, свежие ли данные), askAt — начало последней попытки,
// tryAt — её конец: пока идёт самая первая, «Внимание» не пишет, что поставщик не отвечает.
const rsCache = { at: 0, okAt: 0, askAt: 0, tryAt: 0, error: null, balance: null, balAt: 0, offers: new Map(), stars: null, premium: new Map(), rates: null };
let rsCacheBusy = null;
function rsCategories() {
  const s = new Set();
  for (const g of Object.values(SUPPLIERS.resellcodes?.games || {})) {
    if (!['topups', 'giftcards'].includes(g.kind)) continue;
    if (g.category_id) s.add(`${g.kind}:${g.category_id}`);
    for (const p of Object.values(g.packages || {})) if (p.category_id) s.add(`${g.kind}:${p.category_id}`);
  }
  return [...s];
}
function refreshRsCache(force = false) {
  if (!RESELL_KEY || !SUPPLIERS.resellcodes) return Promise.resolve();
  const now = Date.now();
  if (rsCacheBusy) return rsCacheBusy;
  if (now - rsCache.askAt < (force ? 10 * 60e3 : rsCache.error ? 10 * 60e3 : 60 * 60e3)) return Promise.resolve();
  rsCache.askAt = now;
  rsCacheBusy = (async () => {
    let fails = 0, got = 0, lastErr = null;
    const bg = p => resell('GET', p, { prio: 'bg' });
    try {
      await rsBalance('bg');
      const [rates, stars, prem] = [await bg('/steam-topup/rates'), await bg('/telegram/stars'), await bg('/telegram/premium')];
      if (rates?.rates) rsCache.rates = rates.rates;
      if (Number(stars?.price_per_star) > 0) rsCache.stars = { price: Number(stars.price_per_star), min: Number(stars.min) || 50, max: Number(stars.max) || null };
      if (Array.isArray(prem?.plans)) rsCache.premium = new Map(prem.plans.map(x => [Number(x.months), Number(x.price_usd)]));
      const cats = rsCategories();
      for (const c of cats) {
        const [kind, id] = c.split(':');
        try {
          const r = await bg(kind === 'giftcards' ? `/gift-cards/categories/${encodeURIComponent(id)}/cards` : `/top-ups/categories/${encodeURIComponent(id)}/offers`);
          rsCache.offers.set(c, { list: Array.isArray(r?.offers) ? r.offers : [], at: Date.now() });
          got++;
        } catch (e) {
          if (e.status === 404) { rsCache.offers.set(c, { missing: true, at: Date.now() }); got++; continue; }
          fails++; lastErr = e;
          if (e.message.includes('дневной лимит')) break; // остальное — в следующий раз
        }
      }
      rsCache.error = fails ? `не все цены обновились: ${lastErr.message}` : null;
      rsCache.at = Date.now();
      if (!cats.length || got) rsCache.okAt = rsCache.at; // ответила хоть одна категория; не ответившие держат старые цены со своим at
    } catch (e) {
      rsCache.error = e.message;
    } finally {
      rsCache.tryAt = Date.now();
      rsCacheBusy = null;
      // Первый обход цен обычно заканчивается раньше длинной загрузки ReSellCodes.
      // Сразу сверяем его предложения с остальными, без новых запросов к поставщикам.
      if (healthAt && !healthBusy) {
        try { healthScan(); } catch (e) { console.error('health:', e.message); }
      }
    }
  })();
  return rsCacheBusy;
}
// Позиция ReSellCodes для товара в админке (steam — { cur, qty }: пополнение на пример суммы в валюте кошелька).
function rsOfferInfo(spec, steam) {
  let usd = null, stock = null, ref = '', offerName = null, missing = false, off = false, err = null, catAt;
  switch (spec.kind) {
    case 'steam-topup': {
      const cur = steam?.cur || 'RUB', rate = Number(rsCache.rates?.[cur]);
      ref = `steam-topup, ${cur}`; offerName = 'Пополнение по логину';
      usd = rate > 0 && steam?.qty ? steam.qty / rate * (1 - rsSteamDiscount()) : null;
      break;
    }
    case 'telegram-stars':
      ref = `telegram-stars × ${spec.quantity}`; offerName = `${spec.quantity} Stars на @username`;
      usd = rsCache.stars ? rsCache.stars.price * spec.quantity : null;
      break;
    case 'telegram-premium':
      ref = `telegram-premium × ${spec.months} мес.`; offerName = `Premium ${spec.months} мес. на @username`;
      usd = rsCache.premium.get(Number(spec.months)) ?? null;
      break;
    default: {
      const id = spec.offer_id || spec.card_id, e = rsCache.offers.get(`${spec.kind}:${spec.category_id}`);
      const x = e?.list?.find(x => (x.offer_id || x.card_id) === id);
      ref = `${spec.category_id} / ${id}`; offerName = x?.name || null;
      usd = Number(x?.price_usd) > 0 ? Number(x.price_usd) : null; stock = x?.stock ?? null;
      // Нет всей категории (404) — временно не продаёт (off): товара нет, но и привязку править не нужно.
      // Нет позиции в категории — пропала (missing): её могли переименовать.
      off = !!e?.missing;
      if (off) stock = 0;
      missing = !!e?.list && !x;
      catAt = e?.at || 0;
    }
  }
  if (usd != null) usd = Math.round(usd * 1e4) / 1e4;
  else if (!missing && !off) err = rsCache.error || (rsCacheBusy ? 'цены ещё загружаются' : null);
  return {
    ref, offerName, cmpUsd: usd, payCur: 'usd', costUsd: usd, costRub: usd != null ? usd * usdRate() : null,
    payable: usd == null || rsCache.balance == null ? null : usd <= rsCache.balance,
    stock, available: usd != null && (stock == null || stock > 0), missing, off, offersError: err, catAt,
  };
}

// Что показать в админке по закупке заказа у поставщика.
function adminOrderSup(o) {
  const specs = supplierSpecs(o.game_id, o.package_id || '');
  if (!specs.length && !o.sup_status) return { sup: null };
  const pick = supplierLot(o.game_id, o.package_id).pick;
  const sid = o.sup_supplier || pick || (specs.length === 1 ? specs[0].supplier : null);
  const costText = o.sup_cur === 'rub' && o.sup_cost_rub != null ? rubText(o.sup_cost_rub) : o.sup_cost_usd != null ? usdText(o.sup_cost_usd) : null;
  return { sup: {
    supplier: sid, supplierName: sid ? supplierName(sid) : specs.map(s => supplierName(s.supplier)).join(' / '),
    mapped: specs.length > 0, ready: specs.some(s => supplierReady(s.supplier)), pick,
    options: specs.filter(s => supplierReady(s.supplier)).map(s => ({ id: s.supplier, name: supplierName(s.supplier) })),
    status: o.sup_status || null, orderId: o.sup_order_id || null, error: o.sup_error || null,
    costUsd: o.sup_cost_usd ?? null, costText, attempts: o.sup_attempts || 0, startedAt: o.sup_started_at || null, updatedAt: o.sup_updated_at || null,
  } };
}

// Фоновая проверка: обрывы создания и статусы заказов у поставщиков.
let supTickBusy = false;
const ageSec = s => s ? (Date.now() - Date.parse(s.replace(' ', 'T') + 'Z')) / 1000 : Infinity;
async function supplierTick() {
  if (supTickBusy || !anySupplierReady()) return;
  supTickBusy = true;
  if (RESELL_KEY) codeStock.poll().catch(e=>console.warn('supplier stock poll:',e.status || e.code || 'network'));
  try {
    const rows = db.prepare(`SELECT id FROM orders WHERE sup_status IN ('creating', 'pending', 'processing') ORDER BY sup_updated_at LIMIT 200`).all();
    // Не больше 10 запросов к поставщикам за проход (у них лимиты на частоту) и 5 — к одному: его сбои не задерживают заказы у других.
    let calls = 0;
    const per = {};
    for (const { id } of rows) {
      if (calls >= 10) break;
      // Пока ждали ответа по прошлым заказам, этот могли проверить кнопкой и купить заново: берём его, каким он стал.
      const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      if (!SUP_ACTIVE.includes(o?.sup_status)) continue;
      const sid = o.sup_supplier || 'bulkepin';
      if (!supplierReady(sid) || supBusy.has(o.id) || (per[sid] || 0) >= 5) continue;
      const spend = n => { calls += n; per[sid] = (per[sid] || 0) + n; };
      supBusy.add(o.id);
      try {
        if (o.sup_status === 'creating') {
          const stuck = ageSec(o.sup_started_at) > 30 * 60;
          if (stuck && sid !== 'lootcodes' && sid !== 'byprice') {
            if (sid === 'foxreload') foxDrop(o).catch(() => {});
            supplierFail(o, `${supplierName(sid)} не отвечал 30 минут. Перед повтором проверьте в кабинете поставщика, нет ли заказа ${supWhere(o)}`);
            continue;
          }
          // LootCodes и ByPrice: повтор с тем же ключом безопасен (вернёт тот же заказ, второго не будет) — не бросаем, а повторяем раз в 5 минут.
          if (stuck && !supLastTry.has('stuck:' + o.id)) {
            supLastTry.set('stuck:' + o.id, Date.now());
            alertAdmin(`${supplierName(sid)} уже 30 минут не подтверждает заказ ${o.id} (${o.title}): ${o.sup_error || 'нет ответа'}. Повторяем с тем же ключом ${o.sup_key} — второго заказа не будет. Если выдадите вручную, переведите заказ в «Выполнен» — закупка остановится.`);
          }
          if (Date.now() - (supLastTry.get(o.id) || 0) >= (stuck ? 300_000 : 60_000)) { spend(1); await supplierCreate(o.id); }
          continue;
        }
        if (!o.sup_order_id) continue;
        // Долгие заказы опрашиваем реже: после 10 минут — раз в минуту, после 2 часов — раз в 5 минут.
        // ReSellCodes — не чаще раза в 20 секунд: у них 30 запросов в минуту на весь аккаунт.
        const age = ageSec(o.sup_started_at), every = age > 7200 ? 300 : age > 600 ? 60 : sid === 'resellcodes' ? 20 : 0;
        if (every && ageSec(o.sup_updated_at) < every) continue;
        spend(sid === 'lootcodes' || sid === 'byprice' ? 2 : 1); // выполненный заказ кодов — бывает два запроса: заказ и коды
        const so = await supplierGet(o);
        await applySupplierOrder(o.id, so);
        if ((so.raw === 'action_required' || so.raw === 'manual_review') && !supLastTry.has('act:' + o.id)) {
          supLastTry.set('act:' + o.id, Date.now());
          supplierHistory.record(o.id, so.raw, { sid, attempt: o.sup_attempts });
          alertAdmin(so.raw === 'manual_review'
            ? `${supplierName(sid)} проверяет заказ ${o.id} (${o.title}) вручную, закупка ${so.id}. Повторно не покупайте — дождитесь их решения.`
            : `${supplierName(sid)} ждёт код подтверждения по заказу ${o.id} (${o.title}), закупка ${so.id}. Посмотрите в кабинете поставщика.`);
        }
        if (SUP_ACTIVE.includes(so.status) && age > 2 * 3600 && !supLastTry.has('slow:' + o.id)) {
          supLastTry.set('slow:' + o.id, Date.now());
          alertAdmin(`Заказ ${o.id} (${o.title}) уже 2 часа в обработке у ${supplierName(sid)} (статус ${so.raw || so.status}). Проверьте в кабинете поставщика.`);
        }
      } catch (e) {
        // Не вышло — заказ в конец очереди (иначе одни и те же сбойные заказы занимали бы каждый проход); причину — в заказ и админу.
        db.prepare(`UPDATE orders SET sup_updated_at = datetime('now') WHERE id = ?`).run(o.id);
        if (!e.transient) {
          console.error('supplier tick', o.id, e.message);
          if (o.sup_status !== 'creating') db.prepare('UPDATE orders SET sup_error = ? WHERE id = ?').run(`не удаётся проверить: ${e.message}`.slice(0, 500), o.id);
          if (!supLastTry.has('err:' + o.id)) {
            supLastTry.set('err:' + o.id, Date.now());
            supplierHistory.record(o.id, 'check_failed', { sid, attempt: o.sup_attempts, reason: supplierReason(e) });
            alertAdmin(`Не удаётся проверить заказ ${o.id} (${o.title}) у ${supplierName(sid)}: ${e.message}. Проверяем дальше; посмотрите закупку ${o.sup_order_id || o.sup_key} в кабинете поставщика.`);
          }
        }
      } finally { supBusy.delete(o.id); }
    }
  } finally { supTickBusy = false; }
}

// ───────── Активация на нашем сайте (ByPrice: Roblox Plus, Fortnite) ─────────
// Код ByPrice покупатель не видит: после оплаты он входит в свой аккаунт в «Моих покупках», а сервер передаёт
// данные входа сервису активации вместе с кодом. Почту, коды из писем и коды Epic не храним; session_id (Roblox)
// и order_token (Fortnite) — только в базе, наружу не отдаём: по ним можно управлять заявкой.
// Наши состояния: wait — ждём покупателя; login — идёт вход (код из письма, выбор аккаунта, проверка Roblox);
// confirm — аккаунт найден, ждём подтверждения; relogin — Epic просит войти заново; queued — поставщик подключает;
// review — поставщик проверяет результат; done — готово; failed — не вышло, разбирается админ.
const ACT_MAX_TRIES = 10; // входов на заказ (каждый — письмо от Roblox или код Epic); дальше — через поддержку
const actKindOf = (gameId, pid) => pid ? (gamesById.get(gameId)?.packages || []).find(p => p.id === pid)?.act || null : null;
const actRow = orderId => db.prepare('SELECT * FROM activations WHERE order_id = ?').get(orderId);
const actInfo = a => parseJson(a?.info, {});
const actBusy = new Map(); // заказ → идущий шаг или опрос (Promise; у опроса .poll = true): по заказу — по одному
const actPolled = new Map(); // заказ → когда последний раз спрашивали статус у поставщика
const actWho = (a, i = actInfo(a)) => a?.kind === 'roblox'
  ? (i.account ? `${i.account.displayName || i.account.name}${i.account.displayName && i.account.name && i.account.displayName !== i.account.name ? ` (@${i.account.name})` : ''}` : '')
  : i.epicName || '';
const ACT_EXPIRED = 'Вход истёк. Начните заново — код не потрачен.';

// Записать шаг. info — целиком (то, что видят покупатель и админ); ref/token: undefined — не менять.
function actSave(orderId, { state, ref, token, info, tries }) {
  const a = actRow(orderId);
  const st = state ?? a.state;
  db.prepare(`UPDATE activations SET state = ?, ref = ?, token = ?, info = ?, tries = ?, updated_at = datetime('now'),
      done_at = CASE WHEN ? = 'done' THEN COALESCE(done_at, datetime('now')) ELSE done_at END WHERE order_id = ?`)
    .run(st, ref !== undefined ? ref : a.ref, token !== undefined ? token : a.token, JSON.stringify(info ?? actInfo(a)), tries ?? a.tries, st, orderId);
  if (st !== a.state) actChanged(orderId, st);
}
function actChanged(orderId, to) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const a = actRow(orderId), i = actInfo(a), who = actWho(a, i);
  if (!o || a.kind === 'login') return; // пополнением через вход в аккаунт управляет закупка
  if (to === 'done') {
    logAdmin({ name: 'Активация' }, 'act.done', o.id, `${o.title}: готово${who ? ` — ${who}` : ''}`);
    if (moveStatus(o.id, ['paid', 'processing'], 'done')) notifyCustomerOrderStatus(o, 'done').catch(() => {});
    else alertAdmin(`Активация по заказу ${o.id} (${o.title}) прошла, но заказ уже в статусе «${ORDER_STATUS_RU[o.status] || o.status}». Проверьте вручную.`);
  } else if (to === 'failed') {
    alertAdmin(`Активация по заказу ${o.id} (${o.title}) не прошла${who ? ` (${who})` : ''}: ${i.error || i.pstate || 'без объяснения'}. Код и номер заявки — в админке; разберитесь с ByPrice (поддержка @price287) и с покупателем.`);
  }
}
const actAlertOnce = (orderId, key, text) => { if (!supLastTry.has(`${key}:${orderId}`)) { supLastTry.set(`${key}:${orderId}`, Date.now()); alertAdmin(text); } };

// ── Roblox Plus: вход по почте и коду из письма или по логину и паролю → подтверждение аккаунта → подключение.
// checking_account, needs_login, account_mismatch, already_active в документации ByPrice нет — их обрабатывает их собственная
// страница активации: первое — вход ещё идёт, остальные — войти заново (до подтверждения код не потрачен).
const RB_STATE = { starting: 'login', checking_account: 'login', email_code: 'login', twofa: 'login', choose_account: 'login', security_question: 'login', ready: 'confirm',
  queued: 'queued', reserved: 'queued', prepared: 'queued', sending: 'queued', receipt_saved: 'queued', logging_out: 'queued',
  review: 'review', purchase_rejected: 'review', done: 'done', failed: 'failed', cancelled: 'failed', expired: 'wait', error: 'wait',
  needs_login: 'wait', account_mismatch: 'wait', already_active: 'wait' };
const RB_BUSY = ['starting', 'checking_account']; // вход идёт без покупателя — опрашиваем
const RB_RELOGIN = {
  already_active: 'На этом аккаунте уже есть Roblox Plus — код не потрачен. Войдите в другой аккаунт.',
  needs_login: 'Roblox просит войти заново. Начните вход ещё раз — код не потрачен.',
  account_mismatch: 'Roblox просит войти заново. Начните вход ещё раз — код не потрачен.',
};
const RB_PASS_MAX = 1024;
// Картинки плейсов в вопросе Roblox — только с их CDN (её разрешает CSP).
const rbxImage = u => { try { const x = new URL(String(u)); return x.protocol === 'https:' && /(^|\.)rbxcdn\.com$/.test(x.hostname) ? x.href : null; } catch { return null; } };
function rbApply(orderId, r, { confirmed = false } = {}) {
  const a = actRow(orderId), prev = actInfo(a);
  const ps = typeof r?.state === 'string' ? r.state.slice(0, 40) : '';
  const q = r?.security_question;
  const acc = r?.account && typeof r.account === 'object' && r.account.id
    ? { id: Number(r.account.id) || null, name: String(r.account.name || '').slice(0, 60), displayName: String(r.account.displayName || '').slice(0, 60) } : null;
  const info = {
    pstate: ps, confirmed: !!prev.confirmed || confirmed, porder: r?.order ?? prev.porder ?? null, since: prev.since || null,
    account: acc || (prev.confirmed ? prev.account || null : null),
    media: typeof r?.media === 'string' ? r.media.slice(0, 20) : null,
    choices: Array.isArray(r?.choices) ? r.choices.slice(0, 20).map(c => ({ id: Number(c?.id) || 0, name: String(c?.name || '').slice(0, 60) })).filter(c => c.id) : [],
    question: q && typeof q === 'object' && Array.isArray(q.choices) ? {
      id: q.id ?? null, count: Number.isInteger(q.selection_count) ? q.selection_count : null, needsPassword: q.needs_password === true,
      choices: q.choices.slice(0, 30).map(c => ({ id: String(c?.id ?? '').slice(0, 40), name: String(c?.name || '').slice(0, 80), image: rbxImage(c?.image) })).filter(c => c.id),
    } : null,
    accepted: r?.verification_accepted === true, error: null,
  };
  // Подтверждение отправлено, а ответ ещё не пришёл (или потерялся): опрос продолжаем, пока заявка не появится.
  if (prev.sent && ps === 'ready' && !confirmed) info.sent = true;
  let state = RB_STATE[ps] || (info.confirmed ? 'review' : 'login'); // незнакомое состояние успехом не считаем
  if (!RB_STATE[ps]) actAlertOnce(orderId, 'actunk', `Активация ${orderId}: сервис Roblox ответил незнакомым состоянием «${ps || 'пусто'}». Проверьте заказ.`);
  if (['queued', 'review', 'done', 'failed'].includes(state)) info.confirmed = true;
  if (info.confirmed && !info.since) info.since = Date.now();
  let ref;
  if (state === 'wait') {
    // Вход истёк, сброшен или Roblox просит войти заново. До подтверждения начинаем заново с тем же кодом; после — разбирается админ.
    if (info.confirmed) {
      state = 'review';
      if (ps !== 'expired' && ps !== 'error') actAlertOnce(orderId, 'actrelogin', `Активация ${orderId}: после подтверждения ByPrice просит войти в Roblox заново (статус «${ps}»${typeof r?.error === 'string' ? `: ${r.error.slice(0, 200)}` : ''}). Покупка у них сохранена. Уточните у ByPrice; если они подтвердят, нажмите в админке «Начать заново» — покупатель войдёт в тот же аккаунт ещё раз.`);
    } else { ref = null; info.error = (RB_RELOGIN[ps] && typeof r?.error === 'string' && r.error.trim().slice(0, 300)) || RB_RELOGIN[ps] || ACT_EXPIRED; }
  }
  actSave(orderId, { state, ref, info });
  return state;
}
// Сессии у ByPrice больше нет (404): до подтверждения — начать заново; после — заявка живёт отдельно, пусть смотрит админ.
function rbLost(orderId) {
  const a = actRow(orderId), i = actInfo(a);
  if (i.confirmed) {
    actSave(orderId, { state: 'review', info: { ...i, error: null } });
    actAlertOnce(orderId, 'actlost', `Активация ${orderId}: ByPrice больше не отдаёт статус входа в Roblox после подтверждения. Проверьте у поставщика по коду и заявке ${i.porder || '—'} (в админке).`);
  } else actSave(orderId, { state: 'wait', ref: null, info: { error: ACT_EXPIRED } });
}
// Ошибка шага Roblox: показываем покупателю понятный текст (ByPrice пишет их по-русски) и не теряем заявку.
// Сбой связи — исход шага неизвестен: сначала спрашиваем ByPrice, где сейчас вход (так велит их документация);
// если шаг всё-таки прошёл, ошибки нет.
async function rbFail(o, e) {
  if (e.status === 404) { rbLost(o.id); throw httpError(409, actInfo(actRow(o.id)).confirmed ? 'Проверяем подключение — обновите статус через минуту.' : ACT_EXPIRED); }
  const a = actRow(o.id);
  if (e.transient && a.ref) {
    const before = `${a.state}/${actInfo(a).pstate}`;
    const r = await bpAct('GET', `/api/roblox/sessions/${encodeURIComponent(a.ref)}`).catch(x => (x.status === 404 ? (rbLost(o.id), null) : null));
    if (r) rbApply(o.id, r);
    const b = actRow(o.id);
    if (`${b.state}/${actInfo(b).pstate}` !== before) return;
  }
  const i = actInfo(actRow(o.id));
  if (!e.transient) delete i.sent; // ByPrice ответил отказом — подтверждение не прошло, ждать нечего
  let msg = e.transient ? 'Сервис активации не ответил. Попробуйте ещё раз через минуту.' : String(e.message || 'Не получилось.').slice(0, 300);
  if (!e.transient && /код/i.test(e.message) && /не найден|использован|потрачен ранее/i.test(e.message)) {
    actAlertOnce(o.id, 'actcode', `Активация ${o.id} (${o.title}): ByPrice не принял наш код — «${e.message}». Код — в админке.`);
    msg = `Не получилось: с кодом заказа что-то не так. Мы уже разбираемся — напишите в поддержку, номер заказа ${o.id}.`;
  }
  actSave(o.id, { info: { ...i, error: msg } });
  throw httpError(e.transient ? 502 : 400, msg);
}
const rbVerify = async (o, a, body) => {
  let r;
  try { r = await bpAct('POST', '/api/roblox/verify', { session_id: a.ref, ...body }); } catch (e) { return rbFail(o, e); }
  rbApply(o.id, r);
};
const RB_ACTIONS = {
  // Вход по почте аккаунта (Roblox пришлёт на неё код) или по логину и паролю. Прошлый вход сбрасываем — повтор login
  // с тем же кодом вернул бы его. Пароль уходит только в ByPrice: не храним и не пишем в журналы.
  async start(o, a, b) {
    if (!['wait', 'login', 'confirm'].includes(a.state) || actInfo(a).confirmed) throw httpError(400, 'Активация уже идёт — начать заново нельзя.');
    if (actInfo(a).sent) throw httpError(409, 'Подтверждение уже отправлено — проверяем, дошло ли оно. Подождите минуту.');
    const method = b.method === 'password' ? 'password' : 'email';
    const login = String(b.login ?? b.email ?? '').trim().slice(0, 254);
    let req;
    if (method === 'password') {
      const password = typeof b.password === 'string' ? b.password : '';
      if (!/^\S{3,254}$/.test(login)) throw httpError(400, 'Укажите логин или почту аккаунта Roblox.');
      if (!password.trim() || password.length > RB_PASS_MAX) throw httpError(400, 'Введите пароль от аккаунта Roblox.');
      req = { code: a.code, method, identifier: login, password };
    } else {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(login)) throw httpError(400, 'Проверьте почту — похоже, в ней ошибка.');
      req = { code: a.code, method, identifier: login };
    }
    if (a.tries >= ACT_MAX_TRIES) throw httpError(429, `Слишком много попыток входа. Напишите в поддержку — номер заказа ${o.id}.`);
    // Ответ на прошлый вход мог потеряться, а вход у ByPrice — создаться: повтор login с тем же кодом вернул бы его, со старыми данными.
    // Почту и логин не храним — только отпечаток со способом входа, чтобы понять, другие ли они теперь; если другие — находим тот вход и сбрасываем.
    const mark = crypto.createHash('sha256').update(`${method}:${login.toLowerCase()}`).digest('hex').slice(0, 16), lost = actInfo(a).lost;
    let old = a.ref;
    if (!old && lost && lost !== mark) old = (await bpAct('POST', '/api/roblox/login', req).catch(() => null))?.session_id;
    if (old) await bpAct('POST', '/api/roblox/reset', { session_id: old }).catch(() => {});
    actSave(o.id, { state: 'wait', ref: null, tries: a.tries + 1, info: { lost: mark } });
    let r;
    try { r = await bpAct('POST', '/api/roblox/login', req); } catch (e) {
      // Вход у ByPrice мог создаться и при отказе (Roblox не подтвердил защитную проверку): запомним его — следующий вход его сбросит.
      if (typeof e.data?.session_id === 'string' && e.data.session_id) actSave(o.id, { ref: e.data.session_id.slice(0, 200) });
      if (e.code === 'verification_required' && method === 'password') e.message = `${String(e.message || 'Roblox не пустил по паролю.').trim()} Войдите по почте и коду из письма — так обычно получается.`;
      return rbFail(o, e);
    }
    if (typeof r?.session_id !== 'string' || !r.session_id) throw httpError(502, 'Сервис активации не начал вход. Попробуйте ещё раз.');
    actSave(o.id, { ref: r.session_id.slice(0, 200) });
    rbApply(o.id, r);
  },
  // Код из письма Roblox или двухэтапной проверки; recovery — резервный код Roblox.
  async otp(o, a, b) {
    if (a.state !== 'login' || !a.ref) throw httpError(400, 'Сначала укажите почту аккаунта Roblox.');
    const recovery = b.recovery === true, otp = String(b.otp ?? '').replace(/\s+/g, '');
    if (recovery ? !/^[A-Za-z0-9-]{4,40}$/.test(otp) : !/^\d{4,10}$/.test(otp)) throw httpError(400, recovery ? 'Проверьте резервный код.' : 'Код — это цифры из письма или приложения. Проверьте его.');
    return rbVerify(o, a, { otp, ...(recovery ? { verification_method: 'RecoveryCode' } : {}) });
  },
  async pick(o, a, b) {
    const id = Number(b.userId);
    if (a.state !== 'login' || !a.ref || !actInfo(a).choices?.some(c => c.id === id)) throw httpError(400, 'Выберите аккаунт из списка.');
    return rbVerify(o, a, { user_id: id });
  },
  // Вопрос Roblox «в каких плейсах вы играли»: ответы — id из показанных вариантов. Иногда Roblox просит к ним ещё раз пароль
  // (ByPrice его не хранит) — его передаём дальше и тоже не храним.
  async answer(o, a, b) {
    const q = actInfo(a).question;
    if (a.state !== 'login' || !a.ref || !q) throw httpError(400, 'Вопрос Roblox устарел — обновите окно.');
    const ids = new Set(q.choices.map(c => c.id));
    const answers = [...new Set((Array.isArray(b.answers) ? b.answers : []).map(String))].filter(x => ids.has(x));
    if (!answers.length || (q.count != null && answers.length !== q.count)) throw httpError(400, q.count ? `Нужно выбрать ровно ${q.count}.` : 'Выберите хотя бы один вариант.');
    const password = typeof b.password === 'string' ? b.password : '';
    if (q.needsPassword && (!password.trim() || password.length > RB_PASS_MAX)) throw httpError(400, 'Roblox просит ещё раз пароль от аккаунта — введите его.');
    return rbVerify(o, a, { answers, question_id: q.id, ...(q.needsPassword ? { password } : {}) });
  },
  async question(o, a) {
    if (a.state !== 'login' || !a.ref) throw httpError(400, 'Сначала укажите почту аккаунта Roblox.');
    return rbVerify(o, a, { refresh_question: true });
  },
  // «Продолжить вход»: код уже принят, Roblox ждёт повторного запроса без кода.
  async next(o, a) {
    if (a.state !== 'login' || !a.ref) throw httpError(400, 'Сначала укажите почту аккаунта Roblox.');
    return rbVerify(o, a, {});
  },
  // Покупатель увидел свой аккаунт и подтвердил: код закрепляется за ним, покупка ставится в очередь.
  async confirm(o, a) {
    if (a.state !== 'confirm' || !a.ref) throw httpError(400, 'Сначала войдите в аккаунт Roblox.');
    actSave(o.id, { info: { ...actInfo(a), sent: true, error: null } }); // ответ потеряется — фоновый опрос найдёт заявку
    let r;
    try { r = await bpAct('POST', '/api/roblox/confirm', { session_id: a.ref }); } catch (e) { return rbFail(o, e); }
    rbApply(o.id, r, { confirmed: true });
  },
  async reset(o, a) {
    if (actInfo(a).confirmed || !['wait', 'login', 'confirm'].includes(a.state)) throw httpError(400, 'Активация уже идёт — сменить аккаунт нельзя.');
    if (actInfo(a).sent) throw httpError(409, 'Подтверждение уже отправлено — проверяем, дошло ли оно. Подождите минуту.');
    if (a.ref) await bpAct('POST', '/api/roblox/reset', { session_id: a.ref }).catch(() => {});
    actSave(o.id, { state: 'wait', ref: null, info: a.ref ? {} : { lost: actInfo(a).lost } });
  },
};

// ── Fortnite: покупатель входит в Epic по ссылке и вставляет одноразовый authorizationCode → видит свой ник → подтверждает.
const EPIC_CLIENT = 'af43dc71dd91452396fcdffbd7a8e8a9'; // clientId из ссылки входа ByPrice — не путать с кодом
const EPIC_LOGIN_URL = `https://www.epicgames.com/id/login?redirectUrl=${encodeURIComponent(`https://www.epicgames.com/id/api/redirect?flow=login&responseType=code&clientId=${EPIC_CLIENT}`)}`;
const EPIC_CODE = s => {
  const t = String(s ?? '').slice(0, 4000);
  // Вставили весь ответ Epic — берём только authorizationCode (null — значит, вход не завершён).
  if (/"authorizationCode"/.test(t)) { const m = t.match(/"authorizationCode"\s*:\s*"([0-9a-f]{32})"/i); return m ? m[1].toLowerCase() : null; }
  const m = t.match(/\b([0-9a-f]{32})\b/i);
  return m && m[1].toLowerCase() !== EPIC_CLIENT ? m[1].toLowerCase() : null;
};
const FN_STATE = { prepared: 'confirm', queued_purchase: 'queued', purchasing: 'queued', queued_restore: 'queued', restoring: 'queued',
  done: 'done', needs_login: 'relogin', restore_review: 'review', restore_failed: 'failed', purchase_failed: 'failed' };
const FN_ERR = {
  AUTH_CODE_REQUIRED: 'Нужен код из Epic Games.',
  EPIC_AUTH_CLIENT_MISMATCH: 'Этот код получен не по нашей ссылке. Нажмите «Войти в Epic Games» здесь и скопируйте новый код.',
  OUT_OF_STOCK: 'Сейчас этот товар закончился у поставщика. Попробуйте через некоторое время — заказ сохранён.',
  EPIC_ADMISSION_UNAVAILABLE: 'Сервис активации сейчас не принимает заявки. Попробуйте через пару минут — с новым кодом из Epic.',
  EPIC_ADMISSION_UNCONFIRMED: 'Связь с сервисом активации прервалась. Получите новый код в Epic и попробуйте ещё раз.',
};
function fnApply(orderId, r, { confirmed = false, dflt = null } = {}) {
  const a = actRow(orderId), prev = actInfo(a);
  const ps = typeof r?.status === 'string' ? r.status.slice(0, 40) : '';
  const info = {
    ...prev, pstate: ps, confirmed: !!prev.confirmed || confirmed, error: null, canRetry: r?.can_retry === true,
    epicName: typeof r?.epic_display_name === 'string' && r.epic_display_name ? r.epic_display_name.slice(0, 60) : prev.epicName || null,
    credited: Number(r?.credited_vbucks) > 0 ? Number(r.credited_vbucks) : prev.credited || null,
    porder: typeof r?.order_id === 'string' ? r.order_id.slice(0, 80) : prev.porder || null,
  };
  // Незнакомый статус после подтверждения успехом не считаем — смотрит админ; до подтверждения (истёк вход) — начать заново.
  let state = FN_STATE[ps] || dflt || (info.confirmed ? 'review' : 'wait');
  if (!FN_STATE[ps] && !dflt && info.confirmed) actAlertOnce(orderId, 'actunk', `Активация ${orderId}: сервис Fortnite ответил незнакомым статусом «${ps || 'пусто'}». Проверьте заказ.`);
  let ref, token;
  if (state === 'confirm') info.until = Number(r?.expires_at) > 0 ? Number(r.expires_at) * 1000 : prev.until || null;
  if (state !== 'confirm' || confirmed) delete info.sent;
  if (['queued', 'review', 'done', 'failed', 'relogin'].includes(state)) info.confirmed = true;
  if (info.confirmed && !info.since) info.since = Date.now();
  if (state === 'wait') {
    ref = null; token = null;
    Object.assign(info, { since: null, until: null, epicName: null, canRetry: false, error: 'Вход в Epic истёк. Войдите ещё раз — код не потрачен.' });
  } else if (ps === 'purchase_failed' && r?.error_code === 'OUT_OF_STOCK') {
    // Покупка не началась, код действителен: покупатель повторит позже со свежим входом в Epic.
    state = 'wait'; ref = null; token = null;
    Object.assign(info, { confirmed: false, since: null, until: null, epicName: null, canRetry: false, error: FN_ERR.OUT_OF_STOCK });
    actAlertOnce(orderId, 'actstock', `Активация ${orderId}: у ByPrice кончился товар — покупка не началась, покупатель повторит позже.`);
  } else if (state === 'failed' && info.canRetry && (prev.retries || 0) < 2) state = 'queued'; // начисление повторим сами (actTick)
  actSave(orderId, { state, ref, token, info });
  return state;
}
// Ошибка шага Fortnite. Сбой связи при подтверждении или повторном входе — сначала узнаём у ByPrice статус заявки:
// если шаг прошёл, ошибки нет; подтверждение можно безопасно повторить — второй покупки не будет.
async function fnFail(o, e, step) {
  const a = actRow(o.id);
  if (e.transient && a.ref && a.token && step !== 'start') {
    const before = `${a.state}/${actInfo(a).pstate}`;
    const r = await bpAct('GET', `/api/fortnite/orders/${encodeURIComponent(a.ref)}`).catch(() => null);
    if (r) fnApply(o.id, r);
    const b = actRow(o.id);
    if (`${b.state}/${actInfo(b).pstate}` !== before) return;
  }
  const i = actInfo(actRow(o.id));
  if (!e.transient) delete i.sent; // ByPrice ответил отказом — подтверждение не прошло, ждать нечего
  let msg = FN_ERR[e.code];
  if (['CODE_NOT_FOUND', 'CODE_USED'].includes(e.code)) {
    actAlertOnce(o.id, 'actcode', `Активация ${o.id} (${o.title}): ByPrice не принял наш код (${e.code}). Код — в админке.`);
    msg = `Не получилось: с кодом заказа что-то не так. Мы уже разбираемся — напишите в поддержку, номер заказа ${o.id}.`;
  }
  if (!msg) msg = !e.transient ? String(e.message || 'Не получилось.').slice(0, 300)
    : step === 'confirm' ? 'Сервис активации не ответил. Нажмите «Подтвердить» ещё раз через минуту — второй покупки не будет.'
    : 'Сервис активации не ответил. Получите новый код в Epic и попробуйте ещё раз через минуту.';
  actSave(o.id, { info: { ...i, error: msg } });
  throw httpError(e.transient ? 502 : 400, msg);
}
async function fnRetry(o, a) {
  const i = actInfo(a);
  actSave(o.id, { info: { ...i, retries: (i.retries || 0) + 1, retryAt: Date.now() } });
  fnApply(o.id, await bpAct('POST', `/api/fortnite/orders/${encodeURIComponent(a.ref)}/retry`, { order_token: a.token }), { dflt: 'queued' });
}
const FN_ACTIONS = {
  // Код из Epic: ByPrice обменивает его на вход и возвращает ник — покупка ещё не начинается.
  async start(o, a, b) {
    if (!['wait', 'confirm'].includes(a.state)) throw httpError(400, 'Активация уже идёт — начать заново нельзя.');
    if (actInfo(a).sent) throw httpError(409, 'Подтверждение уже отправлено — проверяем, дошло ли оно. Подождите минуту.');
    const code = EPIC_CODE(b.authCode);
    if (!code) throw httpError(400, 'Не нашли код. Скопируйте значение authorizationCode — 32 латинские буквы и цифры — или весь текст со страницы.');
    if (a.tries >= ACT_MAX_TRIES) throw httpError(429, `Слишком много попыток входа. Напишите в поддержку — номер заказа ${o.id}.`);
    actSave(o.id, { state: 'wait', ref: null, token: null, tries: a.tries + 1, info: {} });
    let r;
    try { r = await bpAct('POST', '/api/fortnite/prepare', { code: a.code, authorization_code: code }); } catch (e) { return fnFail(o, e, 'start'); }
    if (r?.status !== 'prepared' || typeof r.order_id !== 'string' || typeof r.order_token !== 'string') throw httpError(502, 'Сервис активации ответил не так, как ожидалось. Получите новый код в Epic и попробуйте ещё раз.');
    actSave(o.id, { ref: r.order_id.slice(0, 120), token: r.order_token.slice(0, 200) });
    fnApply(o.id, r);
  },
  async confirm(o, a) {
    if (a.state !== 'confirm' || !a.ref || !a.token) throw httpError(400, 'Сначала войдите в Epic Games.');
    const i = actInfo(a);
    if (i.until && Date.now() > i.until && !i.sent) {
      actSave(o.id, { state: 'wait', ref: null, token: null, info: { error: 'Время на подтверждение вышло. Войдите в Epic ещё раз.' } });
      throw httpError(409, 'Время на подтверждение вышло. Войдите в Epic ещё раз.');
    }
    actSave(o.id, { info: { ...i, sent: true, error: null } }); // ответ потеряется — фоновый опрос найдёт заявку
    let r;
    try { r = await bpAct('POST', `/api/fortnite/orders/${encodeURIComponent(a.ref)}/confirm`, { order_token: a.token }); } catch (e) { return fnFail(o, e, 'confirm'); }
    fnApply(o.id, r, { confirmed: true, dflt: 'queued' });
  },
  // Epic попросил войти заново (needs_login): новый код от того же аккаунта.
  async reauth(o, a, b) {
    if (a.state !== 'relogin' || !a.ref || !a.token) throw httpError(400, 'Повторный вход сейчас не нужен.');
    const code = EPIC_CODE(b.authCode);
    if (!code) throw httpError(400, 'Не нашли код. Скопируйте значение authorizationCode — 32 латинские буквы и цифры — или весь текст со страницы.');
    if (a.tries >= ACT_MAX_TRIES) throw httpError(429, `Слишком много попыток входа. Напишите в поддержку — номер заказа ${o.id}.`);
    actSave(o.id, { tries: a.tries + 1 });
    let r;
    try { r = await bpAct('POST', `/api/fortnite/orders/${encodeURIComponent(a.ref)}/reauth`, { order_token: a.token, authorization_code: code }); } catch (e) { return fnFail(o, e, 'reauth'); }
    fnApply(o.id, r, { dflt: 'queued' });
  },
  async reset(o, a) {
    if (!['wait', 'confirm'].includes(a.state)) throw httpError(400, 'Активация уже идёт — сменить аккаунт нельзя.');
    if (actInfo(a).sent) throw httpError(409, 'Подтверждение уже отправлено — проверяем, дошло ли оно. Подождите минуту.');
    actSave(o.id, { state: 'wait', ref: null, token: null, info: {} });
  },
};

// ── Пополнение через вход в аккаунт (товары с act: 'login'): поставщик входит в игру под почтой и паролем покупателя.
// Спрашиваем их после оплаты, в «Моих покупках», и держим только в памяти сервера, пока идёт пополнение: в базе, журналах,
// админке и Telegram их нет, а в сохранённом теле закупки вместо них стоят «$login» и «$password».
// Состояния: wait — ждём почту и пароль; queued — они есть, закупка идёт или ждёт админа; done — зачислено.
// Просим данные ещё раз, только когда закупка точно не состоялась. Исход неизвестен (info.unsure) или дело в балансе, цене,
// наличии — остаёмся в queued: новые данные запустили бы вторую закупку.
const LOGIN_SRC = { $login: 'login', $password: 'password' }; // источники в suppliers.json
const LOGIN_TRIES = 5; // сколько раз покупатель может прислать данные; дальше — через поддержку
const LOGIN_KEEP_MS = 24 * 3600e3;
const LOGIN_FAILED = 'Пополнить не получилось. Проверьте почту и пароль: вход через Google, Apple и соцсети не подходит. Если всё верно, напишите в поддержку — поможем или вернём деньги.';
const LOGIN_LOST = 'Введите почту и пароль ещё раз: мы их не храним, а пополнение не успело начаться.';
const LOGIN_ASKED = 'Покупателя попросили проверить почту и пароль.';
const gameLogins = new Map(); // заказ → { login, password, at }
const viaLogin = o => actKindOf(o.game_id, o.package_id) === 'login';

// Подставить почту и пароль в запрос перед самой отправкой. false — их уже нет: сайт перезапускался.
function loginFill(o, to) {
  const spec = supplierSpec(o.game_id, o.package_id, o.sup_supplier), c = gameLogins.get(o.id);
  for (const [key, src] of Object.entries(spec?.fields || spec?.note || {})) {
    if (!LOGIN_SRC[src]) continue;
    if (!c) return false;
    to[key] = c[LOGIN_SRC[src]];
  }
  return true;
}
// Слова поставщика о таком заказе не записываем и не показываем: в них могли вернуться почта и пароль — частями, в любой
// кодировке. Остаются наша формулировка, номер ошибки и догадка, о чём он пишет.
const LOGIN_HINTS = [
  [/captcha|verification|2fa|two[ _-]?factor|\botp\b|(?:confirm\w*|security)[ _-]code|код подтверждения/i, 'похоже, нужен код подтверждения'],
  [/passw|credential|log[ _-]?in\b|sign[ _-]?in\b|e-?mail|парол|логин|почт/i, 'похоже, не подошли почта или пароль'],
];
const loginHint = (o, text) => {
  const c = gameLogins.get(o.id);
  let t = String(text ?? '');
  for (const v of c ? [c.password, c.login] : []) t = t.replaceAll(v, ' ');
  return LOGIN_HINTS.find(([re]) => re.test(t))?.[1] || '';
};
// Отказ или сбой поставщика. blame — отвечал на запрос с почтой и паролем: причина могла быть в них (withLogin).
const loginError = (o, blame = false) => e => {
  if (!viaLogin(o) || !(e instanceof SupplierError)) throw e;
  const reason = supplierReason(e), known = Object.hasOwn(FOX_ERR, e.code), hint = [400, 422].includes(e.status) && loginHint(o, e.message);
  const withLogin = blame && [400, 422].includes(e.status) && (known ? /NOTE_FIELD_(INVALID|REJECTED)$/.test(e.code) : ['details', 'error'].includes(reason));
  throw Object.assign(new SupplierError(e.own + (hint ? `, ${hint}` : ''), { status: e.status, code: known ? e.code : '', transient: e.transient }), { reason, withLogin });
};
// Заказ у поставщика: номер, статус и цена. Коды и «дополнительные данные» в нём — не товар, а данные аккаунта.
const loginOrder = (o, so) => ({ id: so.id, status: [...SUP_ACTIVE, 'completed', 'failed', 'cancelled', 'refunded'].includes(so.status) ? so.status : 'processing',
  raw: Object.hasOwn(FOX_STATUS, so.raw) ? so.raw : null, codes: [], costUsd: so.costUsd, costRub: so.costRub,
  error: so.error ? loginHint(o, so.error) || 'причину смотрите в кабинете поставщика' : null });
// Прошлая закупка могла пройти: без проверки в кабинете поставщика новую не начинаем.
const loginUnsure = o => o.sup_status === 'error' && !!actInfo(actRow(o.id)).unsure;
// Попросить у покупателя почту и пароль. error — почему просим ещё раз. Заказ уже закрыт — не просим (false).
function loginAsk(o, error, notice = null) {
  if (!['paid', 'processing'].includes(db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id).status)) return false;
  if (db.prepare(`INSERT OR IGNORE INTO activations (order_id, kind, code) VALUES (?, 'login', '')`).run(o.id).changes) supplierHistory.record(o.id, 'login_wait');
  else if (actRow(o.id).state !== 'wait') {
    actSave(o.id, { state: 'wait', info: { error } });
    supplierHistory.record(o.id, 'login_again', {}, notice);
    notifyCustomerOrderStatus(o, 'login').catch(() => {});
  }
  return true;
}
// Закупка точно не состоялась: освобождаем заказ и просим данные ещё раз.
function loginRefused(o, msg, ask = LOGIN_FAILED) {
  db.prepare(`UPDATE orders SET sup_status = 'error', sup_error = ?, sup_updated_at = datetime('now') WHERE id = ?`).run(String(msg).slice(0, 500), o.id);
  supLastTry.delete(o.id);
  const text = loginAsk(o, ask, ask === LOGIN_FAILED ? 'login' : null) ? `${msg}. ${LOGIN_ASKED}` : msg;
  alertAdmin(`Автозакуп ${o.id} (${o.title}): ${text}`);
  return { error: text };
}
// Данных больше нет: сайт перезапускался или прошли сутки. Закупка точно не прошла — просим их ещё раз.
function loginLost(o) {
  if (actRow(o.id)?.state !== 'queued' || [...SUP_ACTIVE, 'completed'].includes(o.sup_status) || supBusy.has(o.id) || adjustments.locked(o.id) || loginUnsure(o)) return;
  loginAsk(o, LOGIN_LOST);
}
// Заказ закрыт или данные лежат дольше суток — стираем.
function loginSweep() {
  for (const [id, c] of gameLogins) {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id), open = ['paid', 'processing'].includes(o?.status);
    if (open && Date.now() - c.at <= LOGIN_KEEP_MS) continue;
    gameLogins.delete(id);
    if (open) loginLost(o);
  }
}
// Покупатель прислал почту и пароль — сразу начинаем закупку.
function loginStep(o, b) {
  if (b?.action !== 'start') throw httpError(400, 'Неизвестное действие.');
  if (!actRow(o.id)) loginAsk(o); // заказ отметили оплаченным в админке — о данных ещё не спрашивали
  const a = actRow(o.id);
  if (a.state !== 'wait') throw httpError(409, 'Данные уже получили. После пополнения заказ станет «Выполнен».');
  if (supBusy.has(o.id) || SUP_ACTIVE.includes(o.sup_status)) throw httpError(409, 'Подождите несколько секунд и отправьте ещё раз.');
  const login = String(b.login ?? '').trim(), password = typeof b.password === 'string' ? b.password : '';
  if (login.length > 254 || !login.isWellFormed() || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(login)) throw httpError(400, 'Проверьте почту — похоже, в ней ошибка.');
  if (!password.trim() || password.length > 256 || !password.isWellFormed()) throw httpError(400, 'Введите пароль от аккаунта.');
  if (a.tries >= LOGIN_TRIES) throw httpError(429, `Слишком много попыток. Напишите в поддержку — номер заказа ${o.id}.`);
  gameLogins.set(o.id, { login, password, at: Date.now() });
  actSave(o.id, { state: 'queued', tries: a.tries + 1, info: {} });
  supplierHistory.record(o.id, 'login_sent');
  void startFulfill(o.id);
}

// Шаг покупателя. Долгий шаг (проверка Roblox бывает дольше минуты) доделывается в фоне: ответим через 25 секунд
// с busy, итог страница узнает опросом. Ошибку такого шага покупатель увидит в info.error.
async function actStep(o, body) {
  const kind = actKindOf(o.game_id, o.package_id);
  if (!kind) throw httpError(400, 'Этот товар не активируется на сайте.');
  if (!['paid', 'processing'].includes(o.status)) throw httpError(400, o.status === 'done' ? 'Заказ уже выполнен.' : 'Заказ не в работе — активировать его нельзя.');
  if (kind === 'login') return loginStep(o, body);
  const acts = kind === 'roblox' ? RB_ACTIONS : FN_ACTIONS, name = String(body?.action || '');
  if (!Object.hasOwn(acts, name)) throw httpError(400, 'Неизвестное действие.');
  const cur = actBusy.get(o.id);
  if (cur && !cur.poll) throw httpError(409, 'Предыдущий шаг ещё выполняется — подождите несколько секунд.');
  if (cur) await cur.catch(() => {}); // идёт опрос статуса — дожидаемся, он быстрый
  if (actBusy.has(o.id)) throw httpError(409, 'Предыдущий шаг ещё выполняется — подождите несколько секунд.');
  const a = actRow(o.id);
  if (!a) throw httpError(409, 'Код ещё готовится — подождите минуту.');
  let detached = false;
  const p = acts[name](o, a, body || {}).catch(e => {
    // Шаг ушёл в фон и не удался: ответ уже отдан, так что ошибку покажем в окне активации.
    if (detached) {
      const i = actInfo(actRow(o.id));
      if (!i.error) actSave(o.id, { info: { ...i, error: e.status && e.status < 500 || e.status === 502 ? String(e.message).slice(0, 300) : 'Не получилось. Попробуйте ещё раз или напишите в поддержку.' } });
    }
    throw e;
  });
  actBusy.set(o.id, p);
  p.then(() => {}, () => {}).then(() => { if (actBusy.get(o.id) === p) actBusy.delete(o.id); });
  const slow = await Promise.race([p.then(() => false), new Promise(r => setTimeout(r, 25e3, true).unref())]);
  if (slow) detached = true;
  return slow ? { busy: true } : null;
}

// Статус у поставщика — когда что-то может поменяться без покупателя: идёт подключение или проверка результата,
// у Roblox — ещё и вход с проверкой (starting, checking_account). Чаще раза в 3 секунды на заказ не спрашиваем.
async function actRefresh(o, { force = false } = {}) {
  const a = actRow(o.id);
  if (!a?.ref || actBusy.has(o.id)) return;
  const i = actInfo(a);
  if (!force && !(['queued', 'review'].includes(a.state) || (a.state === 'confirm' && i.sent) || (a.kind === 'roblox' && a.state === 'login' && RB_BUSY.includes(i.pstate)))) return;
  if (!force && Date.now() - (actPolled.get(o.id) || 0) < 3000) return;
  actPolled.set(o.id, Date.now());
  const p = (async () => {
    if (a.kind === 'roblox') {
      let r;
      try { r = await bpAct('GET', `/api/roblox/sessions/${encodeURIComponent(a.ref)}`); } catch (e) { if (e.status === 404) return rbLost(o.id); throw e; }
      rbApply(o.id, r);
    } else fnApply(o.id, await bpAct('GET', `/api/fortnite/orders/${encodeURIComponent(a.ref)}`));
  })();
  p.poll = true;
  actBusy.set(o.id, p);
  try { await p; } finally { if (actBusy.get(o.id) === p) actBusy.delete(o.id); }
}

// Фоновый опрос: заказ доходит до «Выполнен», даже если покупатель закрыл страницу. Свежие подключения — раз в 15 с,
// после 10 минут — раз в 2 минуты, после 2 часов — раз в 10 минут. Долгая проверка — тревога админу (один раз).
let actTickBusy = false;
async function actTick() {
  if (actTickBusy) return;
  actTickBusy = true;
  try {
    const rows = db.prepare(`SELECT a.* FROM activations a JOIN orders o ON o.id = a.order_id
      WHERE a.ref IS NOT NULL AND a.state IN ('queued', 'review', 'login', 'confirm') AND o.status IN ('paid', 'processing') ORDER BY a.updated_at LIMIT 100`).all();
    let calls = 0;
    for (const a of rows) {
      if (calls >= 8) break;
      const i = actInfo(a);
      if (a.state === 'login' && !(a.kind === 'roblox' && RB_BUSY.includes(i.pstate))) continue;
      if (a.state === 'confirm' && !i.sent) continue;
      const age = (Date.now() - (i.since || Date.parse(a.created_at.replace(' ', 'T') + 'Z'))) / 1000;
      const every = age > 7200 ? 600 : age > 600 ? 120 : 15;
      if (Date.now() - (actPolled.get(a.order_id) || 0) < every * 1000) continue;
      const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(a.order_id);
      calls++;
      try {
        await actRefresh(o, { force: true });
        const b = actRow(o.id), bi = actInfo(b);
        // Fortnite: начисление не прошло, но его можно повторить без новой покупки — повторяем сами, не чаще раза в 2 минуты, дважды.
        if (b.kind === 'fortnite' && b.state === 'queued' && bi.canRetry && b.token) {
          if ((bi.retries || 0) >= 2) actSave(o.id, { state: 'failed', info: { ...bi, error: 'начисление не прошло и после двух повторов' } });
          else if (Date.now() - (bi.retryAt || 0) > 120e3) { calls++; await fnRetry(o, b); }
        }
        if (b.state === 'review' && age > 1800) actAlertOnce(o.id, 'actrev', `Активация ${o.id} (${o.title}) уже ${Math.round(age / 60)} мин на проверке у ByPrice. Код и заявка — в админке; при долгом ожидании напишите их поддержке (@price287).`);
        if (b.state === 'queued' && age > 7200) actAlertOnce(o.id, 'actslow', `Активация ${o.id} (${o.title}) идёт у ByPrice больше 2 часов. Проверьте у поставщика.`);
      } catch (e) {
        if (!e.transient) actAlertOnce(o.id, 'acterr', `Не удаётся узнать статус активации ${o.id} (${o.title}) у ByPrice: ${e.message}. Проверяем дальше.`);
      }
    }
  } finally { actTickBusy = false; }
}

// Активация в «Моих покупках»: шаг и то, что на нём показать. Без кода, session_id и order_token.
const ACT_PUBLIC = ['pstate', 'account', 'media', 'choices', 'question', 'accepted', 'epicName', 'until', 'credited', 'error', 'confirmed', 'sent'];
function publicAct(o) {
  const kind = actKindOf(o.game_id, o.package_id);
  if (!kind) return undefined;
  if (lab) return lab.activation(o,kind);
  const a = actRow(o.id);
  if (kind === 'login') {
    const g = gamesById.get(o.game_id);
    return { kind, service: g.login, warn: g.loginNote, tip: g.loginTip, state: a?.state || 'wait', error: actInfo(a).error, tries: a?.tries || 0, maxTries: LOGIN_TRIES };
  }
  if (!a) return { kind, state: 'prep' };
  const i = actInfo(a), cur = actBusy.get(o.id);
  return { kind, state: a.state, busy: !!cur && !cur.poll, ...Object.fromEntries(ACT_PUBLIC.filter(k => i[k] != null && i[k] !== '').map(k => [k, i[k]])),
    ...(kind === 'fortnite' ? { loginUrl: EPIC_LOGIN_URL } : {}), tries: a.tries, maxTries: ACT_MAX_TRIES };
}
// В админке — ещё код (чтобы выдать вручную или написать поставщику), номер заявки и попытки входа.
function adminOrderAct(o) {
  const act = publicAct(o);
  if (!act) return {};
  // Самих данных нет и здесь: только есть ли они у сервера — без них повторить закупку нельзя.
  if (act.kind === 'login') return { act: { ...act, hasLogin: gameLogins.has(o.id) } };
  const a = actRow(o.id), i = actInfo(a);
  return { act: a ? { ...act, code: a.code, porder: i.porder || null, tries: a.tries, canRetry: !!i.canRetry && !!a.token, retries: i.retries || 0,
    who: actWho(a, i) || null, updatedAt: a.updated_at, doneAt: a.done_at } : act };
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
// Только переписка. Платежи, сигналы безопасности и кнопки заказов остаются в TG_SUPPORT_CHAT.
const TG_HELPDESK = (process.env.TELEGRAM_HELPDESK_CHAT_ID || '').trim() || TG_SUPPORT_CHAT;
// Получатель сигналов о ручной выдаче не получает прав на заказы.
const TG_MANUAL_CHAT = (process.env.TELEGRAM_MANUAL_CHAT_ID || '').trim();
const payFacts = createFacts({ db, inTx }); // счета платёжки и время смены статуса заказа — для CRM
const supplierHistory = createSupplierHistory(db, {
  publicUrl: PUBLIC_URL,
  sendNotice: TG_TOKEN && TG_MANUAL_CHAT
    ? text => tgCall('sendMessage', { chat_id: TG_MANUAL_CHAT, text, disable_web_page_preview: true })
    : null,
});
const adjustments = createAdjustments({ db, inTx, balanceMove, httpError, history: supplierHistory, busy: supBusy });

// Проверяем последнюю известную доступность приза без закупки и запросов к поставщикам.
// Цену, сигнал о балансе и имя поставщика получает только администратор.
const winterQuote = db.prepare(`SELECT data FROM supplier_prices WHERE lot=? AND sid=?
  AND seen>=? ORDER BY since DESC LIMIT 1`);
function winterAvailability(item) {
  const {gameId:g,packageId:p}=item;
  if (!p) return null;  // произвольная сумма Steam проверяется при выдаче
  const {pick}=supplierLot(g,p);
  const providers = supplierSpecs(g,p).map(s=>s.supplier).filter(s=>!pick || pick===s);
  const quotes = providers.map(sid=>{
    const row = winterQuote.get(g+'|'+p+'|',sid,Date.now()-3600000);
    return row && { sid, ...parseJson(row.data,{}) };
  }).filter(Boolean);
  if (!quotes.length || providers.length!==quotes.length) return null;
  const live = quotes.filter(q=>q.available && q.cost>0);
  if (!live.length) return quotes.every(q=>q.available===false) ? 'Проверьте наличие товара перед выдачей.' : null;
  const best = cheapestCost(live.map(q => ({...q, costRub: q.cost})));
  if (!best) return null;
  if (best.cost > Math.floor(item.v/item.quantity)) return 'Цена закупки требует проверки до выдачи.';
  if (best.payable === false) {
    const price = best.currency === 'rub' ? best.rub+' ₽' : '$'+best.usd;
    return 'Перед одобрением пополните баланс '+supplierName(best.sid)+'. Стоимость за единицу '+price+'.';
  }
  return null;
}
const lab = LAB_SOCKET && (await import('./lab/shop.mjs')).createShop({db,inTx,httpError,snapshot,publicUser,onOrderPaid,
  createSession,setCookie,SID,moveStatus,changeOrderStatus,balanceMove,refTouch,publicOrder,actKindOf,loginFailed:LOGIN_FAILED});
const winterContext = (req,res,user) => lab ? null : user && !user.isAdmin ? { dev:devOf(req,res), ip:clientIp(req) } : null;
const winter = createWinter({ db, inTx, httpError, start:process.env.NY_EVENT_START, availability:winterAvailability,
  ...(lab ? {clock:lab.clock,simulation:lab} : {}),
  quote:it=>it.packageId ? priceBook.current(it.gameId,it.packageId)?.cost : topupCost(it.gameId,'RUB',it.v), rate:usdRate,
  sendNotice:TG_TOKEN && TG_MANUAL_CHAT
    ? text=>tgCall('sendMessage',{chat_id:TG_MANUAL_CHAT,text,disable_web_page_preview:true}) : null,
  getGame:id => getEffectiveCatalog({ includeHidden:true }).games.find(g => g.id===id) });

const codeStock = createCodeStock({
  db, inTx, history: supplierHistory,
  getOrder: number => resell('GET', `/orders/${encodeURIComponent(number)}`, {prio:'poll'}),
});

// Корзина использует тот же каталог, поля получателя и защиту цены, что и быстрая покупка.
// Для предварительного расчёта не нужны ни UID, ни email, ни сервер игрока.
function cartLines(body,recipient) {
  if (!Array.isArray(body.items) || !body.items.length || body.items.length>CART_LIMIT) {
    throw httpError(400,`В корзине должно быть от 1 до ${CART_LIMIT} товаров.`);
  }
  const eff = getEffectiveCatalog(), lines = [], activations = new Map();
  for (const [index,input] of body.items.entries()) {
    const n = input?.quantity ?? 1;
    if (!input || typeof input.gameId!=='string' || !Number.isInteger(n) || n<1 || n>CART_LIMIT-lines.length) {
      throw httpError(400,`Проверьте количество. В одной корзине может быть до ${CART_LIMIT} товаров.`);
    }
    try {
      const {game,pkg,packageId,amount:price,title,account,data} = orderLine(eff,input,recipient);
      if (pkg?.act) {
        const product = supplierSpec(game.id,pkg.id,'byprice')?.product;
        const stock = bpCache.stock.get(product), wanted = (activations.get(product) || 0) + n;
        if (stock && stock.available!=null && Date.now()-stock.at<15*60_000 && wanted>stock.available) {
          throw httpError(409,'Недостаточно активаций. Уменьшите количество.');
        }
        activations.set(product,wanted);
      }
      if (recipient && /email|почт/i.test(game.field.label) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.split(' · ')[0])) {
        throw httpError(400,'Проверьте адрес электронной почты.');
      }
      if (!Number.isSafeInteger(price) || price<1) throw httpError(409,'Цена временно недоступна.');
      for (let i=0;i<n;i++) lines.push({ index,gameId:game.id,packageId,price,title,account,data });
    } catch (e) {
      if (!e.status) throw e;
      throw httpError(e.status,`Товар №${index+1}. ${e.message}`,e.apiCode || 'CART_LINE');
    }
  }
  return lines;
}
const cartLot = x => JSON.stringify([x.gameId,x.packageId]);
async function cartCosts(lines) {
  // Одинаковый лот проверяем один раз. Ограничиваем параллельные запросы к поставщикам.
  const lots = [...new Map(lines.filter(l=>l.packageId).map(l=>[cartLot(l),l])).values()];
  const costs = new Map();
  async function worker() {
    while (lots.length) {
      const l = lots.shift();
      try {
        costs.set(cartLot(l),await checkBeforePay({ game_id:l.gameId,package_id:l.packageId },{ refresh:true }));
      } catch (e) {
        if (!e.status) throw e;
        throw httpError(e.status,`${l.title}. ${e.message}`,e.apiCode);
      }
    }
  }
  await Promise.all([worker(),worker()]);
  return costs;
}
function ensureCartCost(l,costs,method) {
  const cost = l.packageId ? costs.get(cartLot(l)) : topupCost(l.gameId,l.data.currency,l.data.sum);
  if (cost && !covers(proceeds(l.amount,shopFeeFor(method))+l.bonus,cost)) {
    if (l.discount) throw httpError(409,`${l.title}. Сейчас этот товар доступен только без скидки.`,'DISCOUNT_UNAVAILABLE');
    throw httpError(409,`${l.title}. Цена изменилась. Проверьте сумму и оформите заказ ещё раз.`,'PRICE_CHANGED');
  }
}
async function checkCartResume(rows) {
  const lines = rows.map(o=>({ gameId:o.game_id,packageId:o.package_id,title:o.title,amount:o.amount,
    discount:o.discount,bonus:o.ny_bonus,method:o.pay_method,data:orderData(o) }));
  const costs = await cartCosts(lines), eff = getEffectiveCatalog();
  for (const l of lines) {
    const g = eff.games.find(g=>g.id===l.gameId && !g.partner);
    if (!g || (l.packageId && !g.packages.some(p=>p.id===l.packageId && !p.soldOut))) {
      throw httpError(409,`${l.title}. Сейчас этот товар недоступен.`);
    }
    ensureCartCost(l,costs,l.method);
  }
  const first = rows[0];
  if (rows.some(o=>o.ref_disc>0) && db.prepare(`SELECT 1 FROM orders WHERE user_id=? AND cart_id IS NOT ?
      AND ref_disc>0 AND status IN ('paid','processing','done') LIMIT 1`).get(first.user_id,first.cart_id)) {
    throw httpError(409,'Скидка друга уже использована в другом заказе.');
  }
}

// До оформления код приглашения лишь проверяем. Привязка, списания и создание
// всех заказов проходят вместе в одной транзакции после повторной сверки.
function calculateCart({ req,res,user,body },recipient=false,commitCosts=null) {
  const lines = cartLines(body,recipient), cfg = refCfg();
  for (const l of lines) l.refEligible = cfg.on && !cfg.gamesOff.includes(l.gameId);
  const all = lines.reduce((s,l)=>s+l.price,0), eligible = lines.filter(l=>l.refEligible);
  const refBase = eligible.reduce((s,l)=>s+l.price,0);
  const code = normCode(body.promoCode);
  const promo = code && db.prepare('SELECT 1 FROM promos WHERE code=?').get(code) ? evaluatePromo(code,all) : null;
  const typed = code && !promo ? refOwner(code) : null;
  if (code && !promo && !typed) throw httpError(400,'Промокод не найден или неактивен.','CART_PROMO');
  let offer = refOfferFor(req,user);
  if (typed) {
    const err = refTypedError(user,typed);
    if (err) throw httpError(400,err,'CART_PROMO');
    offer = { pct:typed.ref_disc_pct ?? cfg.discPct, max:typed.ref_disc_max ?? cfg.discMax };
  }
  const ref = !promo && !!offer && body.withoutDiscount!==true && refBase>0;
  const discount = promo?.discount ?? (ref ? refDiscount(refBase,offer.pct,offer.max) : 0);
  const opts = payOptions();
  const method = body.payMethod || opts[0]?.method || null;
  const opt = opts.find(o=>o.method===method);
  if (method && method!=='BALANCE' && !opt) throw httpError(409,'Способ оплаты недоступен. Выберите другой.','CART_METHOD');
  const available = user ? winter.bonus.balance(user.id).amount : 0;
  const q = priceCart(lines,{ discount,ref,bonusAvailable:body.useBonus===true ? available : 0,feePct:opt?.fee || 0 });
  const items = q.items.map(l=>({ index:l.index, price:l.price, title:l.title, amount:l.amount,
    bonus:l.bonus, fee:l.fee, discount:l.discount, eventAmount:l.eventAmount }));
  const token = digestCart([user?.id || null,method,code,ref,items,
    lines.map(l=>[l.gameId,l.packageId,l.data.sum,l.data.currency])]);
  if (recipient && (body.quote!==token || body.expectedTotal!==q.total)) {
    throw httpError(409,'Сумма или скидка изменилась. Проверьте итог и подтвердите ещё раз.','PRICE_CHANGED');
  }
  if (commitCosts) {
    if (method==='CARD' && PAYMENT_MODE==='cispay' && q.total>0 && q.total<50) {
      throw httpError(409,'Минимальная сумма оплаты картой — 50 ₽. Выберите другой способ оплаты.');
    }
    for (const l of q.items) ensureCartCost(l,commitCosts,method);
    const owner = refForOrder(req,res,user,{ id:(eligible[0] || lines[0]).gameId },typed);
    if (ref && q.discount && (!owner.refUser || owner.pct!==offer.pct || owner.max!==offer.max)) {
      throw httpError(409,'Скидка друга изменилась. Проверьте сумму ещё раз.','PRICE_CHANGED');
    }
    const src = srcFromCookie(req);
    return { ...q, method, ref, refUser:owner.refUser, promoCode:promo?.code || null,
      source:src ? JSON.stringify(src) : null, ym:ymClientId(req) };
  }
  if (recipient) return lines;
  const w = winter.summary(user);
  return { ...q, items, method, methods:opts, quote:token, ref, promo:promo?.code || typed?.ref_code || null,
    bonusAvailable:available, balance:user ? balanceOf(user.id) : 0,
    event:w.active && !w.blocked ? { joined:!!(w.joined || w.ready), levels:w.thresholds || {}, paid:w.paid||0, rewardMin:w.rewardMin, preview:!!user?.isAdmin || (PAYMENT_MODE==='test' && !lab) } : null };
}

const carts = createCartPayments({ db,inTx,httpError,balanceMove,balanceOf,bonus:winter.bonus,markPaid,
  paidAt:winter.paidAt,dispatch:dispatchPaid,mode:PAYMENT_MODE,yookassa,publicUrl:PUBLIC_URL,
  cispay:(method,path,body)=>cispay(method,path,body,AbortSignal.timeout(15000)),
  defaultMethod:CISPAY_METHOD,allowSandbox:CISPAY_ALLOW_SANDBOX,alertAdmin,publicOrder,checkResume:checkCartResume,
  fullRefund:{ apply:o=>changeOrderStatus(o,'refunded',true,true),
    notify:o=>notifyCustomerOrderStatus(o,'refunded').catch(()=>{}) } });


// Закрываем неоплаченный заказ, лишь когда заплатить по нему уже нельзя: счёта не было, или платёжка ответила,
// что он истёк либо отклонён (gw, его ставит syncOrderWithGateway). Возраст или недоступность счёта не означают отмену.
// Бонусы возвращает триггер ny_unreserve. Ключ повтора отпускаем: то же нажатие оформит новый заказ, а не покажет закрытый.
function closeUnpaid(o) {
  if (o.cart_id || o.status!=='pending' || ['BALANCE','BONUS','GIFT'].includes(o.pay_method) ||
      paymentRequests.has(o.user_id+'|'+o.id)) return false;
  if (o.payment_id && !['EXPIRED','FAILED'].includes(o.gw)) return false;
  return !!db.prepare(`UPDATE orders SET status='canceled',req_key=NULL,updated_at=datetime('now')
    WHERE id=? AND status='pending' AND payment_id IS ?`).run(o.id,o.payment_id).changes;
}
// Неоплаченный заказ живёт сутки, это написано в условиях: дальше цена в нём устарела, а кнопка «Оплатить» рядом
// с давно купленным товаром — повод заплатить дважды. Сначала спрашиваем платёжку: деньги пришли — заказ уйдёт в выдачу,
// не ответила или платёж ещё идёт — спросим в следующий раз. Не нашла свой же счёт — это сбой или чужие настройки,
// поэтому ждём трое суток. Заказ, заведённый админом, оплачивают мимо сайта, его не трогаем.
const olderThan = (o,days) => Date.now()-Date.parse(o.created_at+'Z') >= days*864e5;
const unpaidClosed = () => httpError(409,'Заказ не оплачен и закрыт. Оформите его заново по сегодняшней цене.','PRICE_CHANGED');
let closingUnpaid = false;
async function closeOldUnpaid() {
  if (closingUnpaid) return;
  closingUnpaid = true;
  try {
    for (const o of db.prepare(`SELECT * FROM orders WHERE status='pending' AND cart_id IS NULL
        AND created_at<=datetime('now','-24 hours') AND coalesce(payment_id,'') NOT LIKE 'manual-%'`).all()) {
      try {
        const fresh = await syncOrderWithGateway(o).catch(e => {
          if (e.gatewayStatus===404 && olderThan(o,3)) return { ...o, gw:'EXPIRED' };
          throw e;
        });
        if (fresh) closeUnpaid(fresh);
      } catch (e) { console.error('close unpaid',o.id,e.message); } // один сбойный заказ не держит остальные
    }
  } catch (e) { console.error('close unpaid:',e.message); }
  finally { closingUnpaid = false; }
}
function winterTick() {
  try {
    for (const o of db.prepare(`SELECT * FROM orders WHERE status='pending' AND ny_bonus>0
        AND cart_id IS NULL AND payment_id IS NULL AND created_at<=datetime('now','-30 minutes') LIMIT 100`).all()) closeUnpaid(o);
    winter.expire();
    winter.notifyBudget().catch(e=>console.error('winter budget:',e.tgStatus || e.code || 'error'));
    for (const id of winter.dispatch()) {
      if (lab) { lab.dispatch(id); continue; }
      const o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
      supplierHistory.record(id,'paid');
      if (FULFILLMENT_MODE === 'auto_demo') {
        moveStatus(id, ['paid'], 'done');
        continue;
      }
      notifyCustomerOrderStatus(o,'paid').catch(() => {});
      supplierFulfill(id).catch(e => {
        console.error('winter fulfillment',id,e.code || 'error');
        const current = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
        if (current?.status==='paid' && !current.sup_status) supplierFail(current,'Проверьте выдачу приза вручную.');
      });
    }
  } catch (e) { console.error('winter:', e.code || 'error'); }
}


// Предложение относится только к уже оплаченному заказу, по которому ещё
// не было ни одной попытки списания у поставщика. Перед показом предложения
// и перед списанием доплаты заново ищем доступный резерв.
async function adjustmentAmount(o) {
  const { pick } = supplierLot(o.game_id, o.package_id);
  const specs = supplierSpecs(o.game_id, o.package_id).filter(s => supplierReady(s.supplier) && (!pick || s.supplier === pick));
  if (!specs.length || !supplierAutoOn(o.game_id, o.package_id)) throw httpError(409, 'Автоматическая закупка для заказа недоступна.');
  const rate = usdRate(), at = Date.now();
  const quotes = await quoteAll(specs, o, true, rate);
  if (!supplierAutoOn(o.game_id, o.package_id) || supplierLot(o.game_id, o.package_id).pick !== pick || rate !== usdRate()) {
    throw httpError(409, 'Условия изменились. Проверьте сумму ещё раз.');
  }
  const best = rememberPrices(o, quotes, rate, at, 'paid');
  const extra = best && Math.max(0, Math.ceil(best.costRub - proceeds(o.amount, shopFeeFor(o.pay_method)) - o.ny_bonus - 1e-9));
  if (!best || (extra && (!best.payable || (best.balanceUsd == null && best.balanceRub == null)))) {
    throw httpError(409, 'Сейчас подтвердить выдачу не удалось. Деньги не списаны. Повторите позже или обратитесь в поддержку.');
  }
  return extra;
}

// На неоднозначный ответ не посылаем повторный возврат. Следующее нажатие
// только запрашивает статус исходного платежа. Подтверждение вебхуком тоже
// завершает возврат, даже если администратор уже закрыл страницу.
async function refundAdjustment(o, body) {
  const { r } = adjustments.verify(o.id, body.version, ['refund', 'refunding']);
  const start = r.state === 'refund';
  if (start && body.confirmAmount !== o.amount) throw httpError(409, 'Для возврата подтвердите полную сумму платежа.');
  if (o.pay_method === 'BALANCE') {
    if (!db.prepare("SELECT 1 FROM balance_tx WHERE kind='order' AND ref=? AND user_id=? AND amount=?").get(o.id, o.user_id, -o.amount)) {
      throw httpError(409, 'Списание с баланса не подтверждено.');
    }
  } else if (PAYMENT_MODE === 'cispay') {
    if (o.cart_id) {
      const ok = await carts.refundItem(o,start,()=>adjustments.refunding(o.id,body.version));
      return ok ? { refunded:o.amount } : { pending:true };
    }
    const suffix = '?id=' + encodeURIComponent(o.payment_id);
    const p = await cispay('GET', '/payments/status' + suffix).catch(() => null);
    if (!matchesInvoice(p, o, o.amount) || p.charged_amount !== o.amount * 100) {
      throw httpError(409, 'Не удалось сверить платёж. Проверьте сумму и заказ в кабинете cisPay.');
    }
    if (p.status !== 'REFUNDED') {
      if (!start) return { pending: true };
      if (p.status !== 'PAID' || p.payment_in_progress) throw httpError(409, 'Проверьте статус платежа в cisPay.');
      adjustments.refunding(o.id, body.version);
      const result = await cispay('POST', '/payments/refund' + suffix, { confirm_amount: p.charged_amount }).catch(() => null);
      if (result?.transaction_id !== o.payment_id || result.status !== 'REFUNDED') return { pending: true };
    }
  } else if (PAYMENT_MODE !== 'test' || o.payment_id !== 'test-' + o.id) {
    throw httpError(409, 'Проверьте возврат в кабинете платёжной системы.');
  }
  const live = db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
  if (live.status !== 'refunded') {
    if (live.status !== 'paid' || live.payment_id !== o.payment_id || !adjustments.locked(o.id)) {
      throw httpError(409, 'Состояние изменилось. Проверьте заказ и платёж.');
    }
    changeOrderStatus(live, 'refunded', true);
    notifyCustomerOrderStatus(live, 'refunded').catch(() => {});
  }
  return { refunded: o.amount };
}
const support = createSupport({ db, inTx, tgCall, operator: TG_TOKEN ? TG_HELPDESK : '', adminChat: TG_SUPPORT_CHAT, httpError,
  uploadDir: path.join(path.dirname(DB_PATH), 'support-uploads') });
const supportActor = user => user.id + ':' + user.sess.id;
function receiveSupport(msg) {
  const result = support.receive(msg);
  if (result === 'customer' || result === 'operator' || result === 'album') {
    // Собираем части одного альбома. Интервал очереди также подхватит их после перезапуска.
    if (msg.media_group_id) setTimeout(runSupportQueue, ALBUM_DELAY + 25).unref();
    else runSupportQueue();
  }
  return result;
}
function runSupportQueue() {
  if (TG_TOKEN) support.flush().catch(e => console.error('support queue:', e.code || 'error'));
}
const TG_WEBHOOK_SECRET = TG_TOKEN ? crypto.createHmac('sha256', TG_TOKEN).update('vaigame-tg-webhook').digest('hex').slice(0, 48) : '';
const STEAM_KEY = process.env.STEAM_API_KEY || '';
const STEAM_ON = process.env.STEAM_LOGIN !== 'off';
const callbackUrl = provider => `${PUBLIC_URL}/api/auth/${provider}/callback`;
const authDone = (ok, reason, isNew) => ({ redirect: `${PUBLIC_URL}/#/${ok ? 'auth-ok' + (isNew ? '?new=1' : '') : 'auth-error' + (reason ? '?' + encodeURIComponent(reason) : '')}` });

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
    const multipart = body instanceof FormData;
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, {
      signal: AbortSignal.timeout(multipart ? 90000 : 15000),
      method: 'POST',
      headers: multipart ? {} : { 'Content-Type': 'application/json' },
      body: multipart ? body : JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok && j.ok, status: r.status, j };
  };
  let res = await send(payload);
  // Если Telegram отклонил icon_custom_emoji_id (например, у владельца отключился Premium), повторяем с fallback-эмодзи.
  if (!res.ok && payload?.reply_markup?.inline_keyboard && /emoji|icon|button/i.test(res.j.description || '')) {
    res = await send({ ...payload, reply_markup: stripCustomIconsFromMarkup(payload.reply_markup) });
  }
  if (!res.ok) throw Object.assign(new Error(`TG ${method}: ${res.j.description || res.status}`), {
    tgStatus: res.status, retryAfter: Number(res.j.parameters?.retry_after) || 0,
  });
  return res.j.result;
}

function tgMainKeyboard() {
  return {
    inline_keyboard: [
      [tgBtn('orders', 'Мои заказы', { callback_data: 'faq:orders' }), tgBtn('operator', 'Написать оператору', { callback_data: 'faq:operator', style: 'primary' })],
      [tgBtn('delivery', 'Сроки выдачи', { callback_data: 'faq:delivery' }), tgBtn('pay', 'Способы оплаты', { callback_data: 'faq:pay' })],
      [tgBtn('safety', 'Безопасность', { callback_data: 'faq:safety' }), tgBtn('refund', 'Возврат средств', { callback_data: 'faq:refund' })],
      [{ text: '🔔 Мои подписки', callback_data: 'stock:list' }],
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
  const toBalance = o.pay_method === 'BALANCE' ? `${Number(o.amount).toLocaleString('ru-RU')} ₽` : '';
  // Активация на сайте: «в работе» — значит, код куплен и покупателю осталось войти в свой аккаунт.
  const login = viaLogin(o), act = login ? null : actKindOf(o.game_id, o.package_id), who = act ? actWho(actRow(o.id)) : '';
  const actAcc = act === 'roblox' ? 'Roblox' : 'Epic Games';
  // Пополнение через вход в аккаунт: что сделать, где форма и что в чат данные не присылают.
  const ask = text => `<blockquote>${escHtml(o.title)} → <code>${escHtml(o.account)}</code>\n${escHtml(text)}\n${escHtml(`${PUBLIC_URL}/#/account?order=${o.id}`)}\nСюда, в чат, почту и пароль не присылайте.</blockquote>`;
  const msgs = {
    paid: login
      ? `${tgEmoji('done')} <b>Заказ ${escHtml(o.id)} оплачен: осталось ввести почту и пароль</b>\n${ask(`Откройте заказ на сайте и введите почту и пароль от аккаунта ${gamesById.get(o.game_id).login} — после этого начнём пополнение.`)}`
      : `${tgEmoji('done')} <b>Оплата по заказу ${escHtml(o.id)} получена</b>\n<blockquote>${escHtml(o.title)} → <code>${escHtml(o.account)}</code>\nЗаказ передан в выдачу.</blockquote>`,
    login: login && `${tgEmoji('work')} <b>Заказ ${escHtml(o.id)}: введите почту и пароль ещё раз</b>\n${ask(actInfo(actRow(o.id)).error || '')}`,
    processing: act
      ? `${tgEmoji('work')} <b>Заказ ${escHtml(o.id)}: осталось активировать</b>\n<blockquote>${escHtml(o.title)}\nОткройте «Мои покупки» и войдите в свой аккаунт ${actAcc} — подключим сразу: ${escHtml(PUBLIC_URL)}/#/account</blockquote>`
      : `${tgEmoji('work')} <b>Заказ ${escHtml(o.id)} взят в работу</b>\n<blockquote>${escHtml(o.title)} скоро будет зачислен на <code>${escHtml(o.account)}</code>.</blockquote>`,
    done: act && !o.code
      ? `${tgEmoji('vaigame')} <b>Заказ ${escHtml(o.id)} выполнен!</b>\n<blockquote>${escHtml(o.title)} — подключено${who ? ` на аккаунт ${escHtml(who)}` : ''}.\nСпасибо за покупку в Vaigame!</blockquote>`
      : o.code
      ? `${tgEmoji('vaigame')} <b>Код по заказу ${escHtml(o.id)} готов!</b>\n<blockquote>${escHtml(o.title)}\nОткройте код на сайте в разделе «Мои покупки»: ${escHtml(PUBLIC_URL)}/#/account${recordWarningFor(o.game_id) ? "\n⚠️ Перед открытием кода включите запись экрана." : ""}</blockquote>`
      : `${tgEmoji('vaigame')} <b>Заказ ${escHtml(o.id)} выполнен!</b>\n<blockquote>${escHtml(o.title)} зачислен на <code>${escHtml(o.account)}</code>.\n${login ? 'Теперь лучше сменить пароль от аккаунта игры.\n' : ''}Спасибо за покупку в Vaigame!</blockquote>`,
    canceled: `${tgEmoji('cancel')} <b>Заказ ${escHtml(o.id)} отменён</b>\n<blockquote>${toBalance ? `${toBalance} вернулись на ваш баланс Vaigame.\n` : ''}Если есть вопросы — напишите прямо в этот чат.</blockquote>`,
    refunded: `${tgEmoji('refund')} <b>Возврат по заказу ${escHtml(o.id)}</b>\n<blockquote>${toBalance ? `${toBalance} вернулись на ваш баланс Vaigame.` : 'Средства возвращены тем же способом оплаты.'}</blockquote>`,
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
  if (await stock.handle(u)) return;
  if (await tgLogin.handle(u)) return;

  // 1) Нажатия на inline-кнопки
  if (u.callback_query) {
    const cq = u.callback_query;
    const chatId = String(cq.message?.chat?.id || '');
    const data = String(cq.data || '');

    if (await support.answerButton(cq)) return;

    // Админ меняет статус заказа прямо из Telegram
    if (data.startsWith('ord:') && TG_SUPPORT_CHAT && chatId === TG_SUPPORT_CHAT) {
      const [, nextStatus, orderId] = data.split(':');
      if (ORDER_STATUSES.includes(nextStatus) && orderId) {
        const o = db.prepare('SELECT o.*, u.name user_name, u.email user_email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?').get(orderId);
        if (o) {
          let back = 0;
          try { back = changeOrderStatus(o, nextStatus); } catch (e) {
            await tgCall('answerCallbackQuery', { callback_query_id: cq.id, text: e.message.slice(0, 190), show_alert: true }).catch(() => {});
            return;
          }
          o.status = nextStatus;
          await tgCall('answerCallbackQuery', { callback_query_id: cq.id, text: `${orderId}: ${ORDER_STATUS_RU[nextStatus]}${back ? ` · ${back} ₽ вернулись на баланс` : ''}` }).catch(() => {});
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
    if (cq.message?.chat?.type !== 'private' || chatId === TG_HELPDESK || chatId === TG_SUPPORT_CHAT) return;
    const FAQ_ANSWERS = {
      delivery: `${tgEmoji('delivery')} <b>Сроки выдачи</b>\n<blockquote>Обычно 1–5 минут после оплаты (максимум до 24 часов). Статус заказа всегда виден в разделе «Мои покупки» на сайте.</blockquote>`,
      pay: `${tgEmoji('pay')} <b>Способы оплаты</b>\n<blockquote>СБП, банковские карты РФ и криптовалюта (USDT) через защищённую платёжную страницу.</blockquote>`,
      safety: `${tgEmoji('safety')} <b>Безопасность аккаунта</b>\n<blockquote>Обычно пополняем по ID, нику, логину или кодом: пароль от аккаунта не нужен. Он нужен только для товаров «через вход в аккаунт», и вводят его на сайте, в «Моих покупках». Сюда, в чат, пароли и коды входа не присылайте.</blockquote>`,
      refund: `${tgEmoji('refund')} <b>Возврат средств</b>\n<blockquote>Если товар не был зачислен — вернём полную сумму. Напишите номер заказа (например, <code>VG-...</code>) оператору.</blockquote>`,
    };
    if (data === 'faq:operator') {
      const active = db.prepare('SELECT active_order_id FROM tg_users WHERE chat_id=?').get(chatId);
      support.visit(chatId, active?.active_order_id || '', cq.from);
      await tgCall('sendMessage', {
        chat_id: chatId, parse_mode: 'HTML',
        text: `${tgEmoji('operator')} <b>Чат с оператором</b>\n<blockquote>Напишите ваш вопрос одним или несколькими сообщениями (можно с номером заказа <code>VG-...</code> и скриншотом). Не присылайте пароли и коды входа.</blockquote>`,
      });
    } else if (data === 'faq:orders') {
      const list = getCustomerOrdersByTg(cq.from.id);
      const text = list.length
        ? `${tgEmoji('orders')} <b>Ваши последние заказы</b>\n<blockquote>` + list.map(o => `• <code>${escHtml(o.id)}</code> — ${escHtml(o.title)} (${Number(o.amount).toLocaleString('ru-RU')} ₽) · <b>${escHtml(ORDER_STATUS_RU[seenStatus(o)] || o.status)}</b>`).join('\n') + '</blockquote>'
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
  if (msg.text && !msg.reply_to_message && /^\/myid(@\w+)?$/i.test(text)) {
    await tgCall('sendMessage', {
      chat_id: chatId, parse_mode: 'HTML',
      text: `${tgEmoji('vaigame')} ID этого чата: <code>${escHtml(chatId)}</code>\n<blockquote>Укажите его в <code>TELEGRAM_SUPPORT_CHAT_ID</code> на сервере, чтобы получать заказы и отвечать клиентам.</blockquote>`,
    });
    return;
  }

  // Принимаем ответ только на конкретное сообщение бота в настроенном чате.
  if (chatId === TG_HELPDESK) {
    if (await support.replyCommand(msg)) return;
    const result = receiveSupport(msg);
    if (result === 'unlinked' && (msg.chat.type === 'private' || msg.reply_to_message?.from?.is_bot)) {
      await tgCall('sendMessage', { chat_id: chatId, text: 'Клиенту ничего не отправлено. Нажмите «Ответить» под обращением и ответьте на приглашение бота. Для старого обращения отправьте /reply и его номер.' }).catch(() => {});
    }
    return;
  }
  if (msg.chat.type !== 'private' || chatId === TG_SUPPORT_CHAT) return;
  if (msg.text && /^\/start\b/i.test(text)) {
    const arg = text.split(/\s+/)[1] || '';
    const orderId = arg.match(/^order_(VG-[A-F0-9]{6,10})$/i)?.[1]?.toUpperCase();
    if (orderId || arg === 'support') support.visit(chatId, orderId || '', msg.from);
    // Без личной ссылки бот не знает, какой браузер впустить.
    const guest = !arg && !db.prepare(`SELECT 1 FROM identities WHERE provider = 'telegram' AND subject = ?`).get(chatId);
    await tgCall('sendMessage', {
      chat_id: chatId, parse_mode: 'HTML',
      text: orderId
        ? `${tgEmoji('vaigame')} <b>Обращение по заказу</b> <code>${escHtml(orderId)}</code>\n<blockquote>Напишите вопрос или отправьте скриншот. Не присылайте пароли и коды входа. Оператор ответит здесь.</blockquote>`
        : `${tgEmoji('vaigame')} <b>Vaigame · Поддержка 24/7</b>\n<blockquote>Выберите тему или напишите вопрос. Если он касается заказа, укажите номер <code>VG-...</code>. Не присылайте пароли и коды входа.</blockquote>${guest ? '\nХотите войти на сайт через Telegram? Нажмите там кнопку «Telegram», и она приведёт сюда.' : ''}`,
      reply_markup: tgMainKeyboard(),
    });
    return;
  }
  if (receiveSupport(msg) === 'customer') {
    // Подтверждаем запись в базу. Доставка оператору может ещё ожидать повтора.
    tgCall('sendMessage', { chat_id: chatId, text: msg.media_group_id ? 'Вложения получены. Ответ поддержки придёт в этот чат.' : 'Сообщение сохранено. Ответ поддержки придёт в этот чат.' }).catch(() => {});
  }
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
  return on ? currentUser(req, res) : null;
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
    db.prepare('UPDATE users SET email = ?, email_verified = 1 WHERE id = ?').run(email, user.id);
}
function unlinkIdentity(userId, provider) {
  if (provider === 'telegram' && winter.locked(userId)) throw httpError(409, 'Telegram закреплён за вашим участием в новогодней акции. Если вы потеряли доступ, обратитесь в поддержку.');
  if (!PROVIDER_RU[provider]) throw httpError(404, 'Неизвестный способ входа.');
  const u = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(userId);
  const ids = db.prepare('SELECT provider FROM identities WHERE user_id = ?').all(userId);
  if (!ids.some(i => i.provider === provider)) throw httpError(400, `${PROVIDER_RU[provider]} не привязан.`);
  if (ids.length <= 1 && !u.pass_hash) throw httpError(400, 'Это единственный способ входа — сначала привяжите другой, иначе вы потеряете доступ к профилю.');
  if (provider === 'telegram') tgLogin.cancel(userId);
  db.prepare('DELETE FROM identities WHERE user_id = ? AND provider = ?').run(userId, provider);
}
function finishProvider(req, res, provider, info) {
  const linkUser = takeLinkIntent(req, res);
  if (!linkUser) return authDone(true, null, signInWith(req, res, provider, info).isNew);
  try { linkIdentity(linkUser, provider, info); return linkDone(provider); }
  catch (e) { return linkDone(provider, e.status ? e.message : 'Не удалось привязать'); }
}

// ───────── Вход и регистрация по почте ─────────
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const emailOf = body => String(body.email || '').trim().toLowerCase();
// Неверный пароль: после 8 ошибок вход в аккаунт закрыт на 15 минут (failGuard). wrong — что ответить покупателю.
function loginByPassword(req, res, email, password, wrong) {
  failGuard('pw:' + email);
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!u || !u.pass_hash || !checkPassword(password, u.pass_hash)) {
    if (failNote('pw:' + email, 8) && u) secLog(u.id, u.is_admin ? 'admin.pw_locked' : 'pw_locked', req);
    throw httpError(401, wrong, 'PASSWORD');
  }
  if (u.is_banned) throw httpError(403, `Аккаунт заблокирован${u.ban_reason ? ': ' + u.ban_reason : '.'}`);
  fails.delete('pw:' + email);
  createSession(req, res, u.id, 'password');
  return publicUser(u);
}
// Почта свободна и согласие получено — это проверяет вызывающий.
function createByPassword(req, res, { email, name, password }) {
  const id = Number(db.prepare(`INSERT INTO users (email, name, pass_hash, consent_at) VALUES (?, ?, ?, datetime('now'))`)
    .run(email, name, hashPassword(password)).lastInsertRowid);
  createSession(req, res, id, 'password');
  refBindFromCookie(id, req, res);
  srcBind(id, req);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
}

// ───────── «Забыли пароль?» ─────────
// Письма с кодом уходят через Resend с адреса поддержки. Без RESEND_API_KEY восстановления на сайте не видно.
const mailer = createMailer({ key: process.env.RESEND_API_KEY || '', url: (process.env.RESEND_API_URL || 'https://api.resend.com').replace(/\/$/, ''),
  from: process.env.MAIL_FROM || 'Vaigame <support@vaigame.com>' });
let mailAlertAt = 0;
const resets = createPasswordReset({ db, mailer, httpError, onFail(why) {
  console.error('mail:', why);
  if (Date.now() - mailAlertAt < 3600e3) return;
  mailAlertAt = Date.now();
  notifyAdmins(`Не уходят письма с кодом для нового пароля: ${why}. Покупатели не могут восстановить вход.`);
} });

// Находит пользователя по привязанному входу; если его нет — привязывает к аккаунту с тем же
// подтверждённым email или создаёт новый. Нажимая кнопку входа, человек соглашается с офертой и политикой
// (об этом сказано прямо под кнопками), поэтому согласие фиксируется временем создания.
function signInWith(req, res, provider, { subject, email, name }) {
  subject = String(subject);
  let userId = db.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').get(provider, subject)?.user_id;
  let created = false;
  if (!userId) {
    email = email ? String(email).trim().toLowerCase() : null;
    const byEmail = email && db.prepare('SELECT id, email_verified FROM users WHERE email = ?').get(email);
    if (byEmail) {
      userId = byEmail.id;
      // Профиль с этой почтой зарегистрирован по паролю, а почту никто не подтверждал (писем мы не шлём).
      // Её мог заранее занять кто угодно, чтобы потом попасть в профиль настоящего владельца. Google или Discord
      // почту подтвердили — значит, профиль его: пароль, заданный при регистрации, отключаем, все старые сеансы завершаем.
      if (!byEmail.email_verified) {
        db.prepare('UPDATE users SET email_verified = 1, pass_hash = NULL WHERE id = ?').run(userId);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
        secLog(userId, 'email.claimed', req, provider);
      }
    } else {
      const fallback = { google: 'Игрок', discord: 'Игрок', steam: 'Steam-игрок', telegram: 'Игрок' }[provider];
      userId = Number(db.prepare(`INSERT INTO users (email, name, consent_at, email_verified) VALUES (?, ?, datetime('now'), ?)`)
        .run(email, String(name || fallback).trim().slice(0, 40) || fallback, email ? 1 : 0).lastInsertRowid);
      created = true;
    }
    db.prepare('INSERT INTO identities (provider, subject, user_id) VALUES (?, ?, ?)').run(provider, subject, userId);
  }
  const existingUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (existingUser?.is_banned) throw httpError(403, `Аккаунт заблокирован${existingUser.ban_reason ? ': ' + existingUser.ban_reason : '.'}`);
  const session = createSession(req, res, userId, provider);
  // Новый аккаунт после перехода по ссылке приглашения — сразу привязываем к пригласившему.
  if (created) { refBindFromCookie(userId, req, res); srcBind(userId, req); }
  // isNew — для цели Метрики «Регистрация» (вход через соцсеть, создавший аккаунт).
  // Номер сеанса — неперечисляемое свойство: в ответы API (JSON) не попадает.
  return Object.defineProperty({ ...publicUser(existingUser), ...(created ? { isNew: true } : {}) }, 'session', { value: session });
}

// Владелец Telegram нажал в боте «Это был не я»: закрываем профиль на всех устройствах и убираем
// способы входа, которые посторонний мог добавить. mail — была ли у профиля почта до него.
function revokeLogin({ uid, tg, since, mail }) {
  inTx(() => {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);
    db.prepare(`DELETE FROM identities WHERE user_id = ? AND NOT (provider = 'telegram' AND subject = ?) AND unixepoch(created_at) >= ?`)
      .run(uid, tg, Math.floor(since / 1000));
    if (!mail) db.prepare('UPDATE users SET email = NULL, email_verified = 0, pass_hash = NULL WHERE id = ?').run(uid);
  });
  secLog(uid, 'sessions_end_all', null, 'Telegram: «Это был не я»');
  notifyAdmins(`Покупатель #${uid} отменил чужой вход кнопкой в боте. Проверьте его профиль: баланс, покупки и почту.`);
}
// Пустой профиль: человек с почтой случайно завёл второй, войдя через Telegram. Терять в нём нечего (нет покупок, денег,
// переписки, приглашений), поэтому Telegram из него можно привязать к настоящему.
const emptyProfile = uid => !!db.prepare(`SELECT 1 FROM users u WHERE u.id = ? AND email IS NULL AND pass_hash IS NULL
  AND is_admin = 0 AND is_banned = 0 AND balance = 0 AND ref_balance = 0 AND ref_blogger = 0
  AND (SELECT count(*) FROM identities WHERE user_id = u.id) = 1 AND NOT EXISTS (SELECT 1 FROM users f WHERE f.ref_by = u.id)
  AND NOT EXISTS (SELECT 1 FROM support_threads WHERE chat_id = 'web:u:' || u.id)
  ${['orders', 'topups', 'balance_tx', 'ref_tx', 'ref_clicks', 'cart_payments', 'reviews', 'ny_members'].map(t => `AND NOT EXISTS (SELECT 1 FROM ${t} WHERE user_id = u.id)`).join(' ')}`).get(uid);
function linkTelegram(uid, subject) {
  inTx(() => {
    const old = db.prepare(`SELECT user_id FROM identities WHERE provider = 'telegram' AND subject = ?`).get(subject)?.user_id;
    if (old && old !== uid && emptyProfile(old)) for (const t of ['identities', 'sessions']) db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(old);
    linkIdentity({ id: uid }, 'telegram', { subject });
  });
}
const tgLogin = createTelegramLogin({ db, httpError, bot: TG_TOKEN || lab ? TG_BOT_USERNAME : '', send: lab ? lab.telegram : tgCall,
  revoke: revokeLogin,
  // До регистрации (uid нет) ивент открыт любому, дальше смотрим на самого покупателя.
  event: uid => {
    const s = winter.summary(uid ? publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(uid)) : null);
    return !!(s.active && (!uid || s.ready || s.joined && !s.blocked));
  },
  link: linkTelegram, unlink: uid => unlinkIdentity(uid, 'telegram'), empty: emptyProfile,
  endSession: id => db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes > 0 });
const TG_COOKIE = 'vg_tg', TG_PATH = '/api/auth/telegram';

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
  // Подпись Telegram действует час и только один раз: перехваченную ссылку входа нельзя повторить.
  if (!(Date.now() / 1000 - Number(data.auth_date) < 3600)) return null;
  if (tgSeen.has(data.hash)) return null;
  tgSeen.set(data.hash, Date.now() + 3600e3);
  return data;
}
const tgSeen = new Map();

// ───────── Отзывы ─────────
// Анонимный отзыв: на сайте вместо имени и фото автора — «Анонимный покупатель». Кто написал, видит только админка:
// отзыв привязан к заказу, по нему разбирают жалобы.
const ANON_NAME = 'Анонимный покупатель';
const publicReview = r => ({
  id: r.id, rating: r.rating, text: r.text, gameId: r.game_id, title: r.title || null,
  userName: r.anonymous ? ANON_NAME : r.user_name || 'Покупатель', avatar: !r.anonymous && r.avatar ? `avatars/${r.avatar}` : null,
  anonymous: !!r.anonymous,
  createdAt: r.created_at, edited: r.updated_at !== r.created_at,
  reply: r.reply_text ? { text: r.reply_text, at: r.reply_at || null } : null,
});
// Фильтр по игре или категории каталога (category → список игр этой категории).
function reviewFilter(url) {
  const game = url.searchParams.get('game');
  const cat = url.searchParams.get('cat');
  if (game) return { where: 'r.game_id = ?', args: [game] };
  if (cat) {
    const ids = allBaseGames().filter(g => g.cat === cat).map(g => g.id);
    if (!ids.length) return { where: '0', args: [] };
    return { where: `r.game_id IN (${ids.map(() => '?').join(',')})`, args: ids };
  }
  return { where: '1', args: [] };
}

// ───────── Статистика для админки ─────────
// Период — по часовому поясу админа: tzo — минуты к востоку от UTC (в браузере −getTimezoneOffset()).
// Внутри считаем в «местных» миллисекундах (время + смещение, разобранное как UTC); в базе created_at — UTC 'YYYY-MM-DD HH:MM:SS'.
const DAY_MS = 864e5;
const sqlTs = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const STAT_PAID = `(o.amount>0 AND o.status IN ('paid', 'processing', 'done'))`;
const STAT_PERIODS = ['today', 'yesterday', '7d', '30d', 'month', 'prevmonth', 'all', 'custom'];
function statsPeriod(q) {
  const tzo = Math.max(-840, Math.min(840, Math.round(Number(q.get('tzo')) || 0)));
  const off = tzo * 60e3, loc = Date.now() + off;
  const today = Math.floor(loc / DAY_MS) * DAY_MS;
  const t = new Date(today), mon = k => Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + k, 1);
  const day = s => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    const v = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
    return m && new Date(v).getUTCDate() === +m[3] && +m[1] >= 2020 ? v : null;
  };
  const kind = STAT_PERIODS.includes(q.get('period')) ? q.get('period') : '7d';
  let from, to;
  if (kind === 'today') [from, to] = [today, today + DAY_MS];
  else if (kind === 'yesterday') [from, to] = [today - DAY_MS, today];
  else if (kind === '7d') [from, to] = [today - 6 * DAY_MS, today + DAY_MS];
  else if (kind === '30d') [from, to] = [today - 29 * DAY_MS, today + DAY_MS];
  else if (kind === 'month') [from, to] = [mon(0), mon(1)];
  else if (kind === 'prevmonth') [from, to] = [mon(-1), mon(0)];
  else if (kind === 'custom') {
    from = day(q.get('from')); to = day(q.get('to'));
    if (from == null || to == null) throw httpError(400, 'Укажите даты периода.');
    if (to < from) [from, to] = [to, from];
    to += DAY_MS;
    if (to - from > 3 * 366 * DAY_MS) throw httpError(400, 'Период — не больше трёх лет.');
  } else {
    // Всё время: с первого заказа или регистрации.
    const first = db.prepare('SELECT MIN(t) t FROM (SELECT MIN(created_at) t FROM orders UNION ALL SELECT MIN(created_at) FROM users)').get().t;
    const ms = first ? Date.parse(first.replace(' ', 'T') + 'Z') : NaN;
    from = Number.isNaN(ms) ? today : Math.min(today, Math.floor((ms + off) / DAY_MS) * DAY_MS);
    to = today + DAY_MS;
  }
  // Сравнение — с таким же прошлым периодом на тот же момент: сегодня — со вчера к этому часу, месяц — с прошлым к этому дню.
  const end = Math.min(to, Math.max(from, loc));
  let cmpFrom = null, cmpTo = null;
  if (kind === 'month' || kind === 'prevmonth') {
    // Месяц целиком — со всем прошлым месяцем (в них может быть разное число дней), текущий — с тем же числом дней прошлого.
    cmpFrom = kind === 'month' ? mon(-1) : mon(-2);
    cmpTo = end >= to ? from : Math.min(cmpFrom + (end - from), from);
  } else if (kind !== 'all') {
    cmpFrom = from - (to - from);
    cmpTo = end - (to - from);
  }
  const span = to - from;
  const unit = span <= DAY_MS ? 'hour' : span <= 92 * DAY_MS ? 'day' : 'month';
  const keyOf = ms => { const s = new Date(ms).toISOString(); return unit === 'hour' ? s.slice(0, 13).replace('T', ' ') : s.slice(0, unit === 'day' ? 10 : 7); };
  const keys = [];
  if (unit === 'month') {
    const f = new Date(from);
    for (let i = 0, ms; (ms = Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + i, 1)) < to; i++) keys.push(keyOf(ms));
  } else for (let ms = from; ms < to; ms += unit === 'hour' ? 3600e3 : DAY_MS) keys.push(keyOf(ms));
  const utc = ms => sqlTs(ms - off);
  const local = ms => new Date(ms).toISOString().slice(0, 16);
  return {
    A: utc(from), B: utc(to), cA: cmpFrom == null ? null : utc(cmpFrom), cB: cmpTo == null ? null : utc(cmpTo),
    unit, keys, fmt: { hour: '%Y-%m-%d %H', day: '%Y-%m-%d', month: '%Y-%m' }[unit], mod: `${tzo < 0 ? '-' : '+'}${Math.abs(tzo)} minutes`,
    // Для подписи на странице — местное время: начало, конец (не включая), сейчас, сравнение.
    info: { kind, unit, from: local(from), to: local(to), now: local(loc), nowKey: keyOf(loc),
      cmpFrom: cmpFrom == null ? null : local(cmpFrom), cmpTo: cmpTo == null ? null : local(cmpTo) },
  };
}
// Прибыль по заказу — как при автозакупе: оплата минус доля платёжки (с баланса и у заказов, созданных админом, её нет),
// себестоимость у поставщика (доллары старых заказов — по текущему курсу) и начисление пригласившему.
// Считается только у заказов, закупленных у поставщика: у выданных вручную себестоимость неизвестна.
function statsSql() {
  const n = v => Number(v) || 0;
  const fee = `CASE WHEN o.payment_id LIKE 'manual-%' OR o.pay_method = 'BALANCE' THEN 0 ${PAY_ORDER.map(m => `WHEN o.pay_method = '${m}' THEN ${n(shopFeePct(m))}`).join(' ')} ELSE ${n(shopFeeFor(null))} END`;
  const cost = `COALESCE(o.sup_cost_rub, o.sup_cost_usd * ${n(usdRate())})`;
  const known = `(o.sup_status = 'completed' AND COALESCE(o.sup_cost_rub, o.sup_cost_usd) IS NOT NULL)`;
  const from = `FROM orders o LEFT JOIN ref_rewards rr ON rr.order_id = o.id AND rr.state IN ('hold', 'available')
    LEFT JOIN order_adjustments adj ON adj.order_id=o.id AND adj.state='paid'
    WHERE ${STAT_PAID} AND o.created_at >= ? AND o.created_at < ?`;
  const money = `COUNT(*) n, COALESCE(SUM(o.amount + COALESCE(adj.amount,0)), 0) revenue, COALESCE(SUM(${known}), 0) nCost,
    COALESCE(SUM(CASE WHEN ${known} THEN o.amount + COALESCE(adj.amount,0) END), 0) revCost,
    COALESCE(SUM(CASE WHEN ${known} THEN o.amount * (1 - (${fee}) / 100.0) + COALESCE(adj.amount,0) - ${cost} - COALESCE(rr.amount, 0) END), 0) profit`;
  return { cost, known, from, money };
}
function statsKpi(S, A, B) {
  const m = db.prepare(`SELECT ${S.money}, COALESCE(SUM(o.pay_fee), 0) fees, COUNT(DISTINCT o.user_id) buyers ${S.from}`).get(A, B);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const tu = one(`SELECT COUNT(*) n, COALESCE(SUM(amount), 0) s FROM topups WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?`, A, B);
  return {
    revenue: m.revenue, orders: m.n, avg: m.n ? Math.round(m.revenue / m.n) : 0, fees: m.fees,
    profit: Math.round(m.profit), nCost: m.nCost, revCost: m.revCost,
    buyers: m.buyers,
    newBuyers: one(`SELECT COUNT(*) n FROM (SELECT MIN(o.created_at) f FROM orders o WHERE ${STAT_PAID} GROUP BY o.user_id) WHERE f >= ? AND f < ?`, A, B).n,
    regs: one('SELECT COUNT(*) n FROM users WHERE created_at >= ? AND created_at < ?', A, B).n,
    created: one('SELECT COUNT(*) n FROM orders WHERE created_at >= ? AND created_at < ?', A, B).n,
    topups: tu.s, topupsN: tu.n,
  };
}
// CRM считает по Москве, чей бы ни был браузер: сутки рекламы и Метрики — тоже московские. month и week — для гипотез.
function crmPeriods(q) {
  const get = k => String((q.get ? q.get(k) : q[k]) ?? ''), of = x => statsPeriod(new URLSearchParams({ tzo: '180', ...x }));
  const period = of({ period: get('period') || '7d', from: get('from'), to: get('to') });
  const day = n => new Date(Date.parse(period.info.now.slice(0, 10)) - n * DAY_MS).toISOString().slice(0, 10);
  return Object.assign(period, { month: of({ period: '30d' }), week: of({ period: 'custom', from: day(7), to: day(1) }) });
}
const CRM_STAGE = { '': 'не в работе', work: 'в работе', wait: 'ждём ответа', closed: 'закрыто', quiet: 'не беспокоить', skip: 'не клиент' };
// Для вкладки «Статистика»: график по часам, дням или месяцам и разбивки за период.
function statsDetail(S, P) {
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const r = row => ({ ...row, profit: Math.round(row.profit) });
  const byKey = new Map(all(`SELECT strftime(?, o.created_at, ?) k, ${S.money} ${S.from} GROUP BY k`, P.fmt, P.mod, P.A, P.B).map(x => [x.k, x]));
  const disc = db.prepare(`SELECT COALESCE(SUM(CASE WHEN o.promo_code IS NOT NULL THEN o.discount END), 0) promo,
      COALESCE(SUM(o.promo_code IS NOT NULL AND o.discount > 0), 0) promoN,
      COALESCE(SUM(o.ref_disc), 0) friend, COALESCE(SUM(o.ref_disc > 0), 0) friendN,
      COALESCE(SUM(rr.amount), 0) rewards, COALESCE(SUM(rr.amount > 0), 0) rewardsN ${S.from}`).get(P.A, P.B);
  return {
    series: P.keys.map(k => { const x = byKey.get(k); return { k, revenue: x?.revenue || 0, orders: x?.n || 0, profit: Math.round(x?.profit || 0), nCost: x?.nCost || 0 }; }),
    games: all(`SELECT o.game_id gameId, ${S.money}, COUNT(DISTINCT o.user_id) buyers ${S.from} GROUP BY o.game_id ORDER BY revenue DESC, n DESC`, P.A, P.B).map(r),
    products: all(`SELECT o.game_id gameId, o.package_id packageId, MAX(o.title) title, ${S.money} ${S.from}
      GROUP BY o.game_id, o.package_id ORDER BY revenue DESC, n DESC LIMIT 15`, P.A, P.B).map(r),
    pay: all(`SELECT CASE WHEN o.payment_id LIKE 'manual-%' THEN 'MANUAL' ELSE COALESCE(o.pay_method, '') END method,
      COUNT(*) n, COALESCE(SUM(o.amount + COALESCE(adj.amount,0)), 0) revenue, COALESCE(SUM(o.pay_fee), 0) fees ${S.from} GROUP BY method ORDER BY revenue DESC, n DESC`, P.A, P.B),
    // Выдача: закуплен у поставщика, закупается сейчас, автозакуп не прошёл (выдавали вручную), без поставщика.
    fulfil: all(`SELECT CASE WHEN o.sup_status = 'completed' THEN 'auto' WHEN o.sup_status IN ('creating', 'pending', 'processing') THEN 'wait'
        WHEN o.sup_status IS NULL OR o.sup_status = '' THEN 'manual' ELSE 'fail' END kind,
        CASE WHEN o.sup_status = 'completed' THEN COALESCE(o.sup_supplier, '') ELSE '' END supplier,
        ${S.money}, COALESCE(SUM(CASE WHEN ${S.known} THEN ${S.cost} END), 0) cost ${S.from}
      GROUP BY kind, supplier ORDER BY revenue DESC, n DESC`, P.A, P.B)
      .map(x => ({ ...r(x), cost: Math.round(x.cost), supplierName: x.supplier ? supplierName(x.supplier) : null })),
    // Все оформленные за период заказы — и неоплаченные, и отменённые.
    statuses: all(`SELECT ${SEEN_STATUS} status, COUNT(*) n, COALESCE(SUM(o.amount + COALESCE(adj.amount,0)), 0) s FROM orders o
      LEFT JOIN order_adjustments adj ON adj.order_id=o.id AND adj.state='paid' WHERE o.created_at >= ? AND o.created_at < ? GROUP BY 1`, P.A, P.B),
    discounts: disc,
    sources: statsSources(P),
  };
}
// «Откуда приходят покупатели»: регистрации, оформленные и оплаченные заказы по источнику перехода (cookie vg_src).
// Источник заказа — тот, что был у покупателя в момент оформления; у старых заказов и без cookie — «нет данных».
function statsSources(P) {
  const by = new Map();
  const row = g => by.get(g) || by.set(g, { group: g, regs: 0, created: 0, paid: 0, revenue: 0 }).get(g);
  // Без админов: их регистрации и заказы — проверки магазина.
  for (const u of db.prepare('SELECT src FROM users WHERE is_admin = 0 AND created_at >= ? AND created_at < ?').all(P.A, P.B)) row(srcGroup(srcClean(u.src))).regs++;
  for (const o of db.prepare(`SELECT o.src, o.amount + COALESCE(adj.amount,0) amount, ${STAT_PAID} paid FROM orders o
      LEFT JOIN order_adjustments adj ON adj.order_id=o.id AND adj.state='paid' WHERE o.created_at >= ? AND o.created_at < ?
      AND o.user_id NOT IN (SELECT id FROM users WHERE is_admin = 1)`).all(P.A, P.B)) {
    const r = row(srcGroup(srcClean(o.src)));
    r.created++;
    if (o.paid) { r.paid++; r.revenue += o.amount; }
  }
  return [...by.values()].sort((a, b) => b.revenue - a.revenue || b.paid - a.paid || b.created - a.created || b.regs - a.regs);
}

// Строки таблицы «Поставщики»: каждый товар (у Steam — каждый регион) с позициями всех его поставщиков — цена в ₽,
// остаток, хватает ли баланса — и тем, у кого купим. По ним же «Требует внимания» ищет проблемы с наличием и ценами.
function supplierRows({ capture = false } = {}) {
  const eff = getEffectiveCatalog({ includeHidden: true });
  const rate = usdRate();
  const pc = pricingCtx();
  // Прибыль: покупатель платит цену + комиссию способа оплаты по умолчанию, cisPay удерживает свою долю, минус себестоимость.
  const opt = payOptions()[0] || null;
  const cust = opt ? opt.fee : 0, shop = shopFeeFor(opt?.method);
  const fees = protectionFees(), auto = getSetting('sup_auto', '1') === '1';
  const net = price => (price + payFeeRub(price, cust)) * (1 - shop / 100);
  const money = (row, costRub) => {
    if (!(costRub > 0)) return;
    row.costRub = Math.round(costRub);
    row.profitRub = Math.round(net(row.price) - costRub);
    row.marginPct = Math.round(row.profitRub / row.price * 1000) / 10;
  };
  // Позиция каждого поставщика по товару: цена в ₽ (доллары — по курсу), остаток, хватает ли баланса.
  // steam — { cur, qty }: пополнение на пример суммы в валюте кошелька.
  const offer = (spec, gId, p, steam) => {
    let info;
    if (spec.supplier === 'foxreload') info = foxOfferInfo(spec, steam || {});
    else if (spec.supplier === 'lootcodes') info = lcOfferInfo(spec);
    else if (spec.supplier === 'byprice') info = bpOfferInfo(spec);
    else if (spec.supplier === 'resellcodes') info = rsOfferInfo(spec, steam);
    else {
      if (steam) {
        const costUsd = supCache.steamRatio != null && supplierRates?.[steam.cur] ? steam.qty / supplierRates[steam.cur] * supCache.steamRatio : null;
        info = { ref: `steam-topup, ${steam.cur}`, offerName: 'Пополнение по логину', costUsd, stock: null, available: costUsd != null };
      } else {
        info = supplierOfferInfo(spec, p);
        if (info.costUsd == null && supCosts.get(`${gId}/${p.id}`) > 0) info.costUsd = supCosts.get(`${gId}/${p.id}`); // последняя известная
      }
      info.cmpUsd = info.costUsd ?? null;
      info.payCur = 'usd';
      info.costRub = info.costUsd != null ? info.costUsd * rate : null;
      info.payable = info.costUsd == null || supCache.balance == null ? null : info.costUsd <= supCache.balance;
    }
    return { sid: spec.supplier, name: supplierName(spec.supplier), ready: supplierReady(spec.supplier), ...info };
  };
  // Как при закупке: закреплённый поставщик или самая низкая стоимость товара в наличии.
  const attach = (row, offers, lot) => {
    const cand = offers.filter(x => x.ready && (!lot.pick || x.sid === lot.pick));
    const live = cand.filter(x => x.available && x.costRub > 0 && offerState(x) === 'ok');
    const best = cheapestCost(live);
    if (capture && !row.hidden) {
      for (const x of offers) {
        const state = offerState(x);
        if (state === 'unknown') continue;
        const available = state === 'ok' && x.available;
        priceBook.record({ lot: historyLot(row), sid: x.sid, at: offeredAt(x), rate, available,
          usd: x.sid === 'foxreload' ? x.quoteUsd : x.missing || x.off ? null : Number(x.cmpUsd) || null,
          rub: x.quoteRub, currency: x.payCur, cost: available ? x.costRub : null,
          payable: available ? x.payable : null, retail: row.listPrice });
      }
      if (!row.custom && auto && lot.auto && best) {
        // Используем время самого прайса. Пятиминутный обход старого кэша
        // не должен затирать более свежую цену, полученную при оформлении.
        // При запуске не заменяем более дешёвый прайс дорогим, пока не загружен
        // даже первый ответ предыдущего поставщика. Оформление всё равно проверяет цену заново.
        const prev = priceBook.current(row.gameId, row.packageId);
        const loading = prev && prev.cost < best.costRub && cand.some(x => x.sid === prev.sid && !supTried(x.sid));
        if (!loading) priceBook.update(row.gameId, row.packageId, best, offeredAt(best), 'catalog');
        const floor = priceBook.current(row.gameId, row.packageId);
        if (floor) row.price = protectedPrice(row.listPrice, floor.cost, fees);
      }
    }
    // Если актуальных предложений нет, не подсвечиваем первого поставщика по умолчанию.
    if (best) best.use = true;
    Object.assign(row, { supplier: best?.sid ?? null, supplierName: best?.name ?? null, offers, pick: lot.pick, auto: lot.auto,
      noStock: cand.length > 0 && lotState(cand) === 'out' });
    if (best) money(row, best.costRub);
  };
  const rows = [];
  for (const g of eff.games) {
    if (g.partner) continue;
    const gRow = { gameId: g.id, gameName: g.name, icon: g.icon, iconUrl: g.iconUrl || null, cat: g.cat, gameMarkup: pc.markups.get(g.id) ?? null };
    if (g.custom) {
      // Пополнение на любую сумму: строка на каждый регион с примером суммы.
      const specs = supplierSpecs(g.id, '');
      const lot = supplierLot(g.id, '');
      const fee = Number(g.custom.fee) || 0;
      const regions = (g.custom.regions || [{ cur: 'RUB', label: 'Россия', sign: '₽' }]).map(r => {
        const offers = specs.map(spec => offer(spec, g.id, null, { cur: r.cur, qty: steamSample(r.cur) }));
        if (capture) captureTopup(g.id, r.cur, rate, offers.filter(x => x.ready && (!lot.pick || x.sid === lot.pick)));
        return { ...r, offers };
      });
      for (const r of steamRegions(g, regions, fees)) {
        const sample = steamSample(r.cur);
        // facePrice — цена без оглядки на закупку: видно, что её подняла защита от убытка.
        const row = { ...gRow, packageId: '', region: r.cur, custom: true, serviceFee: fee, hidden: !!g.hidden,
          title: `${r.label}: пополнение на ${sample.toLocaleString('ru-RU')} ${r.sign}`, price: topupPrice(sample, r, fee), facePrice: topupPrice(sample, { ...r, low: null }, fee) };
        if (specs.length) attach(row, r.offers, lot);
        rows.push(row);
      }
      continue;
    }
    for (const p of g.packages) {
      const specs = supplierSpecs(g.id, p.id);
      const row = { ...gRow, packageId: p.id, title: p.title, listPrice: p.price, price: p.sale ?? p.price, basePrice: p.basePrice, hidden: !!(g.hidden || p.hidden), pinned: !!p.pinned, autoPrice: p.autoPrice ?? null };
      if (specs.length) {
        attach(row, specs.map(spec => offer(spec, g.id, p)), supplierLot(g.id, p.id));
        // Цена по наценке считается от себестоимости Bulk Epin (как на сайте при включённых ценах по наценке).
        const be = row.offers.find(x => x.sid === 'bulkepin');
        row.markupPrice = markupPriceFor(pc, g.id, be?.costUsd ?? supCosts.get(`${g.id}/${p.id}`) ?? null);
      }
      rows.push(row);
    }
  }
  return { eff, rate, pc, opt, cust, shop, rows };
}

// ───────── «Требует внимания»: наличие у поставщиков, цены, балансы, заказы ─────────
// Раз в 5 минут (healthTick) обновляем цены и остатки поставщиков (сами кэши ходят к ним не чаще раза в 10 минут) и ищем
// проблемы. Открытые лежат в health_issues с временем появления. Товар, которого нет ни у одного поставщика, на сайте
// «Нет в наличии» и не продаётся, а появится у поставщика — вернётся сам. Данные поставщика устарели (не отвечает) —
// по ним ничего не гасим и не снимаем: «не знаем» — это ни «есть», ни «нет».
const HEALTH_FRESH_MS = (Number(process.env.HEALTH_FRESH_MIN) || 45) * 60e3; // в проверках можно уменьшить
const HEALTH_MAX_AGE = { resellcodes: 150 * 60e3 }; // кто обновляется реже (ReSellCodes — раз в час из-за лимита)
const HEALTH_TOP = 100; // «популярный товар» — из первой сотни по популярности, как на витрине
const supCacheOf = sid => sid === 'foxreload' ? foxCache : sid === 'lootcodes' ? lcCache : sid === 'byprice' ? bpCache : sid === 'resellcodes' ? rsCache : supCache;
const supMaxAge = sid => HEALTH_MAX_AGE[sid] || HEALTH_FRESH_MS;
const supFresh = sid => Date.now() - (supCacheOf(sid).okAt || 0) < supMaxAge(sid);
const supTried = sid => { const c = supCacheOf(sid); return !!(c.at || c.tryAt || c.okAt); };
const isoMs = ms => ms ? new Date(ms).toISOString() : null;
const historyLot = r => [r.gameId, r.packageId, r.region || ''].join('|');
const offeredAt = x => x.sid === 'foxreload' ? foxCache.prices.get(x.ref)?.at : x.catAt ?? supCacheOf(x.sid).okAt;

// Знаем ли, есть ли товар у поставщика: его данные свежие и по этой позиции что-то пришло.
function offerKnown(x) {
  if (!x.ready || x.offersError) return false;
  // Полученная категория ReSellCodes уже пригодна для сравнения, пока грузятся остальные.
  if (x.sid === 'resellcodes' && x.catAt !== undefined) return Date.now() - x.catAt < supMaxAge(x.sid);
  if (!supFresh(x.sid)) return false;
  if (x.sid === 'foxreload') { const e = foxCache.prices.get(x.ref); return !!e && Date.now() - (e.at || 0) < supMaxAge(x.sid); }
  // Остаток активаций ByPrice обновляется отдельно, раз в минуту: «0» верим 15 минут, как и при оформлении (bpSoldOut).
  if (x.sid === 'byprice' && x.stock === 0) { const st = bpCache.stock.get(x.ref); return !!st && Date.now() - st.at < 15 * 60e3; }
  return !!x.missing || x.stock != null || x.cmpUsd != null;
}
// Точно нет: пропал из каталога поставщика, кончился (остаток 0 или меньше нужного), снят с продажи (у ByPrice остатка может не быть),
// временно не продаёт (off: у ReSellCodes пропала вся категория — они возвращаются сами).
const offerOut = x => !!x.missing || !!x.off || (x.cmpUsd != null && x.available === false && (x.stock != null || x.sid === 'byprice'));
const offerWhy = x => x.missing ? 'нет в каталоге' : x.off ? 'временно не продаёт' : x.sid === 'byprice' && x.stock !== 0 ? 'снят с продажи' : 'закончился';
const offerState = x => !offerKnown(x) ? 'unknown' : offerOut(x) ? 'out' : 'ok';
// Товар целиком по тем, у кого его покупаем: ok — хоть у одного есть; out — точно нет ни у кого; unknown — не знаем.
function lotState(cand) {
  const st = cand.map(offerState);
  return st.includes('ok') ? 'ok' : st.length && st.every(x => x === 'out') ? 'out' : 'unknown';
}

// Популярность — тот же порядок, что на витрине и в админке (public/rank.js): своих продаж пока мало, порядок —
// по рейтингу витрин конкурентов. Не загрузился — все товары равны, проверка работает и так.
const RANK = (() => {
  try {
    const ctx = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(PUBLIC, 'rank.js'), 'utf8'), ctx, { filename: 'rank.js', timeout: 1000 });
    return ctx.window.VGRank || null;
  } catch (e) { console.error('rank.js:', e.message); return null; }
})();
// Вес товара, как в «Популярном» на главной, по ключу «игра|товар|регион»: игра — по месту среди видимых, товар — по месту в игре.
// Steam — по регионам: сумма весов быстрых сумм региона. Скрытое — без веса.
function lotWeights(games) {
  const w = new Map();
  if (!RANK) return w;
  const shown = games.filter(g => !g.hidden && (g.custom || g.partner || (g.packages || []).some(p => !p.hidden)));
  RANK.sortGames(shown).forEach((g, rank) => {
    const month = RANK.gameMonth(rank);
    if (g.custom) {
      const q = (g.custom.regions || []).filter(r => r.cur === 'RUB' || r.rate > 0)
        .flatMap(r => (r.quick || []).map((a, i) => ({ cur: r.cur, s: RANK.steamScore(r.cur, i) }))).sort((a, b) => b.s - a.s);
      RANK.lotWeights(month, q.length).forEach((x, j) => { const k = `${g.id}||${q[j].cur}`; w.set(k, (w.get(k) || 0) + x); });
      return;
    }
    const ps = RANK.sortPackages(g.id, (g.packages || []).filter(p => !p.hidden));
    RANK.pkgWeights(month, ps).forEach((x, j) => w.set(`${g.id}|${ps[j].id}|`, x));
  });
  return w;
}

// Остатки видны в админке. О нехватке средств сообщаем по конкретным оплаченным заказам.
function supBalanceList(sid) {
  if (sid === 'foxreload') { const b = foxCache.balances; return b ? [{ cur: 'rub', amount: b.rub }, { cur: 'usd', amount: b.usd }] : null; }
  const c = supCacheOf(sid);
  return c.balance != null ? [{ cur: 'usd', amount: c.balance }] : null;
}
// Товары без наличия («игра|товар|») — для сайта и проверки при оформлении. Берутся из открытых «nostock»:
// пока поставщик не отвечает, товар остаётся в том состоянии, в каком был.
let soldOutLots = new Set();
const loadSoldOut = () => { soldOutLots = new Set(db.prepare(`SELECT lot FROM health_issues WHERE kind = 'nostock' AND lot IS NOT NULL`).all().map(r => r.lot)); };
loadSoldOut();
const lotSoldOut = (gameId, packageId) => !!packageId && soldOutLots.has(`${gameId}|${packageId}|`);
let healthAt = 0; // когда последний раз искали проблемы

// Найти проблемы по текущим данным поставщиков и сверить со списком открытых. Без запросов наружу — дёшево.
function healthScan() {
  const { eff, rows } = inTx(() => {
    priceBook.prune(Date.now());
    return supplierRows({ capture: true });
  });
  const weights = lotWeights(eff.games);
  const top = new Set([...weights].sort((a, b) => b[1] - a[1]).slice(0, HEALTH_TOP).map(([k]) => k));
  const maxLoss = supMaxLossPct();
  const found = new Map(), uncertain = new Set();
  const add = (kind, sev, key, lot, supplier, info) => found.set(key, { key, kind, sev, lot, supplier, info });
  for (const r of rows) {
    if (r.hidden || !r.offers) continue;
    const all = r.offers.filter(x => x.ready);
    const cand = all.filter(x => !r.pick || x.sid === r.pick);
    if (!cand.length) continue; // покупать не у кого (нет ключа) — выдаётся вручную
    const lot = `${r.gameId}|${r.packageId}|${r.region || ''}`, w = Math.round((weights.get(lot) || 0) * 10) / 10;
    const st = new Map(all.map(x => [x, offerState(x)]));
    if (all.some(x => st.get(x) === 'unknown')) uncertain.add(lot);
    const base = { gameId: r.gameId, packageId: r.packageId, region: r.region || null, title: r.title, gameName: r.gameName, w };
    const state = lotState(cand);
    if (state === 'out') {
      add('nostock', 'crit', 'nostock|' + lot, lot, null, { ...base, why: cand.map(x => ({ name: x.name, why: offerWhy(x) })),
        pick: r.pick ? supplierName(r.pick) : null, alt: r.pick ? all.filter(x => x.sid !== r.pick && st.get(x) === 'ok').map(x => x.name) : [] });
      continue;
    }
    if (state !== 'ok') continue;
    if (r.profitRub != null && r.profitRub < 0) {
      add('loss', 'warn', 'loss|' + lot, lot, null, { ...base, price: r.price, profitRub: r.profitRub, marginPct: r.marginPct, via: r.supplierName, refuse: r.profitRub < -r.price * maxLoss / 100 });
    }
    if (top.has(lot) && all.length >= 2) {
      const left = all.filter(x => st.get(x) !== 'out');
      if (left.length === 1) add('single', 'warn', 'single|' + lot, lot, null, { ...base, left: left[0].name, gone: all.filter(x => st.get(x) === 'out').map(x => ({ name: x.name, why: offerWhy(x) })) });
    }
    for (const x of all) if (st.get(x) === 'out' && x.missing) add('missing', 'info', `missing|${x.sid}|${lot}`, lot, x.sid, { ...base, name: x.name, ref: x.ref || null });
  }
  // Яндекс Метрика: оплаты не уходят — Директ не узнает о продажах и не научится.
  const ym = ymHealth();
  if (ym) add('metrika', 'warn', 'metrika', null, null, ym);
  // Биржа давно молчит: закупка и цены Steam считаются по старому курсу.
  const market = exchange.status();
  if (market.silent && anySupplierReady() && !Number(getSetting('usd_rate'))) {
    add('rate', 'warn', 'rate', null, null, { name: 'Биржа Rapira', rate: usdRate(), okAt: isoMs(market.at), error: market.error });
  }
  const ready = SUP_IDS.filter(sid => supplierReady(sid) && SUPPLIERS[sid]);
  const stale = new Set(ready.filter(sid => !supFresh(sid)));
  for (const sid of stale) {
    const c = supCacheOf(sid);
    if (supTried(sid)) add('supdown', 'crit', 'supdown|' + sid, null, sid, { name: supplierName(sid), error: c.error || null, okAt: isoMs(c.okAt) });
  }
  inTx(() => {
    // Удалить и старые предупреждения по каталогу, включая временно скрытые.
    db.prepare("DELETE FROM health_issues WHERE kind IN ('balance','nopay')").run();
    const del = db.prepare('DELETE FROM health_issues WHERE key = ?');
    for (const o of db.prepare(`SELECT key, kind, lot, supplier FROM health_issues`).all()) {
      if (found.has(o.key)) continue;
      // Не знаем, что сейчас с товаром или поставщиком (не ответил), — проблему не снимаем.
      if (o.lot ? uncertain.has(o.lot) : o.kind !== 'supdown' && stale.has(o.supplier)) continue;
      del.run(o.key);
    }
    const up = db.prepare(`INSERT INTO health_issues (key, kind, sev, lot, supplier, info) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET sev = excluded.sev, info = excluded.info, seen_at = datetime('now')`);
    for (const i of found.values()) up.run(i.key, i.kind, i.sev, i.lot, i.supplier, JSON.stringify(i.info));
  });
  healthAt = Date.now();
  loadSoldOut();
  refreshStock();
}

// Заказы, которые ждут человека: закупка не прошла, зависла у поставщика, ручная выдача дольше 30 минут, активация не прошла.
function healthOrders() {
  const cols = `o.id, o.title, o.game_id gameId, o.package_id packageId, o.sup_supplier supplier, o.sup_error error, o.created_at createdAt`;
  const q = (where, order = 'o.created_at') => db.prepare(`SELECT ${cols} FROM orders o WHERE o.status IN ('paid', 'processing') AND ${where} ORDER BY ${order} LIMIT 50`).all();
  // Пополнение через вход в аккаунт: пока ждём почту и пароль, ход за покупателем; данные пришли — это обычная закупка.
  const act = where => `EXISTS (SELECT 1 FROM activations a WHERE a.order_id = o.id AND ${where})`;
  return {
    failed: q(`o.sup_status IN ('error', 'failed', 'cancelled', 'refunded') AND NOT ${act(`a.kind = 'login' AND a.state = 'wait'`)}`),
    stuck: q(`o.sup_status IN ('creating', 'pending', 'processing') AND o.sup_started_at < datetime('now', '-2 hours')`),
    manual: q(`o.sup_status IS NULL AND o.created_at < datetime('now', '-30 minutes') AND NOT ${act(`(a.kind <> 'login' OR a.state = 'wait')`)}`),
    actfail: q(act(`a.state = 'failed'`)),
  };
}
// Для значка на вкладке: сколько открытых (не скрытых) проблем и заказов, из них срочных.
function healthCounts() {
  const by = Object.fromEntries(db.prepare(`SELECT sev, COUNT(*) n FROM health_issues WHERE muted_until IS NULL OR muted_until <= datetime('now') GROUP BY sev`).all().map(r => [r.sev, r.n]));
  const o = healthOrders();
  const crit = (by.crit || 0) + o.failed.length + o.actfail.length, warn = (by.warn || 0) + o.stuck.length + o.manual.length;
  return { crit, warn, info: by.info || 0, n: crit + warn };
}
function healthReport() {
  return {
    checkedAt: isoMs(healthAt), maxLossPct: supMaxLossPct(), soldOut: soldOutLots.size,
    suppliers: SUP_IDS.filter(sid => supplierReady(sid) && SUPPLIERS[sid]).map(sid => {
      const c = supCacheOf(sid);
      // loading — ещё ни одной законченной попытки (ReSellCodes после запуска загружает цены минутами): это не «не отвечает».
      return { id: sid, name: supplierName(sid), fresh: supFresh(sid), loading: !supTried(sid), okAt: isoMs(c.okAt), error: c.error || null, balances: supBalanceList(sid) };
    }),
    issues: db.prepare(`SELECT key, kind, sev, lot, supplier, info, since, seen_at seenAt,
        CASE WHEN muted_until > datetime('now') THEN muted_until END mutedUntil FROM health_issues ORDER BY since`).all()
      .map(r => ({ ...r, info: parseJson(r.info, {}) })),
    orders: healthOrders(),
  };
}

// Сводка раз в день, в 10:00 по Москве: лично админам, у кого привязан Telegram, и в чат поддержки (если задан).
const ruN = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`; };
function healthDigestText() {
  const rows = db.prepare(`SELECT kind, info FROM health_issues WHERE muted_until IS NULL OR muted_until <= datetime('now')`).all().map(r => ({ kind: r.kind, info: parseJson(r.info, {}) }));
  const o = healthOrders();
  const of = k => rows.filter(r => r.kind === k).sort((a, b) => (b.info.w || 0) - (a.info.w || 0));
  const names = (list, n = 3) => list.slice(0, n).map(r => r.info.gameName ? `${r.info.gameName}: ${r.info.title}` : r.info.name).join('; ') + (list.length > n ? ` и ещё ${list.length - n}` : '');
  const lines = [];
  const line = (n, text) => { if (n) lines.push(`• ${text}`); };
  line(o.failed.length, `Закупка не прошла: ${ruN(o.failed.length, 'заказ', 'заказа', 'заказов')} — выдайте вручную или повторите закупку`);
  line(o.actfail.length, `Активация не прошла: ${ruN(o.actfail.length, 'заказ', 'заказа', 'заказов')}`);
  line(of('supdown').length, `Не отвечает: ${names(of('supdown'))}`);
  line(of('nostock').length, `Нет ни у одного поставщика: ${ruN(of('nostock').length, 'товар', 'товара', 'товаров')} (${names(of('nostock'))}) — на сайте «Нет в наличии»`);
  line(o.stuck.length, `Зависли у поставщика дольше 2 часов: ${ruN(o.stuck.length, 'заказ', 'заказа', 'заказов')}`);
  line(o.manual.length, `Ждут ручной выдачи дольше 30 минут: ${ruN(o.manual.length, 'заказ', 'заказа', 'заказов')}`);
  line(of('loss').length, `В минус: ${ruN(of('loss').length, 'товар', 'товара', 'товаров')} (${names(of('loss'))})`);
  line(of('single').length, `Популярные товары, оставшиеся у одного поставщика: ${ruN(of('single').length, 'товар', 'товара', 'товаров')}`);
  for (const r of of('metrika')) line(1, `Яндекс Метрика: ${ymHealthText(r.info)}`);
  for (const r of of('rate')) line(1, `Курс доллара не обновляется, считаем по ${rubText(r.info.rate)}${r.info.error ? ` (${r.info.error})` : ''}`);
  const plan = crm.due();
  line(plan.tasks + plan.contacts, `CRM, срок сегодня или раньше: ${[plan.tasks && ruN(plan.tasks, 'задача', 'задачи', 'задач'), plan.contacts && `связаться с ${ruN(plan.contacts, 'клиентом', 'клиентами', 'клиентами')}`].filter(Boolean).join(', ')} — ${PUBLIC_URL}/admin.html#crm`);
  const day = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' });
  if (!lines.length) return `✅ Vaigame, ${day}: всё в порядке — нет открытых проблем с товарами и заказами.`;
  return [`📋 Vaigame, сводка на ${day}`, ...lines, `Подробно — в админке, вкладка «Внимание»: ${PUBLIC_URL}/admin.html#health`].join('\n');
}
function healthDigest() {
  const msk = new Date(Date.now() + 3 * 3600e3); // Москва — UTC+3 круглый год
  const day = msk.toISOString().slice(0, 10);
  if (!healthAt || msk.getUTCHours() < 10 || getSetting('health_digest_day') === day) return;
  setSetting('health_digest_day', day);
  tellAdmins(healthDigestText(), 'HEALTH');
}
let healthBusy = false;
async function healthTick() {
  if (healthBusy) return;
  healthBusy = true;
  try {
    if (anySupplierReady()) {
      refreshRsCache().catch(() => {}); // минуты из-за лимита 30 запросов в минуту — не ждём: его данные свежие 150 минут
      await Promise.allSettled([exchange.refresh(), refreshSupplierCache(), refreshFoxCache(), refreshLcCache(), refreshBpCache()]);
    }
    healthScan();
    healthDigest();
  } catch (e) { console.error('health:', e.message); } finally { healthBusy = false; }
}

// ───────── Яндекс Метрика: оплаты с сервера (офлайн-конверсии) ─────────
// Оплата случается на странице платёжки, поэтому цель «оплатил» шлёт сервер: строка CSV с ClientID посетителя (_ym_uid)
// и yclid рекламного клика — по ним Метрика находит визит, а Директ узнаёт, какое объявление принесло деньги.
// Две цели (JS-события, созданы в счётчике): каждая оплата и первая оплата человека — на неё настроена стратегия Директа.
// Ценность — сумма заказа без комиссии платёжки. Заказы админов не шлём. Одна строка — одна загрузка (как в GPTSubs):
// отказ Метрики (4xx) — «ошибка», лимит (429) — повторим, нет ответа (сеть, 5xx) — «неизвестно»: могла принять, и повтор
// засчитал бы оплату дважды, поэтому сами не повторяем. Особый режим Метрики (с 2026 г.): визиты из Директа — 10 дней.
const YM_GOAL_PAY = 'vaigame_payment', YM_GOAL_FIRST = 'vaigame_first_purchase', YM_DAYS = 10;
const YM_GOALS = [[YM_GOAL_PAY, 'Оплаченный заказ (с сервера)'], [YM_GOAL_FIRST, 'Первая оплаченная покупка (с сервера)']];
let ymBusy = false, ymGoalsOk = false, ymLastError = null, ymLastOkAt = 0, ymPauseUntil = 0;
// Игры без наценки (по умолчанию Steam) не считаются «первой покупкой»: за неё Директ берёт процент от заказа, а заработка с них нет.
// Их заказы уходят только в цель «оплата»; первой покупкой станет первый оплаченный заказ другой игры.
const ymFirstOff = () => { const v = parseJson(getSetting('ym_first_off'), null); return Array.isArray(v) ? v.map(String) : ['steam']; };
function ymQueue(o) {
  if (!METRIKA_ID) return;
  const s = srcClean(o.src), clientId = /^\d{5,30}$/.test(o.ym_uid || '') ? o.ym_uid : null, yclid = s?.yclid || null;
  if (!clientId && !yclid) return; // посетитель отказался от аналитики или Метрика не успела загрузиться
  if (db.prepare('SELECT is_admin FROM users WHERE id = ?').get(o.user_id)?.is_admin) return;
  // Оплата корзины — одна конверсия. Соседние позиции этой же покупки
  // не мешают цели «первая покупка». Исключения сохраняются по играм.
  const key = o.cart_id || o.id, off = ymFirstOff();
  const lines = o.cart_id ? db.prepare('SELECT game_id,amount,pay_fee FROM orders WHERE cart_id=?').all(o.cart_id) : [o];
  const net = l => Math.max(0,(l.amount || 0)-(l.pay_fee || 0));
  const price = lines.reduce((n,l)=>n+net(l),0);
  const firstPrice = lines.reduce((n,l)=>n+(off.includes(l.game_id) ? 0 : net(l)),0);
  if (!price) return;
  const at = Math.floor(Date.now()/1000);
  const add = db.prepare(`INSERT OR IGNORE INTO metrika_conv (key, order_id, user_id, goal, client_id, yclid, price, conv_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  if (!add.run('pay|' + key, o.id, o.user_id, YM_GOAL_PAY, clientId, yclid, price, at).changes) return;
  const first = firstPrice>0 && !db.prepare(`SELECT 1 FROM orders WHERE user_id = ? AND coalesce(cart_id,id) != ? AND amount>0 AND status IN ('paid', 'processing', 'done', 'refunded')
    AND game_id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`).get(o.user_id, key, JSON.stringify(off));
  if (first) add.run('first|' + o.user_id, o.id, o.user_id, YM_GOAL_FIRST, clientId, yclid, firstPrice, at);
  if (METRIKA_TOKEN) setTimeout(() => ymUpload().catch(() => {}), 5e3).unref();
}
async function ymApi(method, p, body) {
  const form = body instanceof FormData;
  const r = await fetch(`${METRIKA_API}/management/v1/counter/${METRIKA_ID}${p}`, {
    method, headers: { Authorization: 'OAuth ' + METRIKA_TOKEN, ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (form ? body : JSON.stringify(body)) : undefined, signal: AbortSignal.timeout(45e3),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = String(data?.message || data?.errors?.[0]?.message || '').slice(0, 150);
    throw Object.assign(new Error(`Метрика ответила ${r.status}${msg ? ': ' + msg : ''}`), { status: r.status });
  }
  return data;
}
// Цели должны быть в счётчике до загрузки (иначе Метрика отклонит файл): нет — создаём.
async function ymEnsureGoals() {
  if (ymGoalsOk) return;
  const have = new Set(((await ymApi('GET', '/goals'))?.goals || []).flatMap(g => (g.conditions || []).map(c => c.url)));
  for (const [id, name] of YM_GOALS) if (!have.has(id)) await ymApi('POST', '/goals', { goal: { name, type: 'action', conditions: [{ type: 'exact', url: id }] } });
  ymGoalsOk = true;
}
const ymFail = e => { ymLastError = { at: new Date().toISOString(), message: String(e.message).slice(0, 200) }; };
// Сверка: оплаченный заказ с ClientID или yclid, но без строки в очереди (сбой между оплатой и очередью) — ставим в очередь.
function ymReconcile() {
  const rows = db.prepare(`SELECT o.* FROM orders o JOIN users u ON u.id = o.user_id
    WHERE u.is_admin = 0 AND o.status IN ('paid', 'processing', 'done') AND o.created_at > datetime('now', '-${YM_DAYS} days')
      AND (o.ym_uid IS NOT NULL OR o.src LIKE '%"yclid"%') AND o.amount>0
      AND NOT EXISTS (SELECT 1 FROM metrika_conv m WHERE m.key = 'pay|' || coalesce(o.cart_id,o.id))
    ORDER BY o.created_at LIMIT 50`).all();
  for (const o of rows) { try { ymQueue(o); } catch (e) { console.error('metrika reconcile:', o.id, e.message); } }
}
async function ymUpload() {
  // После «слишком много запросов» (429) вся очередь ждёт: 1, 2, 4… минуты, не больше часа.
  if (!METRIKA_ID || !METRIKA_TOKEN || ymBusy || Date.now() < ymPauseUntil) return;
  ymBusy = true;
  try {
    ymReconcile();
    db.prepare(`UPDATE metrika_conv SET status = 'expired', error = ? WHERE status = 'pending' AND conv_at < ?`)
      .run(`Не отправилась за ${YM_DAYS} дней — Метрика уже не свяжет её с рекламным визитом`, Math.floor(Date.now() / 1000) - YM_DAYS * 86400);
    const rows = db.prepare(`SELECT * FROM metrika_conv WHERE status = 'pending' ORDER BY created_at, key LIMIT 20`).all();
    if (rows.length) await ymEnsureGoals();
    for (const r of rows) {
      const csv = `ClientId,Yclid,Target,DateTime,Price,Currency\n${[r.client_id || '', r.yclid || '', r.goal, r.conv_at, r.price, 'RUB'].join(',')}\n`;
      const form = new FormData();
      form.append('file', new Blob([csv], { type: 'text/csv' }), 'conversions.csv');
      db.prepare(`UPDATE metrika_conv SET status = 'sending', attempts = attempts + 1 WHERE key = ?`).run(r.key);
      try {
        const up = (await ymApi('POST', '/offline_conversions/upload', form))?.uploading;
        if (!up?.id) throw new Error('Метрика не вернула номер загрузки');
        db.prepare(`UPDATE metrika_conv SET status = 'sent', sent_at = datetime('now'), upload_id = ?, upload_status = ?, error = NULL WHERE key = ?`)
          .run(String(up.id), up.status || null, r.key);
        ymLastOkAt = Date.now();
        ymLastError = null;
      } catch (e) {
        const st = e.status === 429 ? (r.attempts + 1 >= 8 ? 'error' : 'pending') : e.status >= 400 && e.status < 500 ? 'error' : 'unknown';
        db.prepare('UPDATE metrika_conv SET status = ?, error = ? WHERE key = ?').run(st, String(e.message).slice(0, 200), r.key);
        ymFail(e);
        console.error('metrika upload:', r.key, e.message);
        if (e.status === 429) { ymPauseUntil = Date.now() + Math.min(3600e3, 60e3 * 2 ** Math.min(r.attempts, 6)); break; }
      }
    }
    // Обработала ли Метрика загрузку (PROCESSED) или не нашла ни одного визита (LINKAGE_FAILURE): раз в 10 минут, пока ответ
    // не окончательный. Сколько строк связалось с визитами, API не говорит — это видно в настройках счётчика («Загрузка данных»).
    const ups = db.prepare(`SELECT upload_id FROM metrika_conv WHERE status = 'sent' AND upload_id IS NOT NULL
      AND COALESCE(upload_status, '') NOT IN ('PROCESSED', 'LINKAGE_FAILURE') AND sent_at > datetime('now', '-21 days')
      AND (checked_at IS NULL OR checked_at < datetime('now', '-10 minutes')) GROUP BY upload_id ORDER BY MIN(COALESCE(checked_at, '')) LIMIT 20`).all();
    for (const u of ups) {
      try {
        const x = (await ymApi('GET', `/offline_conversions/uploading/${encodeURIComponent(u.upload_id)}`))?.uploading;
        if (x) db.prepare(`UPDATE metrika_conv SET upload_status = ?, checked_at = datetime('now') WHERE upload_id = ?`).run(x.status || null, u.upload_id);
      } catch (e) {
        // Ошибку не повторяем сразу: следующая попытка — через 10 минут, после 429 ждёт вся очередь.
        db.prepare(`UPDATE metrika_conv SET checked_at = datetime('now') WHERE upload_id = ?`).run(u.upload_id);
        console.error('metrika status:', u.upload_id, e.message);
        if (e.status === 429) { ymPauseUntil = Date.now() + 120e3; break; }
      }
    }
  } catch (e) {
    ymFail(e);
    console.error('metrika:', e.message);
  } finally { ymBusy = false; }
}
// Для «Статистики»: что ушло в Метрику за 30 дней и связалось ли с визитами.
function ymStats() {
  if (!METRIKA_ID) return null;
  // У первой покупки человека две строки (цели «оплата» и «первая покупка»): переданные оплаты считаем по первой цели,
  // проблемы — по заказам (одна оплата с двумя неотправленными строками — одна проблема). failed — не ушли совсем.
  const c = db.prepare(`SELECT COALESCE(SUM(status = 'sent' AND goal = :pay), 0) sent, COALESCE(SUM(status = 'sent' AND goal = :first), 0) firstSent,
      COUNT(DISTINCT CASE WHEN status IN ('pending', 'sending') THEN order_id END) pending,
      COUNT(DISTINCT CASE WHEN status = 'error' THEN order_id END) error, COUNT(DISTINCT CASE WHEN status = 'unknown' THEN order_id END) unknown,
      COUNT(DISTINCT CASE WHEN status = 'expired' THEN order_id END) expired,
      COUNT(DISTINCT CASE WHEN status IN ('error', 'unknown', 'expired') THEN order_id END) failed,
      COALESCE(SUM(status = 'sent' AND goal = :pay AND upload_status = 'LINKAGE_FAILURE'), 0) unlinked
    FROM metrika_conv WHERE created_at > datetime('now', '-30 days')`).get({ pay: YM_GOAL_PAY, first: YM_GOAL_FIRST });
  return { id: METRIKA_ID, token: !!METRIKA_TOKEN, ...c, firstOff: ymFirstOff().map(id => getBaseGame(id)?.name || id), lastError: ymLastError, lastOkAt: isoMs(ymLastOkAt) };
}
// Одной фразой — для сводки в Telegram (в админке то же самое показывает admin.js).
function ymHealthText(i) {
  const parts = [];
  if (i.noToken) parts.push('не задан токен (METRIKA_TOKEN) — оплаты в Директ не уходят');
  if (i.late) parts.push(`${ruN(i.late, 'оплата ждёт', 'оплаты ждут', 'оплат ждут')} отправки дольше часа`);
  if (i.error) parts.push(`Метрика отклонила ${ruN(i.error, 'оплату', 'оплаты', 'оплат')}`);
  if (i.unknown) parts.push(`${ruN(i.unknown, 'оплата', 'оплаты', 'оплат')} — неизвестно, приняла ли Метрика`);
  if (i.expired) parts.push(`${ruN(i.expired, 'оплата не успела', 'оплаты не успели', 'оплат не успели')} уйти за ${YM_DAYS} дней`);
  return parts.join('; ') + (i.lastError ? ` (последняя ошибка: ${i.lastError})` : '');
}
// Для «Внимания»: оплаты не уходят в Метрику — Директ не узнает о продажах.
function ymHealth() {
  if (!METRIKA_ID) return null;
  // Ошибки — за 7 дней; просроченные (через ${YM_DAYS} дней после оплаты) — ещё 7 дней после просрочки.
  // Считаем оплаты (заказы), а не строки: у первой покупки их две.
  const c = db.prepare(`SELECT COUNT(DISTINCT CASE WHEN status = 'pending' AND created_at < datetime('now', '-1 hour') THEN order_id END) late,
      COUNT(DISTINCT CASE WHEN status = 'error' AND created_at > datetime('now', '-7 days') THEN order_id END) error,
      COUNT(DISTINCT CASE WHEN status = 'unknown' AND created_at > datetime('now', '-7 days') THEN order_id END) unknown,
      COUNT(DISTINCT CASE WHEN status = 'expired' THEN order_id END) expired
    FROM metrika_conv WHERE created_at > datetime('now', '-${YM_DAYS + 7} days')`).get();
  if (METRIKA_TOKEN && !c.late && !c.error && !c.unknown && !c.expired) return null;
  return { name: 'Яндекс Метрика', noToken: !METRIKA_TOKEN, ...c, lastError: ymLastError?.message || null };
}

// ───────── SEO: страницы игр, sitemap.xml, IndexNow ─────────
// У каждой игры — свой адрес (vaigame.com/roblox): та же страница магазина, но с заголовком, описанием и блоком «как купить»
// под поиск (seo.mjs). Каталог для них берём не чаще раза в минуту. Тексты и цены страниц сверяем раз в 6 часов:
// изменившиеся адреса отправляем в IndexNow (Яндекс узнаёт о них сразу), дата изменения идёт в lastmod в sitemap.xml.
const stock = createStockWatch({
  db, inTx, httpError, base: PUBLIC_URL, bot: TG_TOKEN ? TG_BOT_USERNAME : '', telegram: tgCall,
  recover: !['reset-2fa', 'make-admin', 'set-tg-webhook'].includes(process.argv[2]),
  inventory: () => getEffectiveCatalog({ includeHidden: true }),
  confirmed() {
    // supplierRows отметит use только у свежего доступного предложения
    // с учётом ручного выбора поставщика. Цены для покупателя берём с витрины.
    const ready = new Set();
    const loss = supMaxLossPct();
    const activationReady = ref => {
      const item = bpCache.stock.get(ref);
      return item?.available > 0 && Date.now() - item.at < 15 * 60_000;
    };
    for (const r of supplierRows().rows) {
      if (r.profitRub != null && r.profitRub < -r.price * loss / 100) continue;
      if (confirmedLot(r, activationReady)) ready.add(r.gameId + '|' + r.packageId);
    }
    return (game, pkg) => ready.has(game + '|' + pkg);
  },
});
const stockTick = () => stock.tick().catch(e => console.error('stock tick:', e.code || 'error'));
let waitingPages;
function refreshStock() {
  seoCache.at = 0;
  waitingPages = null;
  stock.changed();
  if (TG_TOKEN) setImmediate(stockTick);
}
function catalogChanged() {
  refreshStock();
  stock.sync();
}
let seoCache = { at: 0, cat: null };
const seoCatalog = () => (Date.now() - seoCache.at > 5e3 ? (seoCache = { at: Date.now(), cat: getEffectiveCatalog({ includeHidden: false }) }) : seoCache).cat;

// ───────── CRM ─────────
// Деньги, срочные случаи, неоплаты, задачи и клиенты для админов (crm.mjs). Посещения — из Метрики, расход на рекламу — из файла,
// который пишет таймер vaigame-ads (scripts/ads-spend.mjs); нет Метрики или файла — эти числа не показываются, остальное работает.
const crm = createCrm({
  db, inTx, httpError, facts: payFacts, sourceOf: raw => srcGroup(srcClean(raw)),
  games: () => new Map(getEffectiveCatalog({ includeHidden: true }).games.map(g => [g.id, { id: g.id, name: g.name, path: g.partner ? null : '/' + slugOf(g) }])),
  visits: createVisits({ id: METRIKA_ID, token: METRIKA_TOKEN, api: METRIKA_API, byHost: host => srcGroup({ ref: `https://${host}/` }),
    paths: () => seoCatalog().games.filter(g => !g.partner).map(slugOf) }),
  spend: createSpend(process.env.ADS_FILE || '/var/lib/vaigame-ads/spend.json'),
  compose: support.compose, telegram: !!TG_TOKEN,
  // Доля платёжки, курс и имена поставщиков — те же, что при закупке и в «Статистике».
  feePct: method => shopFeeFor(method), rate: usdRate, supplierName,
  // Сколько принесёт следующая продажа этого товара: цена на сайте сейчас и последняя известная закупка.
  lotNow(gameId, packageId) {
    const p = seoCatalog().games.find(g => g.id === gameId)?.packages?.find(p => p.id === packageId), last = p && priceBook.current(gameId, packageId);
    if (!p) return null;
    const price = p.sale ?? p.price, opt = payOptions()[0], pay = price + payFeeRub(price, opt?.fee || 0);
    return { price, pay, cost: last?.cost ?? null, supplier: last ? supplierName(last.sid) : null, at: last ? new Date(last.at).toISOString() : null, expect: last ? Math.round((pay * (1 - shopFeeFor(opt?.method) / 100) - last.cost) * 100) : null };
  },
  lotsOf: gameId => (seoCatalog().games.find(g => g.id === gameId)?.packages || []).map(p => ({ id: p.id, title: p.title, price: p.sale ?? p.price, out: lotSoldOut(gameId, p.id) })),
  // Проверить оплату у платёжки перед тем, как писать покупателю.
  sync: PAYMENT_MODE === 'test' ? null : id => syncOrderWithGateway(db.prepare('SELECT * FROM orders WHERE id=?').get(id)),
  eventOf: id => { const s = winter.summary({ id }); return s.enabled ? { on: s.active, joined: !!s.joined, paid: s.paid || 0 } : null; },
  signals() {
    const event = winter.summary(null), have = new Set(seoCatalog().games.map(g => g.name.toLowerCase()));
    return {
      stock: stock.demand(), methods: payOptions().map(m => m.label),
      issues: db.prepare(`SELECT kind, supplier, since, info FROM health_issues WHERE kind IN ('supdown', 'nostock', 'loss')
        AND (muted_until IS NULL OR muted_until <= datetime('now'))`).all().map(r => ({ ...r, info: parseJson(r.info, {}) })),
      event: event.enabled ? { on: event.active, from: event.start, members: db.prepare('SELECT COUNT(*) n FROM ny_members').get().n } : null,
      requests: db.prepare(`SELECT normalized_query key, MIN(query) name, COUNT(DISTINCT user_id) people FROM game_requests
        WHERE created_at > datetime('now', '-30 days') AND user_id NOT IN (SELECT id FROM users WHERE is_admin = 1)
        GROUP BY normalized_query ORDER BY people DESC, key`).all().filter(r => !have.has(r.name.toLowerCase())),
    };
  },
});
const INDEXNOW = PUBLIC_URL.startsWith('https://') && process.env.INDEXNOW !== 'off';
// Яндекс и Bing (на поиске Bing отвечают ChatGPT и Copilot). Протокол сам делится адресами с другими поисковиками,
// но шлём в оба напрямую. INDEXNOW_URL — свои адреса через запятую (тестовые копии).
const INDEXNOW_APIS = process.env.INDEXNOW_URL ? process.env.INDEXNOW_URL.split(',').map(s => s.trim()).filter(Boolean)
  : ['https://yandex.com/indexnow', 'https://www.bing.com/indexnow'];
function indexNowKey() {
  let k = getSetting('indexnow_key');
  if (!/^[a-f0-9]{32}$/.test(k || '')) { k = crypto.randomBytes(16).toString('hex'); setSetting('indexnow_key', k); }
  return k;
}
const seoState = () => parseJson(getSetting('seo_pages'), {});
// Сверка страниц: новые и изменённые (отпечаток — заголовок, описание, цены) получают дату изменения и ждут отправки;
// пропавшие (игру скрыли) отправляем один раз, чтобы поисковик увидел 404 и убрал страницу.
// Не дошло (сеть, 429, 5xx) — повторяем через 15, 30 и 60 минут, дальше — в обычной сверке раз в 6 часов.
let seoFails = 0;
function seoRetryLater() {
  if (++seoFails > 3) return;
  setTimeout(() => seoSync().catch(e => console.error('seo sync:', e.message)), 15 * 60e3 * 2 ** (seoFails - 1)).unref();
}
async function seoSync() {
  const cat = getEffectiveCatalog({ includeHidden: false });
  const st = seoState(), now = new Date().toISOString();
  const pages = new Map([[`${PUBLIC_URL}/`, homeFingerprint(cat)], ...(giftGames(cat).length ? [[`${PUBLIC_URL}/${GIFTS}`, giftsFingerprint(cat)]] : []),
    ...seoGames(cat).map(g => [`${PUBLIC_URL}/${slugOf(g)}`, fingerprint(g, cat)])]);
  for (const [u, fp] of pages) if (st[u]?.fp !== fp) st[u] = { fp, at: now, sent: st[u]?.sent || null };
  for (const u of Object.keys(st)) if (!pages.has(u) && st[u].fp !== 'gone') st[u] = { fp: 'gone', at: now, sent: st[u].sent };
  setSetting('seo_pages', JSON.stringify(st));
  if (!INDEXNOW) return;
  const todo = Object.keys(st).filter(u => st[u].sent !== st[u].fp).slice(0, 1000);
  if (!todo.length) return;
  const key = indexNowKey(), host = new URL(PUBLIC_URL).host;
  const body = JSON.stringify({ host, key, keyLocation: `${PUBLIC_URL}/${key}.txt`, urlList: todo });
  const ok = [];
  let retry = false;
  for (const api of INDEXNOW_APIS) {
    const name = new URL(api).hostname.replace(/^(www|api)\./, '');
    try {
      const r = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body, signal: AbortSignal.timeout(30e3) });
      if (r.status === 200 || r.status === 202) { ok.push(name); continue; }
      console.error('IndexNow:', name, r.status, (await r.text().catch(() => '')).slice(0, 200));
      if (r.status === 429 || r.status >= 500) retry = true;
    } catch (e) {
      console.error('IndexNow:', name, e.message, e.cause?.code || e.cause?.message || '');
      retry = true;
    }
  }
  // Принял хотя бы один — адреса отправлены (остальным их передаст сам протокол). Не принял никто — повторим позже.
  if (ok.length) {
    const fresh = seoState();
    for (const u of todo) if (fresh[u]) { fresh[u].sent = fresh[u].fp; if (fresh[u].fp === 'gone') delete fresh[u]; }
    setSetting('seo_pages', JSON.stringify(fresh));
    logAdmin({ name: 'SEO' }, 'seo.indexnow', null, `${todo.length} адресов (${ok.join(', ')})`);
    seoFails = 0;
  } else if (retry) seoRetryLater();
}
function sendHtml(res, html) {
  if (lab) html=lab.html(html);
  else if (buyerAccess && html.includes('id="buyerTest"') && activeOrigin()) html=html.replace('id="buyerTest"','id="buyerTest" data-ready');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(withMetrika(withAssetVersions(html)));
}
const storefront = createStorefront(new URL('./public/', import.meta.url));
// Каталог, способы оплаты и входа — сразу в странице: api.js берёт их вместо запросов. Нет cookie сеанса — значит, гость.
function pageData(req) {
  const c = parseCookies(req);
  return { at: Date.now(), catalog: seoCatalog(), config: routes['GET /api/config'](), providers: routes['GET /api/auth/providers'](),
    ...(c[SID] || c.sid ? {} : { me: { user: null } }) };
}
// Страницы, которые отдаёт SEO: true — ответ отправлен.
function seoRoute(req, url, res) {
  const p = url.pathname;
  const page = html => { sendHtml(res, lab ? html : withBoot(html, pageData(req))); return true; };
  if (p === '/index.html') { res.writeHead(301, { Location: '/' + url.search }); res.end(); return true; }
  if (p === '/sitemap.xml') {
    const st = seoState(), lastmod = Object.fromEntries(Object.entries(st).map(([u, v]) => [u, v.at]));
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(sitemapXml({ catalog: seoCatalog(), base: PUBLIC_URL, lastmod }));
    return true;
  }
  // Справка о магазине для ИИ-ассистентов (как у GPTSubs): цены, оплата и правила — из каталога и настроек.
  if (p === '/llms.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=600' });
    res.end(llmsTxt({ catalog: seoCatalog(), base: PUBLIC_URL, payFees: payOptions(), act: actKindOf }));
    return true;
  }
  if (/^\/[a-f0-9]{32}\.txt$/.test(p) && p === `/${getSetting('indexnow_key')}.txt`) { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(p.slice(1, -4)); return true; }
  const index = (direct = false) => storefrontLinks(
    winterPage(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'), winter.summary(null), direct), seoCatalog());
  if (p === '/new-year/' && winter.summary(null).enabled) { res.writeHead(301, { Location: '/new-year' + url.search }); res.end(); return true; }
  if (p === '/new-year' && winter.summary(null).enabled) return page(index(true));
  if (p === '/') return page(renderHome(index(), { catalog: seoCatalog(), base: PUBLIC_URL }));
  // «Подарки геймерам» — своя страница (seo.mjs), не экран магазина.
  if (p === `/${GIFTS}/`) { res.writeHead(301, { Location: `/${GIFTS}${url.search}` }); res.end(); return true; }
  if (p === `/${GIFTS}` && giftGames(seoCatalog()).length) { sendHtml(res, renderGifts({ catalog: seoCatalog(), base: PUBLIC_URL, ny: winter.summary(null) })); return true; }
  const m = p.match(/^\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/?)$/);
  const g = m && gameBySlug(seoCatalog(), m[1]);
  const pages = m && !g ? (waitingPages ??= stock.pages()) : [];
  const waiting = pages.find(x => slugOf(x) === m[1]);
  const oldPage = pages.find(x => x.id === m[1]);
  const alias = m && !g && !waiting && (aliasOf(seoCatalog(), m[1]) || (oldPage && slugOf(oldPage)));
  if (alias || ((g || waiting) && m[2])) { res.writeHead(301, { Location: `/${alias || m[1]}${url.search}` }); res.end(); return true; }
  if (waiting) return page(renderWaiting(index(), { catalog: seoCatalog(), game: waiting, base: PUBLIC_URL }));
  if (!g) return false;
  const view = lab ? null : storefront.game(seoCatalog(), g.id, { want: url.searchParams.get('p'), ua: uaOf(req), pay: payMethods });
  return page(renderLanding(index(), { catalog: seoCatalog(), game: g, base: PUBLIC_URL, view }));
}

// ───────── API ─────────
const ORDER_STATUSES =['pending', 'paid', 'processing', 'done', 'canceled', 'refunded'];
// Два одновременных нажатия «Оплатить» ждут один и тот же счёт. Ключ
// привязан к пользователю, другой аккаунт никогда не получает чужой ответ.
const paymentRequests = new Map();
function oneInvoice(fn) {
  return ctx => {
    requireUser(ctx.user);
    const key = ctx.user.id + '|' + ctx.params.id;
    if (!paymentRequests.has(key)) paymentRequests.set(key, fn(ctx).finally(() => paymentRequests.delete(key)));
    return paymentRequests.get(key);
  };
}
const routes = {
  ...webSupportRoutes({support,parseCookies,setCookie,secure:COOKIE_SECURE,rateLimited,tooMany,runSupportQueue,tgCall,token:TG_TOKEN,httpError}),
  'GET /api/health': () => ({ ok: true, paymentMode: PAYMENT_MODE }),
  'GET /api/config': () => {
    const rc = refCfg();
    return { paymentMode: PAYMENT_MODE, fulfillmentMode: FULFILLMENT_MODE, supportBot: TG_TOKEN ? TG_BOT_USERNAME : null, payMethods, payFees: payOptions(),
      topup: PAYMENT_MODE === 'yookassa' ? null : { min: TOPUP_MIN, max: TOPUP_MAX },
      ref: rc.on ? { pct: rc.pct, discPct: rc.discPct, discMax: rc.discMax, holdDays: rc.holdDays, gamesOff: rc.gamesOff, gamesOffNames: refGameNames(rc) } : null };
  },
  'GET /api/winter': ({ req,res,user }) => winter.state(user,winterContext(req,res,user)),
  'GET /api/winter/summary': ({ user }) => winter.summary(user),
  'POST /api/winter': ({ req, res, user, body }) => {
    requireUser(user);
    if (rateLimited(req, 'winter-' + user.id, 80)) throw tooMany();
    const result = winter.perform(user,body,winterContext(req,res,user));
    if ((result.award || result.gift) && !result.repeat) setImmediate(winterTick);
    return { result, state:winter.state(user) };
  },
  'GET /api/admin/winter': ({ user }) => {
    requireAdmin(user);
    return winter.dashboard();
  },
  'POST /api/admin/winter': ({ user, body }) => {
    requireAdmin(user);
    const change = winter.manage(user,body);
    logAdmin(user,'winter.' + body.action,change.id || change.uid || 'NY',JSON.stringify(change));
    setImmediate(winterTick);
    return winter.dashboard();
  },
  'GET /api/catalog': () => getEffectiveCatalog({ includeHidden: false }),
  'GET /api/stock/target': ({ req, url }) => {
    if (rateLimited(req, 'stock-target', 60)) throw tooMany();
    const item = stock.target(url.searchParams.get('game') || '', url.searchParams.get('pkg') || '');
    return { item: item && !item.available ? item : null };
  },
  'GET /api/stock': ({ user }) => {
    requireUser(user);
    return stock.profile(user);
  },
  'POST /api/stock': ({ req, user, body }) => {
    if (rateLimited(req, 'stock', 20)) throw tooMany();
    return stock.subscribe(user, String(body.game || ''), String(body.pkg || ''));
  },
  'POST /api/stock/:id/cancel': ({ user, params }) => {
    requireUser(user);
    stock.unsubscribe(user, params.id);
    return { ok: true };
  },
  'GET /api/admin/stock': ({ user }) => {
    requireAdmin(user);
    return stock.demand();
  },
  'POST /api/admin/stock/:id': ({ user, params, body }) => {
    requireAdmin(user);
    stock.retire(params.id, body.retired);
    refreshStock();
    logAdmin(user, 'catalog.update', params.id, body.retired ? 'Страница ожидания отключена, подписки закрыты' : 'Страница ожидания включена');
    return { ok: true };
  },
  'POST /api/promo/check': ({ req, body, user }) => {
    // Промокоды не перебрать: не больше 20 проверок в минуту с одного IP.
    if (rateLimited(req, 'promo', 20)) throw tooMany();
    const amount = Math.round(Number(body.amount || 0));
    if (amount <= 0) throw httpError(400, 'Некорректная сумма.');
    // Код приглашения друга вводят в то же поле. Промокоды магазина важнее: коды приглашений с ними не совпадают.
    const code = normCode(body.code);
    if (code && !db.prepare('SELECT 1 FROM promos WHERE code = ?').get(code)) {
      const owner = refOwner(code);
      if (owner) return refCheckTyped(user, owner, String(body.gameId || ''), amount);
    }
    return { valid: true, ...evaluatePromo(body.code, amount) };
  },

  // ───── Пригласи друга ─────
  // Скидка по приглашению, которая ждёт покупателя (по cookie ссылки или по привязке) — для блока «Ваш заказ».
  'GET /api/ref/offer': ({ req, user }) => ({ offer: refOfferFor(req, user) }),

  // Кабинет пригласившего: ссылка, условия, переходы и друзья, реферальный баланс, история, заявки на вывод.
  'GET /api/ref': ({ user }) => {
    requireUser(user);
    refRelease(user.id);
    const cfg = refCfg();
    const me = db.prepare('SELECT id, ref_balance, ref_blogger, ref_off, ref_pct, ref_disc_pct, ref_disc_max, ref_by FROM users WHERE id = ?').get(user.id);
    const code = refCodeOf(user.id);
    const one = (sql, ...a) => db.prepare(sql).get(...a);
    const sums = one(`SELECT COALESCE(SUM(CASE WHEN state = 'hold' THEN amount END), 0) hold,
        COALESCE(SUM(CASE WHEN state IN ('hold', 'available') THEN amount END), 0) earned,
        COUNT(DISTINCT CASE WHEN state IN ('hold', 'available') THEN friend_id END) buyers
      FROM ref_rewards WHERE referrer_id = ?`, me.id);
    const friends = db.prepare(`SELECT u.id, u.name, u.ref_at,
        (SELECT COUNT(*) FROM ref_rewards r WHERE r.friend_id = u.id AND r.referrer_id = ? AND r.state IN ('hold', 'available')) buys,
        (SELECT COALESCE(SUM(r.amount), 0) FROM ref_rewards r WHERE r.friend_id = u.id AND r.referrer_id = ? AND r.state IN ('hold', 'available')) earned
      FROM users u WHERE u.ref_by = ? ORDER BY u.ref_at DESC LIMIT 50`).all(me.id, me.id, me.id);
    const holdList = db.prepare(`SELECT r.amount, r.available_at, f.name FROM ref_rewards r JOIN users f ON f.id = r.friend_id
      WHERE r.referrer_id = ? AND r.state = 'hold' ORDER BY r.available_at LIMIT 20`).all(me.id);
    const inviter = me.ref_by ? refUserRow(me.ref_by) : null;
    return {
      on: cfg.on && !me.ref_off,
      frozen: !!me.ref_off,   // программа выключена лично ему: переводить и выводить нельзя (при общем выключении — можно)
      code, link: `${PUBLIC_URL}/?ref=${code}`, shortLink: `${PUBLIC_URL}/r/${code}`,
      pct: me.ref_pct ?? cfg.pct, friendPct: me.ref_disc_pct ?? cfg.discPct, friendMax: me.ref_disc_max ?? cfg.discMax,
      holdDays: cfg.holdDays, gamesOff: refGameNames(cfg),
      balance: me.ref_balance, hold: sums.hold, earned: sums.earned,
      paidOut: one(`SELECT COALESCE(SUM(amount), 0) s FROM ref_withdrawals WHERE user_id = ? AND status = 'paid'`, me.id).s,
      stats: {
        clicks: one('SELECT COALESCE(SUM(n), 0) n FROM ref_clicks WHERE user_id = ?', me.id).n,
        friends: one('SELECT COUNT(*) n FROM users WHERE ref_by = ?', me.id).n,
        buyers: sums.buyers,
      },
      friends: friends.map(f => ({ name: maskName(f.name), joinedAt: f.ref_at, buys: f.buys, earned: f.earned })),
      holdList: holdList.map(h => ({ amount: h.amount, friend: maskName(h.name), availableAt: h.available_at })),
      history: refHistory(me.id, 30),
      invitedBy: inviter?.ref_code ? { code: inviter.ref_code, discountLeft: cfg.on && !refDiscUsed(me.id) && refActive(inviter) } : null,
      blogger: !!me.ref_blogger,
      ...(me.ref_blogger ? {
        minWithdraw: refMinRub(cfg), minUsd: cfg.minUsd,
        methods: cfg.methods.map(m => ({ id: m.id, name: m.name, hint: m.hint || '' })),
        withdrawals: db.prepare('SELECT * FROM ref_withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').all(me.id).map(publicWithdrawal),
      } : {}),
    };
  },

  // Перевод с реферального баланса на баланс сайта — только в эту сторону. Ключ повтора не даст перевести дважды.
  'POST /api/ref/transfer': ({ req, user, body }) => {
    requireUser(user);
    if (rateLimited(req, 'ref', 20)) throw tooMany();
    if (!/^[\w-]{8,64}$/.test(String(body.reqKey || ''))) throw httpError(400, 'Обновите страницу и попробуйте ещё раз.');
    const key = `rt-${user.id}-${body.reqKey}`;
    if (db.prepare(`SELECT 1 FROM ref_tx WHERE kind = 'transfer' AND ref = ?`).get(key)) return { ...refBalances(user.id), repeated: true };
    const me = db.prepare('SELECT ref_balance, ref_off FROM users WHERE id = ?').get(user.id);
    if (me.ref_off) throw httpError(403, 'Реферальная программа для вашего аккаунта отключена. Напишите в поддержку.');
    const amount = Math.round(Number(body.amount));
    if (!(amount >= 1)) throw httpError(400, 'Укажите сумму.');
    if (amount > me.ref_balance) throw httpError(400, `Доступно для перевода ${Math.max(0, me.ref_balance).toLocaleString('ru-RU')} ₽.`);
    inTx(() => {
      refMove(user.id, -amount, 'transfer', key);
      balanceMove(user.id, amount, 'referral', key);
    });
    return refBalances(user.id);
  },

  // Заявка блогера на вывод: сумма сразу списывается с реферального баланса (замораживается), выплачивает админ вручную.
  'POST /api/ref/withdraw': ({ req, user, body }) => {
    requireUser(user);
    if (rateLimited(req, 'ref', 20)) throw tooMany();
    const me = db.prepare('SELECT id, name, ref_balance, ref_off, ref_blogger FROM users WHERE id = ?').get(user.id);
    if (!me.ref_blogger) throw httpError(403, 'Вывод доступен только блогерам. Реферальный баланс можно перевести на баланс сайта.');
    if (me.ref_off) throw httpError(403, 'Реферальная программа для вашего аккаунта отключена. Напишите в поддержку.');
    const key = /^[\w-]{8,64}$/.test(String(body.reqKey || '')) ? String(body.reqKey) : null;
    const prev = key && db.prepare('SELECT * FROM ref_withdrawals WHERE user_id = ? AND req_key = ?').get(me.id, key);
    if (prev) return { withdrawal: publicWithdrawal(prev), ...refBalances(me.id), repeated: true };
    if (db.prepare(`SELECT 1 FROM ref_withdrawals WHERE user_id = ? AND status IN ('pending', 'processing')`).get(me.id)) throw httpError(409, 'У вас уже есть заявка на вывод — дождитесь, пока её обработают.');
    const cfg = refCfg(), min = refMinRub(cfg);
    const amount = Math.round(Number(body.amount));
    if (!(amount >= min)) throw httpError(400, `Вывод — от ${min.toLocaleString('ru-RU')} ₽ (это $${cfg.minUsd} по текущему курсу).`);
    if (amount > me.ref_balance) throw httpError(400, `Доступно для вывода ${Math.max(0, me.ref_balance).toLocaleString('ru-RU')} ₽.`);
    const m = cfg.methods.find(x => x.id === body.method);
    if (!m) throw httpError(400, 'Выберите способ вывода.');
    const details = String(body.details || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (details.length < 5) throw httpError(400, `Укажите реквизиты${m.hint ? ': ' + m.hint.toLowerCase() : ''}.`);
    const id = 'RW-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    inTx(() => {
      db.prepare('INSERT INTO ref_withdrawals (id, user_id, amount, method, details, req_key) VALUES (?, ?, ?, ?, ?, ?)').run(id, me.id, amount, m.name, details, key);
      refMove(me.id, -amount, 'withdraw', id);
    });
    tellAdmins(`💸 Заявка на вывод ${id}: ${amount.toLocaleString('ru-RU')} ₽ · ${me.name} (#${me.id}) · ${m.name}. Проверьте и выплатите: ${PUBLIC_URL}/admin.html → «Рефералы».`);
    return { withdrawal: publicWithdrawal(db.prepare('SELECT * FROM ref_withdrawals WHERE id = ?').get(id)), ...refBalances(me.id) };
  },

  // Блогер передумал: заявку, которую админ ещё не взял в работу, можно отменить — сумма вернётся на реферальный баланс.
  'POST /api/ref/withdrawals/:id/cancel': ({ user, params }) => {
    requireUser(user);
    const w = db.prepare('SELECT * FROM ref_withdrawals WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!w) throw httpError(404, 'Заявка не найдена.');
    inTx(() => {
      const u = db.prepare(`UPDATE ref_withdrawals SET status = 'canceled', decided_at = datetime('now'), decided_by = 'покупатель' WHERE id = ? AND status = 'pending'`).run(w.id);
      if (!u.changes) throw httpError(409, db.prepare('SELECT status FROM ref_withdrawals WHERE id = ?').get(w.id).status === 'processing'
        ? 'Деньги по заявке уже переводят — отменить её нельзя. Если что-то не так, напишите в поддержку.' : 'Заявку уже обработали — обновите страницу.');
      refMove(w.user_id, w.amount, 'withdraw_back', w.id, 'Заявка отменена');
    });
    return refBalances(user.id);
  },

  // ───── Быстрый вход ─────
  'GET /api/auth/providers': () => ({
    google: !!(OAUTH.google.id && OAUTH.google.secret), discord: !!(OAUTH.discord.id && OAUTH.discord.secret),
    steam: STEAM_ON, telegram: !!TG_TOKEN,
    mail: mailer.on, // пароль можно восстановить по коду из письма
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

  // ───── Telegram через бота: вход, регистрация и привязка ─────
  // По cookie узнаём браузер, который просил ссылку: войти сможет только он.
  // ?pay=1 и ?go=… серверу не нужны, по ним в логах nginx видно, где люди останавливаются.
  'POST /api/auth/telegram/bot': ({ req, res, user, body }) => {
    if (rateLimited(req, 'tg-login', 30)) throw tooMany();
    const saved = parseCookies(req)[TG_COOKIE];
    const browser = /^[\w-]{32}$/.test(saved || '') ? saved : crypto.randomBytes(24).toString('base64url');
    const link = tgLogin.begin({ user, link: !!body.link, phone: body.phone === true, browser, device: deviceOf(uaOf(req)) });
    setCookie(res, TG_COOKIE, browser, 3600, TG_PATH, 'Strict');
    return link;
  },
  'POST /api/auth/telegram/bot/check': ({ req, res, user, body }) => {
    return tgLogin.check({ user, browser: parseCookies(req)[TG_COOKIE], start: body.start,
      agree: typeof body.agree === 'boolean' ? body.agree : undefined, signIn: info => signInWith(req, res, 'telegram', info) });
  },
  // Прежний вход на странице Telegram по номеру телефона. Кнопки к нему на сайте нет: запасной путь, если откажет бот.
  'POST /api/auth/telegram': ({ req, res, body }) => {
    if (rateLimited(req)) throw tooMany();
    const d = verifyTelegram(body);
    if (!d) throw httpError(401, 'Telegram не подтвердил вход. Попробуйте ещё раз.');
    const name = [d.first_name, d.last_name].filter(Boolean).join(' ') || d.username;
    return { user: signInWith(req, res, 'telegram', { subject: d.id, email: null, name }) };
  },

  // ───── Вход в админку: код из приложения-аутентификатора ─────
  // Без кода админ — обычный покупатель. Код подтверждает конкретный сеанс на 12 часов (см. ADM_TTL).
  'GET /api/admin/2fa': ({ user }) => {
    requireUser(user);
    if (!user.isAdmin) throw httpError(403, 'Нет доступа.');
    const u = db.prepare('SELECT totp_on_at, totp_backup FROM users WHERE id = ?').get(user.id);
    return { enabled: !!u.totp_on_at, active: user.sess.adm, remembered: user.sess.remembered, canSetup: !u.totp_on_at && isFresh(user), backupLeft: u.totp_on_at ? JSON.parse(u.totp_backup || '[]').length : 0, hours: ADM_TTL / 3600e3 };
  },
  'POST /api/admin/2fa/setup': ({ user }) => {
    requireUser(user);
    if (!user.isAdmin) throw httpError(403, 'Нет доступа.');
    if (db.prepare('SELECT totp_on_at FROM users WHERE id = ?').get(user.id).totp_on_at) throw httpError(400, 'Приложение уже подключено.');
    if (!isFresh(user)) throw httpError(403, 'Войдите на сайт заново: подключить приложение можно в течение часа после входа.', 'REAUTH');
    const secret = b32encode(crypto.randomBytes(20));
    db.prepare('UPDATE users SET totp_secret = ?, totp_step = 0 WHERE id = ?').run(secret, user.id);
    const label = encodeURIComponent('Vaigame:' + (user.email || user.name));
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=Vaigame&algorithm=SHA1&digits=6&period=30` };
  },
  'POST /api/admin/2fa/resume': ({req,user}) => {
    requireUser(user);
    if (!user.isAdmin || !user.sess.remembered) return {active:false};
    if (!user.sess.adm) {
      elevate(user, req);
      secLog(user.id,'admin.resume',req,'Доверенный браузер');
    }
    return {active:true};
  },
  'POST /api/admin/2fa/enable': ({ req, res, user, body }) => {
    requireUser(user);
    if (!user.isAdmin) throw httpError(403, 'Нет доступа.');
    const u = db.prepare('SELECT totp_secret, totp_on_at FROM users WHERE id = ?').get(user.id);
    if (u.totp_on_at) throw httpError(400, 'Приложение уже подключено.');
    if (!u.totp_secret) throw httpError(400, 'Ключ не найден. Откройте настройку заново.');
    if (!isFresh(user)) throw httpError(403, 'Войдите на сайт заново: подключить приложение можно в течение часа после входа.', 'REAUTH');
    failGuard(...tfaKeys(user, req));
    const step = checkTotp(u.totp_secret, body.code, 0);
    if (!step) { tfaFail(user, req); throw httpError(400, 'Неверный или просроченный код. Введите новый; если не подходит снова — проверьте время на телефоне.'); }
    tfaOk(user, req);
    const codes = newBackupCodes();
    db.prepare(`UPDATE users SET totp_on_at = datetime('now'), totp_step = ?, totp_backup = ? WHERE id = ?`).run(step, JSON.stringify(codes.map(backupHash)), user.id);
    elevate(user, req);
    devices.remember(user.sess.hash,res,body.remember===true);
    secLog(user.id, '2fa.on', req);
    return { ok: true, backupCodes: codes };
  },
  'POST /api/admin/2fa/verify': ({ req, res, user, body }) => {
    requireUser(user);
    if (!user.isAdmin) throw httpError(403, 'Нет доступа.');
    const u = db.prepare('SELECT totp_secret, totp_on_at, totp_step, totp_backup FROM users WHERE id = ?').get(user.id);
    if (!u.totp_on_at) throw httpError(400, 'Сначала подключите приложение.');
    failGuard(...tfaKeys(user, req));
    const step = checkTotp(u.totp_secret, body.code, u.totp_step);
    let via = 'totp';
    if (step) db.prepare('UPDATE users SET totp_step = ? WHERE id = ?').run(step, user.id);
    else {
      // Резервный код (если телефона нет под рукой) — одноразовый.
      const left = JSON.parse(u.totp_backup || '[]'), h = backupHash(body.code);
      if (!left.includes(h)) {
        const locked = tfaFail(user, req);
        secLog(user.id, '2fa.fail', req, locked ? 'вход в админку из этой сети закрыт на 15 минут' : null);
        if (locked) notifyAdmins(`Подбирают код входа в админку: ${user.name}, IP ${clientIp(req)}, ${deviceOf(uaOf(req))}. Вход из этой сети закрыт на 15 минут. Если это не вы — завершите все сеансы и смените пароль.`);
        throw httpError(400, 'Код неверный или уже использован.');
      }
      db.prepare('UPDATE users SET totp_backup = ? WHERE id = ?').run(JSON.stringify(left.filter(x => x !== h)), user.id);
      via = `резервный код, осталось ${left.length - 1}`;
    }
    tfaOk(user, req);
    const seenNet = db.prepare(`SELECT 1 FROM security_log WHERE user_id = ? AND event = 'admin.2fa' AND ip LIKE ? LIMIT 1`).get(user.id, netOf(clientIp(req)) + '%');
    elevate(user, req);
    const remember = !!step && body.remember === true;
    devices.remember(user.sess.hash,res,remember);
    secLog(user.id, 'admin.2fa', req, remember ? via + ', доверенный браузер' : via);
    if (!seenNet) notifyAdmins(`Вход в админку из новой сети: ${user.name}, IP ${clientIp(req)}, ${deviceOf(uaOf(req))}. Если это не вы — завершите сеансы в «Мои покупки» → «Устройства» и смените пароль.`);
    return { ok: true };
  },
  // Новые резервные коды (старые перестают действовать). Нужен действующий вход в админку и свежий код из приложения.
  'POST /api/admin/2fa/backup': ({ req, user, body }) => {
    requireAdmin(user);
    const u = db.prepare('SELECT totp_secret, totp_step FROM users WHERE id = ?').get(user.id);
    failGuard(...tfaKeys(user, req));
    const step = checkTotp(u.totp_secret, body.code, u.totp_step);
    if (!step) { tfaFail(user, req); throw httpError(400, 'Неверный или просроченный код. Введите новый.'); }
    const codes = newBackupCodes();
    db.prepare('UPDATE users SET totp_step = ?, totp_backup = ? WHERE id = ?').run(step, JSON.stringify(codes.map(backupHash)), user.id);
    secLog(user.id, '2fa.backup', req);
    return { backupCodes: codes };
  },
  // Выйти из админки на этом устройстве (вход на сайт остаётся).
  'POST /api/admin/2fa/lock': ({ user,res }) => {
    requireUser(user);
    devices.forget(user.sess.hash,res);
    db.prepare('UPDATE sessions SET adm_until = 0 WHERE token_hash = ?').run(user.sess.hash);
    return { ok: true };
  },

  // ───── Админка ─────
  // Статистика за период (period, tzo; для своего периода — from и to, даты включительно) и за такой же прошлый период.
  // Очередь выдачи, заявки, отзывы, выводы и деньги на балансах — на сейчас. detail=1 — график и разбивки для вкладки «Статистика».
  'GET /api/admin/stats': ({ user, url }) => {
    requireAdmin(user);
    const one = sql => db.prepare(sql).get();
    const P = statsPeriod(url.searchParams), S = statsSql();
    return {
      period: P.info,
      cur: statsKpi(S, P.A, P.B),
      prev: P.cA ? statsKpi(S, P.cA, P.cB) : null,
      ...(url.searchParams.get('detail') === '1' ? { detail: statsDetail(S, P) } : {}),
      users: one('SELECT COUNT(*) n FROM users').n,
      bannedUsers: one('SELECT COUNT(*) n FROM users WHERE is_banned = 1').n,
      pendingFulfill: one(`SELECT COUNT(*) n FROM orders WHERE status IN ('paid','processing')`).n,
      hiddenGames: one('SELECT COUNT(*) n FROM catalog_overrides WHERE hidden = 1').n,
      activePromos: one('SELECT COUNT(*) n FROM promos WHERE active = 1').n,
      gameRequests: one('SELECT COUNT(*) n FROM game_requests').n,
      supportWaiting: support.count(),
      winterWaiting: winter.reviewCount(),
      unrepliedReviews: one(`SELECT COUNT(*) n FROM reviews WHERE hidden = 0 AND (reply_text IS NULL OR reply_text = '')`).n,
      // Деньги покупателей на балансах — ещё не выручка, а долг магазина перед ними.
      balances: one('SELECT COALESCE(SUM(balance),0) s FROM users').s,
      balanceUsers: one('SELECT COUNT(*) n FROM users WHERE balance > 0').n,
      refWithdrawals: one(`SELECT COUNT(*) n FROM ref_withdrawals WHERE status IN ('pending', 'processing')`).n,
      refBalances: one('SELECT COALESCE(SUM(ref_balance),0) s FROM users WHERE ref_balance > 0').s,
      health: healthCounts(),
      metrika: ymStats(),
      crm: crm.due(),
    };
  },

  // ───── CRM ─────
  // Обзор за период. Без wait=1 отвечаем сразу тем, что известно, с wait=1 — дожидаемся свежих посещений из Метрики.
  // model=label — источники только по меткам заказов, без подсказки Метрики. Просмотр ничего не создаёт и не меняет.
  'GET /api/admin/crm': ({ user, url }) => {
    requireAdmin(user);
    const q = url.searchParams, period = crmPeriods(q);
    return crm.overview({ period, month: period.month, week: period.week, wait: q.get('wait') === '1', model: q.get('model') === 'label' ? 'label' : '', me: user.id });
  },
  // Расчёт результата по каждому заказу и разрезы: игры, товары, источники.
  'GET /api/admin/crm/money': ({ user, url }) => {
    requireAdmin(user);
    return crm.ledger({ period: crmPeriods(url.searchParams), model: url.searchParams.get('model') === 'label' ? 'label' : '' });
  },
  // Неоплаченные покупки по людям и попыткам.
  'GET /api/admin/crm/unpaid': ({ user, url }) => {
    requireAdmin(user);
    return crm.unpaid({ period: crmPeriods(url.searchParams) });
  },
  // Из чего сложилась цифра обзора: заказы, покупатели, регистрации, ответы, выдачи.
  'GET /api/admin/crm/rows/:of': ({ user, url, params }) => {
    requireAdmin(user);
    return crm.rows(params.of, { period: crmPeriods(url.searchParams), model: url.searchParams.get('model') === 'label' ? 'label' : '' });
  },
  // Всё, что требует внимания сейчас, независимо от периода отчёта.
  'GET /api/admin/crm/queue': ({ user }) => {
    requireAdmin(user);
    return crm.board();
  },
  'GET /api/admin/crm/suppliers': ({ user, url }) => {
    requireAdmin(user);
    return crm.supply({ period: crmPeriods(url.searchParams) });
  },
  'GET /api/admin/crm/pages/:id': ({ user, url, params }) => {
    requireAdmin(user);
    return crm.page(params.id, { period: crmPeriods(url.searchParams) });
  },
  'GET /api/admin/crm/clients': ({ user, url }) => {
    requireAdmin(user);
    const q = url.searchParams;
    return crm.clients({ segment: q.get('segment') || 'all', search: q.get('q') || '', sort: q.get('sort') || '', offset: q.get('offset') });
  },
  'GET /api/admin/crm/clients/:id': ({ user, params }) => {
    requireAdmin(user);
    return crm.card(params.id, user.id);
  },
  // Этап, ответственный и день следующей связи.
  'POST /api/admin/crm/clients/:id': ({ user, params, body }) => {
    requireAdmin(user);
    const r = crm.update(params.id, body, user);
    if (r.was !== r.stage) logAdmin(user, 'crm.stage', `#${params.id} (${r.name})`, `${CRM_STAGE[r.was]} → ${CRM_STAGE[r.stage]}`);
    return crm.card(params.id, user.id);
  },
  'POST /api/admin/crm/clients/:id/notes': ({ user, params, body }) => {
    requireAdmin(user);
    crm.addNote(params.id, body, user);
    return crm.card(params.id, user.id);
  },
  // Сообщение клиенту в Telegram или в чат на сайте. Уходит через поддержку, ответ придёт туда же. Для почты — только проверка, что повод ещё есть.
  'POST /api/admin/crm/clients/:id/message': async ({ req, user, params, body }) => {
    requireAdmin(user);
    if (rateLimited(req, 'crm-message', 30)) throw tooMany();
    const r = await crm.message(params.id, body, user);
    if (r.thread) {
      logAdmin(user, 'crm.message', `#${params.id} (${r.name})`, `${body.channel === 'telegram' ? 'Telegram' : 'чат на сайте'}, обращение №${r.thread}`);
      runSupportQueue();
    }
    return crm.card(params.id, user.id);
  },
  'POST /api/admin/crm/notes/:id/delete': ({ user, params }) => {
    requireAdmin(user);
    return crm.card(crm.dropNote(params.id), user.id);
  },
  'GET /api/admin/crm/tasks': ({ user }) => {
    requireAdmin(user);
    return crm.tasks.list(user.id);
  },
  'GET /api/admin/crm/tasks/:id': ({ user, params }) => {
    requireAdmin(user);
    return crm.tasks.card(params.id, user.id);
  },
  // case — ключ случая: остальное сервер заполнит сам. На один случай — одна открытая задача, кто бы и сколько раз ни нажал.
  'POST /api/admin/crm/tasks': async ({ user, body }) => {
    requireAdmin(user);
    const r = body.case ? await crm.tasks.take(String(body.case), body, user, crmPeriods(body)) : crm.tasks.add(body, user);
    if (!r.repeated) logAdmin(user, 'crm.task', '№' + r.id, r.title);
    return { ...crm.tasks.card(r.id, user.id), repeated: !!r.repeated };
  },
  // Действие с задачей: взять, назначить, отложить, отметить контакт, записать итог. Перед ним заказ сверяется с платёжкой.
  'POST /api/admin/crm/tasks/:id': async ({ user, params, body }) => {
    requireAdmin(user);
    const r = await crm.tasks.act(params.id, body, user);
    if (r.deleted || 'done' in r) logAdmin(user, r.deleted ? 'crm.task.delete' : r.done ? 'crm.task.done' : 'crm.task.reopen', '№' + params.id, r.title);
    return r.deleted ? { deleted: true } : { ...crm.tasks.card(params.id, user.id), ended: r.ended || null };
  },
  // Скрыть гипотезу на days дней (0 — вернуть).
  'POST /api/admin/crm/focus': ({ user, body }) => {
    requireAdmin(user);
    const r = crm.hide(body.key, body.days, user);
    logAdmin(user, 'crm.focus', String(body.key).slice(0, 80), r.days ? `скрыта на ${r.days} дн.` : 'возвращена');
    return { ok: true };
  },

  'GET /api/admin/support': ({ user, url }) => {
    requireAdmin(user);
    const r = support.list(url.searchParams);
    return { ...r, threads: r.threads.map(t => t.order_status ? { ...t, order_status: seenStatus({ id: t.order_id, status: t.order_status }) } : t) };
  },
  'GET /api/admin/support/:id': ({ user, params, url }) => {
    requireAdmin(user);
    return support.history(params.id, url.searchParams.get('before'));
  },
  'POST /api/admin/support/:id': ({ user, params, body }) => {
    requireAdmin(user);
    if (body.action === 'reply' && !TG_TOKEN && !support.isWeb(params.id)) throw httpError(503, 'Telegram-бот не подключён.');
    const result = support.action(params.id, body, supportActor(user));
    logAdmin(user, 'support.' + body.action, params.id);
    if (result.id) runSupportQueue();
    return result;
  },
  'POST /api/admin/support/:id/uploads': ({ req, user, params, body }) => {
    requireAdmin(user);
    if (!TG_TOKEN && !support.isWeb(params.id)) throw httpError(503, 'Telegram-бот не подключён.');
    if (rateLimited(req, 'support-uploads', 80)) throw tooMany();
    return support.uploads.start(params.id, supportActor(user), body);
  },
  'POST /api/admin/support/:id/uploads/:token': ({ user, url, params, rawBody }) => {
    requireAdmin(user);
    return support.uploads.append(params.id, supportActor(user), params.token, Number(url.searchParams.get('offset') ?? NaN), rawBody);
  },
  'GET /api/admin/support-files/:id': async ({ user, params, url, res }) => {
    requireAdmin(user);
    const file = support.fileOf(params.id, url.searchParams.get('part'));
    await serveSupportFile({file, mode:url.searchParams.get('mode'), res, uploads:support.uploads, tgCall, token:TG_TOKEN, httpError});
  },

  'GET /api/admin/orders': ({ user, url }) => {
    requireAdmin(user);
    const status = url.searchParams.get('status') || '';
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const sql = status === 'queue'
      ? `SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.status IN ('paid','processing') ORDER BY o.created_at DESC LIMIT 500`
      : status === 'supfail'
      ? `SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.status IN ('paid','processing') AND o.sup_status IN ('error','failed','cancelled','refunded') ORDER BY o.created_at DESC LIMIT 500`
      : `SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE (? = '' OR ${SEEN_STATUS} = ?) ORDER BY o.created_at DESC LIMIT 500`;
    const exactCart = /^vc-[0-9a-f]{16}$/.test(q) && !status;
    const rows = (exactCart ? db.prepare(`SELECT o.*,u.email,u.name FROM orders o JOIN users u ON u.id=o.user_id
      WHERE o.cart_id=? ORDER BY o.rowid`).all(q.toUpperCase())
      : status === 'queue' || status === 'supfail' ? db.prepare(sql).all() : db.prepare(sql).all(status, status))
      .filter(o => !q || [o.id, o.cart_id || '', o.account, o.title, o.email || '', o.name || '', o.promo_code || ''].join(' ').toLowerCase().includes(q))
      .slice(0, 200);
    const supportOrders = new Set(db.prepare(`SELECT DISTINCT order_id FROM support_threads
      WHERE order_id<>'' AND order_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(rows.map(o => o.id))).map(r => r.order_id));
    return { orders: rows.map(o => ({ ...publicOrder(o), adjustment: adjustments.display(o, true), hasSupport: supportOrders.has(o.id), ...adminOrderCode(o), ...adminOrderSup(o), ...adminOrderAct(o), userId: o.user_id, userName: o.name, userEmail: o.email, paymentId: o.payment_id, promoCode: o.promo_code || null, discount: o.discount || 0, refUser: o.ref_user || null, refDisc: o.ref_disc || 0, updatedAt: o.updated_at,
      src: srcInfo(o.src) })) };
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
    if (status === 'paid' && viaLogin(created)) loginAsk(created);
    if (status === 'paid' || status === 'done') notifyCustomerOrderStatus(created, status).catch(() => {});
    return { order: publicOrder(created) };
  },

  'POST /api/admin/orders/:id/status': ({ user, params, body }) => {
    requireAdmin(user);
    if (body.status === 'unpaid') throw httpError(400, '«Не оплачен» магазин ставит сам. Чтобы закрыть заказ, выберите «Отменён».');
    if (!ORDER_STATUSES.includes(body.status)) throw httpError(400, 'Неизвестный статус.');
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    // В «Ждёт оплаты» заказ не возвращается: оплаченный покупатель смог бы оплатить второй раз. Нужен новый — пусть оформит заново.
    if (body.status === 'pending' && o.status !== 'pending') {
      throw httpError(400, 'Вернуть заказ в «Ждёт оплаты» нельзя: покупатель смог бы оплатить его ещё раз. Нужно вернуть деньги — выберите «Возврат» или «Отменён».');
    }
    if (['canceled', 'refunded'].includes(body.status) && o.status !== body.status && body.force !== true) {
      const act = actRow(o.id);
      const why = SUP_ACTIVE.includes(o.sup_status) ? `Закупка у поставщика ещё идёт (${o.sup_status}): товар может прийти уже после отмены, а деньги поставщику не вернутся сами.`
        : o.code_revealed_at ? 'Покупатель уже открыл код.'
        : act && act.kind !== 'login' && ['queued', 'review', 'done'].includes(act.state) ? 'Код уже потрачен на аккаунт покупателя: активация идёт у ByPrice или прошла.' : '';
      if (why) throw httpError(409, why + (o.pay_method === 'BALANCE' ? ' Деньги вернутся на баланс покупателя.' : ''), 'CONFIRM');
    }
    const refunded = changeOrderStatus(o, body.status);
    if (o.status !== body.status) {
      if (body.status === 'paid' && viaLogin(o) && !actRow(o.id)) loginAsk(o);
      logAdmin(user, 'order.status', params.id, `${o.status} → ${body.status}${refunded ? ` · ${refunded} ₽ вернулись на баланс` : ''}`);
      notifyCustomerOrderStatus(o, body.status).catch(e => console.error('tg status notify:', e.message));
    }
    return { ok: true, refunded };
  },

  'POST /api/admin/orders/:id/code': ({ user, params, body }) => {
    requireAdmin(user);
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (o.code_revealed_at) throw httpError(400, 'Клиент уже открыл этот код — заменить его нельзя.');
    if (adjustments.locked(o.id)) throw httpError(409, 'Выдача приостановлена до решения по доплате или возврату.');
    const code = String(body.code ?? '').trim().slice(0, 2000);
    if (!code) {
      db.prepare(`UPDATE orders SET code = NULL, code_set_at = NULL, updated_at = datetime('now') WHERE id = ?`).run(o.id);
      logAdmin(user, 'order.code', o.id, 'код удалён');
      return { ok: true };
    }
    if (['pending', 'canceled', 'refunded'].includes(o.status)) throw httpError(400, 'Код можно выдать только оплаченному заказу.');
    db.prepare(`UPDATE orders SET code = ?, code_set_at = datetime('now'), status = 'done', updated_at = datetime('now') WHERE id = ?`).run(code, o.id);
    refTouch(o.id);
    logAdmin(user, 'order.code', o.id, o.code ? 'код заменён' : 'код выдан');
    if (o.status !== 'done' || !o.code) notifyCustomerOrderStatus({ ...o, code }, 'done').catch(e => console.error('tg code notify:', e.message));
    return { ok: true };
  },

  'GET /api/admin/users': ({ user, url }) => {
    requireAdmin(user);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const filter = url.searchParams.get('filter') || '';
    const rows = db.prepare(`SELECT u.id, u.email, u.name, u.is_admin, u.is_banned, u.ban_reason, u.admin_note, u.last_seen_at, u.created_at, u.balance,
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
        if (filter === 'balance' && !(u.balance > 0)) return false;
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
    refRelease(u.id);
    const inviter = u.ref_by ? db.prepare('SELECT id, name, ref_code FROM users WHERE id = ?').get(u.ref_by) : null;
    const friends = db.prepare(`SELECT f.id, f.name, f.ref_at, f.ref_via, f.ref_flag,
        (SELECT COUNT(*) FROM ref_rewards r WHERE r.friend_id = f.id AND r.referrer_id = ? AND r.state IN ('hold', 'available')) buys,
        (SELECT COALESCE(SUM(r.base), 0) FROM ref_rewards r WHERE r.friend_id = f.id AND r.referrer_id = ? AND r.state IN ('hold', 'available')) spent,
        (SELECT COALESCE(SUM(r.amount), 0) FROM ref_rewards r WHERE r.friend_id = f.id AND r.referrer_id = ? AND r.state IN ('hold', 'available')) earned
      FROM users f WHERE f.ref_by = ? ORDER BY f.ref_at DESC LIMIT 200`).all(u.id, u.id, u.id, u.id);
    const rcfg = refCfg();
    const ref = {
      code: u.ref_code || null, link: u.ref_code ? `${PUBLIC_URL}/r/${u.ref_code}` : null,
      blogger: !!u.ref_blogger, off: !!u.ref_off, pct: u.ref_pct, discPct: u.ref_disc_pct, discMax: u.ref_disc_max,
      defaults: { pct: rcfg.pct, discPct: rcfg.discPct, discMax: rcfg.discMax },
      balance: u.ref_balance,
      hold: db.prepare(`SELECT COALESCE(SUM(amount), 0) s FROM ref_rewards WHERE referrer_id = ? AND state = 'hold'`).get(u.id).s,
      clicks: db.prepare('SELECT COALESCE(SUM(n), 0) n FROM ref_clicks WHERE user_id = ?').get(u.id).n,
      invitedBy: inviter ? { id: inviter.id, name: inviter.name, code: inviter.ref_code, at: u.ref_at, via: u.ref_via, flag: u.ref_flag } : null,
      unbound: u.ref_via === 'off',
      friends: friends.map(f => ({ id: f.id, name: f.name, at: f.ref_at, via: f.ref_via, flag: f.ref_flag, buys: f.buys, spent: f.spent, earned: f.earned })),
      history: refHistory(u.id, 50, true),
      withdrawals: db.prepare('SELECT * FROM ref_withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').all(u.id).map(publicWithdrawal),
    };
    return {
      user: {
        ref,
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
        balanceHistory: balanceHistory(u.id, 50),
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
      if (!body.isAdmin) {
        db.prepare('DELETE FROM admin_devices WHERE session_hash IN (SELECT token_hash FROM sessions WHERE user_id=?)').run(uid);
        db.prepare('UPDATE sessions SET adm_until=0 WHERE user_id=?').run(uid);
      }
      changes.push(body.isAdmin ? 'выдан админ' : 'снят админ');
    }
    if (changes.length) logAdmin(user, 'user.update', `#${uid} (${u.name})`, changes.join(', '));
    return { ok: true };
  },

  // Завершить все сеансы пользователя (украли пароль, потерял телефон). Свой текущий сеанс остаётся.
  'POST /api/admin/users/:id/sessions/end': ({ req, user, params }) => {
    requireAdmin(user);
    const uid = Number(params.id);
    const u = db.prepare('SELECT id, name FROM users WHERE id = ?').get(uid);
    if (!u) throw httpError(404, 'Пользователь не найден.');
    const r = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(uid, user.sess.hash);
    tgLogin.cancel(uid);
    logAdmin(user, 'user.sessions_end', `#${uid} (${u.name})`, `завершено сеансов: ${r.changes}`);
    secLog(uid, 'sessions_end_by_admin', req, user.name);
    return { ok: true, ended: r.changes };
  },

  // Ручное начисление или списание (компенсация, возврат за заказ, оплаченный не с баланса, исправление ошибки).
  // Причину видит покупатель в истории баланса.
  'POST /api/admin/users/:id/balance': ({ user, params, body }) => {
    requireAdmin(user);
    const uid = Number(params.id);
    const u = db.prepare('SELECT id, name FROM users WHERE id = ?').get(uid);
    if (!u) throw httpError(404, 'Пользователь не найден.');
    const delta = Math.round(Number(String(body.amount ?? '').replace(/[\s−–]/g, m => (m.trim() ? '-' : ''))));
    if (!delta || Math.abs(delta) > 1_000_000) throw httpError(400, 'Укажите сумму в рублях: 500 — начислить, −500 — списать.');
    const note = String(body.note || '').trim().slice(0, 200);
    if (note.length < 3) throw httpError(400, 'Напишите причину — её увидит покупатель в истории баланса.');
    const key = /^[\w-]{8,40}$/.test(String(body.reqKey || '')) ? 'adm-' + body.reqKey : null;
    const balance = inTx(() => key && db.prepare(`SELECT 1 FROM balance_tx WHERE kind = 'admin' AND ref = ? AND user_id = ?`).get(key, uid)
      ? null : balanceMove(uid, delta, 'admin', key, note, user.id));
    if (balance === null) return { balance: balanceOf(uid), repeated: true };
    logAdmin(user, 'user.balance', `#${uid} (${u.name})`, `${delta > 0 ? '+' : ''}${delta} ₽ → ${balance} ₽ · ${note}`);
    if (delta > 0) notifyAdmins(`${user.name} начислил ${delta.toLocaleString('ru-RU')} ₽ на баланс #${uid} (${u.name}): ${note}`);
    return { balance };
  },

  'GET /api/admin/catalog': ({ user }) => {
    requireAdmin(user);
    return getEffectiveCatalog({ includeHidden: true });
  },

  'POST /api/admin/catalog/:gameId': ({ user, params, body }) => {
    requireAdmin(user);
    const base = getBaseGame(params.gameId);
    if (!base) throw httpError(404, 'Игра не найдена.');
    // Ручные товары: сначала проверяем всё, потом пишем одной транзакцией.
    const manualOps = [];
    const manualRows = new Map(db.prepare('SELECT * FROM custom_packages WHERE game_id = ? AND deleted_at IS NULL').all(base.id).map(r => [r.id, r]));
    if (body.packages && typeof body.packages === 'object') {
      for (const [pid, conf] of Object.entries(body.packages)) {
        const row = manualRows.get(pid);
        if (!row || !conf || typeof conf !== 'object') continue;
        if (conf.delete === true) { manualOps.push(['delete', row]); continue; }
        const f = manualPkgFields({ title: conf.title ?? row.title, price: conf.price ?? row.price, desc: conf.desc ?? row.description }, `Товар «${row.title}»`);
        manualOps.push(['update', row, { ...f, hidden: typeof conf.hidden === 'boolean' ? conf.hidden : !!row.hidden }]);
      }
    }
    const added = Array.isArray(body.added) ? body.added : [];
    if (manualRows.size + added.length > 100) throw httpError(400, 'Слишком много товаров у одной игры (максимум 100 ручных).');
    added.forEach((a, i) => manualOps.push(['add', null, { ...manualPkgFields(a || {}, `Новый товар ${i + 1}`), hidden: !!a?.hidden }]));
    const prev = db.prepare('SELECT * FROM catalog_overrides WHERE game_id = ?').get(base.id);
    if (body.reset) {
      // Сброс цен, видимости и текстов товаров. Карточку игры (название, иконку…) и «запись экрана» он не трогает.
      if (prev && (prev.meta_json || prev.record_warning != null)) {
        db.prepare(`UPDATE catalog_overrides SET hidden = 0, packages_json = '{}', custom_json = NULL, updated_at = datetime('now'), updated_by = ? WHERE game_id = ?`)
          .run(user.name || user.email, base.id);
      } else db.prepare('DELETE FROM catalog_overrides WHERE game_id = ?').run(base.id);
      logAdmin(user, 'catalog.reset', base.id, `${base.name}: сброс цен, видимости и текстов товаров`);
      return { ok: true };
    }
    const pkgOv = parseJson(prev?.packages_json, {});
    let customOv = parseJson(prev?.custom_json, null);
    const hidden = typeof body.hidden === 'boolean' ? (body.hidden ? 1 : 0) : (prev ? prev.hidden : 0);
    let renamed = 0;
    if (body.packages && typeof body.packages === 'object') {
      for (const [pid, conf] of Object.entries(body.packages)) {
        const bp = base.packages.find(p => p.id === pid);
        if (!bp || !conf || typeof conf !== 'object') continue;
        const next = { ...(pkgOv[pid] || {}) };
        if (conf.price === null || conf.price === '') {
          delete next.price;
        } else if (conf.price !== undefined) {
          const pr = Math.round(Number(conf.price));
          if (!(pr > 0 && pr <= 1_000_000)) throw httpError(400, `Некорректная цена для пакета ${pid}.`);
          next.price = pr;
        }
        if (typeof conf.hidden === 'boolean') next.hidden = conf.hidden;
        // Своё название (пустое или как в каталоге — убрать) и описание товара.
        if (conf.title !== undefined) {
          const t = String(conf.title ?? '').trim().replace(/\s+/g, ' ');
          const was = next.title || '';
          if (!t || t === bp.title) delete next.title;
          else next.title = cleanText(t, 2, 80, `Товар «${bp.title}»: название`);
          if ((next.title || '') !== was) renamed++;
        }
        if (conf.desc !== undefined) {
          const d = cleanDesc(conf.desc, `Товар «${bp.title}»`);
          if (d === (bp.desc || '')) delete next.desc; else next.desc = d;
        }
        if (!next.hidden) delete next.hidden;
        if (pkgOvUsed(next)) pkgOv[pid] = next; else delete pkgOv[pid];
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
    let sort = db.prepare('SELECT COALESCE(MAX(sort), 0) m FROM custom_packages WHERE game_id = ?').get(base.id).m;
    const counts = { add: 0, update: 0, delete: 0 };
    db.exec('BEGIN');
    try {
      for (const [op, row, f] of manualOps) {
        counts[op]++;
        if (op === 'delete') db.prepare(`UPDATE custom_packages SET deleted_at = datetime('now') WHERE game_id = ? AND id = ?`).run(base.id, row.id);
        else if (op === 'update') db.prepare('UPDATE custom_packages SET title = ?, price = ?, hidden = ?, description = ? WHERE game_id = ? AND id = ?').run(f.title, f.price, f.hidden ? 1 : 0, f.desc || null, base.id, row.id);
        else db.prepare('INSERT INTO custom_packages (game_id, id, title, price, hidden, sort, description) VALUES (?, ?, ?, ?, ?, ?, ?)').run(base.id, newPkgId(), f.title, f.price, f.hidden ? 1 : 0, ++sort, f.desc || null);
      }
      db.prepare(`INSERT INTO catalog_overrides (game_id, hidden, packages_json, custom_json, updated_at, updated_by)
        VALUES (?, ?, ?, ?, datetime('now'), ?)
        ON CONFLICT(game_id) DO UPDATE SET hidden = excluded.hidden, packages_json = excluded.packages_json,
          custom_json = excluded.custom_json, updated_at = datetime('now'), updated_by = excluded.updated_by`)
        .run(base.id, hidden, JSON.stringify(pkgOv), customOv ? JSON.stringify(customOv) : null, user.name || user.email);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    if (manualOps.length) logAdmin(user, 'catalog.manual', base.id, `${base.name}: ручные товары — добавлено ${counts.add}, изменено ${counts.update}, удалено ${counts.delete}`);
    if (typeof body.recordWarning === 'boolean') {
      db.prepare('UPDATE catalog_overrides SET record_warning = ? WHERE game_id = ?').run(body.recordWarning ? 1 : 0, base.id);
      logAdmin(user, 'catalog.record_warning', base.id, `${base.name}: предупреждение о записи экрана ${body.recordWarning ? 'включено' : 'выключено'}`);
    }
    logAdmin(user, 'catalog.update', base.id, `${base.name}: ${hidden ? 'скрыта' : 'видна'}${body.packages ? ', обновлены цены/пакеты' : ''}${renamed ? `, переименовано товаров: ${renamed}` : ''}${body.custom ? ', обновлена комиссия/лимиты' : ''}`);
    return { ok: true };
  },

  // ── Ручные игры: создание, изменение, удаление (выдача вручную) ──
  'POST /api/admin/games': ({ user, body }) => {
    requireAdmin(user);
    const f = manualGameFields(body, null);
    const pkgs = (Array.isArray(body.packages) ? body.packages : []).slice(0, 100).map((p, i) => manualPkgFields(p || {}, `Товар ${i + 1}`));
    const id = newGameId(f.name);
    const icon = body.icon ? saveGameIcon(id, body.icon) : null;
    db.exec('BEGIN');
    try {
      db.prepare(`INSERT INTO custom_games (id, name, cur, cat, icon, field_label, field_placeholder, popular, fresh, description, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, f.name, f.cur, f.cat, icon, f.fieldLabel, f.fieldPlaceholder, f.popular ? 1 : 0, f.fresh ? 1 : 0, f.desc || null, user.name || user.email);
      pkgs.forEach((p, i) => db.prepare('INSERT INTO custom_packages (game_id, id, title, price, sort, description) VALUES (?, ?, ?, ?, ?, ?)').run(id, newPkgId(), p.title, p.price, i + 1, p.desc || null));
      if (body.hidden || body.recordWarning) {
        db.prepare(`INSERT INTO catalog_overrides (game_id, hidden, packages_json, record_warning, updated_by) VALUES (?, ?, '{}', ?, ?)`)
          .run(id, body.hidden ? 1 : 0, body.recordWarning ? 1 : null, user.name || user.email);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); removeGameIcon(icon); throw e; }
    logAdmin(user, 'game.create', id, `${f.name}: ручная игра, товаров ${pkgs.length}${body.hidden ? ', скрыта' : ''}`);
    return { ok: true, id };
  },

  'POST /api/admin/games/:id': ({ user, params, body }) => {
    requireAdmin(user);
    if (gamesById.has(params.id)) return saveBaseGameMeta(user, gamesById.get(params.id), body);
    const row = db.prepare('SELECT * FROM custom_games WHERE id = ? AND deleted_at IS NULL').get(params.id);
    if (!row) throw httpError(404, 'Ручная игра не найдена.');
    if (body.delete === true) {
      // Мягкое удаление: со старыми заказами и отзывами остаются название и иконка.
      db.prepare(`UPDATE custom_games SET deleted_at = datetime('now'), updated_at = datetime('now'), updated_by = ? WHERE id = ?`).run(user.name || user.email, row.id);
      logAdmin(user, 'game.delete', row.id, `${row.name}: удалена`);
      return { ok: true };
    }
    const f = manualGameFields(body, row);
    let icon = row.icon;
    if (body.icon === null) icon = null;
    else if (body.icon) icon = saveGameIcon(row.id, body.icon);
    db.prepare(`UPDATE custom_games SET name = ?, cur = ?, cat = ?, icon = ?, field_label = ?, field_placeholder = ?, popular = ?, fresh = ?,
      description = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?`)
      .run(f.name, f.cur, f.cat, icon, f.fieldLabel, f.fieldPlaceholder, f.popular ? 1 : 0, f.fresh ? 1 : 0, f.desc || null, user.name || user.email, row.id);
    if (icon !== row.icon) removeGameIcon(row.icon);
    logAdmin(user, 'game.update', row.id, `${f.name}: изменена`);
    return { ok: true };
  },

  // ── Поставщики: каждый товар → поставщик, себестоимость, цена по наценке, прибыль, остаток, автозакуп ──
  'GET /api/admin/suppliers/prices': ({ user, url }) => {
    requireAdmin(user);
    const lot = url.searchParams.get('lot') || '';
    if (lot.length > 200 || !/^[\w-]+\|[\w-]*\|[\w-]*$/.test(lot)) throw httpError(400, 'Неизвестный товар.');
    return priceBook.history(lot);
  },
  'GET /api/admin/suppliers': async ({ user, url }) => {
    requireAdmin(user);
    // Цены у поставщиков собираются десятками запросов и долго: отдаём кэш сразу, устаревший обновляем в фоне.
    const force = url.searchParams.get('refresh') === '1';
    const inventory = readBrawlInventory(force);
    const refresh = Promise.all([exchange.refresh(force), refreshSupplierCache(force), refreshFoxCache(force), refreshLcCache(force), refreshBpCache(force)]);
    // ReSellCodes обновляется минутами (лимит 30 запросов в минуту) — не ждём, таблица покажет, что уже есть.
    refreshRsCache(force).catch(() => {});
    if (force || (BULKEPIN_KEY && !supCache.at) || (FOXRELOAD_KEY && !foxCache.at) || (LOOTCODES_ON && SUPPLIERS.lootcodes && !lcCache.okAt && !lcCache.error)
      || (BYPRICE_TOKEN && SUPPLIERS.byprice && !bpCache.at)) await refresh;
    else refresh.catch(() => {});
    const brawl = await inventory;
    const { rate, pc, opt, cust, shop, rows } = force ? inTx(() => supplierRows({ capture: true })) : supplierRows();
    const fb = foxCache.balances, market = exchange.status();
    return {
      rate, rateSource: Number(getSetting('usd_rate')) ? 'manual' : market.rate ? 'exchange' : supplierRubRate ? 'supplier' : 'fallback',
      autoRate: autoRate(), exchange: { last: market.last, at: isoMs(market.at), error: market.error, fee: exchangeFee() },
      maxLossPct: supMaxLossPct(), autoAll: getSetting('sup_auto', '1') === '1',
      pricing: { auto: pc.auto, markup: pc.global }, brawl,
      pay: {
        mode: PAYMENT_MODE, byDefault: opt?.method || null, cust, shop,
        methods: PAY_ORDER.map(m => {
          const c = payCaps?.find(x => x.method === m);
          const v = getSetting('pay_fee_' + m);
          return { method: m, label: PAY_LABEL[m], active: !!c?.active, known: !!c, sysFee: c ? c.sysFee : null, custShare: c ? c.custShare : null,
            shop: shopFeePct(m), fee: custFeePct(m), custom: v != null && v !== '' };
        }),
      },
      suppliers: SUP_IDS.map(id => {
        const fox = id === 'foxreload';
        const c = fox ? foxCache : id === 'lootcodes' ? lcCache : id === 'byprice' ? bpCache : id === 'resellcodes' ? rsCache : supCache, at = id === 'lootcodes' ? c.okAt : c.at;
        return {
          id, name: supplierName(id), connected: supplierReady(id), error: c.error, checkedAt: at ? new Date(at).toISOString() : null,
          // Балансы: у Bulk Epin, LootCodes и ReSellCodes — в $ (у LootCodes — свободный, за вычетом удержаний), у ByPrice — в USDT (= $, с кредитом), у FoxReload — в ₽ и в $.
          balances: fox ? (fb ? [{ cur: 'rub', amount: fb.rub }, { cur: 'usd', amount: fb.usd }] : null) : c.balance != null ? [{ cur: 'usd', amount: c.balance }] : null,
          lots: rows.filter(r => r.offers?.some(x => x.sid === id)).length,
          usdRate: fox ? foxCache.usdRate : null, // ₽ за $ в ценах FoxReload
        };
      }),
      rows,
    };
  },

  'POST /api/admin/suppliers/settings': ({ user, body }) => {
    requireAdmin(user);
    // Сначала проверяем всю форму, потом сохраняем: ошибка в одном поле не должна оставить половину настроек.
    const changes = [];
    const set = (key, value, text) => changes.push({ key, value, text });
    if (body.usdRate !== undefined) {
      const v = Number(body.usdRate);
      if (!(v === 0 || (v >= 10 && v <= 1000))) throw httpError(400, 'Курс — от 10 до 1000 ₽ за $1 (0 — брать курс биржи).');
      set('usd_rate', v || null, v ? `курс $ = ${v} ₽` : 'курс биржи');
    }
    if (body.exchangeFee !== undefined) {
      const v = Number(body.exchangeFee);
      if (!(v >= 0 && v <= 20)) throw httpError(400, 'Расходы на обмен — от 0 до 20%.');
      set('usd_fee', v || null, `расходы на обмен ${v}%`);
    }
    if (typeof body.autoAll === 'boolean') set('sup_auto', body.autoAll ? '1' : '0', `автозакуп ${body.autoAll ? 'включён' : 'выключен'} для всех`);
    if (body.maxLossPct !== undefined) {
      const v = Number(body.maxLossPct);
      if (!(v >= 0 && v <= 50)) throw httpError(400, 'Допустимый убыток — от 0 до 50%.');
      set('sup_max_loss', v, `допустимый убыток ${v}%`);
    }
    if (body.markupPct !== undefined) {
      const v = Number(body.markupPct);
      if (!(v >= 0 && v <= 300)) throw httpError(400, 'Наценка — от 0 до 300%.');
      set('markup_pct', v, `наценка ${v}%`);
    }
    if (typeof body.priceAuto === 'boolean') set('price_auto', body.priceAuto ? '1' : '0', body.priceAuto ? 'цены по наценке включены' : 'цены по наценке выключены');
    if (body.payFees && typeof body.payFees === 'object') {
      for (const [m, raw] of Object.entries(body.payFees)) {
        if (!PAY_ORDER.includes(m)) continue;
        if (raw === null || raw === '') { set('pay_fee_' + m, null, `комиссия ${PAY_LABEL[m]}: как у cisPay`); continue; }
        const v = Number(raw);
        if (!(v >= 0 && v <= 30)) throw httpError(400, 'Комиссия для покупателя — от 0 до 30%.');
        set('pay_fee_' + m, v, `комиссия ${PAY_LABEL[m]} ${v}%`);
      }
    }
    if (!changes.length) return { ok: true };
    inTx(() => {
      for (const { key, value } of changes) setSetting(key, value);
      logAdmin(user, 'suppliers.settings', null, changes.map(x => x.text).join(', '));
    });
    healthScan();
    return { ok: true };
  },

  // Своя наценка для игры (null — как у всех).
  'POST /api/admin/suppliers/markup': ({ user, body }) => {
    requireAdmin(user);
    const game = gamesById.get(String(body.gameId || ''));
    if (!game) throw httpError(404, 'Игра не найдена.');
    if (body.pct === null || body.pct === '') {
      db.prepare('DELETE FROM price_markup WHERE game_id = ?').run(game.id);
      logAdmin(user, 'suppliers.markup', game.id, 'наценка как у всех');
      return { ok: true };
    }
    const v = Number(body.pct);
    if (!(v >= 0 && v <= 300)) throw httpError(400, 'Наценка — от 0 до 300%.');
    db.prepare('INSERT INTO price_markup (game_id, pct) VALUES (?, ?) ON CONFLICT(game_id) DO UPDATE SET pct = excluded.pct').run(game.id, v);
    logAdmin(user, 'suppliers.markup', game.id, `наценка ${v}%`);
    return { ok: true };
  },

  'POST /api/admin/suppliers/auto': ({ user, body }) => {
    requireAdmin(user);
    const game = gamesById.get(String(body.gameId || ''));
    if (!game) throw httpError(404, 'Игра не найдена.');
    const pid = String(body.packageId || '');
    if (!supplierSpec(game.id, pid)) throw httpError(400, 'Этот товар не привязан к поставщику.');
    db.prepare(`INSERT INTO supplier_auto (game_id, package_id, auto) VALUES (?, ?, ?)
      ON CONFLICT(game_id, package_id) DO UPDATE SET auto = excluded.auto`).run(game.id, pid, body.auto ? 1 : 0);
    logAdmin(user, 'suppliers.auto', lotLabel(game, pid), body.auto ? 'автозакуп включён' : 'автозакуп выключен');
    priceBook.clear(game.id, pid);
    try { healthScan(); } catch (e) { console.error('health:', e.message); }
    return { ok: true };
  },

  // У кого покупать товар: null — у того, у кого дешевле (если у него не вышло до списания денег — у другого), или только у одного.
  'POST /api/admin/suppliers/pick': ({ user, body }) => {
    requireAdmin(user);
    const game = gamesById.get(String(body.gameId || ''));
    if (!game) throw httpError(404, 'Игра не найдена.');
    const pid = String(body.packageId || '');
    const specs = supplierSpecs(game.id, pid);
    if (!specs.length) throw httpError(400, 'Этот товар не привязан к поставщику.');
    const pick = body.pick ? String(body.pick) : null;
    if (pick && !specs.some(s => s.supplier === pick)) throw httpError(400, 'Этого товара нет у выбранного поставщика.');
    db.prepare(`INSERT INTO supplier_auto (game_id, package_id, auto, pick) VALUES (?, ?, 1, ?)
      ON CONFLICT(game_id, package_id) DO UPDATE SET pick = excluded.pick`).run(game.id, pid, pick);
    logAdmin(user, 'suppliers.pick', lotLabel(game, pid), pick ? `только ${supplierName(pick)}` : 'у кого дешевле');
    priceBook.clear(game.id, pid);
    if (game.custom) setSetting('topup_costs', null);
    try { healthScan(); } catch (e) { console.error('health:', e.message); } // у кого покупаем — от этого зависит «Нет в наличии» на сайте
    return { ok: true };
  },

  'POST /api/admin/orders/:id/adjustment': async ({ user, params, body }) => {
    requireAdmin(user);
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (body.action === 'offer') {
      adjustments.verify(o.id, body.version, ['draft']);
      adjustments.offer(o.id, body.version, await adjustmentAmount(o));
    } else if (body.action === 'withdraw') {
      adjustments.withdraw(o.id, body.version);
    } else if (body.action === 'refund') {
      const result = await refundAdjustment(o, body);
      logAdmin(user, 'order.adjustment', o.id, result.refunded ? 'Возврат подтверждён' : 'Возврат ожидает подтверждения');
      return result;
    } else throw httpError(400, 'Неизвестное действие.');
    logAdmin(user, 'order.adjustment', o.id, body.action === 'offer' ? 'Предложены доплата или возврат' : 'Предложение отозвано');
    return { ok: true };
  },

  // Отдельно от списка заказов. Читаем только сохранённые события, без запросов к поставщикам.
  'GET /api/admin/orders/:id/supplier-history': ({ user, params }) => {
    requireAdmin(user);
    const o = db.prepare(`SELECT sup_supplier, sup_cur, sup_cost_rub, sup_cost_usd, sup_started_at, sup_updated_at, sup_status
      FROM orders WHERE id = ?`).get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    return {
      names: Object.fromEntries(SUP_IDS.map(sid => [sid, supplierName(sid)])),
      events: supplierHistory.list(params.id),
      last: o.sup_supplier ? { sid: o.sup_supplier, status: o.sup_status, startedAt: o.sup_started_at, updatedAt: o.sup_updated_at,
        cur: o.sup_cur, costRub: o.sup_cost_rub, costUsd: o.sup_cost_usd } : null,
    };
  },

  // Ручной запуск закупки у поставщика (повтор после ошибки, пополнения баланса) или обновление статуса.
  'POST /api/admin/orders/:id/supplier': async ({ user, params, body }) => {
    requireAdmin(user);
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (body.action === 'refresh') {
      // «Создаём заказ» без номера — повтор создания с тем же ключом (как фоновая проверка): второго заказа не будет.
      if (!o.sup_order_id && o.sup_status !== 'creating') throw httpError(400, 'Заказ ещё не создан у поставщика.');
      if (!supplierReady(o.sup_supplier || 'bulkepin')) throw httpError(400, `Не задан API-ключ поставщика ${supplierName(o.sup_supplier)}.`);
      if (supBusy.has(o.id)) throw httpError(409, 'Запрос к поставщику по этому заказу уже идёт — проверьте через несколько секунд.');
      supBusy.add(o.id);
      try {
        // Заказ ещё создаётся (обрыв связи; у FoxReload — создан, но не оплачен) — доводим так же, как фоновая проверка, с тем же ключом.
        if (o.sup_status === 'creating') await supplierCreate(o.id);
        else await applySupplierOrder(o.id, await supplierGet(o, 'order'));
        return { ok: true, status: db.prepare('SELECT sup_status FROM orders WHERE id = ?').get(o.id).sup_status };
      } catch (e) { throw httpError(502, `${supplierName(o.sup_supplier)}: ${e.message}`); }
      finally { supBusy.delete(o.id); }
    }
    const only = body.supplier ? String(body.supplier) : null;
    if (only && !SUP_IDS.includes(only)) throw httpError(400, 'Неизвестный поставщик.');
    logAdmin(user, 'order.supplier', o.id, `закупка вручную${only ? ` у ${supplierName(only)}` : ''}`);
    const r = await supplierFulfill(o.id, { force: true, only });
    if (r.error) throw httpError(400, `Не получилось: ${r.error}`);
    if (r.skipped) throw httpError(400, r.skipped);
    return { ok: true, ...r };
  },

  // Активация (ByPrice) из админки: обновить статус, повторить начисление Fortnite, дать покупателю начать заново.
  'POST /api/admin/orders/:id/act': async ({ user, params, body }) => {
    requireAdmin(user);
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    const a = actRow(o.id);
    if (!a) throw httpError(400, 'Активации по этому заказу нет — код ещё не куплен.');
    // Пополнение через вход в аккаунт: попросить у покупателя почту и пароль ещё раз (и дать новый запас попыток).
    if (a.kind === 'login') {
      if (body.action !== 'reset') throw httpError(400, 'Неизвестное действие.');
      if (!['paid', 'processing'].includes(o.status)) throw httpError(400, 'Заказ не в работе — сначала верните его в «Выдаётся».');
      if (adjustments.locked(o.id)) throw httpError(409, 'По заказу предложена доплата или запрошен возврат. Сначала завершите этот шаг.');
      if ([...SUP_ACTIVE, 'completed'].includes(o.sup_status) || supBusy.has(o.id)) throw httpError(409, 'Поставщик сейчас пополняет аккаунт — дождитесь результата.');
      if (loginUnsure(o) && body.force !== true) {
        throw httpError(409, 'Когда покупатель пришлёт данные, закупка начнётся заново. Если прошлая попытка всё же прошла, пополнение придёт дважды — сначала проверьте кабинет поставщика.', 'CONFIRM');
      }
      gameLogins.delete(o.id);
      actSave(o.id, { state: 'queued', tries: 0 }); // даже если уже ждали: покупателю снова напишем
      loginAsk(o, LOGIN_FAILED);
      logAdmin(user, 'act.reset', o.id, 'покупатель пришлёт почту и пароль ещё раз');
      return { ok: true, state: 'wait' };
    }
    const cur = actBusy.get(o.id);
    if (cur && !cur.poll) throw httpError(409, 'Покупатель как раз выполняет шаг — попробуйте через несколько секунд.');
    if (body.action === 'refresh') {
      if (!a.ref) throw httpError(400, 'Покупатель ещё не начал вход — спрашивать у ByPrice нечего.');
      if (cur) await cur.catch(() => {});
      try { await actRefresh(o, { force: true }); } catch (e) { throw httpError(502, `ByPrice: ${e.message}`); }
      return { ok: true, state: actRow(o.id).state };
    }
    if (body.action === 'retry') {
      if (a.kind !== 'fortnite' || !a.token || !actInfo(a).canRetry) throw httpError(400, 'Повторить начисление сейчас нельзя.');
      logAdmin(user, 'act.retry', o.id, 'повтор начисления Fortnite');
      try { await fnRetry(o, a); } catch (e) { throw httpError(502, `ByPrice: ${e.message}`); }
      return { ok: true, state: actRow(o.id).state };
    }
    if (body.action === 'reset') {
      // Покупатель начнёт заново с тем же кодом (и с новым запасом попыток входа). Потраченный код ByPrice не примет — придёт тревога.
      if (a.state === 'done') throw httpError(400, 'Активация уже прошла.');
      if (!['paid', 'processing'].includes(o.status)) throw httpError(400, 'Заказ не в работе — сначала верните его в «Выдаётся».');
      if (['queued', 'review'].includes(a.state) && body.force !== true) {
        throw httpError(409, 'Подключение ещё идёт у ByPrice: если начать заново, код может уйти дважды или заявка потеряется. Сначала уточните у поставщика.', 'CONFIRM');
      }
      if (a.kind === 'roblox' && a.ref && !actInfo(a).confirmed) await bpAct('POST', '/api/roblox/reset', { session_id: a.ref }).catch(() => {});
      actSave(o.id, { state: 'wait', ref: null, token: null, tries: 0, info: {} });
      logAdmin(user, 'act.reset', o.id, `активацию начнут заново (было: ${a.state})`);
      return { ok: true, state: 'wait' };
    }
    throw httpError(400, 'Неизвестное действие.');
  },

  // «Требует внимания». refresh=1 — сначала спросить поставщиков заново (не чаще раза в минуту на каждого).
  'GET /api/admin/health': async ({ user, url }) => {
    requireAdmin(user);
    const inventory = readBrawlInventory(url.searchParams.get('refresh') === '1');
    if (url.searchParams.get('refresh') === '1' && anySupplierReady()) {
      refreshRsCache(true).catch(() => {}); // ReSellCodes обновляется минутами — не ждём, «Внимание» учтёт его при следующей проверке
      await Promise.allSettled([exchange.refresh(true), refreshSupplierCache(true), refreshFoxCache(true), refreshLcCache(true), refreshBpCache(true)]);
    }
    healthScan();
    return { ...healthReport(), brawl: await inventory };
  },
  // Скрыть проблему из списка на days дней (0 — вернуть). На сайте это ничего не меняет; решится — исчезнет сама.
  'POST /api/admin/health/mute': ({ user, body }) => {
    requireAdmin(user);
    const key = String(body.key || ''), days = Math.max(0, Math.min(90, Math.round(Number(body.days) || 0)));
    const r = db.prepare(`UPDATE health_issues SET muted_until = CASE WHEN ? > 0 THEN datetime('now', '+' || ? || ' days') END WHERE key = ?`).run(days, days, key);
    if (!r.changes) throw httpError(404, 'Эта проблема уже решилась.');
    logAdmin(user, 'health.mute', key, days ? `скрыта на ${days} дн.` : 'возвращена в список');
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
    if (db.prepare('SELECT 1 FROM users WHERE ref_code = ?').get(code)) throw httpError(409, `${code} — это код приглашения покупателя. Выберите другой промокод.`);
    db.prepare(`INSERT INTO promos (code, type, value, min_amount, max_uses, active, created_by)
      VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(code) DO UPDATE SET type = excluded.type, value = excluded.value, min_amount = excluded.min_amount, max_uses = excluded.max_uses, active = 1`)
      .run(code, type, value, minAmount, maxUses, user.name || user.email);
    logAdmin(user, 'promo.create', code, `${type === 'percent' ? value + '%' : value + ' ₽'}${minAmount ? ', от ' + minAmount + ' ₽' : ''}${maxUses ? ', лимит ' + maxUses : ''}`);
    return { ok: true };
  },

  // ───── Пригласи друга: условия, заявки на вывод, пригласившие ─────
  'GET /api/admin/ref': ({ user }) => {
    requireAdmin(user);
    refRelease();
    const cfg = refCfg(), one = sql => db.prepare(sql).get();
    const flagged = db.prepare(`SELECT ref_by uid, SUM(CASE WHEN ref_flag = 'same_browser' THEN 1 ELSE 0 END) browser,
        SUM(CASE WHEN ref_flag = 'same_account' THEN 1 ELSE 0 END) acct, SUM(CASE WHEN ref_flag = 'same_ip' THEN 1 ELSE 0 END) ip, COUNT(*) friends
      FROM users WHERE ref_by IS NOT NULL GROUP BY ref_by`).all();
    const fl = new Map(flagged.map(f => [f.uid, f]));
    const wd = db.prepare(`SELECT w.*, u.name, u.email, u.ref_balance, u.ref_blogger FROM ref_withdrawals w JOIN users u ON u.id = w.user_id
      ORDER BY (w.status IN ('pending', 'processing')) DESC, w.created_at DESC LIMIT 100`).all();
    const referrers = db.prepare(`SELECT u.id, u.name, u.email, u.ref_code, u.ref_blogger, u.ref_off, u.ref_pct, u.ref_disc_pct, u.ref_disc_max, u.ref_balance, u.is_banned,
        (SELECT COUNT(*) FROM users f WHERE f.ref_by = u.id) friends,
        (SELECT COUNT(DISTINCT r.friend_id) FROM ref_rewards r WHERE r.referrer_id = u.id AND r.state IN ('hold', 'available')) buyers,
        (SELECT COALESCE(SUM(r.amount), 0) FROM ref_rewards r WHERE r.referrer_id = u.id AND r.state IN ('hold', 'available')) earned,
        (SELECT COALESCE(SUM(r.amount), 0) FROM ref_rewards r WHERE r.referrer_id = u.id AND r.state = 'hold') hold,
        (SELECT COALESCE(SUM(c.n), 0) FROM ref_clicks c WHERE c.user_id = u.id) clicks,
        (SELECT COALESCE(SUM(w.amount), 0) FROM ref_withdrawals w WHERE w.user_id = u.id AND w.status = 'paid') paid
      FROM users u
      WHERE u.ref_blogger = 1 OR u.ref_balance != 0 OR EXISTS (SELECT 1 FROM users f WHERE f.ref_by = u.id) OR EXISTS (SELECT 1 FROM ref_clicks c WHERE c.user_id = u.id)
      ORDER BY u.ref_blogger DESC, earned DESC, friends DESC LIMIT 300`).all();
    return {
      settings: { ...cfg, minRub: refMinRub(cfg), usdRate: usdRate() },
      loss: refLossLots(cfg.pct),
      totals: {
        friends: one('SELECT COUNT(*) n FROM users WHERE ref_by IS NOT NULL').n,
        buyers: one(`SELECT COUNT(DISTINCT friend_id) n FROM ref_rewards WHERE state IN ('hold', 'available')`).n,
        hold: one(`SELECT COALESCE(SUM(amount), 0) s FROM ref_rewards WHERE state = 'hold'`).s,
        balances: one('SELECT COALESCE(SUM(ref_balance), 0) s FROM users WHERE ref_balance > 0').s,
        earned: one(`SELECT COALESCE(SUM(amount), 0) s FROM ref_rewards WHERE state IN ('hold', 'available')`).s,
        discounts: one(`SELECT COALESCE(SUM(ref_disc), 0) s FROM orders WHERE ref_disc > 0 AND status IN ('paid', 'processing', 'done')`).s,
        paidOut: one(`SELECT COALESCE(SUM(amount), 0) s FROM ref_withdrawals WHERE status = 'paid'`).s,
        transferred: one(`SELECT COALESCE(-SUM(amount), 0) s FROM ref_tx WHERE kind = 'transfer'`).s,
      },
      withdrawals: wd.map(w => ({ ...publicWithdrawal(w), userId: w.user_id, userName: w.name, userEmail: w.email, refBalance: w.ref_balance,
        blogger: !!w.ref_blogger, decidedBy: w.decided_by || null, takenBy: w.taken_by || null, takenAt: w.taken_at || null, flags: fl.get(w.user_id) || { friends: 0, browser: 0, acct: 0, ip: 0 } })),
      referrers: referrers.map(r => ({ id: r.id, name: r.name, email: r.email, code: r.ref_code, blogger: !!r.ref_blogger, off: !!r.ref_off, banned: !!r.is_banned,
        pct: r.ref_pct, discPct: r.ref_disc_pct, discMax: r.ref_disc_max, balance: r.ref_balance, friends: r.friends, buyers: r.buyers, earned: r.earned,
        hold: r.hold, clicks: r.clicks, paid: r.paid, flags: fl.get(r.id) || { friends: 0, browser: 0, acct: 0, ip: 0 } })),
    };
  },

  // Сколько товаров уйдут в минус при таком проценте пригласившему (для настроек блогера выше обычного).
  'GET /api/admin/ref/loss': ({ user, url }) => {
    requireAdmin(user);
    const pct = Number(url.searchParams.get('pct'));
    if (!(pct >= 0 && pct <= 50)) throw httpError(400, 'Процент: от 0 до 50.');
    return refLossLots(pct);
  },

  'POST /api/admin/ref/settings': ({ user, body }) => {
    requireAdmin(user);
    const num = (v, min, max, label) => {
      const n = Number(String(v ?? '').replace(',', '.'));
      if (!(Number.isFinite(n) && n >= min && n <= max)) throw httpError(400, `${label}: от ${min} до ${max}.`);
      return n;
    };
    const vals = {
      ref_on: body.on ? '1' : '0',
      ref_pct: String(num(body.pct, 0, 50, 'Процент пригласившему')),
      ref_disc_pct: String(num(body.discPct, 0, 50, 'Скидка другу, %')),
      ref_disc_max: String(Math.round(num(body.discMax, 0, 100_000, 'Скидка другу, не больше ₽'))),
      ref_hold_days: String(Math.round(num(body.holdDays, 0, 90, 'Ожидание, дней'))),
      ref_min_usd: String(num(body.minUsd, 1, 10_000, 'Минимальный вывод, $')),
    };
    const ids = new Set(allBaseGames().map(g => g.id));
    const gamesOff = [...new Set((Array.isArray(body.gamesOff) ? body.gamesOff : []).map(String).filter(id => ids.has(id)))];
    const methods = (Array.isArray(body.methods) ? body.methods : []).map(m => ({
      id: String(m.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'm' + crypto.randomBytes(3).toString('hex'),
      name: String(m.name || '').replace(/\s+/g, ' ').trim().slice(0, 40), hint: String(m.hint || '').replace(/\s+/g, ' ').trim().slice(0, 120),
    })).filter(m => m.name);
    if (!methods.length) throw httpError(400, 'Нужен хотя бы один способ вывода.');
    if (new Set(methods.map(m => m.id)).size !== methods.length) throw httpError(400, 'У способов вывода повторяются коды.');
    const prev = refCfg();
    for (const [k, v] of Object.entries(vals)) setSetting(k, v);
    setSetting('ref_games_off', JSON.stringify(gamesOff));
    setSetting('ref_payout_methods', JSON.stringify(methods));
    const now = refCfg();
    const diff = [
      prev.on !== now.on && (now.on ? 'программа включена' : 'программа выключена'),
      prev.pct !== now.pct && `пригласившему ${prev.pct}% → ${now.pct}%`,
      (prev.discPct !== now.discPct || prev.discMax !== now.discMax) && `скидка другу ${now.discPct}% до ${now.discMax} ₽`,
      prev.holdDays !== now.holdDays && `ожидание ${now.holdDays} дн.`,
      prev.minUsd !== now.minUsd && `вывод от $${now.minUsd}`,
      prev.gamesOff.join() !== now.gamesOff.join() && `без программы: ${refGameNames(now).join(', ') || 'нет'}`,
      JSON.stringify(prev.methods) !== JSON.stringify(now.methods) && `способы вывода: ${now.methods.map(m => m.name).join(', ')}`,
    ].filter(Boolean);
    if (diff.length) logAdmin(user, 'ref.settings', 'Пригласи друга', diff.join('; '));
    return { ok: true };
  },

  // Заявка на вывод: «Взять в работу» (пользователь больше не может её отменить, другой админ видит, кто платит),
  // затем «Выплачено» — деньги перевели вручную. «Отклонить» — сумма вернётся на реферальный баланс.
  'POST /api/admin/ref/withdrawals/:id': ({ user, params, body }) => {
    requireAdmin(user);
    const w = db.prepare('SELECT * FROM ref_withdrawals WHERE id = ?').get(params.id);
    if (!w) throw httpError(404, 'Заявка не найдена.');
    const need = { take: ['pending'], paid: ['processing'], reject: ['pending', 'processing'] }[body.action];
    if (!need) throw httpError(400, 'Неизвестное действие.');
    if (!need.includes(w.status)) throw httpError(409, w.status === 'pending' && body.action === 'paid'
      ? 'Сначала возьмите заявку в работу.' : `Заявка уже в статусе «${WD_STATUS_RU[w.status] || w.status}» — обновите страницу.`);
    const note = String(body.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const sum = `${w.amount.toLocaleString('ru-RU')} ₽`;
    const stale = () => httpError(409, 'Заявку только что обработал другой админ — обновите страницу.');
    if (body.action === 'take') {
      const u = db.prepare(`UPDATE ref_withdrawals SET status = 'processing', taken_at = datetime('now'), taken_by = ? WHERE id = ? AND status = 'pending'`).run(user.name, w.id);
      if (!u.changes) throw stale();
      logAdmin(user, 'ref.take', w.id, `в работе: ${sum} → #${w.user_id} · ${w.method}`);
    } else if (body.action === 'paid') {
      const u = db.prepare(`UPDATE ref_withdrawals SET status = 'paid', note = ?, decided_at = datetime('now'), decided_by = ? WHERE id = ? AND status = 'processing'`)
        .run(note || null, user.name, w.id);
      if (!u.changes) throw stale();
      logAdmin(user, 'ref.payout', w.id, `выплачено ${sum} → #${w.user_id} · ${w.method}${note ? ' · ' + note : ''}`);
      tellUser(w.user_id, `💸 <b>Заявка ${escHtml(w.id)} выплачена</b>\n<blockquote>${escHtml(sum)} · ${escHtml(w.method)}${note ? '\n' + escHtml(note) : ''}</blockquote>`);
    } else {
      if (note.length < 3) throw httpError(400, 'Напишите причину — её увидит пользователь.');
      inTx(() => {
        const u = db.prepare(`UPDATE ref_withdrawals SET status = 'rejected', note = ?, decided_at = datetime('now'), decided_by = ? WHERE id = ? AND status IN ('pending', 'processing')`)
          .run(note, user.name, w.id);
        if (!u.changes) throw stale();
        refMove(w.user_id, w.amount, 'withdraw_back', w.id, note, user.id);
      });
      logAdmin(user, 'ref.reject', w.id, `отклонено ${sum} (#${w.user_id}): ${note}`);
      tellUser(w.user_id, `↩️ <b>Заявка ${escHtml(w.id)} отклонена</b>\n<blockquote>${escHtml(sum)} вернулись на реферальный баланс.\nПричина: ${escHtml(note)}</blockquote>`);
    }
    return { ok: true };
  },

  // Настройки программы у одного пользователя: блогер, свой код и процент, скидка его друзьям, выключение, отвязка, правка баланса.
  'POST /api/admin/users/:id/ref': ({ user, params, body }) => {
    requireAdmin(user);
    const uid = Number(params.id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    if (!u) throw httpError(404, 'Пользователь не найден.');
    const changes = [];
    const optNum = (v, min, max, label) => {
      if (v === null || v === '') return null;
      const n = Number(String(v).replace(',', '.'));
      if (!(Number.isFinite(n) && n >= min && n <= max)) throw httpError(400, `${label}: от ${min} до ${max} или пусто (как у всех).`);
      return n;
    };
    const set = (col, val, text) => { db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(val, uid); changes.push(text); };
    let adjusted = null;
    // Одной транзакцией: ошибка в любом поле не оставит половину изменений.
    inTx(() => {
      if (typeof body.blogger === 'boolean' && body.blogger !== !!u.ref_blogger) set('ref_blogger', body.blogger ? 1 : 0, body.blogger ? 'блогер: вывод разрешён' : 'не блогер');
      if (typeof body.off === 'boolean' && body.off !== !!u.ref_off) set('ref_off', body.off ? 1 : 0, body.off ? 'программа выключена' : 'программа включена');
      if ('pct' in body) { const v = optNum(body.pct, 0, 50, 'Процент'); if (v !== u.ref_pct) set('ref_pct', v, `процент: ${v ?? 'общий'}`); }
      if ('discPct' in body) { const v = optNum(body.discPct, 0, 50, 'Скидка друзьям, %'); if (v !== u.ref_disc_pct) set('ref_disc_pct', v, `скидка друзьям: ${v ?? 'общая'}%`); }
      if ('discMax' in body) { const v = optNum(body.discMax, 0, 100_000, 'Скидка друзьям, до ₽'); if (v !== u.ref_disc_max) set('ref_disc_max', v == null ? null : Math.round(v), `скидка друзьям до ${v ?? 'общей суммы'} ₽`); }
      // Пустое поле — код не меняем (у пользователя, который ещё не открывал «Пригласи друга», кода нет).
      const code = typeof body.code === 'string' ? normCode(body.code) : '';
      if (code && code !== u.ref_code) {
        if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw httpError(400, 'Код: от 3 до 24 символов — латиница, цифры, _ и -.');
        if (refCodeTaken(code)) throw httpError(409, `Код ${code} уже занят (промокодом или другим пользователем).`);
        set('ref_code', code, `код ${u.ref_code || '—'} → ${code}`);
      }
      // Отвязка — насовсем (ref_via = 'off'): иначе покупатель без оплат снова привязался бы по ссылке или коду.
      if (body.unbind === true && u.ref_by) {
        db.prepare(`UPDATE users SET ref_by = NULL, ref_at = NULL, ref_via = 'off', ref_flag = NULL WHERE id = ?`).run(uid);
        changes.push(`отвязан от пригласившего #${u.ref_by}`);
      }
      if (body.adjust) {
        const delta = Math.round(Number(String(body.adjust.amount ?? '').replace(/[\s−–]/g, m => (m.trim() ? '-' : ''))));
        if (!delta || Math.abs(delta) > 1_000_000) throw httpError(400, 'Укажите сумму в рублях: 500 — начислить, −500 — списать.');
        const note = String(body.adjust.note || '').trim().slice(0, 200);
        if (note.length < 3) throw httpError(400, 'Напишите причину — её увидит пользователь в истории.');
        const key = /^[\w-]{8,40}$/.test(String(body.adjust.reqKey || '')) ? `adm-${uid}-${body.adjust.reqKey}` : null;
        if (!(key && db.prepare(`SELECT 1 FROM ref_tx WHERE kind = 'admin' AND ref = ?`).get(key))) {
          const balance = refMove(uid, delta, 'admin', key, note, user.id, true);
          changes.push(`реферальный баланс ${delta > 0 ? '+' : ''}${delta} ₽ → ${balance} ₽ · ${note}`);
          adjusted = { delta, note };
        }
      }
    });
    if (adjusted?.delta > 0) notifyAdmins(`${user.name} начислил ${adjusted.delta.toLocaleString('ru-RU')} ₽ на реферальный баланс #${uid} (${u.name}): ${adjusted.note}`);
    if (changes.length) logAdmin(user, 'user.ref', `#${uid} (${u.name})`, changes.join(', '));
    return { ok: true, refBalance: db.prepare('SELECT ref_balance FROM users WHERE id = ?').get(uid).ref_balance };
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


  // due — последний заказ, если он ждёт оплаты: сайт напоминает о нём полоской под шапкой.
  'GET /api/me': ({ user }) => {
    const last = user && db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(user.id);
    return { user, due: last?.status === 'pending' ? publicOrder(last) : null };
  },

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
    if (rateLimited(req, 'review')) throw tooMany();
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (o.status !== 'done') throw httpError(400, 'Отзыв можно оставить после выполнения заказа.');
    const rating = Math.round(Number(body.rating));
    if (!(rating >= 1 && rating <= 5)) throw httpError(400, 'Поставьте оценку от 1 до 5 звёзд.');
    const text = String(body.text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1000);
    // Галочки в запросе нет (страница открыта со старым скриптом) — при правке отзыва анонимность не трогаем.
    const anon = typeof body.anonymous === 'boolean' ? (body.anonymous ? 1 : 0) : null;
    db.prepare(`INSERT INTO reviews (order_id, user_id, game_id, rating, text, anonymous) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET rating = excluded.rating, text = excluded.text,
        anonymous = COALESCE(?, reviews.anonymous), updated_at = datetime('now')`)
      .run(o.id, user.id, o.game_id, rating, text, anon ?? 0, anon);
    const saved = db.prepare('SELECT anonymous FROM reviews WHERE order_id = ?').get(o.id);
    return { review: { rating, text, anonymous: !!saved.anonymous } };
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
        userName: r.user_name || 'Покупатель', avatar: r.avatar ? `avatars/${r.avatar}` : null, // и у анонимного отзыва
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
      const img = decodeImage(body.image, 200 * 1024);
      file = `u${user.id}-${crypto.randomBytes(6).toString('hex')}.${img.ext}`;
      fs.writeFileSync(path.join(AVATAR_DIR, file), img.buf);
    }
    db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(file, user.id);
    if (old && AVATAR_FILE.test(old)) fs.rm(path.join(AVATAR_DIR, old), { force: true }, () => {});
    return { user: { ...user, avatar: file ? `avatars/${file}` : null } };
  },

  // «Только обязательные» cookie: ещё не отправленные оплаты покупателя в Метрику не уйдут, а у неоплаченных заказов
  // стираем ClientID и yclid (по ним Метрика нашла бы визит). Новые заказы и так без них: cookie Метрики браузер стёр.
  'POST /api/analytics/off': ({ user }) => {
    if (!user) return { ok: true };
    inTx(() => {
      db.prepare(`UPDATE orders SET ym_uid = NULL, src = CASE WHEN json_valid(src) THEN json_remove(src, '$.yclid') ELSE NULL END
        WHERE user_id = ? AND status = 'pending' AND (ym_uid IS NOT NULL OR src LIKE '%"yclid"%')`).run(user.id);
      db.prepare(`UPDATE metrika_conv SET status = 'canceled', error = 'Покупатель отключил аналитику' WHERE user_id = ? AND status = 'pending'`).run(user.id);
    });
    return { ok: true };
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
    if (rateLimited(req)) throw tooMany();
    const d = verifyTelegram(body);
    if (!d) throw httpError(401, 'Telegram не подтвердил вход. Попробуйте ещё раз.');
    linkIdentity(user, 'telegram', { subject: d.id, email: null });
    return { ok: true };
  },

  'POST /api/me/identities/:provider/unlink': ({ user, params }) => {
    requireUser(user);
    unlinkIdentity(user.id, params.provider);
    return { ok: true };
  },

  // Одно окно «Вход или регистрация»: по знакомой почте входим, по новой создаём аккаунт с введённым паролем.
  // Без create сначала переспрашиваем (NO_ACCOUNT): из-за опечатки в почте покупатель не нашёл бы свои заказы.
  // ?pay=1 в адресе — окно открыто из заказа или корзины; серверу не нужно, видно в логах nginx.
  'POST /api/auth/enter': ({ req, res, body }) => {
    if (rateLimited(req)) throw tooMany();
    const email = emailOf(body), password = String(body.password || '');
    if (!EMAIL_RE.test(email)) throw httpError(400, 'Нужна почта, например name@mail.ru. Ник или телефон не подойдут.', 'EMAIL');
    if (!password) throw httpError(400, 'Введите пароль. Если вы здесь впервые, придумайте новый: от 8 символов.', 'PASSWORD');
    const u = db.prepare('SELECT id, pass_hash FROM users WHERE email = ?').get(email);
    if (u?.pass_hash) {
      const google = OAUTH.google?.id && /@(gmail|googlemail)\.com$/.test(email);
      const forgot = mailer.on ? `Забыли пароль? Пришлём код.${google ? ' Или войдите через Google: аккаунт тот же.' : ''}`
        : google ? 'Забыли пароль? Нажмите «Google» ниже: откроется этот же аккаунт.' : 'Забыли пароль? Напишите в поддержку.';
      return { user: loginByPassword(req, res, email, password, `Неверный пароль. Аккаунт с этой почтой уже есть. ${forgot}`) };
    }
    if (u) {
      const via = db.prepare('SELECT provider FROM identities WHERE user_id = ?').all(u.id).map(i => PROVIDER_RU[i.provider]).filter(Boolean);
      const social = `С этой почтой вы входили через ${via.join(' или ')}. Войдите так же, кнопкой ниже`;
      throw httpError(409, mailer.on ? via.length ? `${social}, или задайте пароль по коду из письма.` : 'Пароля у этого аккаунта ещё нет. Задайте его по коду из письма.'
        : via.length ? `${social}.` : 'По паролю в этот аккаунт войти нельзя. Напишите в поддержку.', 'NO_PASSWORD');
    }
    if (password.length < 8) throw httpError(400, 'Придумайте пароль от 8 символов.', 'PASSWORD');
    if (!body.create) throw httpError(404, 'Аккаунта с этой почтой ещё нет.', 'NO_ACCOUNT');
    if (!body.consent) throw httpError(400, 'Нужно согласие с условиями и политикой конфиденциальности.');
    // Имя видно в отзывах, поэтому не берём его из почты. Сменить можно в аккаунте.
    return { user: { ...createByPassword(req, res, { email, name: `Игрок ${crypto.randomInt(1000, 10000)}`, password }), isNew: true } };
  },

  // «Забыли пароль?»: сначала код на почту, потом код вместе с новым паролем. ?pay=1 — как у входа, для логов nginx.
  'POST /api/auth/forgot': async ({ req, body }) => {
    if (rateLimited(req, 'forgot', 6)) throw tooMany();
    if (!mailer.on) throw httpError(404, 'Восстановить пароль можно через поддержку.');
    const email = emailOf(body);
    // Скобки и запятые в адресе — это «Имя <чужая@почта>»: такому письма не шлём.
    if (!EMAIL_RE.test(email) || /[<>(),;:"\\[\]]/.test(email)) throw httpError(400, 'Введите почту от аккаунта. На неё придёт код.', 'EMAIL');
    const u = db.prepare('SELECT id, email, is_banned, ban_reason FROM users WHERE email = ?').get(email);
    if (!u) throw httpError(404, `Аккаунта с почтой ${email} нет. Проверьте, нет ли в адресе опечатки.`, 'EMAIL');
    if (u.is_banned) throw httpError(403, `Аккаунт заблокирован${u.ban_reason ? ': ' + u.ban_reason : '.'}`);
    return resets.request(u, clientIp(req));
  },
  'POST /api/auth/reset': ({ req, res, body }) => {
    if (rateLimited(req)) throw tooMany();
    const email = emailOf(body), password = String(body.password || '');
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    resets.check(u?.id, body.code);
    if (password.length < 8) throw httpError(400, 'Придумайте новый пароль от 8 символов.', 'PASSWORD');
    if (u.is_banned) throw httpError(403, `Аккаунт заблокирован${u.ban_reason ? ': ' + u.ban_reason : '.'}`);
    // Код пришёл на почту — значит, она подтверждена. Прежний пароль мог знать кто-то ещё, поэтому старые сеансы завершаем.
    inTx(() => {
      db.prepare('UPDATE users SET pass_hash = ?, email_verified = 1 WHERE id = ?').run(hashPassword(password), u.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      tgLogin.cancel(u.id);
      resets.done(u.id);
    });
    fails.delete('pw:' + email);
    secLog(u.id, u.is_admin ? 'admin.pw_reset' : 'pw_reset', req);
    if (u.is_admin) notifyAdmins(`${u.name} задал новый пароль по коду из письма, IP ${clientIp(req)}, ${deviceOf(uaOf(req))}. Если это не вы — проверьте почту админа и смените пароль. Код из приложения для админки по-прежнему нужен.`);
    createSession(req, res, u.id, 'password');
    // Раньше эту почту никто не подтверждал: аккаунт мог завести чужой человек и привязать свой вход. Владелец почты должен о нём узнать.
    const logins = u.email_verified ? [] : db.prepare('SELECT provider FROM identities WHERE user_id = ?').all(u.id).map(i => PROVIDER_RU[i.provider]);
    return { user: publicUser(u), logins };
  },

  // Прежние отдельные формы: ими пользуются страницы, открытые до обновления сайта.
  'POST /api/auth/register': ({ req, res, body }) => {
    if (rateLimited(req)) throw tooMany();
    const email = emailOf(body);
    const name = String(body.name || '').trim().slice(0, 40);
    const password = String(body.password || '');
    if (!EMAIL_RE.test(email)) throw httpError(400, 'Проверьте email.');
    if (!name) throw httpError(400, 'Укажите имя или ник.');
    if (password.length < 8) throw httpError(400, 'Пароль должен быть не короче 8 символов.');
    if (!body.consent) throw httpError(400, 'Нужно согласие с условиями и политикой конфиденциальности.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw httpError(409, 'Этот email уже зарегистрирован. Войдите.');
    return { user: createByPassword(req, res, { email, name, password }) };
  },

  'POST /api/auth/login': ({ req, res, body }) => {
    if (rateLimited(req)) throw tooMany();
    return { user: loginByPassword(req, res, emailOf(body), String(body.password || ''), 'Неверный email или пароль.') };
  },

  'POST /api/auth/logout': ({ req, res, user }) => {
    const c = parseCookies(req);
    if (user?.isAdmin) devices.forget(user.sess.hash,res);
    for (const token of [c[SID], c.sid]) if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    setCookie(res, SID, '', 0);
    if (SID !== 'sid') setCookie(res, 'sid', '', 0);
    return { ok: true };
  },

  // ───── Устройства: где выполнен вход ─────
  'GET /api/me/sessions': ({ user }) => {
    requireUser(user);
    const at = ms => (ms ? new Date(ms).toISOString() : null);
    const rows = db.prepare('SELECT id, created_at, seen_at, ip, seen_ip, ua, via FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(seen_at, created_at, 0) DESC LIMIT 50').all(user.id, Date.now());
    return { sessions: rows.map(r => ({ id: r.id, current: r.id === user.sess.id, device: deviceOf(r.ua), ip: r.seen_ip || r.ip || null, via: r.via || null, createdAt: at(r.created_at), seenAt: at(r.seen_at) })) };
  },
  'POST /api/me/sessions/:id/end': ({ req, user, params }) => {
    requireUser(user);
    const r = db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(params.id, user.id);
    if (!r.changes) throw httpError(404, 'Сеанс уже завершён.');
    secLog(user.id, user.isAdmin ? 'admin.session_end' : 'session_end', req, params.id);
    return { ok: true };
  },
  'POST /api/me/sessions/end-others': ({ req, user }) => {
    requireUser(user);
    const r = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(user.id, user.sess.hash);
    tgLogin.cancel(user.id);
    secLog(user.id, user.isAdmin ? 'admin.sessions_end_all' : 'sessions_end_all', req, r.changes);
    return { ok: true, ended: r.changes };
  },

  'POST /api/orders/:id/adjustment': async ({ req, user, params, body }) => {
    requireUser(user);
    if (rateLimited(req, 'adjustment', 10)) throw tooMany();
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (body.action === 'refund') {
      adjustments.requestRefund(o.id, body.version);
      return { requested: true };
    }
    if (body.action !== 'accept') throw httpError(400, 'Неизвестное действие.');
    adjustments.verify(o.id, body.version, ['offered']);
    const result = adjustments.accept(o.id, body.version, body.amount, await adjustmentAmount(o));
    if (!result.changed) {
      supplierFulfill(o.id).catch(() => supplierHistory.record(o.id, 'check_failed', { reason: 'error' }, 'stopped'));
    }
    return { ...result, balance: balanceOf(user.id) };
  },

  'GET /api/orders': ({ user }) => {
    requireUser(user);
    const revs = new Map(db.prepare('SELECT order_id, rating, text, hidden, anonymous, reply_text, reply_at FROM reviews WHERE user_id = ?').all(user.id).map(r => [r.order_id, r]));
    // Граница истории не должна обрезать последнюю корзину посередине.
    const history = db.prepare(`SELECT * FROM orders WHERE user_id=? AND coalesce(cart_id,id) IN (
      SELECT coalesce(cart_id,id) FROM orders WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100
    ) ORDER BY created_at DESC,rowid DESC`).all(user.id,user.id);
    return { winterClaims: winter.purchaseClaims(user.id), orders: history.map(o => {
      const r = revs.get(o.id);
      return {
        ...publicOrder(o),
        review: r ? {
          rating: r.rating,
          text: r.text,
          hidden: !!r.hidden,
          anonymous: !!r.anonymous,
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
      const ip = clientIp(req), ua = uaOf(req);
      db.prepare(`UPDATE orders SET code_revealed_at = datetime('now'), code_reveal_ip = ?, code_reveal_ua = ?, updated_at = datetime('now') WHERE id = ? AND code_revealed_at IS NULL`).run(ip, ua, o.id);
    }
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
  },

  // Активация на сайте (ByPrice). GET — шаг активации; пока идёт подключение, заодно спрашиваем поставщика (не чаще раза в 3 с).
  'GET /api/orders/:id/act': async ({ user, params }) => {
    requireUser(user);
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (['paid', 'processing'].includes(o.status)) await actRefresh(o).catch(e => console.error('act refresh:', o.id, e.message));
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
  },
  // Шаг покупателя: почта и код из письма Roblox, выбор аккаунта, код из Epic, подтверждение.
  'POST /api/orders/:id/act': async ({ req, user, params, body }) => {
    requireUser(user);
    if (rateLimited(req, 'act', 30)) throw tooMany();
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    const r = await actStep(o, body);
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)), ...(r || {}) };
  },

  'POST /api/cart/quote': ctx => {
    if (rateLimited(ctx.req,'cart-quote',90)) throw tooMany();
    return calculateCart(ctx);
  },
  'POST /api/cart/checkout': ctx => {
    requireUser(ctx.user);
    if (rateLimited(ctx.req,'cart-checkout',12)) throw tooMany();
    return carts.checkout(ctx.user.id,ctx.body,
      ()=>cartCosts(calculateCart(ctx,true)),costs=>calculateCart(ctx,true,costs));
  },

  'POST /api/orders': async ({ req, res, user, body }) => {
    requireUser(user);
    if (rateLimited(req, 'order', 20)) throw tooMany();
    // Повтор того же нажатия (двойной клик, обрыв связи) возвращает уже созданный заказ, а не создаёт второй.
    const reqKey = typeof body.reqKey === 'string' && /^[\w-]{8,64}$/.test(body.reqKey) ? body.reqKey : null;
    const existing = () => reqKey && db.prepare('SELECT * FROM orders WHERE user_id = ? AND req_key = ?').get(user.id, reqKey);
    const prev = existing();
    if (prev) return { order: publicOrder(prev), balance: balanceOf(user.id), repeat: true };
    const eff = getEffectiveCatalog({ includeHidden: false });
    const line = orderLine(eff,body);
    const { game, pkg, packageId, account, data } = line;
    let { title, amount } = line;
    let cost = packageId ? null : topupCost(game.id, data.currency, data.sum);
    if (packageId) {
      cost = await checkBeforePay({ game_id: game.id, package_id: packageId }, { refresh: body.payMethod === 'BALANCE' });
      // Пока ждали поставщика, заказ мог создаться во второй вкладке, а
      // администратор — изменить цену или скрыть этот товар.
      const again = existing();
      if (again) return { order: publicOrder(again), balance: balanceOf(user.id), repeat: true };
      const liveGame = getEffectiveCatalog({ includeHidden: true }).games.find(g => g.id === game.id && !g.hidden);
      const current = liveGame?.packages.find(p => p.id === packageId && !p.hidden && !p.soldOut);
      if (!current) throw httpError(409, 'Сейчас этот товар недоступен. Выберите другой.');
      title = `${liveGame.name}: ${current.title}`;
      amount = current.sale ?? current.price;
      // В том числе при оплате с баланса. Старая вкладка без суммы не
      // считается согласием на цену выше сохранённой.
      const shown = body.expectedPrice == null ? pkg.price : Number(body.expectedPrice);
      if (amount !== shown || (body.expectedPrice == null && current.price !== amount)) {
        throw httpError(409, `Цена изменилась. Теперь товар стоит ${rubText(amount)}. Проверьте сумму и подтвердите заказ ещё раз.`, 'PRICE_CHANGED');
      }
    }
    // В поле промокода может быть и код приглашения друга. Промокод и скидка по приглашению не складываются:
    // с промокодом действует он, а пригласивший всё равно получает свой процент.
    const typedCode = normCode(body.promoCode);
    const isPromo = !!typedCode && !!db.prepare('SELECT 1 FROM promos WHERE code = ?').get(typedCode);
    const typedRef = typedCode && !isPromo ? refOwner(typedCode) : null;
    if (typedCode && !isPromo && !typedRef) throw httpError(400, 'Промокод не найден или неактивен.');
    const ref = refForOrder(req, res, user, game, typedRef);
    let promoCode = null, discount = 0, refDisc = 0;
    if (isPromo) {
      const pr = evaluatePromo(typedCode, amount);
      promoCode = pr.code;
      discount = pr.discount;
      amount = pr.finalAmount;
    } else if (ref.pct > 0 && body.withoutDiscount !== true) {
      refDisc = discount = refDiscount(amount, ref.pct, ref.max);
      amount -= refDisc;
    }
    // Покупатель видел в «Ваш заказ» скидку друга, а она уже ушла в другой заказ (или стала другой): не списываем молча другую сумму.
    const shownRef = Math.max(0, Math.round(Number(body.refDisc) || 0));
    if (shownRef && shownRef !== refDisc) throw httpError(409, refDisc
      ? `Скидка друга теперь ${refDisc.toLocaleString('ru-RU')} ₽ — проверьте сумму и оформите заказ ещё раз.`
      : 'Скидка друга уже учтена в другом заказе. Мы обновили сумму — проверьте её и оформите заказ ещё раз.');
    // Комиссия платёжной системы — за счёт покупателя, по выбранному способу оплаты. С баланса — без комиссии.
    // Бонусная часть — скидка после обычных скидок, до комиссии.
    // Сумма из формы подтверждает выбор покупателя. Остаток проверяется
    // повторно внутри транзакции с заказом, включая повтор запроса.
    const bonus = body.bonus ?? 0;
    if (!Number.isSafeInteger(bonus) || bonus < 0 || bonus > amount ||
        (bonus && bonus!==Math.min(amount,winter.bonus.balance(user.id).amount))) {
      throw httpError(409,'Остаток бонусов изменился. Проверьте сумму заказа.', 'BONUS_CHANGED');
    }
    amount -= bonus;
    const free = bonus>0 && amount===0;
    const fromBalance = !free && body.payMethod === 'BALANCE';
    const opts = payOptions();
    const opt = fromBalance || free ? null : opts.find(o => o.method === body.payMethod) || opts[0] || null;
    const payFee = opt ? payFeeRub(amount, opt.fee) : 0;
    amount += payFee;
    if (cost && !covers(proceeds(amount, shopFeeFor(fromBalance ? 'BALANCE' : opt?.method)) + bonus, cost)) {
      if (discount) throw httpError(409, 'Сейчас товар доступен только без скидки. Вы можете сохранить скидку и вернуться позже.', 'DISCOUNT_UNAVAILABLE');
      throw httpError(409, 'Цена изменилась. Проверьте итоговую сумму ещё раз.', 'PRICE_CHANGED');
    }
    // Цена пополнения зависит от курса, а он мог смениться, пока страница была открыта: другую сумму молча не берём.
    if (!packageId && body.expectedTotal !== amount) {
      throw httpError(409, `Курс изменился: теперь к оплате ${rubText(amount)}. Обновите страницу и проверьте сумму.`, 'PRICE_CHANGED');
    }
    if ((bonus && body.expectedTotal !== amount) || (packageId && body.expectedTotal != null && amount !== Number(body.expectedTotal))) {
      throw httpError(409, `Итоговая сумма изменилась на ${rubText(amount)}. Проверьте скидку и способ оплаты.`, 'PRICE_CHANGED');
    }
    if (fromBalance) {
      const bal = balanceOf(user.id);
      if (bal < amount) throw httpError(400, `Для оплаты с баланса не хватает ${(amount - bal).toLocaleString('ru-RU')} ₽. Пополните баланс или выберите другой способ оплаты.`);
    }
    const id = 'VG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const src = srcFromCookie(req);
    inTx(() => {
      // src — откуда пришёл покупатель, ym_uid — его номер в Метрике: по ним оплата уйдёт в Метрику и Директ (ymQueue).
      db.prepare('INSERT INTO orders (id, user_id, game_id, package_id, title, account, amount, promo_code, discount, account_data, pay_method, pay_fee, req_key, ref_user, ref_disc, src, ym_uid, ny_bonus) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, user.id, game.id, packageId, title, account, amount, promoCode, discount, JSON.stringify(data), free ? 'BONUS' : fromBalance ? 'BALANCE' : opt?.method || null, payFee, reqKey, free ? null : ref.refUser, refDisc,
          src ? JSON.stringify(src) : null, ymClientId(req), bonus);
      if (bonus) winter.bonus.spend(user.id,id,bonus);
      // С баланса заказ оплачивается сразу и в той же транзакции: либо списали и создали, либо ничего.
      if (fromBalance) balanceMove(user.id, -amount, 'order', id);
    });
    if (fromBalance) onOrderPaid(id, 'balance');
    if (free) onOrderPaid(id, 'bonus-' + id);
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(id)), balance: balanceOf(user.id),
      bonusBalance:winter.bonus.balance(user.id).amount };
  },

  'POST /api/orders/:id/release-bonus': async ({ user, params }) => {
    requireUser(user);
    const id = params.id, key = user.id + '|' + id;
    if (paymentRequests.has(key)) throw httpError(409, 'Дождитесь проверки платежа.');
    const o = db.prepare(`SELECT * FROM orders WHERE id=? AND user_id=? AND status='pending' AND ny_bonus>0`).get(id,user.id);
    if (!o) throw httpError(409, 'Статус изменился. Проверьте заказ.');
    if (o.cart_id) throw httpError(409,'Бонусы зарезервированы на всю корзину до завершения оплаты или истечения счёта.');
    const fresh = o.payment_id ? await syncOrderWithGateway(o) : o;
    if (fresh && !['refunded','canceled'].includes(fresh.status) && !closeUnpaid(fresh)) {
      throw httpError(409, 'Счёт оплачен или ещё действует. Проверьте статус позже.');
    }
    return { wallet:winter.bonus.balance(user.id) };
  },
  'POST /api/orders/:id/pay': oneInvoice(async ({ req, user, params }) => {
    if (rateLimited(req, 'order-pay', 20)) throw tooMany();
    let o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (seenStatus(o) === 'unpaid') throw unpaidClosed();
    if (o.status !== 'pending') throw httpError(400, ['canceled', 'refunded'].includes(o.status) ? 'Заказ отменён — оплатить его нельзя.' : 'Заказ уже оплачен.');
    if (o.cart_id) {
      const paid = await carts.resume(o.cart_id);
      if (paid.status==='canceled') throw httpError(409,'Срок оплаты корзины истёк. Соберите заказ заново.');
      return { order:paid.orders.find(x=>x.id===o.id), balance:paid.balance, confirmationUrl:paid.confirmationUrl };
    }
    if (o.pay_method==='BONUS' && o.amount===0 && o.ny_bonus) {
      onOrderPaid(o.id,'bonus-' + o.id);
      return { order:publicOrder(db.prepare('SELECT * FROM orders WHERE id=?').get(o.id)) };
    }
    const verify = async () => {
      const cost = await checkBeforePay(o, { refresh: true });
      const live = db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
      if (live?.status !== 'pending' || live.payment_id !== o.payment_id) throw httpError(409, 'Статус заказа изменился. Проверьте «Мои покупки».');
      if (!o.package_id) {
        const { currency, sum } = orderData(o), now = topupCost(o.game_id, currency, sum);
        if (now && !covers(proceeds(o.amount, shopFeeFor(o.pay_method)) + o.ny_bonus, now)) {
          throw httpError(409, 'Курс изменился, и по этой цене пополнить уже не получится. Оформите заказ заново: на странице Steam новая сумма.', 'PRICE_CHANGED');
        }
        return;
      }
      const pkg = getEffectiveCatalog().games.find(g => g.id === o.game_id)?.packages.find(p => p.id === o.package_id);
      if (!pkg || pkg.soldOut) throw httpError(409, 'Этот товар временно недоступен. Выберите другой.');
      if (cost && !covers(proceeds(o.amount, shopFeeFor(o.pay_method)) + o.ny_bonus, cost)) {
        throw httpError(409, `Цена изменилась. Теперь товар стоит ${rubText(pkg.price)} до комиссии. Оформите заказ заново или вернитесь позже.`, 'PRICE_CHANGED');
      }
    };
    // Заказ с оплатой с баланса, который не успел стать оплаченным (сбой сервера), — платёжку не создаём.
    if (o.pay_method === 'BALANCE') {
      if (!db.prepare("SELECT 1 FROM balance_tx WHERE kind = 'order' AND ref = ?").get(o.id)) await verify();
      inTx(() => { if (!db.prepare(`SELECT 1 FROM balance_tx WHERE kind = 'order' AND ref = ?`).get(o.id)) balanceMove(user.id, -o.amount, 'order', o.id); });
      onOrderPaid(o.id, 'balance');
      return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)), balance: balanceOf(user.id) };
    }
    // Пока заказ ждал оплаты, товар закончился у всех поставщиков: новый счёт не выставляем.
    if (!o.payment_id && lotSoldOut(o.game_id, o.package_id)) throw httpError(409, 'Этот товар закончился, пока заказ ждал оплаты. Загляните чуть позже или выберите другой.');
    // Скидка друга — на один заказ: этот заказ создан со скидкой, а она уже ушла в другой, оплаченный.
    const other = o.ref_disc > 0 && db.prepare(`SELECT id FROM orders WHERE user_id = ? AND id != ? AND ref_disc > 0 AND status IN ('paid', 'processing', 'done') LIMIT 1`).get(user.id, o.id);
    if (other) throw httpError(409, `Скидка друга уже использована в заказе ${other.id}. Оформите этот заказ заново — уже без неё.`);
    if (PAYMENT_MODE === 'test') {
      await verify();
      onOrderPaid(o.id, 'test-' + o.id);
      return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
    }
    if (PAYMENT_MODE === 'cispay') {
      // Возраст ссылки не доказывает, что она уже не работает. Новый
      // счёт возможен только после явного отказа или истечения старого.
      if (o.payment_id) {
        const fresh = await syncOrderWithGateway(o).catch(() => null);
        if (!fresh || fresh.payment_id !== o.payment_id) throw httpError(409, 'Не удалось проверить предыдущий счёт. Новый не выставлен. Проверьте «Мои покупки».');
        o = fresh;
        if (o.status !== 'pending') return { order: publicOrder(o) };
        if (o.gw === 'PENDING' && o.pay_url) {
          await verify();
          return { confirmationUrl: o.pay_url };
        }
        if (!['EXPIRED', 'FAILED'].includes(o.gw)) {
          throw httpError(409, 'Платёж уже обрабатывается. Проверьте статус в «Моих покупках» через пару минут.');
        }
      }
      if (olderThan(o,1)) throw unpaidClosed(); // сутки вышли: новый счёт по старой цене не выставляем, заказ закроет ближайшая проверка
      await verify();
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
        ...(o.pay_method || CISPAY_METHOD ? { payment_method: o.pay_method || CISPAY_METHOD } : {}),
      };
      const payment = await cispay('POST', '/payments', payload);
      // Только пока заказ ждёт оплаты: за время запроса его мог оплатить вебхук по прошлому счёту.
      const saved = db.prepare(`UPDATE orders SET payment_id = ?, pay_url = ?, pay_at = ?, updated_at = datetime('now') WHERE id = ? AND status = 'pending'`)
        .run(payment.id, payment.payment_url, Date.now(), o.id);
      if (!saved.changes) return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
      return { confirmationUrl: payment.payment_url };
    }
    await verify();
    const payment = await yookassa('POST', '/payments', {
      amount: { value: o.amount.toFixed(2), currency: 'RUB' },
      capture: true,
      confirmation: { type: 'redirect', return_url: `${PUBLIC_URL}/#/account?paid=${encodeURIComponent(o.id)}` },
      description: `Заказ ${o.id}: ${o.title}`.slice(0, 128),
      metadata: { orderId: o.id },
    });
    const saved = db.prepare(`UPDATE orders SET payment_id = ?, updated_at = datetime('now') WHERE id = ? AND status = 'pending'`).run(payment.id, o.id);
    if (!saved.changes) return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
    return { confirmationUrl: payment.confirmation.confirmation_url };
  }),

  'POST /api/orders/:id/sync': async ({ user, params }) => {
    requireUser(user);
    let o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    try { o = await syncOrderWithGateway(o); } catch (e) { console.error('sync:', e.message); }
    return { order: publicOrder(o) };
  },

  // ───── Баланс ─────
  'GET /api/balance': ({ user }) => {
    requireUser(user);
    return { balance: balanceOf(user.id), history: balanceHistory(user.id, 30) };
  },

  // Пополнение: счёт в cisPay на сумму + комиссия способа оплаты (её платит покупатель), на баланс приходит ровно сумма.
  'POST /api/balance/topup': async ({ req, user, body }) => {
    requireUser(user);
    if (rateLimited(req, 'topup', 10)) throw tooMany();
    if (PAYMENT_MODE === 'yookassa') throw httpError(400, 'Пополнение баланса пока недоступно.');
    const amount = Math.round(Number(body.amount));
    const opts = payOptions();
    const opt = opts.find(o => o.method === body.payMethod) || opts[0] || null;
    const fee = opt ? payFeeRub(amount, opt.fee) : 0;
    // У СБП нет нижней границы, но исключение из минимума магазина
    // даём только на точный остаток доплаты по своему оплаченному заказу.
    const targeted = body.adjustmentId;
    if (targeted) {
      const owner = db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(String(targeted), user.id);
      if (!owner) throw httpError(404, 'Заказ не найден.');
      if (PAYMENT_MODE !== 'test' && opt?.method !== 'SBP') throw httpError(409, 'Пополнение для доплаты сейчас доступно только по СБП.');
      const check = () => {
        const { r } = adjustments.verify(owner.id, body.version, ['offered']);
        if (amount < 1 || amount > TOPUP_MAX || amount !== r.amount - balanceOf(user.id) || amount + fee !== body.expectedTotal) {
          throw httpError(409, 'Сумма пополнения изменилась. Проверьте баланс и доплату.');
        }
        return r;
      };
      const prev = check();
      if (prev.topup_id) {
        const t = db.prepare('SELECT * FROM topups WHERE id=? AND user_id=?').get(prev.topup_id, user.id);
        if (t?.status === 'pending') {
          if (!t.payment_id) throw httpError(409, 'Проверяем предыдущий счёт. Обратитесь в поддержку, если он не появится.');
          const p = await cispay('GET', '/payments/status?id=' + encodeURIComponent(t.payment_id)).catch(() => null);
          if (!matchesInvoice(p, t, t.total) || p.payment_in_progress) throw httpError(409, 'Проверьте предыдущее пополнение. Второй счёт не выставлен.');
          if (p.status === 'PENDING' && prev.topup_url && t.total === amount + fee && t.amount === amount) {
            check();
            return { confirmationUrl: prev.topup_url };
          }
          if (!['EXPIRED','FAILED'].includes(p.status)) throw httpError(409, 'Проверьте предыдущее пополнение. Второй счёт не выставлен.');
        }
      }
      const current = await adjustmentAmount(owner);
      const r = check();
      if (r.topup_id !== prev.topup_id) throw httpError(409, 'Счёт уже запрошен.');
      if (current !== r.amount) {
        const result = adjustments.accept(owner.id, body.version, r.amount, current);
        if (!result.changed) supplierFulfill(owner.id).catch(() => supplierHistory.record(owner.id, 'check_failed', { reason: 'error' }, 'stopped'));
        throw httpError(409, result.changed ? 'Сумма доплаты уменьшилась. Проверьте заказ.' : 'Цена вернулась. Пополнение не требуется.');
      }
    } else if (!(amount >= TOPUP_MIN && amount <= TOPUP_MAX)) throw httpError(400, `Сумма пополнения — от ${TOPUP_MIN} до ${TOPUP_MAX.toLocaleString('ru-RU')} ₽.`);
    const id = 'TU-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    inTx(() => {
      db.prepare('INSERT INTO topups (id, user_id, amount, pay_fee, total, pay_method) VALUES (?, ?, ?, ?, ?, ?)').run(id, user.id, amount, fee, amount + fee, opt?.method || null);
      if (targeted) db.prepare('UPDATE order_adjustments SET topup_id=?, topup_url=NULL WHERE order_id=?').run(id, targeted);
    });
    if (PAYMENT_MODE === 'test') {
      onTopupPaid(id, 'test-' + id);
      return { topup: publicTopup(db.prepare('SELECT * FROM topups WHERE id = ?').get(id)), balance: balanceOf(user.id) };
    }
    // После оплаты возвращаем туда, откуда пополняли (со страницы игры — к тому же товару).
    const back = /^#\/(account|reviews|game\/[\w-]+(\?p=[\w-]+)?)?$/.test(String(body.returnTo || '')) ? body.returnTo : '#/';
    const sep = back.includes('?') ? '&' : '?';
    const payment = await cispay('POST', '/payments', {
      amount: Math.round((amount + fee) * 100),
      currency: 'RUB',
      order_id: `${id}-${Date.now().toString(36)}`,
      customer_id: String(user.id).slice(0, 40),
      redirect_success_url: `${PUBLIC_URL}/${back}${sep}topup=${id}`,
      redirect_fail_url: `${PUBLIC_URL}/${back}${sep}topup_failed=${id}`,
      description: `Пополнение баланса Vaigame на ${amount} ₽`.slice(0, 128),
      payload: id,
      ...(opt?.method || CISPAY_METHOD ? { payment_method: opt?.method || CISPAY_METHOD } : {}),
    });
    db.prepare(`UPDATE topups SET payment_id = ?, updated_at = datetime('now') WHERE id = ?`).run(payment.id, id);
    if (targeted) db.prepare("UPDATE order_adjustments SET topup_url=? WHERE topup_id=? AND state IN ('draft','offered')").run(payment.payment_url, id);
    return { confirmationUrl: payment.payment_url };
  },

  'POST /api/balance/topups/:id/sync': async ({ user, params }) => {
    requireUser(user);
    let t = db.prepare('SELECT * FROM topups WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!t) throw httpError(404, 'Пополнение не найдено.');
    try { t = await syncTopupWithGateway(t); } catch (e) { console.error('topup sync:', e.message); }
    return { topup: publicTopup(t), balance: balanceOf(user.id) };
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
    payFacts.told(body);
    if (await carts.webhook(body)) return { ok:true };
    const orderId = body?.payload || String(body?.order_id || '').replace(/-[a-z0-9]+$/i, '');
    // Пополнение баланса (TU-…): зачисляем один раз и только на ту сумму, что выставляли.
    const t = (body?.id && db.prepare('SELECT * FROM topups WHERE payment_id = ?').get(body.id))
      || (/^TU-/.test(orderId) && db.prepare('SELECT * FROM topups WHERE id = ?').get(orderId));
    if (t) {
      const sumOk = Number(body.amount) === Math.round(t.total * 100);
      if (body.status === 'PAID') {
        if (t.status === 'pending' && sumOk) onTopupPaid(t.id, body.id);
        else if (!(body.id === t.payment_id && t.status === 'paid')) {
          alertAdmin(`cisPay: по пополнению баланса ${t.id} (статус «${t.status}») пришла оплата ${body.id} на ${Number(body.amount) / 100} ₽` +
            (sumOk ? '' : `, а к оплате было ${t.total} ₽`) + '. Баланс не изменён — проверьте и при необходимости сделайте возврат в кабинете cisPay.');
        }
      } else if (body.status === 'REFUNDED' && body.id === t.payment_id && t.status === 'paid') {
        winter.incident(t);
        alertAdmin(`cisPay: возврат по пополнению баланса ${t.id} (${t.amount} ₽, покупатель #${t.user_id}). С баланса сами деньги не списались — если нужно, спишите в админке.`);
      }
      return { ok: true };
    }
    const o = (body?.id && db.prepare('SELECT * FROM orders WHERE payment_id = ? AND cart_id IS NULL').get(body.id))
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
      changeOrderStatus(o, 'refunded', true);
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
    if (p.metadata?.cartId && carts.get(p.metadata.cartId)?.payment_id===p.id) {
      await carts.sync(p.metadata.cartId);
      return { ok:true };
    }
    const o = db.prepare('SELECT * FROM orders WHERE payment_id = ? AND cart_id IS NULL').get(p.id);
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
    // Ошибка записи в БД должна вернуть Telegram 5xx для повторной доставки.
    try { await handleTelegramUpdate(body); }
    catch (e) {
      // Пользователь мог заблокировать бота. Повторять команды в этом случае бессмысленно.
      if (![400, 403].includes(e.tgStatus)) throw e;
      console.warn('tg webhook: ответ отклонён', e.tgStatus);
    }
    return { ok: true };
  },
};

function requireUser(user) { if (!user) throw httpError(401, 'Войдите в аккаунт.'); }
function requireAdmin(user) {
  requireUser(user);
  if (!user.isAdmin) throw httpError(403, 'Нет доступа.');
  if (!user.sess?.adm) throw httpError(403, 'Подтвердите вход в админку кодом из приложения.', 'ADMIN_2FA');
}
function httpError(status, message, code) { return Object.assign(new Error(message), { status, ...(code ? { apiCode: code } : {}) }); }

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

async function readRawBody(req, limit = 256 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw httpError(413, 'Слишком большой запрос.'); chunks.push(c); }
  return Buffer.concat(chunks);
}
function parseJsonBuf(buf) {
  if (!buf || !buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw httpError(400, 'Некорректный JSON.'); }
}

// ───────── Статика ─────────
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

// «styles.css?v=…» в HTML — версия по содержимому файла: после выкладки браузер сразу берёт новый файл, а не держит старый час в кэше.
const assetVerCache = new Map();
function assetVersion(rel) {
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) return null;
  try {
    const st = fs.statSync(file), key = st.mtimeMs + ':' + st.size, hit = assetVerCache.get(file);
    if (hit && hit.key === key) return hit.v;
    const v = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
    assetVerCache.set(file, { key, v });
    return v;
  } catch { return null; }
}
const withAssetVersions = html => html.replace(/(\b(?:src|href)=")([\w./-]+\.(?:js|css))\?v=[^"]*"/g, (m, a, rel) => {
  const v = assetVersion(rel);
  return v ? `${a}${rel}?v=${v}"` : m;
});

// Защита страниц (CSP): встроенных скриптов нет, код Метрики — тоже отдельным файлом (metrika.js).
const CSP = "default-src 'self'; img-src 'self' data: https://*.rbxcdn.com; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
// С Метрикой — адреса из её справки «Использование CSP» (yandex.ru/support/metrica/ru/code/install-counter-csp, 12.12.2026).
// Общий список — в default-src: оттуда его берут script-src, connect-src (в т. ч. WebSocket Вебвизора) и frame-src, у которых
// нет своей строки; повторять его в каждой нельзя — заголовок вырастает больше 4 КБ, и nginx отвечает 502 (так и было 12.12.2026).
// frame-ancestors — интерфейс Метрики: записи Вебвизора и карты кликов он показывает, открывая сайт у себя во фрейме.
const YM_HOSTS = ['ru', 'az', 'by', 'co.il', 'com', 'com.am', 'com.ge', 'com.tr', 'ee', 'fr', 'kg', 'kz', 'lt', 'lv', 'md', 'tj', 'tm', 'uz']
  .map(z => 'mc.yandex.' + z).concat('mc.webvisor.com', 'mc.webvisor.org');
const YM_SRC = [...YM_HOSTS.map(h => 'https://' + h), 'https://yastatic.net'].join(' ');
const YM_WSS = YM_HOSTS.map(h => 'wss://' + h).join(' ');
const YM_UI = ['metrika.yandex.ru', 'analytics.yandex.by', 'analytics.yandex.com', 'analytics.yandex.com.tr', 'analytics.yandex.kz', 'analytics.yandex.ru',
  'metr.yandex.by', 'metr.yandex.com', 'metr.yandex.com.tr', 'metr.yandex.kz', 'metr.yandex.ru', 'metrica.ya.ru', 'metrica.yandex', 'metrica.yandex.by',
  'metrica.yandex.com', 'metrica.yandex.com.tr', 'metrica.yandex.kz', 'metrica.yandex.ru', 'metrika.ya.ru', 'metrika.yandex', 'metrika.yandex.by',
  'metrika.yandex.com', 'metrika.yandex.com.tr', 'metrika.yandex.kz', 'metrika.yandex.uz'].map(h => 'https://' + h).join(' ');
const CSP_YM = `default-src 'self' ${YM_SRC} ${YM_WSS}; img-src 'self' data: https://*.rbxcdn.com ${YM_SRC}; style-src 'self' 'unsafe-inline'; `
  + `font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self' ${YM_UI}`;
// Номер счётчика — в <script src="metrika.js" data-ym="">: подставляем при отдаче страницы (в репозитории его нет).
const withMetrika = html => METRIKA_ID ? html.replace(/\bdata-ym=""/g, `data-ym="${METRIKA_ID}"`) : html;

function serveStatic(req, url, res) {
  let rel;
  try { rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname); } catch { return send(res, 400, 'Bad Request'); }
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Не найдено');
    const ext = path.extname(file);
    if (ext === '.html') {
      const html = fs.readFileSync(file, 'utf8');
      return sendHtml(res, html.includes('src="theme.js?') ? holidayPage(html,winter.summary(null)) : html);
    }
    // Адрес с верной версией (?v=) и шрифты (новый файл — новое имя) не меняются: браузер хранит их год.
    // Остальное через час перепроверяет: не изменилось — ответ 304, без повторного скачивания.
    const own = path.relative(PUBLIC, file), font = own.startsWith('fonts' + path.sep), v = url.searchParams.get('v');
    const forever = font || (v && v === assetVersion(own));
    if (font) res.setHeader('Access-Control-Allow-Origin', '*'); // иначе запись Вебвизора показывает чужой шрифт
    const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
    res.setHeader('Cache-Control', forever ? 'public, max-age=31536000, immutable' : ext === '.json' ? 'no-cache' : 'public, max-age=3600');
    res.setHeader('ETag', etag);
    // nginx сжимает ответ и помечает его версию как «слабую»: W/"…".
    if (req.headers['if-none-match']?.replace(/^W\//, '') === etag) { res.writeHead(304); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}
function send(res, status, text) { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); }

const buyerAccess = !lab && process.env.BUYER_TEST==='1' && PUBLIC_URL==='https://vaigame.com' &&
  (await import('./lab/access.mjs')).createAccess({db,store:PUBLIC_URL,
    currentUser,read:readRawBody,cookies:parseCookies,
    valid(hash,req) {
      const s=db.prepare(`SELECT s.user_id,s.adm_until,s.adm_seen,s.adm_net,s.adm_ua,s.expires_at
        FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND u.is_admin=1 AND u.is_banned=0`).get(hash);
      const now=Date.now();
      return s && s.expires_at>now && s.adm_until>now && now-s.adm_seen<ADM_IDLE &&
        devices.sameClient(s,clientIp(req),uaOf(req)) && s.user_id;
    }});
// Ошибка в одном запросе не должна ронять весь сайт: без catch она завершила бы процесс (так делал запрос «GET //»).
const server = http.createServer((req, res) => onRequest(req, res).catch(e => {
  const bad = e.code === 'ERR_INVALID_URL';
  if (!bad) console.error(e);
  if (res.headersSent) return res.destroy();
  send(res, bad ? 400 : 500, bad ? 'Bad Request' : 'Ошибка сервера. Попробуйте ещё раз.');
}));
async function onRequest(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const url = new URL(req.url, 'http://x');
  if (buyerAccess && (url.pathname==='/api/admin/buyer-test' || url.pathname.startsWith('/api/buyer-test/'))) {
    try { return await buyerAccess(req,res,url.pathname); }
    catch { return send(res,403,'Доступ закрыт'); }
  }
  // Страницы магазина — с Метрикой (если задан счётчик). Админка и API — без неё, и во фрейм их не встроить никому.
  // Путь — тот, что откроет serveStatic: раскодированный и без ../ (/%61dmin.html — тоже админка).
  let realPath = url.pathname;
  try { realPath = path.posix.normalize(decodeURIComponent(url.pathname)); } catch {}
  const ym = !!METRIKA_ID && !realPath.startsWith('/api/') && !realPath.startsWith('/admin');
  if (!ym) res.setHeader('X-Frame-Options', 'DENY');
  const policy = realPath === '/admin.html' ? CSP.replace("img-src 'self'", "img-src 'self' blob:") : ym ? CSP_YM : CSP;
  res.setHeader('Content-Security-Policy', policy);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (lab && lab.intercept(req,res,url,realPath)) return;
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed');
    // Ссылка приглашения: короткая /r/КОД ведёт на главную с ?ref=КОД; там код запоминается в cookie на 30 дней.
    const short = url.pathname.match(/^\/r\/([A-Za-z0-9_-]{3,24})\/?$/);
    if (short) { res.writeHead(302, { Location: `/?ref=${encodeURIComponent(short[1].toUpperCase())}`, 'Cache-Control': 'no-store' }); return res.end(); }
    // Код приглашения засчитываем и на страницах игр (vaigame.com/roblox?ref=КОД) — блогеры ссылаются на конкретную игру.
    if (url.searchParams.has('ref') && (url.pathname === '/' || url.pathname === '/index.html' || /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(url.pathname))) refVisit(req, res, url.searchParams.get('ref'));
    const up = url.pathname.startsWith('/avatars/') ? [AVATAR_DIR, AVATAR_FILE, 9] : url.pathname.startsWith('/game-icons/') ? [GAME_ICON_DIR, GAME_ICON_FILE, 12] : null;
    if (up) {
      const name = url.pathname.slice(up[2]);
      if (!up[1].test(name)) return send(res, 404, 'Не найдено');
      return fs.readFile(path.join(up[0], name), (err, buf) => {
        if (err) return send(res, 404, 'Не найдено');
        res.writeHead(200, { 'Content-Type': IMG_TYPES[name.split('.').pop()], 'Cache-Control': 'public, max-age=31536000, immutable' });
        res.end(buf);
      });
    }
    if (seoRoute(req, url, res)) return;
    return serveStatic(req, url, res);
  }
  try {
    const route = matchRoute(req.method, url.pathname);
    if (!route) throw httpError(404, 'Нет такого метода API.');
    // Защита от CSRF: браузер не отправит этот заголовок с чужого сайта без CORS, а CORS мы не разрешаем.
    // Вебхуки платёжек и Telegram проверяются криптографическими подписями/токенами.
    const WEBHOOKS = new Set(['/api/payments/yookassa', '/api/payments/cispay', '/api/telegram/webhook']);
    if (req.method === 'POST' && !WEBHOOKS.has(url.pathname) && req.headers['x-vaigame'] !== '1') throw httpError(403, 'Запрос отклонён.');
    const webUpload = route.handler === routes['POST /api/support/uploads/:token'];
    const upload = webUpload || route.handler === routes['POST /api/admin/support/:id/uploads/:token'];
    let user;
    if (upload) {
      user = currentUser(req, res);
      if (webUpload) requireUser(user); else requireAdmin(user);
      if (req.headers['content-type'] !== 'application/octet-stream') throw httpError(415, 'Ожидается часть файла.');
    }
    const rawBody = req.method === 'POST' ? await readRawBody(req, upload ? SUPPORT_CHUNK : undefined) : Buffer.alloc(0);
    const body = req.method === 'POST' && !upload ? parseJsonBuf(rawBody) : {};
    const data = await route.handler({ req, res, body, rawBody, url, params: route.params, user: upload ? user : currentUser(req, res) });
    if (req.method === 'POST' && /^\/api\/admin\/(?:catalog|games)(?:\/|$)/.test(url.pathname)) {
      try { catalogChanged(); } catch (e) { console.error('stock catalog:', e.code || 'error'); }
    }
    if (res.writableEnded) return;
    if (data && data.redirect) { res.writeHead(302, { Location: data.redirect, 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: status === 500 ? 'Ошибка сервера. Попробуйте ещё раз.' : e.message, ...(status !== 500 && e.apiCode ? { code: e.apiCode } : {}) }));
  }
}

// Сбросить приложение-аутентификатор админа (потерял телефон и резервные коды): node server.js reset-2fa <email | id>
// Все сеансы этого пользователя завершаются, после входа он подключит приложение заново.
if (process.argv[2] === 'reset-2fa') {
  const who = String(process.argv[3] || '').trim().toLowerCase();
  const u = db.prepare('SELECT id FROM users WHERE lower(email) = ? OR CAST(id AS TEXT) = ?').get(who, who);
  if (u) {
    db.prepare('UPDATE users SET totp_secret = NULL, totp_on_at = NULL, totp_step = 0, totp_backup = NULL WHERE id = ?').run(u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    secLog(u.id, '2fa.reset_cli', null);
  }
  console.log(u ? `Готово: у ${who} отключён код из приложения, все сеансы завершены.` : `Пользователь «${who}» не найден.`);
  process.exit(u ? 0 : 1);
}

// Назначить администратора: node server.js make-admin <email | id пользователя>
if (process.argv[2] === 'make-admin') {
  const who = String(process.argv[3] || '').trim().toLowerCase();
  const r = db.prepare('UPDATE users SET is_admin = 1 WHERE lower(email) = ? OR CAST(id AS TEXT) = ?').run(who, who);
  console.log(r.changes ? `Готово: ${who} теперь администратор.` : `Пользователь «${who}» не найден. Сначала войдите на сайт, потом повторите.`);
  process.exit(r.changes ? 0 : 1);
}

// Запоминаем опубликованные игры до первого запроса к магазину.
if (process.argv[2] !== 'set-tg-webhook') stock.sync();
// Зарегистрировать вебхук Telegram-бота поддержки: node server.js set-tg-webhook
if (!TG_TOKEN) setInterval(()=>support.uploads.cleanup(),600000).unref();
if (lab) {
  lab.catalogSync(({fees,ref})=>{
    gamesById.clear();
    for (const g of catalog.games) gamesById.set(g.id,g);
    payCaps=fees.map(({method,fee})=>({method,active:true,sysFee:fee,custShare:0}));
    payMethods=payCaps.map(c=>c.method);
    setSetting('ref_on',ref?'1':'0');
    if (ref) {
      setSetting('ref_pct',String(ref.pct));
      setSetting('ref_disc_pct',String(ref.discPct));
      setSetting('ref_disc_max',String(ref.discMax));
      setSetting('ref_games_off',JSON.stringify(ref.gamesOff));
      setSetting('ref_hold_days','0');
    }
  });
  lab.install(routes,winter,winterTick,tgLogin);
  void carts.drain();
  server.listen(LAB_SOCKET,()=>process.send('ready'));
  process.on('disconnect',()=>process.exit(0));
} else if (process.argv[2] === 'set-tg-webhook') {
  if (!TG_TOKEN) { console.error('Не задан TELEGRAM_BOT_TOKEN'); process.exit(1); }
  const hookUrl = `${PUBLIC_URL}/api/telegram/webhook`;
  tgCall('setWebhook', { url: hookUrl, secret_token: TG_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'] })
    .then(() => { console.log(`Telegram webhook установлен: ${hookUrl}`); process.exit(0); })
    .catch(e => { console.error(e.message); process.exit(1); });
} else {
  server.listen(PORT, process.env.HOST || undefined, () => console.log(`Vaigame: ${PUBLIC_URL} (порт ${PORT}, оплата: ${PAYMENT_MODE}, выдача: ${FULFILLMENT_MODE}, автозакуп: ${SUP_IDS.filter(supplierReady).map(supplierName).join(' + ') || 'нет ключей'})`));
  if (TG_TOKEN) {
    setInterval(stockTick, 30e3).unref();
    runSupportQueue();
    setInterval(runSupportQueue, 5000).unref();
    if (TG_MANUAL_CHAT) {
      const sendNotices = () => supplierHistory.flush().catch(e => console.error('supplier notices:', e.code));
      sendNotices();
      setInterval(sendNotices, 5000).unref();
    }
  }
  for (const { id } of db.prepare("SELECT id FROM orders WHERE status='pending' AND cart_id IS NULL AND pay_method='BONUS' AND amount=0 AND ny_bonus>0").all()) onOrderPaid(id,'bonus-' + id);
  winterTick();
  setInterval(winterTick, 60e3).unref();
  // Неоплаченные заказы старше суток — при запуске и раз в 10 минут. Отдельно от сверки свежих оплат: её это не задерживает.
  closeOldUnpaid();
  setInterval(closeOldUnpaid, 10 * 60e3).unref();
  // Заказ с баланса, по которому деньги уже списаны, а статус не успел стать «Оплачен» (сервер упал между двумя шагами), — доводим.
  for (const { id } of db.prepare(`SELECT id FROM orders o WHERE status = 'pending' AND cart_id IS NULL AND pay_method = 'BALANCE' AND EXISTS (SELECT 1 FROM balance_tx t WHERE t.kind = 'order' AND t.ref = o.id)`).all()) onOrderPaid(id, 'balance');
  // «Пригласи друга»: сверка начислений и зачисление после ожидания — при запуске и раз в 10 минут.
  try { refSweep(); } catch (e) { console.error('ref sweep:', e.message); }
  setInterval(() => { try { refSweep(); } catch (e) { console.error('ref sweep:', e.message); } }, 10 * 60e3).unref();
  // Страховка от потерянных вебхуков: покупатель оплатил и закрыл вкладку, а уведомление не дошло.
  // Раз в 2 минуты сверяем с платёжкой неоплаченные заказы, по которым за последние 3 часа выставлялся счёт.
  refreshPayMethods();
  void carts.drain();
  setInterval(refreshPayMethods, 3600e3).unref();
  // Автозакуп у поставщиков: опрос статусов закупок раз в 10 с; курс, цены и балансы — раз в 30 минут.
  if (anySupplierReady()) {
    exchange.refresh();
    refreshSupplierRate().then(() => refreshSupplierCache());
    refreshFoxCache().catch(() => {});
    refreshLcCache().catch(() => {});
    refreshBpCache().catch(() => {});
    refreshRsCache().catch(() => {}); // сам решает, пора ли: раз в час
    setInterval(() => { refreshSupplierCache().catch(() => {}); refreshFoxCache().catch(() => {}); refreshLcCache().catch(() => {}); refreshBpCache().catch(() => {}); refreshRsCache().catch(() => {}); }, 30 * 60e3).unref();
    setInterval(() => supplierTick().catch(e => console.error('supplier tick:', e.message)), 10e3).unref();
  }
  // Почта и пароль покупателя жили только в памяти — просим их ещё раз. Стираем ненужные раз в 10 секунд.
  for (const o of db.prepare(`SELECT o.* FROM orders o JOIN activations a ON a.order_id = o.id WHERE a.kind = 'login' AND a.state = 'queued'
    AND o.status IN ('paid', 'processing')`).all()) loginLost(o);
  setInterval(loginSweep, 10e3).unref();
  // Активация на сайте (ByPrice): опрос заявок раз в 15 с; наличие активаций — с их открытого сайта раз в 5 минут.
  setInterval(() => actTick().catch(e => console.error('act tick:', e.message)), 15e3).unref();
  if (SUPPLIERS.byprice) {
    refreshBpStock().catch(() => {});
    setInterval(() => refreshBpStock().catch(() => {}), 60e3).unref();
  }
  // «Требует внимания»: раз в 5 минут — цены и остатки поставщиков, проблемы и «Нет в наличии» на сайте; в 10:00 по Москве — сводка.
  // Первый раз — через 20 секунд, когда поставщики ответят на запросы при запуске.
  setTimeout(healthTick, 20e3).unref();
  setInterval(healthTick, 5 * 60e3).unref();
  // Яндекс Метрика: отправка, прерванная падением сервера, — «неизвестно» (Метрика могла её принять, повторно не шлём).
  // Очередь оплат — через минуту после запуска, раз в 10 минут и через 5 секунд после каждой оплаты.
  db.prepare(`UPDATE metrika_conv SET status = 'unknown', error = 'Отправка прервалась (перезапуск сервера) — Метрика могла её принять' WHERE status = 'sending'`).run();
  // SEO: сверка страниц игр и IndexNow — через 2 минуты после запуска (каталог и наличие уже загружены) и раз в 6 часов.
  setTimeout(() => seoSync().catch(e => console.error('seo sync:', e.message)), 120e3).unref();
  setInterval(() => seoSync().catch(e => console.error('seo sync:', e.message)), 6 * 3600e3).unref();
  if (METRIKA_ID && METRIKA_TOKEN) {
    setTimeout(() => ymUpload().catch(() => {}), 60e3).unref();
    setInterval(() => ymUpload().catch(() => {}), 10 * 60e3).unref();
  }
  // CRM: задачи, которые решились сами (заказ оплатили, выдали, на вопрос ответили), и что стало со счетами после проверки ниже.
  setInterval(() => { try { crm.tasks.settle(); } catch (e) { console.error('crm settle:', e.message); } }, 20e3).unref();
  if (PAYMENT_MODE === 'cispay') {
    const look = limit => payFacts.catchUp(path => cispay('GET', path, undefined, AbortSignal.timeout(15e3)), limit).catch(e => console.error('crm invoices:', e.message));
    setTimeout(() => look(200), 10e3).unref(); // первый раз — вся история счетов за 90 дней
    setInterval(() => look(), 10 * 60e3).unref();
  }
  if (PAYMENT_MODE !== 'test') {
    let busy = false;
    setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await carts.reconcile();
        const rows = db.prepare(`SELECT * FROM orders WHERE status = 'pending' AND cart_id IS NULL AND payment_id IS NOT NULL AND updated_at >= datetime('now', '-3 hours')`).all();
        for (const o of rows) await syncOrderWithGateway(o).then(fresh => {
          if (fresh?.ny_bonus && fresh.payment_id===o.payment_id) closeUnpaid(fresh);
        }).catch(e => console.error('reconcile', o.id, e.message));
        const tops = db.prepare(`SELECT * FROM topups WHERE status = 'pending' AND payment_id IS NOT NULL AND updated_at >= datetime('now', '-3 hours')`).all();
        for (const t of tops) await syncTopupWithGateway(t).catch(e => console.error('reconcile', t.id, e.message));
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
  if (version < 9) {
    // v9: автозакуп у поставщиков. account_data — доп. поля получателя (сервер, зона, сумма Steam).
    const cols = new Set(db.prepare('PRAGMA table_info(orders)').all().map(c => c.name));
    for (const [c, t] of [['account_data', 'TEXT'], ['sup_supplier', 'TEXT'], ['sup_status', 'TEXT'], ['sup_order_id', 'TEXT'], ['sup_key', 'TEXT'],
      ['sup_request', 'TEXT'], ['sup_cost_usd', 'REAL'], ['sup_error', 'TEXT'], ['sup_attempts', 'INTEGER NOT NULL DEFAULT 0'],
      ['sup_started_at', 'TEXT'], ['sup_updated_at', 'TEXT']]) {
      if (!cols.has(c)) db.exec(`ALTER TABLE orders ADD COLUMN ${c} ${t}`);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS orders_sup_status ON orders(sup_status);
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS supplier_auto (
        game_id TEXT NOT NULL,
        package_id TEXT NOT NULL DEFAULT '',
        auto INTEGER NOT NULL,
        PRIMARY KEY (game_id, package_id)
      );
      PRAGMA user_version = 9;
    `);
  }
  if (version < 10) {
    // v10: комиссия платёжной системы за счёт покупателя (способ и сумма в заказе), цены от себестоимости.
    const cols = new Set(db.prepare('PRAGMA table_info(orders)').all().map(c => c.name));
    if (!cols.has('pay_method')) db.exec('ALTER TABLE orders ADD COLUMN pay_method TEXT');
    if (!cols.has('pay_fee')) db.exec('ALTER TABLE orders ADD COLUMN pay_fee INTEGER NOT NULL DEFAULT 0');
    db.exec(`
      CREATE TABLE IF NOT EXISTS supplier_costs (
        game_id TEXT NOT NULL,
        package_id TEXT NOT NULL DEFAULT '',
        cost_usd REAL NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (game_id, package_id)
      );
      CREATE TABLE IF NOT EXISTS price_markup (game_id TEXT PRIMARY KEY, pct REAL NOT NULL);
      PRAGMA user_version = 10;
    `);
  }
  if (version < 11) {
    // v11: ручные игры и товары из админки (выдаются вручную). Удаление мягкое — на них ссылаются старые заказы.
    db.exec(`
      CREATE TABLE IF NOT EXISTS custom_games (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        cur TEXT NOT NULL,
        cat TEXT NOT NULL,
        icon TEXT,
        field_label TEXT NOT NULL,
        field_placeholder TEXT,
        popular INTEGER NOT NULL DEFAULT 0,
        fresh INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_by TEXT,
        deleted_at TEXT
      );
      CREATE TABLE IF NOT EXISTS custom_packages (
        game_id TEXT NOT NULL,
        id TEXT NOT NULL,
        title TEXT NOT NULL,
        price INTEGER NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0,
        sort INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        deleted_at TEXT,
        PRIMARY KEY (game_id, id)
      );
      PRAGMA user_version = 11;
    `);
  }
  if (version < 12) {
    // v12: свои тексты из админки — описания товаров и ручных игр, карточка игры из catalog.json (meta_json).
    db.exec(`
      ALTER TABLE catalog_overrides ADD COLUMN meta_json TEXT;
      ALTER TABLE custom_packages ADD COLUMN description TEXT;
      ALTER TABLE custom_games ADD COLUMN description TEXT;
      PRAGMA user_version = 12;
    `);
  }
  if (version < 13) {
    // v13: баланс покупателя — остаток, история движений, пополнения через платёжку; ключ повтора у заказов.
    db.exec(`
      BEGIN;
      ALTER TABLE users ADD COLUMN balance INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE IF NOT EXISTS balance_tx (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id),
        amount INTEGER NOT NULL,              -- +зачисление / −списание, ₽
        balance_after INTEGER NOT NULL,
        kind TEXT NOT NULL,                   -- topup | order | refund | admin
        ref TEXT,                             -- id пополнения (TU-…) или заказа (VG-…)
        note TEXT,                            -- причина ручного движения, видна покупателю
        admin_id INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS balance_tx_user ON balance_tx(user_id, id);
      CREATE UNIQUE INDEX IF NOT EXISTS balance_tx_once ON balance_tx(kind, ref) WHERE kind IN ('topup', 'order', 'refund');
      CREATE TABLE IF NOT EXISTS topups (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id),
        amount INTEGER NOT NULL,              -- придёт на баланс, ₽
        pay_fee INTEGER NOT NULL DEFAULT 0,   -- комиссия способа оплаты, платит покупатель
        total INTEGER NOT NULL,               -- к оплате: amount + pay_fee
        pay_method TEXT,
        status TEXT NOT NULL DEFAULT 'pending',  -- pending | paid
        payment_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        paid_at TEXT
      );
      CREATE INDEX IF NOT EXISTS topups_user ON topups(user_id, created_at);
      CREATE INDEX IF NOT EXISTS topups_status ON topups(status, updated_at);
      ALTER TABLE orders ADD COLUMN req_key TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS orders_req_key ON orders(user_id, req_key) WHERE req_key IS NOT NULL;
      PRAGMA user_version = 13;
      COMMIT;
    `);
  }
  if (version < 14) {
    // v14: устройства у сеансов, вход в админку по коду из приложения (TOTP), журнал безопасности, подтверждённая почта.
    db.exec(`
      BEGIN;
      ALTER TABLE sessions ADD COLUMN id TEXT;
      ALTER TABLE sessions ADD COLUMN created_at INTEGER;  -- мс
      ALTER TABLE sessions ADD COLUMN seen_at INTEGER;
      ALTER TABLE sessions ADD COLUMN ip TEXT;             -- IP и браузер при входе
      ALTER TABLE sessions ADD COLUMN ua TEXT;
      ALTER TABLE sessions ADD COLUMN seen_ip TEXT;        -- последний IP
      ALTER TABLE sessions ADD COLUMN via TEXT;            -- password | google | discord | steam | telegram
      ALTER TABLE sessions ADD COLUMN adm_until INTEGER;   -- права админа до (после кода из приложения)
      ALTER TABLE sessions ADD COLUMN adm_seen INTEGER;
      ALTER TABLE sessions ADD COLUMN adm_net TEXT;        -- сеть (/24, /64) и хеш браузера, где ввели код
      ALTER TABLE sessions ADD COLUMN adm_ua TEXT;
      UPDATE sessions SET id = lower(hex(randomblob(8)));
      CREATE UNIQUE INDEX IF NOT EXISTS sessions_id ON sessions(id);
      CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
      -- Админы входят заново: старые cookie без привязки к устройству больше не дают ничего.
      DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE is_admin = 1);
      ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
      -- Без пароля почта могла прийти только от Google/Discord, которые её подтвердили.
      UPDATE users SET email_verified = 1 WHERE email IS NOT NULL AND pass_hash IS NULL;
      ALTER TABLE users ADD COLUMN totp_secret TEXT;
      ALTER TABLE users ADD COLUMN totp_on_at TEXT;
      ALTER TABLE users ADD COLUMN totp_step INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN totp_backup TEXT;
      CREATE TABLE IF NOT EXISTS security_log (
        id INTEGER PRIMARY KEY,
        user_id INTEGER,
        event TEXT NOT NULL,
        ip TEXT,
        ua TEXT,
        details TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS security_log_user ON security_log(user_id, id);
      -- Ссылка на открытый счёт и когда он выставлен: повторное «Оплатить» ведёт на тот же счёт.
      ALTER TABLE orders ADD COLUMN pay_url TEXT;
      ALTER TABLE orders ADD COLUMN pay_at INTEGER;  -- мс
      -- Промокод «использован», когда заказ оплачен (раньше считался при создании заказа).
      UPDATE promos SET uses = (SELECT COUNT(*) FROM orders WHERE promo_code = promos.code AND status IN ('paid', 'processing', 'done'));
      PRAGMA user_version = 14;
      COMMIT;
    `);
  }
  if (version < 15) {
    // v15: программа «Пригласи друга» — код и пригласивший у пользователя, реферальный баланс с историей,
    // начисления по заказам друзей (сначала «в ожидании»), заявки блогеров на вывод, переходы по ссылкам.
    db.exec(`
      BEGIN;
      ALTER TABLE users ADD COLUMN ref_code TEXT;                       -- свой код приглашения (заглавные латиница и цифры)
      ALTER TABLE users ADD COLUMN ref_by INTEGER;                      -- кто пригласил (id), ставится один раз
      ALTER TABLE users ADD COLUMN ref_at TEXT;
      ALTER TABLE users ADD COLUMN ref_via TEXT;                        -- link | code; off — админ отвязал, заново не привязывается
      ALTER TABLE users ADD COLUMN ref_flag TEXT;                       -- same_browser | same_ip (при привязке), same_account (при покупке) — для проверки админом
      ALTER TABLE users ADD COLUMN ref_balance INTEGER NOT NULL DEFAULT 0;  -- доступно, ₽; в минус — только если заказ вернули после вывода
      ALTER TABLE users ADD COLUMN ref_blogger INTEGER NOT NULL DEFAULT 0;  -- блогер: может выводить деньги
      ALTER TABLE users ADD COLUMN ref_off INTEGER NOT NULL DEFAULT 0;      -- программа выключена для этого пользователя
      ALTER TABLE users ADD COLUMN ref_pct REAL;                        -- свой процент пригласившему (NULL — общий)
      ALTER TABLE users ADD COLUMN ref_disc_pct REAL;                   -- своя скидка для приглашённых (NULL — общая)
      ALTER TABLE users ADD COLUMN ref_disc_max INTEGER;
      CREATE UNIQUE INDEX IF NOT EXISTS users_ref_code ON users(ref_code) WHERE ref_code IS NOT NULL;
      CREATE INDEX IF NOT EXISTS users_ref_by ON users(ref_by) WHERE ref_by IS NOT NULL;
      ALTER TABLE orders ADD COLUMN ref_user INTEGER;                   -- кому начислить процент (пригласивший на момент заказа)
      ALTER TABLE orders ADD COLUMN ref_disc INTEGER NOT NULL DEFAULT 0;    -- разовая скидка друга, ₽
      CREATE INDEX IF NOT EXISTS orders_ref_user ON orders(ref_user) WHERE ref_user IS NOT NULL;
      CREATE TABLE IF NOT EXISTS ref_rewards (
        order_id TEXT PRIMARY KEY REFERENCES orders(id),
        referrer_id INTEGER NOT NULL REFERENCES users(id),
        friend_id INTEGER NOT NULL REFERENCES users(id),
        base INTEGER NOT NULL,                -- сумма заказа без комиссии платёжной системы, ₽
        pct REAL NOT NULL,
        amount INTEGER NOT NULL,              -- начисление, ₽
        state TEXT NOT NULL,                  -- hold (ждёт) | available (зачислено) | reversed (заказ вернули) | skipped (не начисляется)
        gen INTEGER NOT NULL DEFAULT 1,       -- номер начисления: заказ вернули, а потом снова выполнили
        note TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        available_at TEXT NOT NULL,
        released_at TEXT,
        reversed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS ref_rewards_referrer ON ref_rewards(referrer_id, created_at);
      CREATE INDEX IF NOT EXISTS ref_rewards_state ON ref_rewards(state, available_at);
      CREATE TABLE IF NOT EXISTS ref_tx (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id),
        amount INTEGER NOT NULL,              -- +зачисление / −списание, ₽
        balance_after INTEGER NOT NULL,
        kind TEXT NOT NULL,                   -- reward | reversal | transfer | withdraw | withdraw_back | admin
        ref TEXT,                             -- заказ:номер начисления, заявка на вывод RW-…, ключ перевода
        note TEXT,
        admin_id INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS ref_tx_user ON ref_tx(user_id, id);
      CREATE UNIQUE INDEX IF NOT EXISTS ref_tx_once ON ref_tx(kind, ref) WHERE ref IS NOT NULL;
      CREATE TABLE IF NOT EXISTS ref_withdrawals (
        id TEXT PRIMARY KEY,                  -- RW-…
        user_id INTEGER NOT NULL REFERENCES users(id),
        amount INTEGER NOT NULL,
        method TEXT NOT NULL,
        details TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',  -- pending | processing (админ взял в работу) | paid | rejected | canceled
        note TEXT,                            -- комментарий админа: номер перевода или причина отказа
        taken_at TEXT,
        taken_by TEXT,
        req_key TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        decided_at TEXT,
        decided_by TEXT
      );
      CREATE INDEX IF NOT EXISTS ref_withdrawals_status ON ref_withdrawals(status, created_at);
      CREATE INDEX IF NOT EXISTS ref_withdrawals_user ON ref_withdrawals(user_id, created_at);
      CREATE UNIQUE INDEX IF NOT EXISTS ref_withdrawals_one_open ON ref_withdrawals(user_id) WHERE status IN ('pending', 'processing');
      CREATE UNIQUE INDEX IF NOT EXISTS ref_withdrawals_req ON ref_withdrawals(user_id, req_key) WHERE req_key IS NOT NULL;
      CREATE TABLE IF NOT EXISTS ref_clicks (
        user_id INTEGER NOT NULL,
        day TEXT NOT NULL,
        n INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, day)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS balance_tx_referral ON balance_tx(kind, ref) WHERE kind = 'referral';
      CREATE TABLE IF NOT EXISTS user_seen (  -- браузеры (cookie vg_dev) и IP, с которых заходил пользователь: заметить приглашение самого себя
        user_id INTEGER NOT NULL,
        kind TEXT NOT NULL,                   -- dev | ip
        val TEXT NOT NULL,
        at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, kind, val)
      ) WITHOUT ROWID;
      INSERT OR IGNORE INTO user_seen (user_id, kind, val) SELECT user_id, 'ip', ip FROM sessions WHERE ip IS NOT NULL AND ip <> '';
      INSERT OR IGNORE INTO user_seen (user_id, kind, val) SELECT user_id, 'ip', seen_ip FROM sessions WHERE seen_ip IS NOT NULL AND seen_ip <> '';
      PRAGMA user_version = 15;
      COMMIT;
    `);
  }
  if (version < 16) {
    // v16: второй поставщик (FoxReload). У товара — у кого покупать (pick: NULL — у кого дешевле); у заказа — себестоимость
    // закупки в рублях (доллары — по курсу на момент закупки) и валюта, в которой платили поставщику.
    db.exec(`
      BEGIN;
      ALTER TABLE supplier_auto ADD COLUMN pick TEXT;
      ALTER TABLE orders ADD COLUMN sup_cost_rub REAL;
      ALTER TABLE orders ADD COLUMN sup_cur TEXT;
      UPDATE orders SET sup_cur = 'usd' WHERE sup_cost_usd IS NOT NULL;
      PRAGMA user_version = 16;
      COMMIT;
    `);
  }
  if (version < 17) {
    // v17: активация на нашем сайте (ByPrice). Купленный код покупатель не видит — он лежит здесь, а не в orders.code.
    // ref — session_id (Roblox) или номер заявки (Fortnite), token — order_token заявки Fortnite; info — шаг входа (JSON).
    db.exec(`
      BEGIN;
      CREATE TABLE IF NOT EXISTS activations (
        order_id TEXT PRIMARY KEY REFERENCES orders(id),
        kind TEXT NOT NULL,
        code TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'wait',
        ref TEXT,
        token TEXT,
        info TEXT,
        tries INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        done_at TEXT
      );
      CREATE INDEX IF NOT EXISTS activations_state ON activations(state);
      PRAGMA user_version = 17;
      COMMIT;
    `);
  }
  if (version < 18) {
    // v18: «Требует внимания» — открытые проблемы с наличием, ценами, балансами поставщиков. Решилась — строка удаляется.
    // lot — «игра|товар|регион» (у проблем поставщика целиком — NULL); since — с какого времени; seen_at — когда проверка
    // видела её последний раз; muted_until — админ скрыл её из списка до этого времени (на сайте это ничего не меняет).
    db.exec(`
      BEGIN;
      CREATE TABLE IF NOT EXISTS health_issues (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        sev TEXT NOT NULL,
        lot TEXT,
        supplier TEXT,
        info TEXT,
        since TEXT NOT NULL DEFAULT (datetime('now')),
        seen_at TEXT NOT NULL DEFAULT (datetime('now')),
        muted_until TEXT
      );
      CREATE INDEX IF NOT EXISTS health_issues_kind ON health_issues(kind);
      PRAGMA user_version = 18;
      COMMIT;
    `);
  }
  if (version < 19) {
    // v19: Яндекс Метрика. orders.src и users.src — откуда пришёл покупатель (JSON из cookie vg_src: utm-метки, yclid, сайт,
    // страница входа), orders.ym_uid — его номер посетителя в Метрике (ClientID). metrika_conv — оплаты для Метрики
    // (офлайн-конверсии): строка — одна цель одного заказа; key — 'pay|<заказ>' или 'first|<пользователь>' (первая покупка —
    // одна на человека). status: pending → sending → sent; error — Метрика отказала; unknown — ответа не было, могла принять
    // (повторно не шлём); expired — не успели за 10 дней. upload_status / linked — связала ли Метрика оплату с визитом.
    db.exec(`
      BEGIN;
      ALTER TABLE orders ADD COLUMN src TEXT;
      ALTER TABLE orders ADD COLUMN ym_uid TEXT;
      ALTER TABLE users ADD COLUMN src TEXT;
      CREATE TABLE IF NOT EXISTS metrika_conv (
        key TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        goal TEXT NOT NULL,
        client_id TEXT,
        yclid TEXT,
        price INTEGER NOT NULL,
        conv_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        upload_id TEXT,
        upload_status TEXT,
        linked INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        sent_at TEXT,
        checked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS metrika_conv_status ON metrika_conv(status);
      CREATE INDEX IF NOT EXISTS metrika_conv_upload ON metrika_conv(upload_id);
      PRAGMA user_version = 19;
      COMMIT;
    `);
  }
  if (version < 20) {
    // v20: анонимные отзывы. anonymous = 1 — на сайте вместо имени и фото автора «Анонимный покупатель».
    const cols = new Set(db.prepare('PRAGMA table_info(reviews)').all().map(c => c.name));
    db.exec(`
      BEGIN;
      ${cols.has('anonymous') ? '' : 'ALTER TABLE reviews ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 0;'}
      PRAGMA user_version = 20;
      COMMIT;
    `);
  }
}

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
