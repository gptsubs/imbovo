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
// Права админа действуют 12 часов после ввода кода (без действий в админке — 2 часа) и только в той сети и том браузере,
// где код ввели. Украденная cookie админа с другого компьютера даёт максимум обычный вход покупателя.
const ADM_TTL = 12 * 3600e3, ADM_IDLE = 2 * 3600e3;
// Подключить приложение-аутентификатор можно только в свежем сеансе (вход не раньше часа назад) — с той же сети и браузера.
const FRESH_MS = 3600e3;

function createSession(req, res, userId, via) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, id, created_at, seen_at, ip, ua, via) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(sha(token), userId, now + SESSION_DAYS * 864e5, crypto.randomBytes(8).toString('hex'), now, now, clientIp(req), uaOf(req), via || null);
  setCookie(res, SID, token, SESSION_DAYS * 86400);
  if (SID !== 'sid' && parseCookies(req).sid) setCookie(res, 'sid', '', 0);
  const u = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(userId);
  secLog(userId, u?.is_admin ? 'admin.login' : 'login', req, via);
}
function currentUser(req, res) {
  const c = parseCookies(req);
  const token = c[SID] || c.sid;
  if (!token) return null;
  const now = Date.now();
  const s = db.prepare(`SELECT s.token_hash, s.id sess_id, s.expires_at, s.created_at s_created, s.seen_at s_seen, s.ip s_ip, s.ua s_ua,
      s.adm_until, s.adm_seen, s.adm_net, s.adm_ua,
      u.id, u.email, u.name, u.is_admin, u.is_banned, u.avatar, u.balance
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), now);
  if (!s || s.is_banned) return null;
  // Старая cookie «sid» (до __Host-) — переносим под новое имя.
  if (res && SID !== 'sid' && !c[SID]) {
    setCookie(res, SID, token, Math.max(60, Math.floor((s.expires_at - now) / 1000)));
    setCookie(res, 'sid', '', 0);
  }
  const ip = clientIp(req), ua = uaOf(req);
  const adm = !!s.is_admin && s.adm_until > now && now - (s.adm_seen || 0) < ADM_IDLE
    && s.adm_net === netOf(ip) && s.adm_ua === sha(ua);
  // Отметки «был в сети» — не чаще раза в минуту, чтобы не писать в базу на каждый запрос.
  if (!(now - (s.s_seen || 0) < 60e3) || (adm && !(now - s.adm_seen < 60e3))) {
    db.prepare('UPDATE sessions SET seen_at = ?, seen_ip = ?, adm_seen = CASE WHEN ? THEN ? ELSE adm_seen END WHERE token_hash = ?')
      .run(now, ip, adm ? 1 : 0, now, s.token_hash);
    db.prepare(`UPDATE users SET last_seen_at = datetime('now') WHERE id = ?`).run(s.id);
  }
  // Служебные данные сеанса — неперечисляемое свойство: в ответы API (JSON) не попадает.
  return Object.defineProperty(publicUser(s), 'sess', {
    value: { hash: s.token_hash, id: s.sess_id, createdAt: s.s_created || 0, loginIp: s.s_ip, loginUa: s.s_ua, ip, ua, adm },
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
const isFresh = user => Date.now() - (user.sess.createdAt || 0) < FRESH_MS
  && netOf(user.sess.loginIp || '') === netOf(user.sess.ip) && user.sess.loginUa === user.sess.ua;
function elevate(user, req) {
  const now = Date.now();
  db.prepare('UPDATE sessions SET adm_until = ?, adm_seen = ?, adm_net = ?, adm_ua = ? WHERE token_hash = ?')
    .run(now + ADM_TTL, now, netOf(clientIp(req)), sha(uaOf(req)), user.sess.hash);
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
  const ovRows = db.prepare('SELECT * FROM catalog_overrides').all();
  const ovMap = new Map(ovRows.map(r => [r.game_id, r]));
  const pc = pricingCtx();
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
      if (base.custom.regions) g.custom.regions = steamRegions(base.custom.regions);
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
      // Название и описание товара — свои из админки или из каталога ('' в админке — без описания).
      const desc = po.desc !== undefined ? po.desc : bp.desc || '';
      const texts = { title: po.title || bp.title, ...(desc ? { desc } : {}) };
      pkgs.push(includeHidden ? { ...bp, ...texts, baseTitle: bp.title, basePrice: bp.price, price, hidden: pHidden, autoPrice: auto, pinned: manual != null } : { ...bp, ...texts, price });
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

function evaluatePromo(rawCode, baseAmount) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return null;
  const p = db.prepare('SELECT * FROM promos WHERE code = ?').get(code);
  if (!p || !p.active) throw httpError(400, 'Промокод не найден или неактивен.');
  // Использованием считается оплаченный заказ и неоплаченный не старше 30 минут (пока жив счёт):
  // брошенные заказы не съедают лимит, а одновременные оплаты не выходят за него.
  if (p.max_uses != null) {
    const taken = db.prepare(`SELECT COUNT(*) n FROM orders WHERE promo_code = ? AND (status IN ('paid', 'processing', 'done') OR (status = 'pending' AND created_at > datetime('now', '-30 minutes')))`).get(p.code).n;
    if (taken >= p.max_uses) throw httpError(400, 'Лимит использований промокода исчерпан.');
  }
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
const ORDER_STATUS_RU = { pending: 'Ждёт оплаты', paid: 'Оплачен', processing: 'Выдаётся', done: 'Выполнен', canceled: 'Отменён', refunded: 'Возврат' };
const publicOrder = o => o && ({
  id: o.id, gameId: o.game_id, title: o.title, account: o.account, amount: o.amount,
  fee: o.pay_fee || 0, payMethod: o.pay_method || null,
  status: o.status, createdAt: o.created_at, statusAt: o.updated_at || o.created_at,
  // Код отдаётся клиенту только после того, как он сам его открыл (POST /api/orders/:id/reveal).
  hasCode: !!o.code, codeRevealedAt: o.code_revealed_at || null,
  ...(o.code && o.code_revealed_at ? { code: o.code } : {}),
});
const adminOrderCode = o => ({ code: o.code || null, codeSetAt: o.code_set_at || null, codeRevealedAt: o.code_revealed_at || null, codeRevealIp: o.code_reveal_ip || null, codeRevealUa: o.code_reveal_ua || null });
const recordWarningFor = gameId => {
  const base = getBaseGame(gameId);
  const ov = db.prepare('SELECT record_warning FROM catalog_overrides WHERE game_id = ?').get(gameId);
  return ov && ov.record_warning != null ? !!ov.record_warning : !!base?.recordWarning;
};
const setStatus = (id, status, paymentId) => db.prepare(
  `UPDATE orders SET status = ?, payment_id = COALESCE(?, payment_id), updated_at = datetime('now') WHERE id = ?`
).run(status, paymentId ?? null, id);
// Сменить статус, только если заказ всё ещё в одном из ожидаемых: отмена админом не перезапишется выдачей.
const moveStatus = (id, from, to) => db.prepare(
  `UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`
).run(to, id, ...from).changes > 0;

// После оплаты: в тестовом режиме имитируем выдачу; в боевом (manual) — оставляем на ручную выдачу и шлём алерт админу в ТГ.
function onOrderPaid(orderId, paymentId) {
  // Атомарно и один раз: вебхук и фоновая сверка могут прийти одновременно.
  const r = db.prepare(`UPDATE orders SET status = 'paid', payment_id = COALESCE(?, payment_id), updated_at = datetime('now') WHERE id = ? AND status = 'pending'`)
    .run(paymentId ?? null, orderId);
  if (!r.changes) return;
  const o = db.prepare('SELECT o.*, u.name user_name, u.email user_email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?').get(orderId);
  if (o?.promo_code) db.prepare('UPDATE promos SET uses = uses + 1 WHERE code = ?').run(o.promo_code); // в админке — число оплат
  if (o) {
    notifyAdminOrder(o).catch(e => console.error('tg admin notify:', e.message));
    notifyCustomerOrderStatus(o, 'paid').catch(e => console.error('tg customer notify:', e.message));
  }
  if (FULFILLMENT_MODE === 'auto_demo') {
    moveStatus(orderId, ['paid'], 'processing');
    setTimeout(() => moveStatus(orderId, ['processing'], 'done'), 4000);
  } else {
    // Боевой режим: если товар привязан к поставщику и автозакуп включён — закупаем сразу.
    supplierFulfill(orderId).catch(e => console.error('supplier fulfill:', orderId, e.message));
  }
}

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
    LEFT JOIN orders o ON o.id = t.ref AND t.kind IN ('order', 'refund') WHERE t.user_id = ? ORDER BY t.id DESC LIMIT ?`).all(userId, limit)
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
function changeOrderStatus(o, next) {
  const back = o.pay_method === 'BALANCE' && balanceRefunded(o.id);
  if (back && next !== o.status && !['canceled', 'refunded'].includes(next)) {
    throw httpError(400, `Деньги за заказ ${o.id} уже вернулись на баланс покупателя — вернуть заказ в работу нельзя. Оформите новый.`);
  }
  return inTx(() => {
    setStatus(o.id, next);
    const charged = o.pay_method === 'BALANCE' && !back && ['canceled', 'refunded'].includes(next)
      && db.prepare(`SELECT amount FROM balance_tx WHERE kind = 'order' AND ref = ?`).get(o.id);
    if (!charged) return 0;
    balanceMove(o.user_id, -charged.amount, 'refund', o.id);
    return -charged.amount;
  });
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

async function syncOrderWithGateway(o) {
  if (!o || o.status !== 'pending' || !o.payment_id) return o;
  let gw = null; // что сейчас со счётом у платёжки: PENDING, IN_PROGRESS (карта уже в обработке), PAID, EXPIRED…
  if (PAYMENT_MODE === 'cispay') {
    const p = await cispay('GET', `/payments/status?id=${encodeURIComponent(o.payment_id)}`);
    gw = p.payment_in_progress ? 'IN_PROGRESS' : p.status;
    if (p.status === 'PAID' && Number(p.amount) === Math.round(o.amount * 100) && (CISPAY_ALLOW_SANDBOX || !p.is_sandbox)) {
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
  if (row) Object.defineProperty(row, 'gw', { value: gw });
  return row;
}

async function syncTopupWithGateway(t) {
  if (!t || t.status !== 'pending' || !t.payment_id || PAYMENT_MODE !== 'cispay') return t;
  const p = await cispay('GET', `/payments/status?id=${encodeURIComponent(t.payment_id)}`);
  if (p.status === 'PAID' && Number(p.amount) === Math.round(t.total * 100) && (CISPAY_ALLOW_SANDBOX || !p.is_sandbox)) onTopupPaid(t.id, p.id);
  return db.prepare('SELECT * FROM topups WHERE id = ?').get(t.id);
}

// ───────── Поставщики: автозакуп ─────────
// Что у кого закупать, лежит в suppliers.json (только сервер, не в public/ — поставщиков не светим).
// Поток: оплата → POST /quote (цена сейчас, проверка на убыток и баланс) → POST /orders с ключом идемпотентности →
// опрос GET /orders/{id} раз в 10 с → completed: коды в заказ и «Выполнен»; failed: заказ остаётся «Оплачен», тревога админу.
const SUPPLIERS = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'suppliers.json'), 'utf8')); } catch { return {}; }
})();
const BULKEPIN_KEY = process.env.BULKEPIN_API_KEY || '';
const BULKEPIN_URL = (process.env.BULKEPIN_API_URL || 'https://bulkepin.com/api/public/v1').replace(/\/$/, '');
const PAY_FEE_PCT = Number(process.env.PAY_FEE_PCT ?? 4); // комиссия платёжки, для расчёта маржи
const SUP_ACTIVE = ['creating', 'pending', 'processing'];

