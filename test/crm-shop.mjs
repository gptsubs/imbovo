// Магазин для проверок CRM: настоящая схема базы (её создаёт сам server.js на пустом файле), без сети, ключей и личных данных.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCrm } from '../crm.mjs';
import { createFacts } from '../crm-facts.mjs';
import { createSupport } from '../support.mjs';

export const ROOT = path.join(import.meta.dirname, '..');
export const MIN = 60e3, HOUR = 3600e3, DAY = 864e5, MSK = 3 * HOUR;
export const utc = t => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
// Отсчёт от одного мгновения: на стыке секунд два соседних Date.now() дали бы лишнюю секунду.
const START = Date.now();
export const ago = ms => START - ms;
// Московское время словами: at('10.12 23:55') — миллисекунды.
export const at = s => { const [d, h = '00:00'] = s.split(' '), [day, mon] = d.split('.'); return Date.parse(`2026-${mon}-${day}T${h}:00+03:00`); };
export const mskDay = (t = Date.now()) => new Date(t + MSK).toISOString().slice(0, 10);
export const httpError = (status, text, code) => Object.assign(new Error(text), { status, apiCode: code });
export const admin = { id: 1, name: 'Админ 1' }, other = { id: 3, name: 'Админ 2' };
export const LIST = new Map([['roblox', 'Roblox', '/roblox'], ['mc', 'Minecraft', '/minecraft'], ['tg', 'Telegram Premium', '/telegram-premium'], ['df', 'Delta Force', '/delta-force']].map(([id, name, page]) => [id, { id, name, path: page }]));

// Период в том виде, как его отдаёт statsPeriod: дни по Москве, сравнение — до той же минуты.
const span = (A, B, now = Date.now()) => {
  const len = B - A, end = Math.min(B, Math.max(A, now)), loc = t => new Date(t + MSK).toISOString().slice(0, 16);
  return { A: utc(A), B: utc(B), cA: utc(A - len), cB: utc(end - len), info: { kind: 'custom', unit: 'day', from: loc(A), to: loc(B), now: loc(now), cmpFrom: loc(A - len), cmpTo: loc(end - len) } };
};
export const period = (from, to, now) => span(at(from), at(to) + DAY, now);
// Последние n дней вместе с сегодняшним.
export const last = n => { const B = Date.parse(mskDay() + 'T00:00:00+03:00') + DAY; return span(B - n * DAY, B); };

