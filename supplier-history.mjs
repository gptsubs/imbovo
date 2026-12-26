import { asPaid, cheapestCost, rankedOffers } from './price-protection.mjs';

// В историю попадают только данные расчёта. В запросах, кодах выдачи и тексте
// ошибок поставщика могут быть данные покупателя. Не сериализуем их даже при сбое.
export function supplierReason(error) {
  if (error?.reason) return error.reason; // уже определили по полному тексту (loginError)
  const text = String(error?.message ?? error ?? '');
  if (error?.status === 402 || /не хватает (денег|средств|баланса)|недостаточно (денег|средств)|недостаточный баланс|(?:insufficient|not[ _-]enough|low)[ _-](?:balance|funds|money)|balance[ _-](?:not[ _-]enough|too[ _-]low|insufficient)/i.test(String(error?.code || '') + ' ' + text)) return 'funds';
  if (/не ответил за 15 секунд|таймаут/i.test(text)) return 'timeout';
  if (/нет в наличии|товар пропал|не продаёт|товар выключен|кончились активации|out[ _-]?of[ _-]?stock|sold[ _-]out|(?:offer|product|item)\b.{0,30}\b(?:not available|unavailable|inactive|disabled|not found)/i.test(text)) return 'stock';
  if (/цена изменилась|цена выросла|price[ _-](?:has[ _-])?changed/i.test(text)) return 'price';
  if (/поле|логин|получател|не указан|номинал|вне пределов|сумма меньше/i.test(text)) return 'details';
  if (/не назвал цену/i.test(text)) return 'no_price';
  if (error?.status === 429) return 'limit';
  if ([401, 403].includes(error?.status)) return 'access';
  if (error?.transient || /не ответил|недоступен|связи/i.test(text)) return 'unavailable';
  return 'error';
}

// Список для покупки и его объяснение строятся в одном месте, из одних и тех же
// ответов. В расчёте нет округления до рублей и повторного чтения прайсов.
// overrun — на сколько рублей закупка приза может выйти за его бюджет.
export function planPurchase({ quotes, suppliers, pick, force, amount, feePct, rate, maxLossPct, supplement = 0, sponsored = 0, overrun = 0 }) {
  const net = amount * (100 - feePct) / 100 + supplement + sponsored;
  const inLoss = q => net - q.costRub < -amount * maxLossPct / 100 - overrun - 1e-9;
  const go = [], offers = [];
  let waiting = null;
  // В дешёвом кошельке поставщика не хватает денег — платим из второго или у другого поставщика. Все они в минус — ждём пополнения дешёвого.
  const paid = asPaid(quotes), best = cheapestCost(paid);
  for (const q of rankedOffers(!force && best && inLoss(best) ? quotes : paid)) {
    const profit = net - q.costRub, loss = inLoss(q);
    // После первого варианта без средств дороже не покупаем, даже если
    // предыдущий поставщик отказал по наличию уже при создании заказа.
    const reason = waiting ? 'dearer' : !force && loss ? 'loss' : q.payable === false ? 'funds' : go.length ? 'reserve' : 'first';
    if (reason === 'funds') waiting = q;
    if (reason === 'first' || reason === 'reserve') go.push(q);
    offers.push({
      sid: q.sid, reason, selected: offers.length === 0, cmpUsd: q.cmpUsd, cur: q.cur, costRub: q.costRub, profit,
      balanceUsd: q.balanceUsd ?? null, balanceRub: q.balanceRub ?? null,
      payable: q.payable, cachedBalance: !!q.cachedBalance,
    });
  }
  for (const { sid, error } of quotes) {
    if (error) offers.push({ sid, reason: supplierReason(error), http: Number(error.status) || null });
  }
  for (const sid of suppliers) {
    if (!quotes.some(q => q.sid === sid)) offers.push({ sid, reason: pick && pick !== sid ? 'excluded' : 'disabled' });
  }
  return { go, waiting, snapshot: { strategy: 'cheapest', pick, force, amount, feePct, net, rate, maxLossPct, offers, ...(supplement ? { supplement } : {}), ...(sponsored ? { sponsored } : {}) } };
}