const getSetting = (k, def = null) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? def;
const setSetting = (k, v) => db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(k, v == null ? null : String(v));

class SupplierError extends Error {
  constructor(msg, { status = 0, code = '', transient = false } = {}) { super(msg); Object.assign(this, { status, code, transient }); }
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
    const msg = ({ 402: 'не хватает денег на балансе поставщика', 403: 'кошелёк у поставщика заблокирован', 401: 'неверный API-ключ поставщика' })[r.status]
      || data.error || data.message || `ошибка ${r.status}`;
    throw new SupplierError(msg, { status: r.status, code: data.code || '', transient: r.status === 429 || r.status >= 500 });
  }
  return data;
}

const supplierName = id => SUPPLIERS[id]?.name || id;
const supplierReady = id => id === 'bulkepin' && !!BULKEPIN_KEY;

// У кого и что закупать для товара. null — товар выдаётся вручную.
function supplierSpec(gameId, packageId) {
  for (const [sid, s] of Object.entries(SUPPLIERS)) {
    if (sid.startsWith('_') || !s.games?.[gameId]) continue;
    const { packages, ...base } = s.games[gameId];
    if (!packages) return { supplier: sid, ...base }; // произвольная сумма (Steam)
    if (packages[packageId]) return { supplier: sid, ...base, ...packages[packageId] };
  }
  return null;
}

// Автозакуп включён глобально и для конкретного товара (по умолчанию — да).
function supplierAutoOn(gameId, packageId) {
  if (getSetting('sup_auto', '1') !== '1') return false;
  const r = db.prepare('SELECT auto FROM supplier_auto WHERE game_id = ? AND package_id = ?').get(gameId, packageId || '');
  return r ? !!r.auto : true;
}

// Курс для себестоимости: заданный в админке, иначе курс поставщика (₽ за $1), иначе запасной.
let supplierRates = null; // { RUB: 83.09, KZT: 458.5, UAH: 45.2, USD: 1 } — сколько единиц валюты за $1
try { supplierRates = JSON.parse(getSetting('sup_rates') || 'null'); } catch {}
let supplierRubRate = Number(supplierRates?.RUB) || null;
function setSupplierRates(r) {
  if (!r || !(Number(r.RUB) > 0)) return;
  supplierRates = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)]).filter(([, v]) => v > 0));
  supplierRubRate = supplierRates.RUB;
  if (getSetting('sup_rates') !== JSON.stringify(supplierRates)) setSetting('sup_rates', JSON.stringify(supplierRates));
}
const usdRate = () => Number(getSetting('usd_rate')) > 0 ? Number(getSetting('usd_rate')) : (supplierRubRate || 85);
const supMaxLossPct = () => Number(getSetting('sup_max_loss', '5'));

