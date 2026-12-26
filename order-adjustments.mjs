import { randomUUID } from 'node:crypto';

// Несовпадение любого реквизита исключает повторное выставление
// счёта или возврат. В ответе cisPay поле payload необязательно.
export function matchesCisInvoice(p, row, total, allowSandbox = false) {
  return !!row.payment_id && p?.id === row.payment_id && (p.payload == null || p.payload === row.id) &&
    (p.order_id === row.id || String(p.order_id).startsWith(row.id + '-')) &&
    p.amount === Math.round(total * 100) && p.currency === 'RUB' && (!p.is_sandbox || allowSandbox);
}

// Исходный платёж и его сумма остаются неизменными. Доплата — только
// отдельное движение по балансу, по согласию владельца оплаченного заказа.
export function createAdjustments({ db, inTx, balanceMove, httpError, history, busy }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_adjustments (
      order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
      state TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
      version TEXT NOT NULL, topup_id TEXT, topup_url TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS adjustment_movements ON balance_tx(kind,ref)
      WHERE kind IN ('supplement','supplement_return');
  `);
  const get = db.prepare('SELECT * FROM order_adjustments WHERE order_id=?');
  const order = db.prepare('SELECT * FROM orders WHERE id=?');
  const activation = db.prepare('SELECT * FROM activations WHERE order_id=?');
  // Строка активации значит, что код уже куплен. Кроме пополнения через вход в аккаунт: там она про почту и пароль покупателя.
  const bought = id => { const a = activation.get(id); return !!a && a.kind !== 'login'; };
  const row = id => get.get(id);
  const locked = id => ['offered', 'refund', 'refunding'].includes(row(id)?.state);
  const extra = id => { const r = row(id); return r?.state === 'paid' ? r.amount : 0; };
  const eligible = o => o?.status === 'paid' && !o.ny_award && o.pay_method !== 'BONUS' && o.payment_id && !o.payment_id.startsWith('manual-') &&
    o.package_id && !o.code && !o.sup_order_id && !o.sup_attempts && o.sup_status === 'error' && !bought(o.id);
  function verify(id, expected, states) {
    const o = order.get(id), r = row(id);
    if (!eligible(o) || busy.has(id) || !r || !states.includes(r.state) || r.version !== expected) {
      throw httpError(409, 'Статус заказа или сумма изменились. Обновите страницу.');
    }
    return { o, r };
  }
  function set(id, state, amount) {
    db.prepare(`INSERT INTO order_adjustments(order_id,state,amount,version) VALUES(?,?,?,?)
      ON CONFLICT(order_id) DO UPDATE SET state=excluded.state, amount=excluded.amount,
      version=excluded.version, updated_at=datetime('now'),
      topup_url=CASE WHEN excluded.state IN ('draft','offered') THEN order_adjustments.topup_url ELSE NULL END
      `).run(id, state, amount, randomUUID());
    db.prepare("UPDATE orders SET updated_at=datetime('now') WHERE id=?").run(id);
  }
  const event = (id, kind, amount, notify) => history.record(id, kind, { amount }, notify);
  function propose(id, amount) {
    // Никогда не предлагаем доплату при неизвестном результате заказа
    // у поставщика, при нехватке баланса или второй раз после доплаты.
    const o = order.get(id);
    if (!eligible(o) || locked(id) || extra(id) || !Number.isSafeInteger(amount) || amount <= 0) return;
    set(id, 'draft', amount);
  }
  function display(o, admin = false) {
    const r = row(o.id);
    if (!r || (r.state === 'draft' && !admin)) return null;
    if (!['paid', 'returned'].includes(r.state) && !eligible(o)) return null;
    return { state: r.state, amount: r.amount, version: r.version };
  }
  function offer(id, version, current) {
    const { r } = verify(id, version, ['draft']);
    if (r.amount !== current) {
      if (current > 0) set(id, 'draft', current);
      else db.prepare("DELETE FROM order_adjustments WHERE order_id=? AND state='draft'").run(id);
      throw httpError(409, current > 0 ? 'Сумма изменилась. Проверьте новое предложение.' : 'Доплата уже не нужна. Повторите закупку.');
    }
    set(id, 'offered', current);
    event(id, 'offered', current);
  }
  function withdraw(id, version) {
    const { r } = verify(id, version, ['offered']);
    set(id, 'draft', r.amount);
    event(id, 'withdrawn', r.amount);
  }
  function accept(id, version, amount, current) {
    return inTx(() => {
      const { o, r } = verify(id, version, ['offered']);
      if (r.amount !== amount) throw httpError(409, 'Сумма доплаты не совпадает. Обновите страницу.');
      if (current <= 0) {
        db.prepare('DELETE FROM order_adjustments WHERE order_id=?').run(id);
        event(id, 'price_recovered', 0);
        return { paid: 0 };
      }
      if (current > amount) throw httpError(409, 'Снова изменилась цена. Деньги не списаны. Обратитесь в поддержку или запросите возврат.');
      if (current < amount) {
        set(id, 'offered', current);
        event(id, 'offer_reduced', current);
        return { changed: true };
      }
      balanceMove(o.user_id, -amount, 'supplement', id, 'Доплата по заказу');
      set(id, 'paid', amount);
      event(id, 'supplement_paid', amount);
      return { paid: amount };
    });
  }
  function requestRefund(id, version) {
    const { o, r } = verify(id, version, ['offered']);
    set(id, 'refund', r.amount);
    event(id, 'refund_requested', o.amount, 'refund');
  }
  function refunding(id, version) {
    const { o, r } = verify(id, version, ['refund']);
    set(id, 'refunding', r.amount);
    event(id, 'refund_started', o.amount);
  }
  // В одной транзакции со сменой статуса заказа. Даже при повторном
  // уведомлении платёжной системы возвращаем доплату один раз.
  function close(o) {
    const r = row(o.id);
    if (!r || ['returned', 'closed'].includes(r.state)) return 0;
    if (r.state === 'paid') {
      balanceMove(o.user_id, r.amount, 'supplement_return', o.id, 'Возврат доплаты');
      event(o.id, 'supplement_returned', r.amount);
    }
    set(o.id, r.state === 'paid' ? 'returned' : 'closed', r.amount);
    return r.state === 'paid' ? r.amount : 0;
  }
  return { row, locked, extra, verify, display, propose, offer, withdraw, accept, requestRefund, refunding, close };
}