let blank = null;
function schema() {
  if (blank) return blank;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-schema-')), file = path.join(dir, 'shop.db');
  spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js', 'make-admin', 'x'], { cwd: ROOT, env: { PATH: process.env.PATH, HOME: dir, DB_PATH: file } });
  const db = new DatabaseSync(file);
  assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE name='crm_order_log'`).get(), 'схема базы не создалась');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE');
  db.close();
  blank = fs.readFileSync(file);
  fs.rmSync(dir, { recursive: true });
  return blank;
}

export function shop(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-')), file = path.join(dir, 'shop.db');
  fs.writeFileSync(file, schema());
  const db = new DatabaseSync(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true }); });
  db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=OFF');
  const inTx = fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const put = (table, row) => run(`INSERT INTO ${table}(${Object.keys(row)}) VALUES(${Object.keys(row).map(() => '?')})`, ...Object.values(row));
  for (const a of [admin, other]) put('users', { id: a.id, name: a.name, consent_at: 'x', is_admin: 1, created_at: '2026-10-01 00:00:00' });
  const sent = [], facts = createFacts({ db, inTx, gap: 0 });
  const support = createSupport({ db, inTx, tgCall: async (method, body) => ({ message_id: sent.push({ method, ...body }) }), operator: '900', adminChat: '', httpError });
  let n = 0;
  const s = { db, run, put, sent, support, facts, inTx,
    user(id, x = {}) {
      const { tg, at: made = Date.now() - 10 * DAY, ...u } = x;
      put('users', { id, name: 'Клиент ' + id, email: `u${id}@example.test`, consent_at: 'x', created_at: utc(made), ...u });
      if (tg) put('identities', { provider: 'telegram', subject: tg, user_id: id });
      return id;
    },
    order(uid, when, x = {}) {
      const id = x.id || 'VG-' + (++n).toString(16).toUpperCase().padStart(8, '0');
      put('orders', { id, user_id: uid, game_id: 'roblox', package_id: 'r100', title: 'Roblox: 100 Robux', account: 'a', amount: 500, pay_method: 'SBP', created_at: utc(when), updated_at: utc(when), ...x });
      return id;
    },
    // Статус меняется обычным UPDATE — время пишет триггер, здесь мы только сдвигаем его в прошлое.
    status(id, status, when = Date.now(), x = {}) {
      const set = { status, updated_at: utc(when), ...x };
      run(`UPDATE orders SET ${Object.keys(set).map(k => k + '=?')} WHERE id=?`, ...Object.values(set), id);
      run('UPDATE crm_order_log SET at=? WHERE id=(SELECT MAX(id) FROM crm_order_log WHERE order_id=?)', utc(when), id);
    },
    // Счёт платёжки: ответ на проверку, как у cisPay. ref — заказ или корзина.
    bill(ref, x = {}) {
      const { id = 'inv-' + ref, status = 'PENDING', made = Date.now(), opened = made, paid = null, qr = true, amount = 50000, fee = Math.round(amount * 0.04), partial = 0, progress = false } = x;
      facts.note({ id, status, payload: ref + '-t1', created_at: new Date(made).toISOString(), link_opened_at: opened ? new Date(opened).toISOString() : null, paid_at: paid ? new Date(paid).toISOString() : null, payment_method: 'SBP',
        sbp_qr_payload: qr && opened ? 'x' : null, amount, charged_amount: amount, merchant_revenue: amount - fee, partial_refund_amount: partial, payment_in_progress: progress }, true);
      return id;
    },
    // Оплаченный заказ: счёт у платёжки и статус. fee — удержание платёжки в копейках.
    paid(uid, made, when, x = {}) {
      const { fee, partial, ...o } = x, id = s.order(uid, made, o), amount = Math.round((o.amount ?? 500) * 100);
      const inv = s.bill(o.cart_id || id, { status: 'PAID', made, paid: when, amount, fee, partial });
      s.status(id, 'paid', when, { payment_id: inv });
      return id;
    },
    // Закупка у поставщика и выдача. cost — рубли.
    bought(id, when, x = {}) {
      const { sid = 'bulkepin', cost = 300, usd = null, took = 5000, done = true } = x, event = (kind, t, data) => put('supplier_events', { order_id: id, at: new Date(t).toISOString(), kind, data: JSON.stringify(data) });
      event('start', when, { sid }); if (done) event('status', when + took, { sid, status: 'completed' });
      run(`UPDATE orders SET sup_supplier=?, sup_status=?, sup_cost_rub=?, sup_cost_usd=?, code=? WHERE id=?`, sid, done ? 'completed' : 'processing', cost, usd, done ? 'КОД' : null, id);
      if (done) s.status(id, 'done', when + took);
    },
    event: (id, when, kind, data = {}) => put('supplier_events', { order_id: id, at: new Date(when).toISOString(), kind, data: JSON.stringify(data) }),
    // Время контакта пишет сам магазин — сдвигаем его в прошлое.
    contactedAt: (task, when) => run(`UPDATE crm_task_log SET at=? WHERE task_id=? AND what='contact'`, utc(when), task),
    say(uid, side, when, text = 'Вопрос', delivery = 'sent') {
      const chat = 'web:u:' + uid;
      if (!db.prepare('SELECT 1 FROM support_threads WHERE chat_id=?').get(chat)) put('support_threads', { chat_id: chat, name: 'К', updated_at: utc(when) });
      const id = db.prepare('SELECT id FROM support_threads WHERE chat_id=?').get(chat).id;
      put('support_messages', { thread_id: id, side, type: 'text', text, dest_chat: '900', delivery, created_at: utc(when) });
      return id;
    },
  };
  s.crm = createCrm({ db, inTx, httpError, facts, games: () => LIST, sourceOf: raw => raw === 'ad' ? 'Яндекс Директ' : raw === 'ya' ? 'Поиск Яндекса' : 'Прямой заход или нет данных',
    visits: { on: false }, compose: support.compose, telegram: true, feePct: () => 4, rate: () => 80, supplierName: sid => ({ bulkepin: 'Bulk Epin', resellcodes: 'ReSellCodes' })[sid] || sid,
    signals: () => ({ methods: ['СБП'], issues: s.issues || [], stock: null }), ...extra });
  s.look = (P = last(7), x = {}) => s.crm.overview({ period: P, month: last(30), week: last(7), ...x });
  s.queue = () => s.crm.board().items;
  s.ids = async (segment, q = {}) => (await s.crm.clients({ segment, ...q })).rows.map(r => r.id);
  return s;
}