const supLastTry = new Map(); // id заказа → время последней попытки создать его у поставщика
const tgUsername = s => String(s || '').trim().replace(/^https?:\/\/(www\.)?(t|telegram)\.me\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0];

function orderData(o) {
  let d = null;
  try { d = JSON.parse(o.account_data || 'null'); } catch {}
  return { account: o.account, ...(d || {}) };
}

// Тело заказа у поставщика по нашему заказу.
function supplierRequest(spec, o) {
  const data = orderData(o);
  const title = String(o.title).slice(0, 300);
  const fields = {};
  for (const [key, src] of Object.entries(spec.fields || {})) {
    const v = String(data[src] ?? '').trim();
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
      const sum = Number(data.sum) || Number(String(o.title).match(/на ([\d\s ]+) ₽/)?.[1]?.replace(/\D/g, ''));
      if (!(sum > 0)) throw new SupplierError('не удалось определить сумму пополнения');
      return { ...base, product_key: 'steam-topup', params: { steamLogin: fields.steamLogin, currency: data.currency || spec.currency || 'RUB', amount: sum } };
    }
  }
  throw new SupplierError(`неизвестный тип товара у поставщика: ${spec.kind}`);
}

function supplierFail(o, msg, { alert = true } = {}) {
  db.prepare(`UPDATE orders SET sup_status = 'error', sup_error = ?, sup_updated_at = datetime('now') WHERE id = ?`).run(String(msg).slice(0, 500), o.id);
  supLastTry.delete(o.id);
  if (alert) alertAdmin(`Автозакуп ${o.id} (${o.title}): ${msg}. Выдайте вручную или повторите закупку в админке.`);
  return { error: msg };
}

// Закупить товар у поставщика по оплаченному заказу. force — ручной запуск из админки (без проверки «автозакуп выкл.» и убытка).
async function supplierFulfill(orderId, { force = false } = {}) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o) return { error: 'заказ не найден' };
  if (!['paid', 'processing'].includes(o.status)) return { skipped: 'Заказ не в статусе «Оплачен»/«В работе».' };
  if (o.sup_order_id && o.sup_status !== 'failed' && o.sup_status !== 'cancelled' && o.sup_status !== 'refunded') return { skipped: 'Заказ уже закуплен у поставщика.' };
  if (SUP_ACTIVE.includes(o.sup_status)) return { skipped: 'Закупка уже идёт.' };
  const spec = supplierSpec(o.game_id, o.package_id);
  if (!spec) return { skipped: 'Этот товар не привязан к поставщику — выдаётся вручную.' };
  if (!supplierReady(spec.supplier)) return { skipped: `Не задан API-ключ поставщика ${supplierName(spec.supplier)}.` };
  if (!force && !supplierAutoOn(o.game_id, o.package_id)) return { skipped: 'Автозакуп для товара выключен.' };

  let body;
  try { body = supplierRequest(spec, o); } catch (e) { return supplierFail(o, e.message); }
  let quote;
  for (let i = 0; !quote; i++) {
    try { quote = (await bulkepin('POST', '/quote', body)).quote; }
    catch (e) {
      // Поставщик временно недоступен — автозакуп пробует ещё дважды, ручной запуск сразу показывает ошибку.
      if (e.transient && !force && i < 2) { await new Promise(r => setTimeout(r, 5000 * (i + 1))); continue; }
      return supplierFail(o, `не удалось узнать цену у поставщика: ${e.message}`);
    }
  }
  const costRub = quote.total_usd * usdRate();
  const profit = o.amount * (1 - shopFeeFor(o.pay_method) / 100) - costRub;
  if (!force && profit < -o.amount * supMaxLossPct() / 100) {
    return supplierFail(o, `закупка в убыток: у поставщика $${quote.total_usd.toFixed(2)} ≈ ${Math.round(costRub)} ₽, а покупатель заплатил ${o.amount} ₽`);
  }
  if (quote.can_pay === false) return supplierFail(o, `не хватает денег на балансе ${supplierName(spec.supplier)}: нужно $${quote.total_usd.toFixed(2)}, есть $${Number(quote.balance).toFixed(2)}`);

  const attempt = (o.sup_attempts || 0) + 1;
  const key = `vaigame-${o.id}-${attempt}`;
  const claimed = db.prepare(`UPDATE orders SET sup_supplier = ?, sup_status = 'creating', sup_key = ?, sup_request = ?, sup_attempts = ?, sup_order_id = NULL,
      sup_error = NULL, sup_cost_usd = ?, sup_started_at = datetime('now'), sup_updated_at = datetime('now')
    WHERE id = ? AND (sup_status IS NULL OR sup_status NOT IN ('creating', 'pending', 'processing'))`)
    .run(spec.supplier, key, JSON.stringify({ ...body, idempotency_key: key }), attempt, quote.total_usd, o.id);
  if (!claimed.changes) return { skipped: 'Закупка уже идёт.' };
  return supplierCreate(o.id);
}

// Создать заказ у поставщика. При обрыве (таймаут, 429, 5xx) повторяем с тем же ключом и телом — поставщик вернёт тот же заказ.
async function supplierCreate(orderId) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o || o.sup_status !== 'creating') return { skipped: 'state' };
  if (!['paid', 'processing'].includes(o.status)) {
    alertAdmin(`Заказ ${o.id} (${o.title}) перевели в «${ORDER_STATUS_RU[o.status] || o.status}», пока шла закупка у поставщика — закупку остановили. Связь с поставщиком обрывалась: проверьте в его кабинете, не создан ли заказ с ключом ${o.sup_key}.`);
    return supplierFail(o, `заказ в статусе «${ORDER_STATUS_RU[o.status] || o.status}» — закупку остановили. Проверьте в кабинете поставщика заказ с ключом ${o.sup_key}`, { alert: false });
  }
  supLastTry.set(o.id, Date.now());
  try {
    const r = await bulkepin('POST', '/orders', JSON.parse(o.sup_request));
    // Статус не пишем здесь — переход из 'creating' целиком обрабатывает applySupplierOrder (в т.ч. сразу «completed»).
    db.prepare(`UPDATE orders SET sup_order_id = ?, sup_cost_usd = COALESCE(?, sup_cost_usd), sup_error = NULL, sup_updated_at = datetime('now') WHERE id = ?`)
      .run(r.order.id, r.order.total_usd ?? null, o.id);
    // Пока ждали поставщика, админ мог отменить заказ: статус меняем, только если он всё ещё «Оплачен».
    if (moveStatus(o.id, ['paid'], 'processing')) notifyCustomerOrderStatus(o, 'processing').catch(() => {});
    const now = db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id)?.status;
    if (!['paid', 'processing'].includes(now)) {
      alertAdmin(`Заказ ${o.id} (${o.title}) перевели в «${ORDER_STATUS_RU[now] || now}», пока поставщик создавал закупку ${r.order.id}. Если товар придёт, он останется у заказа для вас — покупателю код не откроется. При необходимости отмените закупку в кабинете поставщика.`);
    }
    await applySupplierOrder(o.id, r.order);
    return { ok: true, supplierOrderId: r.order.id };
  } catch (e) {
    if (e.transient) {
      db.prepare('UPDATE orders SET sup_error = ? WHERE id = ?').run(`повторим: ${e.message}`.slice(0, 500), o.id);
      return { retry: e.message };
    }
    return supplierFail(o, `поставщик отклонил заказ: ${e.message}`);
  }
}