// Для чата ручной выдачи — только номер заказа, общая причина и ссылка под 2FA.
// Не пересылаем карточку клиента, идентификатор поставщика, ответы API или кнопки.
const noticeText = {
  refund: 'Покупатель запросил возврат. Проверьте сумму в админке. Выдача приостановлена.',
  loss: 'Автозакупка остановлена из-за риска убытка. Проверьте резерв и предложение доплаты или возврата в админке.',
  funds: 'Не хватает средств у выбранного поставщика. Поставщик и сумма указаны в заказе. Пополните баланс и повторите закупку в админке.',
  manual: 'Автозакупка отключена или недоступна для товара. Нужна ручная выдача.',
  exhausted: 'Нет доступного предложения. Нужна ручная выдача или повтор закупки.',
  stopped: 'Не удалось подтвердить закупку. Сначала проверьте заказ у поставщика, чтобы исключить повторную выдачу.',
  failed: 'Поставщик не выполнил заказ. Проверьте списание и выдайте товар вручную или повторите закупку.',
  login: 'Поставщик не пополнил аккаунт. Покупателя попросили проверить почту и пароль. Можно подождать, повторить закупку у другого поставщика или вернуть деньги.',
  missing: 'Поставщик завершил заказ без кода. Проверьте код в его кабинете и выдайте вручную. Не покупайте повторно.',
};

export function createSupplierHistory(db, { sendNotice, publicUrl } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplier_events (
      id INTEGER PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      kind TEXT NOT NULL,
      data TEXT NOT NULL,
      notice TEXT, delivery TEXT, attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS supplier_events_order ON supplier_events(order_id, id);
    CREATE INDEX IF NOT EXISTS supplier_events_queue ON supplier_events(retry_at) WHERE delivery='queued';
  `);
  const put = db.prepare('INSERT INTO supplier_events(order_id,kind,data,notice,delivery) VALUES (?,?,?,?,?)');
  const get = db.prepare('SELECT at,kind,data,delivery FROM supplier_events WHERE order_id=? ORDER BY id');
  const pending = db.prepare("SELECT id,order_id,notice,attempts FROM supplier_events WHERE delivery='queued' AND retry_at<=? ORDER BY id LIMIT 20");
  const update = db.prepare('UPDATE supplier_events SET delivery=?,attempts=attempts+1,retry_at=? WHERE id=?');
  const relevant = db.prepare(`SELECT 1 FROM orders WHERE id=? AND status IN ('paid','processing')
    AND (sup_status IS NULL OR sup_status IN ('error','failed','cancelled','refunded') OR
         (?='missing' AND sup_status='completed' AND COALESCE(code,'')=''))
    AND NOT EXISTS (SELECT 1 FROM supplier_events e WHERE e.order_id=orders.id AND e.id>? AND (e.notice IS NOT NULL OR e.kind='start'))`);
  let busy = false;
  async function flush() {
    if (!sendNotice || busy) return;
    busy = true;
    try {
      for (const row of pending.all(Date.now())) {
        if (!relevant.get(row.order_id, row.notice, row.id)) {
          update.run('obsolete', 0, row.id);
          continue;
        }
        const text = `⚠️ Vaigame · Заказ ${row.order_id} оплачен\n${noticeText[row.notice]}\n${publicUrl}/admin.html#order=${encodeURIComponent(row.order_id)}`;
        try {
          await sendNotice(text);
        } catch (e) {
          const delay = Math.max(Number(e.retryAfter) || 0, Math.min(600, 10 * 2 ** row.attempts));
          update.run(row.attempts >= 9 ? 'failed' : 'queued', Date.now() + delay * 1000, row.id);
          console.error('supplier notice', row.order_id, e.tgStatus || 'offline');
          continue;
        }
        update.run('sent', 0, row.id);
      }
    } finally { busy = false; }
  }
  return {
    flush,
    record(orderId, kind, data = {}, notice = null) {
      // Ошибка журнала не должна прерывать оплату или приводить к повтору списания.
      const queued = sendNotice && noticeText[notice] ? notice : null;
      try { put.run(orderId, kind, JSON.stringify(data), queued, queued ? 'queued' : null); }
      catch (e) { console.error('supplier history', orderId, kind, e.code); }
    },
    list(orderId) {
      return get.all(orderId).map(({ at, kind, data, delivery }) => ({ at, kind, delivery, ...JSON.parse(data) }));
    },
  };
}
