// Факты об оплате и выдаче для CRM. Раньше магазин видел только «оплачен или нет»: что стало со счётом у платёжки и когда
// заказ сменил статус, нигде не оставалось. Модуль записывает ровно то, что платёжка ответила на запросы магазина, и время
// смены статуса. Ссылок на оплату, QR-кодов и данных плательщика здесь нет. На оплату и выдачу модуль не влияет.
const HOUR = 3600e3;
const REF = /^(?:VG|TU|VC)-[0-9A-F]+/i;
// Насколько далеко зашёл счёт. Реестр и повторные уведомления отстают от проверки счёта: назад по этой лестнице они его не сдвигают.
const RANK = { FAILED: 1, EXPIRED: 1, PAID: 2, REFUNDED: 3 }, rank = state => RANK[state] || 0;
const stamp = v => { const t = v ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 19).replace('T', ' '); };
const whole = v => Number.isSafeInteger(v) ? v : null;
// Оплата без платёжки: проверочная, ручная, с баланса и призы.
export const OWN_PAYMENT = /^(?:test-|manual-|bonus-|gift-|sim-|balance)/;

// inTx — одна запись на диск за целую страницу реестра. gap — пауза между запросами к платёжке, когда их много.
export function createFacts({ db, inTx = f => f(), now = Date.now, gap = 200 }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_invoices (
      id TEXT PRIMARY KEY, ref TEXT NOT NULL, state TEXT NOT NULL,
      state_at TEXT,                       -- когда мы увидели эту смену состояния; NULL — счёт уже был таким при первой проверке
      made_at TEXT, opened_at TEXT, paid_at TEXT, method TEXT, qr INTEGER,
      amount INTEGER, charged INTEGER, revenue INTEGER, partial INTEGER, -- копейки: выставлено, списано, зачислено магазину, возвращено частично
      seen_at TEXT NOT NULL, checked_at TEXT -- последний ответ любой и последний с подробностями счёта
    );
    CREATE INDEX IF NOT EXISTS crm_invoices_ref ON crm_invoices(ref);
    CREATE TABLE IF NOT EXISTS crm_order_log (
      id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      was TEXT, status TEXT NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS crm_order_log_order ON crm_order_log(order_id, id);
    CREATE TRIGGER IF NOT EXISTS crm_order_status AFTER UPDATE OF status ON orders WHEN OLD.status IS NOT NEW.status BEGIN
      INSERT INTO crm_order_log(order_id, was, status) VALUES(NEW.id, OLD.status, NEW.status);
    END;
  `);
  const get = db.prepare('SELECT * FROM crm_invoices WHERE id=?');
  const put = db.prepare(`INSERT INTO crm_invoices(id, ref, state, state_at, made_at, opened_at, paid_at, method, qr, amount, charged, revenue, partial, seen_at, checked_at)
    VALUES(:id, :ref, :state, :state_at, :made_at, :opened_at, :paid_at, :method, :qr, :amount, :charged, :revenue, :partial, :seen_at, :checked_at)
    ON CONFLICT(id) DO UPDATE SET state=excluded.state, state_at=excluded.state_at, made_at=excluded.made_at, opened_at=excluded.opened_at, paid_at=excluded.paid_at,
      method=excluded.method, qr=excluded.qr, amount=excluded.amount, charged=excluded.charged, revenue=excluded.revenue, partial=excluded.partial,
      seen_at=excluded.seen_at, checked_at=excluded.checked_at`);

  // Ответ платёжки про один счёт: выставление, проверка, уведомление об оплате или строка реестра (full — ответ с подробностями счёта).
  function note(p, full = false) {
    if (!p?.id || !p.status || p.is_sandbox) return;
    const ref = String(p.payload || p.order_id || '').match(REF)?.[0].toUpperCase();
    if (!ref) return;
    const was = get.get(String(p.id)), at = stamp(new Date(now()).toISOString());
    const state = p.payment_in_progress ? 'IN_PROGRESS' : String(p.status).toUpperCase().slice(0, 20);
    if (was && !full && rank(state) < rank(was.state)) return;
    const keep = (k, v) => v ?? was?.[k] ?? null, back = whole(p.partial_refund_amount);
    const row = { id: String(p.id), ref, state, state_at: was ? was.state === state ? was.state_at : at : rank(state) ? null : at,
      made_at: keep('made_at', stamp(p.created_at)), opened_at: keep('opened_at', stamp(p.link_opened_at)), paid_at: keep('paid_at', stamp(p.paid_at)),
      method: keep('method', p.payment_method ? String(p.payment_method).slice(0, 20) : null), qr: keep('qr', full && 'sbp_qr_payload' in p ? p.sbp_qr_payload ? 1 : 0 : null),
      amount: keep('amount', whole(p.amount)), charged: keep('charged', whole(p.charged_amount)), revenue: keep('revenue', whole(p.merchant_revenue)),
      partial: keep('partial', back == null ? null : full ? back : Math.max(back, was?.partial ?? 0)), seen_at: at, checked_at: full ? at : was?.checked_at ?? null };
    // Та же строка реестра, что и час назад, — писать нечего.
    if (was && Object.keys(row).every(k => k === 'seen_at' || row[k] === was[k])) return;
    put.run(row);
  }
  const safe = f => { try { f(); } catch (e) { console.error('crm facts:', e.code || e.message); } };
  // Счёт не создался: платёжка отказала или не ответила, покупатель увидел ошибку и заплатить не мог. attemptId — номер попытки из запроса (VG-…-…).
  const refused = attemptId => safe(() => {
    const ref = String(attemptId || '').match(REF)?.[0].toUpperCase(), at = stamp(new Date(now()).toISOString());
    if (ref) put.run({ id: 'refused:' + attemptId, ref, state: 'REFUSED', state_at: at, made_at: at, opened_at: null, paid_at: null, method: null, qr: null, amount: null, charged: null, revenue: null, partial: null, seen_at: at, checked_at: at });
  });
  // Подписанное уведомление платёжки.
  const told = body => safe(() => note(body));
  // Каждый удачный ответ платёжки проходит здесь. Ошибка журнала оплате не мешает.
  function heard(method, path, data) {
    safe(() => {
      if (method === 'GET' && path.startsWith('/payments/status')) note(data, true);
      else if (method === 'POST' && path === '/payments') note({ ...data, status: data?.status || 'PENDING' });
      else if (method === 'GET' && path.startsWith('/transactions')) inTx(() => { for (const t of data?.items || []) note(t); });
    });
  }

  // Догоняем то, чего сервер не видел: что стало со счетами после трёх часов проверки, комиссия и частичные возвраты.
  // Только чтение, по одному запросу. ask(путь) — GET к платёжке.
  const behind = `SELECT o.payment_id id, COALESCE(o.cart_id, o.id) ref FROM orders o LEFT JOIN crm_invoices i ON i.id=o.payment_id
    WHERE o.payment_id IS NOT NULL AND o.created_at>datetime(?, '-90 days') AND (i.checked_at IS NULL
      OR (i.state NOT IN ('PAID','FAILED','EXPIRED','REFUNDED','NONE') AND i.checked_at<datetime(?, '-10 minutes')))
    GROUP BY o.payment_id ORDER BY MAX(o.created_at) DESC`;
  const none = db.prepare(`INSERT INTO crm_invoices(id, ref, state, seen_at, checked_at) VALUES(?, ?, 'NONE', ?, ?)
    ON CONFLICT(id) DO UPDATE SET checked_at=excluded.checked_at`);
  let listed = 0, busy = false;
  const stuck = new Map(); // счёт, на котором платёжка сбилась, → когда: час его не спрашиваем, чтобы он не держал остальные
  async function catchUp(ask, limit = 20) {
    if (busy) return 0;
    busy = true;
    let asked = 0, row = 0;
    const query = async path => { if (asked++) await new Promise(go => setTimeout(go, gap)); return ask(path); };
    try {
      if (now() - listed >= HOUR) {
        const first = !listed;
        for (let offset = 0; offset < (first ? 500 : 100); offset += 100) if (!(await query(`/transactions?limit=100&offset=${offset}`))?.has_more) break;
        listed = now();
      }
      const at = stamp(new Date(now()).toISOString());
      for (const { id, ref } of db.prepare(behind).all(at, at).filter(r => !OWN_PAYMENT.test(r.id) && !(now() - stuck.get(r.id) < HOUR)).slice(0, limit)) {
        try { await query(`/payments/status?id=${encodeURIComponent(id)}`); row = 0; }
        catch (e) {
          // Счёта нет у платёжки (другой магазин, старый ключ) — отмечаем, что спросили, и не спрашиваем снова.
          if (e.gatewayStatus === 404) { none.run(id, ref, at, at); row = 0; continue; }
          // Ключ не принят, просят притормозить или платёжка лежит — остановимся до следующего раза.
          if ([401, 403, 429].includes(e.gatewayStatus)) throw e;
          stuck.set(id, now());
          if (++row >= 3) throw e;
        }
      }
    } finally { busy = false; }
    return asked;
  }

  // Всё, что известно о времени и счетах: по заказам и корзинам.
  const ms = s => s ? Date.parse(s.replace(' ', 'T') + 'Z') : 0;
  function load() {
    const invoices = new Map(), byId = new Map(), log = new Map(), events = new Map();
    for (const i of db.prepare('SELECT * FROM crm_invoices ORDER BY made_at, rowid').all()) {
      const x = { ...i, stateAt: ms(i.state_at), madeAt: ms(i.made_at), openedAt: ms(i.opened_at), paidAt: ms(i.paid_at), checkedAt: ms(i.checked_at) };
      byId.set(i.id, x);
      if (!invoices.has(i.ref)) invoices.set(i.ref, []);
      invoices.get(i.ref).push(x);
    }
    for (const r of db.prepare('SELECT order_id id, was, status, at FROM crm_order_log ORDER BY id').all()) {
      if (!log.has(r.id)) log.set(r.id, []);
      log.get(r.id).push({ was: r.was, status: r.status, at: ms(r.at) });
    }
    if (db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='supplier_events'`).get())
      for (const r of db.prepare('SELECT order_id id, at, kind, data FROM supplier_events ORDER BY id').all()) {
        if (!events.has(r.id)) events.set(r.id, []);
        let data = {};
        try { data = JSON.parse(r.data); } catch {}
        events.get(r.id).push({ at: Date.parse(r.at), kind: r.kind, ...data });
      }
    return { invoices, byId, log, events };
  }
  return { note, told, heard, refused, catchUp, load };
}