// Применить состояние заказа поставщика к нашему заказу.
async function applySupplierOrder(orderId, so) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o || !so) return;
  if (o.sup_status === so.status) { // ничего не поменялось — только отметка времени опроса
    db.prepare(`UPDATE orders SET sup_updated_at = datetime('now') WHERE id = ?`).run(o.id);
    return;
  }
  db.prepare(`UPDATE orders SET sup_status = ?, sup_cost_usd = COALESCE(?, sup_cost_usd), sup_updated_at = datetime('now') WHERE id = ?`)
    .run(so.status, so.total_usd ?? null, o.id);
  if (!SUP_ACTIVE.includes(so.status)) { supLastTry.delete(o.id); supLastTry.delete('slow:' + o.id); }
  if (so.status === 'completed') {
    const codes = (Array.isArray(so.codes) ? so.codes : [])
      .map(c => typeof c === 'string' ? c : c && (c.code || c.pin || c.key || c.value || c.link) || '')
      .map(c => String(c).trim()).filter(Boolean);
    const spec = supplierSpec(o.game_id, o.package_id);
    if (codes.length && !o.code) {
      db.prepare(`UPDATE orders SET code = ?, code_set_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`).run(codes.join('\n').slice(0, 2000), o.id);
    }
    if (!['paid', 'processing'].includes(o.status)) {
      alertAdmin(`Поставщик выдал товар по заказу ${o.id}, но он уже в статусе «${o.status}». Проверьте вручную.`);
      return;
    }
    if (spec?.kind === 'giftcards' && !codes.length && !o.code) {
      alertAdmin(`Поставщик завершил заказ ${o.id} (${o.title}), но не прислал код. Посмотрите заказ ${so.id} в кабинете поставщика и выдайте код вручную.`);
      return;
    }
    if (moveStatus(o.id, ['paid', 'processing'], 'done')) notifyCustomerOrderStatus(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id), 'done').catch(() => {});
  } else if (['failed', 'cancelled', 'refunded'].includes(so.status)) {
    db.prepare('UPDATE orders SET sup_error = ? WHERE id = ?').run(String(so.error || `статус у поставщика: ${so.status}`).slice(0, 500), o.id);
    moveStatus(o.id, ['processing'], 'paid');
    alertAdmin(`Автозакуп ${o.id} (${o.title}) не прошёл у поставщика: ${so.error || so.status}. Деньги поставщик вернёт на баланс. Выдайте вручную, повторите закупку или верните деньги покупателю.`);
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
const shopFeeFor = method => method === 'BALANCE' ? 0 : method ? shopFeePct(method) : payOptions()[0] ? shopFeePct(payOptions()[0].method) : PAY_FEE_PCT;
const payFeeRub = (amount, pct) => pct > 0 ? Math.ceil(amount * pct / 100) : 0;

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
        const spec = supplierSpec(g.id, p.id);
        if (!spec) continue;
        const c = supplierOfferInfo(spec, p).costUsd;
        if (c > 0) { up.run(g.id, p.id, c); supCosts.set(`${g.id}/${p.id}`, c); }
      }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); console.error('supplier costs:', e.message); }
}

// Steam: регионы аккаунта и курс к рублю (по курсу поставщика). Без курса доступна только Россия.
const STEAM_SAMPLE = { RUB: 1000, KZT: 5000, UAH: 500, USD: 10 };
function steamRegions(regions) {
  return regions.map(r => r.cur === 'RUB' ? { ...r, rate: 1 }
    : supplierRates?.[r.cur] && supplierRates.RUB ? { ...r, rate: +(supplierRates.RUB / supplierRates[r.cur]).toFixed(6) } : null).filter(Boolean);
}
// Цена пополнения в рублях: сумма в валюте кошелька × курс × (1 + наценка сервиса). Та же формула в app.js.
const customPrice = (sum, region, fee) => !region || region.cur === 'RUB'
  ? Math.round(sum * (1 + fee / 100))
  : Math.ceil(sum * region.rate * (1 + fee / 100));

// Курс поставщика (₽ за $1) — для оценки себестоимости при автозакупе. Обновляем раз в час.
async function refreshSupplierRate() {
  if (!BULKEPIN_KEY) return;
  try {
    const r = await bulkepin('GET', '/offers?kind=steam-topup');
    setSupplierRates(r.rates);
  } catch (e) { console.error('bulkepin rate:', e.message); }
}

// Кэш цен и остатков поставщика для таблицы в админке (поставщик ограничивает частоту запросов).
const supCache = { at: 0, balance: null, error: null, offers: new Map(), starUsd: null, premium: new Map(), steamSample: 1000, steamUsd: null, steamRatio: null };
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
      for (const s of Object.values(SUPPLIERS)) {
        for (const g of Object.values(s?.games || {})) {
          if (!['topups', 'giftcards'].includes(g.kind)) continue;
          cats.add(`${g.kind}:${g.category_id}`);
          for (const p of Object.values(g.packages || {})) if (p.category_id) cats.add(`${g.kind}:${p.category_id}`);
        }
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
    } catch (e) {
      supCache.error = e.message;
    } finally {
      supCache.at = Date.now() - (supCache.error ? 9 * 60_000 : 0); // после ошибки пробуем снова через минуту
      supCacheBusy = null;
    }
  })();
  return supCacheBusy;
}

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

// Что показать в админке по закупке заказа у поставщика.
function adminOrderSup(o) {
  const spec = supplierSpec(o.game_id, o.package_id || '');
  if (!spec && !o.sup_status) return { sup: null };
  const sid = o.sup_supplier || spec?.supplier;
  return { sup: {
    supplier: sid, supplierName: supplierName(sid), mapped: !!spec, ready: supplierReady(sid),
    status: o.sup_status || null, orderId: o.sup_order_id || null, error: o.sup_error || null,
    costUsd: o.sup_cost_usd ?? null, attempts: o.sup_attempts || 0, startedAt: o.sup_started_at || null, updatedAt: o.sup_updated_at || null,
  } };
}

function supplierAutoRow(gameId, packageId) {
  const r = db.prepare('SELECT auto FROM supplier_auto WHERE game_id = ? AND package_id = ?').get(gameId, packageId || '');
  return r ? !!r.auto : true;
}

// Фоновая проверка: обрывы создания и статусы заказов у поставщика.
let supTickBusy = false;
const ageSec = s => s ? (Date.now() - Date.parse(s.replace(' ', 'T') + 'Z')) / 1000 : Infinity;
async function supplierTick() {
  if (supTickBusy || !BULKEPIN_KEY) return;
  supTickBusy = true;
  try {
    const rows = db.prepare(`SELECT * FROM orders WHERE sup_status IN ('creating', 'pending', 'processing') ORDER BY sup_updated_at LIMIT 200`).all();
    let calls = 0; // не больше 10 запросов к поставщику за проход (у него лимит 120 в минуту)
    for (const o of rows) {
      if (calls >= 10) break;
      try {
        if (o.sup_status === 'creating') {
          if (ageSec(o.sup_started_at) > 30 * 60) {
            supplierFail(o, `поставщик не отвечал 30 минут. Перед повтором проверьте в кабинете поставщика, нет ли заказа с ключом ${o.sup_key}`);
            continue;
          }
          if (Date.now() - (supLastTry.get(o.id) || 0) >= 60_000) { calls++; await supplierCreate(o.id); }
          continue;
        }
        // Долгие заказы опрашиваем реже: после 10 минут — раз в минуту, после 2 часов — раз в 5 минут.
        const age = ageSec(o.sup_started_at), every = age > 7200 ? 300 : age > 600 ? 60 : 0;
        if (every && ageSec(o.sup_updated_at) < every) continue;
        calls++;
        const r = await bulkepin('GET', `/orders/${encodeURIComponent(o.sup_order_id)}`);
        await applySupplierOrder(o.id, r.order);
        if (SUP_ACTIVE.includes(r.order.status) && ageSec(o.sup_started_at) > 2 * 3600 && !supLastTry.has('slow:' + o.id)) {
          supLastTry.set('slow:' + o.id, Date.now());
          alertAdmin(`Заказ ${o.id} (${o.title}) уже 2 часа в обработке у поставщика (статус ${r.order.status}). Проверьте в кабинете поставщика.`);
        }
      } catch (e) {
        if (!e.transient) console.error('supplier tick', o.id, e.message);
      }
    }
  } finally { supTickBusy = false; }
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
  const toBalance = o.pay_method === 'BALANCE' ? `${Number(o.amount).toLocaleString('ru-RU')} ₽` : '';
  const msgs = {
    paid: `${tgEmoji('done')} <b>Оплата по заказу ${escHtml(o.id)} получена</b>\n<blockquote>${escHtml(o.title)} → <code>${escHtml(o.account)}</code>\nЗаказ передан в выдачу.</blockquote>`,
    processing: `${tgEmoji('work')} <b>Заказ ${escHtml(o.id)} взят в работу</b>\n<blockquote>${escHtml(o.title)} скоро будет зачислен на <code>${escHtml(o.account)}</code>.</blockquote>`,
    done: o.code
      ? `${tgEmoji('vaigame')} <b>Код по заказу ${escHtml(o.id)} готов!</b>\n<blockquote>${escHtml(o.title)}\nОткройте код на сайте в разделе «Мои покупки»: ${escHtml(PUBLIC_URL)}/#/account${recordWarningFor(o.game_id) ? "\n⚠️ Перед открытием кода включите запись экрана." : ""}</blockquote>`
      : `${tgEmoji('vaigame')} <b>Заказ ${escHtml(o.id)} выполнен!</b>\n<blockquote>${escHtml(o.title)} зачислен на <code>${escHtml(o.account)}</code>.\nСпасибо за покупку в Vaigame!</blockquote>`,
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
function finishProvider(req, res, provider, info) {
  const linkUser = takeLinkIntent(req, res);
  if (!linkUser) { signInWith(req, res, provider, info); return authDone(true); }
  try { linkIdentity(linkUser, provider, info); return linkDone(provider); }
  catch (e) { return linkDone(provider, e.status ? e.message : 'Не удалось привязать'); }
}

// Находит пользователя по привязанному входу; если его нет — привязывает к аккаунту с тем же
// подтверждённым email или создаёт новый. Нажимая кнопку входа, человек соглашается с офертой и политикой
// (об этом сказано прямо под кнопками), поэтому согласие фиксируется временем создания.
function signInWith(req, res, provider, { subject, email, name }) {
  subject = String(subject);
  let userId = db.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').get(provider, subject)?.user_id;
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
    }
    db.prepare('INSERT INTO identities (provider, subject, user_id) VALUES (?, ?, ?)').run(provider, subject, userId);
  }
  const existingUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (existingUser?.is_banned) throw httpError(403, `Аккаунт заблокирован${existingUser.ban_reason ? ': ' + existingUser.ban_reason : '.'}`);
  createSession(req, res, userId, provider);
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
  // Подпись Telegram действует час и только один раз: перехваченную ссылку входа нельзя повторить.
  if (!(Date.now() / 1000 - Number(data.auth_date) < 3600)) return null;
  if (tgSeen.has(data.hash)) return null;
  tgSeen.set(data.hash, Date.now() + 3600e3);
  return data;
}
const tgSeen = new Map();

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
    const ids = allBaseGames().filter(g => g.cat === cat).map(g => g.id);
    if (!ids.length) return { where: '0', args: [] };
    return { where: `r.game_id IN (${ids.map(() => '?').join(',')})`, args: ids };
  }
  return { where: '1', args: [] };
}

// ───────── API ─────────
const ORDER_STATUSES = ['pending', 'paid', 'processing', 'done', 'canceled', 'refunded'];
const routes = {
  'GET /api/health': () => ({ ok: true, paymentMode: PAYMENT_MODE }),
  'GET /api/config': () => ({ paymentMode: PAYMENT_MODE, fulfillmentMode: FULFILLMENT_MODE, supportBot: TG_TOKEN ? TG_BOT_USERNAME : null, payMethods, payFees: payOptions(),
    topup: PAYMENT_MODE === 'yookassa' ? null : { min: TOPUP_MIN, max: TOPUP_MAX } }),
  'GET /api/catalog': () => getEffectiveCatalog({ includeHidden: false }),
  'POST /api/promo/check': ({ req, body }) => {
    // Промокоды не перебрать: не больше 20 проверок в минуту с одного IP.
    if (rateLimited(req, 'promo', 20)) throw tooMany();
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
    return { enabled: !!u.totp_on_at, active: user.sess.adm, canSetup: !u.totp_on_at && isFresh(user), backupLeft: u.totp_on_at ? JSON.parse(u.totp_backup || '[]').length : 0, hours: ADM_TTL / 3600e3 };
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
  'POST /api/admin/2fa/enable': ({ req, user, body }) => {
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
    secLog(user.id, '2fa.on', req);
    return { ok: true, backupCodes: codes };
  },
  'POST /api/admin/2fa/verify': ({ req, user, body }) => {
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
    secLog(user.id, 'admin.2fa', req, via);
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
  'POST /api/admin/2fa/lock': ({ user }) => {
    requireUser(user);
    db.prepare('UPDATE sessions SET adm_until = 0 WHERE token_hash = ?').run(user.sess.hash);
    return { ok: true };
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
      // Деньги покупателей на балансах — ещё не выручка, а долг магазина перед ними.
      balances: one('SELECT COALESCE(SUM(balance),0) s FROM users').s,
      balanceUsers: one('SELECT COUNT(*) n FROM users WHERE balance > 0').n,
      topupsToday: one(`SELECT COALESCE(SUM(amount),0) s FROM topups WHERE status = 'paid' AND paid_at >= date('now')`).s,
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
      : status === 'supfail'
      ? `SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.status IN ('paid','processing') AND o.sup_status IN ('error','failed','cancelled','refunded') ORDER BY o.created_at DESC LIMIT 500`
      : `SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE (? = '' OR o.status = ?) ORDER BY o.created_at DESC LIMIT 500`;
    const rows = (status === 'queue' || status === 'supfail' ? db.prepare(sql).all() : db.prepare(sql).all(status, status))
      .filter(o => !q || [o.id, o.account, o.title, o.email || '', o.name || '', o.promo_code || ''].join(' ').toLowerCase().includes(q))
      .slice(0, 200);
    return { orders: rows.map(o => ({ ...publicOrder(o), ...adminOrderCode(o), ...adminOrderSup(o), userId: o.user_id, userName: o.name, userEmail: o.email, paymentId: o.payment_id, promoCode: o.promo_code || null, discount: o.discount || 0, updatedAt: o.updated_at })) };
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
    // В «Ждёт оплаты» заказ не возвращается: оплаченный покупатель смог бы оплатить второй раз. Нужен новый — пусть оформит заново.
    if (body.status === 'pending' && o.status !== 'pending') {
      throw httpError(400, 'Вернуть заказ в «Ждёт оплаты» нельзя: покупатель смог бы оплатить его ещё раз. Нужно вернуть деньги — выберите «Возврат» или «Отменён».');
    }
    if (['canceled', 'refunded'].includes(body.status) && o.status !== body.status && body.force !== true) {
      const why = SUP_ACTIVE.includes(o.sup_status) ? `Закупка у поставщика ещё идёт (${o.sup_status}): товар может прийти уже после отмены, а деньги поставщику не вернутся сами.`
        : o.code_revealed_at ? 'Покупатель уже открыл код.' : '';
      if (why) throw httpError(409, why + (o.pay_method === 'BALANCE' ? ' Деньги вернутся на баланс покупателя.' : ''), 'CONFIRM');
    }
    const refunded = changeOrderStatus(o, body.status);
    if (o.status !== body.status) {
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
  'GET /api/admin/suppliers': async ({ user, url }) => {
    requireAdmin(user);
    // Цены у поставщика собираются ~40 запросами и долго: отдаём кэш сразу, устаревший обновляем в фоне.
    const force = url.searchParams.get('refresh') === '1';
    if (force || !supCache.at) await refreshSupplierCache(force);
    else refreshSupplierCache().catch(() => {});
    const eff = getEffectiveCatalog({ includeHidden: true });
    const rate = usdRate();
    const pc = pricingCtx();
    // Прибыль: покупатель платит цену + комиссию способа оплаты по умолчанию, cisPay удерживает свою долю, минус себестоимость.
    const opt = payOptions()[0] || null;
    const cust = opt ? opt.fee : 0, shop = shopFeeFor(opt?.method);
    const net = price => (price + payFeeRub(price, cust)) * (1 - shop / 100);
    const money = (row, costUsd) => {
      if (!(costUsd > 0)) return;
      row.costUsd = costUsd;
      row.costRub = Math.round(costUsd * rate);
      row.profitRub = Math.round(net(row.price) - costUsd * rate);
      row.marginPct = Math.round(row.profitRub / row.price * 1000) / 10;
    };
    const rows = [];
    for (const g of eff.games) {
      if (g.partner) continue;
      const gRow = { gameId: g.id, gameName: g.name, icon: g.icon, iconUrl: g.iconUrl || null, cat: g.cat, gameMarkup: pc.markups.get(g.id) ?? null };
      if (g.custom) {
        // Пополнение на любую сумму: строка на каждый регион с примером суммы.
        const spec = supplierSpec(g.id, '');
        const fee = Number(g.custom.fee) || 0;
        for (const r of g.custom.regions || [{ cur: 'RUB', label: 'Россия', sign: '₽', rate: 1 }]) {
          const sample = STEAM_SAMPLE[r.cur] || 1000;
          const row = { ...gRow, packageId: '', region: r.cur, custom: true, serviceFee: fee, hidden: !!g.hidden,
            title: `${r.label}: пополнение на ${sample.toLocaleString('ru-RU')} ${r.sign}`, price: customPrice(sample, r, fee) };
          if (spec) {
            const costUsd = supCache.steamRatio != null && supplierRates?.[r.cur] ? sample / supplierRates[r.cur] * supCache.steamRatio : null;
            Object.assign(row, { supplier: spec.supplier, supplierName: supplierName(spec.supplier), kind: spec.kind, ref: `steam-topup, ${r.cur}`,
              offerName: 'Пополнение по логину', stock: null, available: costUsd != null, auto: supplierAutoRow(g.id, '') });
            money(row, costUsd);
          }
          rows.push(row);
        }
        continue;
      }
      for (const p of g.packages) {
        const spec = supplierSpec(g.id, p.id);
        const row = { ...gRow, packageId: p.id, title: p.title, price: p.price, basePrice: p.basePrice, hidden: !!(g.hidden || p.hidden), pinned: !!p.pinned, autoPrice: p.autoPrice ?? null };
        if (spec) {
          const info = supplierOfferInfo(spec, p);
          const cost = info.costUsd ?? supCosts.get(`${g.id}/${p.id}`) ?? null;
          Object.assign(row, { supplier: spec.supplier, supplierName: supplierName(spec.supplier), kind: spec.kind, ...info, costUsd: undefined, auto: supplierAutoRow(g.id, p.id) });
          row.markupPrice = markupPriceFor(pc, g.id, cost);
          money(row, cost);
        }
        rows.push(row);
      }
    }
    return {
      rate, rateSource: Number(getSetting('usd_rate')) > 0 ? 'manual' : supplierRubRate ? 'supplier' : 'fallback', supplierRate: supplierRubRate,
      maxLossPct: supMaxLossPct(), autoAll: getSetting('sup_auto', '1') === '1',
      pricing: { auto: pc.auto, markup: pc.global },
      pay: {
        mode: PAYMENT_MODE, byDefault: opt?.method || null, cust, shop,
        methods: PAY_ORDER.map(m => {
          const c = payCaps?.find(x => x.method === m);
          const v = getSetting('pay_fee_' + m);
          return { method: m, label: PAY_LABEL[m], active: !!c?.active, known: !!c, sysFee: c ? c.sysFee : null, custShare: c ? c.custShare : null,
            shop: shopFeePct(m), fee: custFeePct(m), custom: v != null && v !== '' };
        }),
      },
      suppliers: Object.entries(SUPPLIERS).filter(([id]) => !id.startsWith('_')).map(([id, s]) => ({
        id, name: s.name, connected: supplierReady(id), balance: supCache.balance, error: supCache.error, checkedAt: supCache.at ? new Date(supCache.at).toISOString() : null,
      })),
      rows,
    };
  },

  'POST /api/admin/suppliers/settings': ({ user, body }) => {
    requireAdmin(user);
    const changes = [];
    if (body.usdRate !== undefined) {
      const v = Number(body.usdRate);
      if (!(v === 0 || (v >= 10 && v <= 1000))) throw httpError(400, 'Курс — от 10 до 1000 ₽ за $1 (0 — брать курс поставщика).');
      setSetting('usd_rate', v || null);
      changes.push(v ? `курс $ = ${v} ₽` : 'курс поставщика');
    }
    if (typeof body.autoAll === 'boolean') {
      setSetting('sup_auto', body.autoAll ? '1' : '0');
      changes.push(`автозакуп ${body.autoAll ? 'включён' : 'выключен'} для всех`);
    }
    if (body.maxLossPct !== undefined) {
      const v = Number(body.maxLossPct);
      if (!(v >= 0 && v <= 50)) throw httpError(400, 'Допустимый убыток — от 0 до 50%.');
      setSetting('sup_max_loss', v);
      changes.push(`допустимый убыток ${v}%`);
    }
    if (body.markupPct !== undefined) {
      const v = Number(body.markupPct);
      if (!(v >= 0 && v <= 300)) throw httpError(400, 'Наценка — от 0 до 300%.');
      setSetting('markup_pct', v);
      changes.push(`наценка ${v}%`);
    }
    if (typeof body.priceAuto === 'boolean') {
      setSetting('price_auto', body.priceAuto ? '1' : '0');
      changes.push(body.priceAuto ? 'цены по наценке включены' : 'цены по наценке выключены');
    }
    if (body.payFees && typeof body.payFees === 'object') {
      for (const [m, raw] of Object.entries(body.payFees)) {
        if (!PAY_ORDER.includes(m)) continue;
        if (raw === null || raw === '') { setSetting('pay_fee_' + m, null); changes.push(`комиссия ${PAY_LABEL[m]}: как у cisPay`); continue; }
        const v = Number(raw);
        if (!(v >= 0 && v <= 30)) throw httpError(400, 'Комиссия для покупателя — от 0 до 30%.');
        setSetting('pay_fee_' + m, v);
        changes.push(`комиссия ${PAY_LABEL[m]} ${v}%`);
      }
    }
    if (changes.length) logAdmin(user, 'suppliers.settings', null, changes.join(', '));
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
    logAdmin(user, 'suppliers.auto', `${game.id}/${pid || '*'}`, body.auto ? 'автозакуп включён' : 'автозакуп выключен');
    return { ok: true };
  },

  // Ручной запуск закупки у поставщика (повтор после ошибки, пополнения баланса) или обновление статуса.
  'POST /api/admin/orders/:id/supplier': async ({ user, params, body }) => {
    requireAdmin(user);
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (body.action === 'refresh') {
      if (!o.sup_order_id) throw httpError(400, 'Заказ ещё не создан у поставщика.');
      try {
        const r = await bulkepin('GET', `/orders/${encodeURIComponent(o.sup_order_id)}`);
        await applySupplierOrder(o.id, r.order);
        return { ok: true, status: r.order.status };
      } catch (e) { throw httpError(502, `Поставщик: ${e.message}`); }
    }
    logAdmin(user, 'order.supplier', o.id, 'закупка у поставщика вручную');
    const r = await supplierFulfill(o.id, { force: true });
    if (r.error) throw httpError(400, `Не получилось: ${r.error}`);
    if (r.skipped) throw httpError(400, r.skipped);
    return { ok: true, ...r };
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
    if (rateLimited(req, 'review')) throw tooMany();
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
      const img = decodeImage(body.image, 200 * 1024);
      file = `u${user.id}-${crypto.randomBytes(6).toString('hex')}.${img.ext}`;
      fs.writeFileSync(path.join(AVATAR_DIR, file), img.buf);
    }
    db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(file, user.id);
    if (old && AVATAR_FILE.test(old)) fs.rm(path.join(AVATAR_DIR, old), { force: true }, () => {});
    return { user: { ...user, avatar: file ? `avatars/${file}` : null } };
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
    if (rateLimited(req)) throw tooMany();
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
    createSession(req, res, Number(lastInsertRowid), 'password');
    return { user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(Number(lastInsertRowid))) };
  },

  'POST /api/auth/login': ({ req, res, body }) => {
    if (rateLimited(req)) throw tooMany();
    const email = String(body.email || '').trim().toLowerCase();
    failGuard('pw:' + email);
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!u || !u.pass_hash || !checkPassword(String(body.password || ''), u.pass_hash)) {
      if (failNote('pw:' + email, 8) && u) secLog(u.id, u.is_admin ? 'admin.pw_locked' : 'pw_locked', req);
      throw httpError(401, 'Неверный email или пароль.');
    }
    if (u.is_banned) throw httpError(403, `Аккаунт заблокирован${u.ban_reason ? ': ' + u.ban_reason : '.'}`);
    fails.delete('pw:' + email);
    createSession(req, res, u.id, 'password');
    return { user: publicUser(u) };
  },

  'POST /api/auth/logout': ({ req, res }) => {
    const c = parseCookies(req);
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
    secLog(user.id, user.isAdmin ? 'admin.sessions_end_all' : 'sessions_end_all', req, r.changes);
    return { ok: true, ended: r.changes };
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
      const ip = clientIp(req), ua = uaOf(req);
      db.prepare(`UPDATE orders SET code_revealed_at = datetime('now'), code_reveal_ip = ?, code_reveal_ua = ?, updated_at = datetime('now') WHERE id = ? AND code_revealed_at IS NULL`).run(ip, ua, o.id);
    }
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
  },

  'POST /api/orders': ({ req, user, body }) => {
    requireUser(user);
    if (rateLimited(req, 'order', 20)) throw tooMany();
    // Повтор того же нажатия (двойной клик, обрыв связи) возвращает уже созданный заказ, а не создаёт второй.
    const reqKey = typeof body.reqKey === 'string' && /^[\w-]{8,64}$/.test(body.reqKey) ? body.reqKey : null;
    const prev = reqKey && db.prepare('SELECT * FROM orders WHERE user_id = ? AND req_key = ?').get(user.id, reqKey);
    if (prev) return { order: publicOrder(prev), balance: balanceOf(user.id) };
    const eff = getEffectiveCatalog({ includeHidden: false });
    const game = eff.games.find(g => g.id === body.gameId);
    if (!game || game.partner) throw httpError(400, 'Такой игры нет в каталоге или она временно скрыта.');
    let account = String(body.account || '').trim().slice(0, 120);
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
    const data = { account };
    const shown = [account];
    for (const f of game.extra || []) {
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
    let title, amount, packageId = null;
    if (game.custom) {
      const regions = game.custom.regions || [];
      const region = regions.find(r => r.cur === (body.region || 'RUB')) || (body.region && body.region !== 'RUB' ? null : { cur: 'RUB', sign: '₽', rate: 1 });
      if (!region) throw httpError(400, 'Пополнение для этого региона сейчас недоступно. Попробуйте позже или выберите другой регион.');
      const [min, max] = region.cur === 'RUB' ? [game.custom.min, game.custom.max] : [region.min, region.max];
      const sum = Math.round(Number(body.amount));
      if (!(sum >= min && sum <= max)) throw httpError(400, `Сумма от ${min.toLocaleString('ru-RU')} до ${max.toLocaleString('ru-RU')} ${region.sign}.`);
      title = `${game.name}: пополнение на ${sum.toLocaleString('ru-RU')} ${region.sign}${region.cur === 'RUB' ? '' : ` (${region.label})`}`;
      amount = customPrice(sum, region, Number(game.custom.fee) || 0);
      data.sum = sum;
      data.currency = region.cur;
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
      }
    }
    // Комиссия платёжной системы — за счёт покупателя, по выбранному способу оплаты. С баланса — без комиссии.
    const fromBalance = body.payMethod === 'BALANCE';
    const opts = payOptions();
    const opt = fromBalance ? null : opts.find(o => o.method === body.payMethod) || opts[0] || null;
    const payFee = opt ? payFeeRub(amount, opt.fee) : 0;
    amount += payFee;
    if (fromBalance) {
      const bal = balanceOf(user.id);
      if (bal < amount) throw httpError(400, `Для оплаты с баланса не хватает ${(amount - bal).toLocaleString('ru-RU')} ₽. Пополните баланс или выберите другой способ оплаты.`);
    }
    const id = 'VG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    inTx(() => {
      db.prepare('INSERT INTO orders (id, user_id, game_id, package_id, title, account, amount, promo_code, discount, account_data, pay_method, pay_fee, req_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, user.id, game.id, packageId, title, account, amount, promoCode, discount, JSON.stringify(data), fromBalance ? 'BALANCE' : opt?.method || null, payFee, reqKey);
      // С баланса заказ оплачивается сразу и в той же транзакции: либо списали и создали, либо ничего.
      if (fromBalance) balanceMove(user.id, -amount, 'order', id);
    });
    if (fromBalance) onOrderPaid(id, 'balance');
    return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(id)), balance: balanceOf(user.id) };
  },

  'POST /api/orders/:id/pay': async ({ user, params }) => {
    requireUser(user);
    let o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params.id, user.id);
    if (!o) throw httpError(404, 'Заказ не найден.');
    if (o.status !== 'pending') throw httpError(400, ['canceled', 'refunded'].includes(o.status) ? 'Заказ отменён — оплатить его нельзя.' : 'Заказ уже оплачен.');
    // Заказ с оплатой с баланса, который не успел стать оплаченным (сбой сервера), — платёжку не создаём.
    if (o.pay_method === 'BALANCE') {
      inTx(() => { if (!db.prepare(`SELECT 1 FROM balance_tx WHERE kind = 'order' AND ref = ?`).get(o.id)) balanceMove(user.id, -o.amount, 'order', o.id); });
      onOrderPaid(o.id, 'balance');
      return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)), balance: balanceOf(user.id) };
    }
    if (PAYMENT_MODE === 'test') {
      onOrderPaid(o.id, 'test-' + o.id);
      return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
    }
    if (PAYMENT_MODE === 'cispay') {
      // Счёт уже выставляли: оплачен — отдаём заказ; ещё ждёт оплаты — тот же счёт (второй не выставляем,
      // иначе покупатель с двумя вкладками заплатит дважды). cisPay держит счёт 30 минут, берём с запасом 25.
      if (o.payment_id) {
        let fresh = null;
        try { fresh = await syncOrderWithGateway(o); } catch {}
        if (fresh) {
          o = fresh;
          if (o.status !== 'pending') return { order: publicOrder(o) };
          if (o.gw === 'IN_PROGRESS') throw httpError(409, 'Платёж по этому заказу уже обрабатывается. Статус обновится сам через пару минут.');
          if (o.gw === 'PENDING' && o.pay_url && Date.now() - (o.pay_at || 0) < 25 * 60e3) return { confirmationUrl: o.pay_url };
        }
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
        ...(o.pay_method || CISPAY_METHOD ? { payment_method: o.pay_method || CISPAY_METHOD } : {}),
      };
      const payment = await cispay('POST', '/payments', payload);
      // Только пока заказ ждёт оплаты: за время запроса его мог оплатить вебхук по прошлому счёту.
      const saved = db.prepare(`UPDATE orders SET payment_id = ?, pay_url = ?, pay_at = ?, updated_at = datetime('now') WHERE id = ? AND status = 'pending'`)
        .run(payment.id, payment.payment_url, Date.now(), o.id);
      if (!saved.changes) return { order: publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
      return { confirmationUrl: payment.payment_url };
    }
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
  },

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
    if (!(amount >= TOPUP_MIN && amount <= TOPUP_MAX)) throw httpError(400, `Сумма пополнения — от ${TOPUP_MIN} до ${TOPUP_MAX.toLocaleString('ru-RU')} ₽.`);
    const opts = payOptions();
    const opt = opts.find(o => o.method === body.payMethod) || opts[0] || null;
    const fee = opt ? payFeeRub(amount, opt.fee) : 0;
    const id = 'TU-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    db.prepare('INSERT INTO topups (id, user_id, amount, pay_fee, total, pay_method) VALUES (?, ?, ?, ?, ?, ?)').run(id, user.id, amount, fee, amount + fee, opt?.method || null);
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
        alertAdmin(`cisPay: возврат по пополнению баланса ${t.id} (${t.amount} ₽, покупатель #${t.user_id}). С баланса сами деньги не списались — если нужно, спишите в админке.`);
      }
      return { ok: true };
    }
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

function serveStatic(pathname, res) {
  let rel;
  try { rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname); } catch { return send(res, 400, 'Bad Request'); }
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Не найдено');
    const ext = path.extname(file);
    if (ext === '.html') {
      res.writeHead(200, { 'Content-Type': TYPES[ext], 'Cache-Control': 'no-cache' });
      return res.end(withAssetVersions(fs.readFileSync(file, 'utf8')));
    }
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
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed');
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
    const data = await route.handler({ req, res, body, rawBody, url, params: route.params, user: currentUser(req, res) });
    if (data && data.redirect) { res.writeHead(302, { Location: data.redirect, 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: status === 500 ? 'Ошибка сервера. Попробуйте ещё раз.' : e.message, ...(status !== 500 && e.apiCode ? { code: e.apiCode } : {}) }));
  }
});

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

// Зарегистрировать вебхук Telegram-бота поддержки: node server.js set-tg-webhook
if (process.argv[2] === 'set-tg-webhook') {
  if (!TG_TOKEN) { console.error('Не задан TELEGRAM_BOT_TOKEN'); process.exit(1); }
  const hookUrl = `${PUBLIC_URL}/api/telegram/webhook`;
  tgCall('setWebhook', { url: hookUrl, secret_token: TG_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'] })
    .then(() => { console.log(`Telegram webhook установлен: ${hookUrl}`); process.exit(0); })
    .catch(e => { console.error(e.message); process.exit(1); });
} else {
  server.listen(PORT, process.env.HOST || undefined, () => console.log(`Vaigame: ${PUBLIC_URL} (порт ${PORT}, оплата: ${PAYMENT_MODE}, выдача: ${FULFILLMENT_MODE}, автозакуп: ${BULKEPIN_KEY ? 'Bulk Epin' : 'нет ключа'})`));
  // Заказ с баланса, по которому деньги уже списаны, а статус не успел стать «Оплачен» (сервер упал между двумя шагами), — доводим.
  for (const { id } of db.prepare(`SELECT id FROM orders o WHERE status = 'pending' AND pay_method = 'BALANCE' AND EXISTS (SELECT 1 FROM balance_tx t WHERE t.kind = 'order' AND t.ref = o.id)`).all()) onOrderPaid(id, 'balance');
  // Страховка от потерянных вебхуков: покупатель оплатил и закрыл вкладку, а уведомление не дошло.
  // Раз в 2 минуты сверяем с платёжкой неоплаченные заказы, по которым за последние 3 часа выставлялся счёт.
  refreshPayMethods();
  setInterval(refreshPayMethods, 3600e3).unref();
  // Автозакуп у поставщика: опрос статусов закупок раз в 10 с; курс, цены и баланс — раз в 30 минут.
  if (BULKEPIN_KEY) {
    refreshSupplierRate().then(() => refreshSupplierCache());
    setInterval(() => refreshSupplierCache().catch(() => {}), 30 * 60e3).unref();
    setInterval(() => supplierTick().catch(e => console.error('supplier tick:', e.message)), 10e3).unref();
  }
  if (PAYMENT_MODE !== 'test') {
    let busy = false;
    setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const rows = db.prepare(`SELECT * FROM orders WHERE status = 'pending' AND payment_id IS NOT NULL AND updated_at >= datetime('now', '-3 hours')`).all();
        for (const o of rows) await syncOrderWithGateway(o).catch(e => console.error('reconcile', o.id, e.message));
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
}

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
