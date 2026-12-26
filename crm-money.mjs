// Деньги CRM: каждая оплата — строка в целых копейках, любой итог — сумма строк, округляется только показ.
// Дата строки — день, когда пришли деньги (в «Статистике» — день оформления). Неизвестная закупка нулём не считается:
// такая оплата остаётся в обороте, а в результат не входит, и рядом видно, сколько таких.
import { OWN_PAYMENT } from './crm-facts.mjs';

export const PAID = new Set(['paid', 'processing', 'done']);
const kop = v => Math.round(Number(v) * 100);
const ms = s => s ? Date.parse(String(s).replace(' ', 'T') + 'Z') : 0;
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
// Разделить сумму по строкам пропорционально весу, не потеряв копеек.
function spread(total, list, weight) {
  let left = total, rest = sum(list, weight);
  return list.map(r => { const part = rest ? Math.round(left * weight(r) / rest) : 0; left -= part; rest -= weight(r); return part; });
}

export function createMoney({ db, feePct, rate }) {
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const map = (rows, key, f = x => x) => new Map(rows.map(r => [r[key], f(r)]));

  // F — факты об оплате и выдаче (crm-facts.mjs). Без админов и проверочных оплат.
  // free — заказ на 0 ₽ (приз или оплата бонусами): выдачи он ждёт наравне с остальными, а в деньги не входит.
  function rows(F) {
    const usd = rate();
    const extra = map(all(`SELECT order_id id, amount FROM order_adjustments WHERE state='paid'`), 'id', r => kop(r.amount));
    const extraAt = map(all(`SELECT ref id, created_at at FROM balance_tx WHERE kind='supplement'`), 'id', r => ms(r.at));
    const reward = map(all(`SELECT order_id id, amount FROM ref_rewards WHERE state IN ('hold','available')`), 'id', r => kop(r.amount));
    const returned = map(all('SELECT order_id id, amount FROM cart_refunds WHERE confirmed=1'), 'id', r => r.amount); // уже в копейках
    const carts = map(all('SELECT id, paid_at FROM cart_payments WHERE paid_at IS NOT NULL'), 'id', r => ms(r.paid_at));
    const spent = map(all(`SELECT ref id, MIN(created_at) at FROM balance_tx WHERE kind='order' GROUP BY ref`), 'id', r => ms(r.at));
    const toBalance = new Set(all(`SELECT ref id FROM balance_tx WHERE kind='refund'`).map(r => r.id));
    // Активация на сайте: шаг и с какого времени она у поставщика (updated_at меняется при каждом опросе).
    const act = map(all('SELECT order_id id, kind, state, info, created_at at FROM activations'), 'id', r => { let i = {}; try { i = JSON.parse(r.info) || {}; } catch {} return { kind: r.kind, state: r.state, since: i.since || ms(r.at) }; });
    const adjust = map(all('SELECT order_id id, state FROM order_adjustments'), 'id', r => r.state);
    const out = [];
    for (const o of all(`SELECT o.* FROM orders o JOIN users u ON u.id=o.user_id WHERE u.is_admin=0
      AND COALESCE(o.payment_id,'') NOT LIKE 'test-%' ORDER BY o.created_at, o.rowid`)) {
      const inv = F.byId.get(o.payment_id), log = F.log.get(o.id) || [], ev = F.events.get(o.id) || [];
      const free = !(o.amount > 0), good = PAID.has(o.status), noted = log.find(x => PAID.has(x.status) && !PAID.has(x.was))?.at;
      const took = inv?.state === 'PAID' || inv?.state === 'REFUNDED' || spent.has(o.id) || !!noted;
      if (!good && (free || !took)) continue;
      const manual = String(o.payment_id || '').startsWith('manual-'), at = ms(o.created_at);
      // Когда пришли деньги: точнее всех знает платёжка, потом журналы магазина.
      const [paidAt, paidBy] = [[inv?.paidAt, 'gateway'], [noted, 'log'], [ev.find(e => e.kind === 'paid')?.at, 'log'], [carts.get(o.cart_id), 'log'],
        [o.ny_paid_at, 'log'], [spent.get(o.id), 'balance'], [manual ? at : 0, 'manual'], [at, 'order']].find(x => x[0] > 0);
      const done = [log.find(x => x.status === 'done')?.at, ms(o.code_set_at), ev.find(e => e.kind === 'status' && e.status === 'completed' && !e.missingCode)?.at,
        ev.find(e => e.kind === 'manual_status' && e.status === 'done')?.at].filter(x => x >= paidAt - 60e3).sort((a, b) => a - b)[0];
      const paid = kop(o.amount), more = extra.get(o.id) || 0;
      // Возврат: заказ закрыт как возврат, деньги вернулись на баланс или платёжка вернула всё либо часть.
      // undone — вернули в кабинете платёжки, а заказ об этом не знает: денег у магазина уже нет, что бы ни говорил статус.
      const undone = good && inv?.state === 'REFUNDED', full = undone || !good && (o.status === 'refunded' || inv?.state === 'REFUNDED' || toBalance.has(o.id));
      const back = full ? paid + (undone ? 0 : more) : Math.min(paid, returned.get(o.id) || (o.cart_id ? 0 : Math.max(inv?.partial || 0, kop(o.ny_returned || 0))));
      const bought = o.sup_status === 'completed';
      const price = o.sup_cost_rub != null ? kop(o.sup_cost_rub) : o.sup_cost_usd != null ? kop(o.sup_cost_usd * usd) : null;
      // Вернули деньги, а товар так и не закупили — закупка действительно ноль.
      const never = full && !bought && !o.code && !o.sup_order_id;
      const cost = bought ? price : never ? 0 : null;
      const inner = manual || ['BALANCE', 'BONUS', 'GIFT'].includes(o.pay_method) || String(o.payment_id || '').startsWith('balance');
      out.push({
        id: o.id, cart: o.cart_id, buy: o.cart_id || o.id, uid: o.user_id, game: o.game_id, pkg: o.package_id || '', title: o.title, status: o.status,
        at, paidAt, paidBy, doneAt: done || (o.status === 'done' ? Math.max(paidAt, ms(o.updated_at)) : 0), doneExact: !!done,
        paid, free, extra: more, extraAt: more ? extraAt.get(o.id) || 0 : 0, back, full, undone, payFee: kop(o.pay_fee || 0), discount: kop(o.discount || 0), friend: kop(o.ref_disc || 0), bonus: kop(o.ny_bonus || 0),
        fee: inner ? 0 : Math.round(paid * feePct(o.pay_method) / 100), feeBy: inner ? 'none' : 'rate', reward: reward.get(o.id) || 0,
        cost, costBy: cost == null ? null : never ? 'none' : o.sup_cost_rub != null ? 'purchase' : 'rate', usd: o.sup_cost_usd,
        supplier: bought ? o.sup_supplier || null : null, tried: o.sup_supplier || null, manual, method: o.pay_method || null, src: o.src, ym: o.ym_uid || null,
        payment: o.payment_id || null, dispute: !good && !full, supStatus: o.sup_status || '', act: act.get(o.id)?.state || '', actKind: act.get(o.id)?.kind || '', actAt: act.get(o.id)?.since || 0, adjust: adjust.get(o.id) || '',
      });
    }
    // Точная комиссия — разница между списанным и зачисленным. У корзины счёт один на все строки: делим по суммам, без потерянных копеек.
    const bills = new Map();
    for (const r of out) if (r.feeBy === 'rate' && r.payment) bills.set(r.payment, [...(bills.get(r.payment) || []), r]);
    for (const [id, list] of bills) {
      const i = F.byId.get(id);
      if (!i) continue;
      // Корзину вернули частично в кабинете платёжки: свои возвраты магазин знает по строкам, остальное делим по суммам.
      const open = list.filter(r => r.cart && !r.full), more = Math.min((i.partial || 0) - sum(list, r => returned.get(r.id) || 0), sum(open, r => r.paid - r.back));
      if (open.length && more > 0) spread(more, open, r => r.paid - r.back).forEach((part, k) => { open[k].back += part; });
      if (i.revenue == null || i.charged == null || !['PAID', 'REFUNDED'].includes(i.state) || i.charged !== sum(list, r => r.paid)) continue;
      // После возврата платёжка может уменьшить и зачисленное. Тогда разница — это комиссия вместе с возвратом: берём то, что похоже на ставку.
      const raw = i.charged - i.revenue, net = raw - (i.state === 'REFUNDED' ? i.charged : i.partial || 0), rough = sum(list, r => r.fee);
      const fee = net >= 0 && Math.abs(net - rough) < Math.abs(raw - rough) ? net : raw;
      spread(fee, list, r => r.paid).forEach((part, k) => { list[k].fee = part; list[k].feeBy = 'gateway'; });
    }
    for (const r of out) r.result = r.cost == null || r.dispute ? null : r.paid + r.extra - r.back - r.fee - r.reward - r.cost;
    return out;
  }

  // Что куплено про запас и ещё не продано: деньги поставщику ушли, но к заказам периода не относятся.
  const spare = () => all(`SELECT origin_order id, title, cost_rub cost, s.status, s.supplier, s.created_at at FROM supplier_code_stock s JOIN orders o ON o.id=s.origin_order
    WHERE s.status IN ('waiting','ready','review')`).map(r => ({ ...r, cost: kop(r.cost), at: ms(r.at) }));
  // Пополнения баланса — деньги покупателей, а не выручка: в оборот попадут, когда за них купят товар.
  function topups(F, A, B) {
    const list = all(`SELECT t.* FROM topups t JOIN users u ON u.id=t.user_id WHERE t.status='paid' AND u.is_admin=0`).filter(t => F.byId.get(t.payment_id)?.state !== 'REFUNDED')
      .map(t => ({ at: F.byId.get(t.payment_id)?.paidAt || ms(t.paid_at), sum: kop(t.amount), paid: kop(t.total) })).filter(t => t.at >= A && t.at < B);
    return { n: list.length, sum: sum(list, t => t.sum), paid: sum(list, t => t.paid) };
  }
  // Призы и заказы за бонусы: оплаты нет, а закупка есть.
  const gifts = (A, B) => {
    const list = all(`SELECT o.sup_cost_rub rub, o.sup_cost_usd usd, o.created_at at FROM orders o JOIN users u ON u.id=o.user_id WHERE u.is_admin=0 AND o.amount=0 AND o.sup_status='completed'`)
      .filter(o => ms(o.at) >= A && ms(o.at) < B);
    return { n: list.length, cost: sum(list, o => o.rub != null ? kop(o.rub) : kop((o.usd || 0) * rate())) };
  };
  return { rows, spare, topups, gifts };
}

// Итог по строкам. result — только по заказам с известной закупкой; unknown — остальные, чтобы их не потерять.
export function totals(rows) {
  const count = rows.filter(r => !r.dispute), known = count.filter(r => r.result != null), blind = count.filter(r => r.result == null);
  return {
    orders: count.length, buys: new Set(count.map(r => r.buy)).size, buyers: new Set(count.map(r => r.uid)).size,
    paid: sum(count, r => r.paid + r.extra), back: sum(count, r => r.back), backs: count.filter(r => r.back).length,
    feeAll: sum(count, r => r.fee), fee: sum(known, r => r.fee), reward: sum(known, r => r.reward), cost: sum(known, r => r.cost), result: sum(known, r => r.result),
    known: known.length, knownPaid: sum(known, r => r.paid + r.extra), knownBack: sum(known, r => r.back),
    unknown: { orders: blind.length, paid: sum(blind, r => r.paid + r.extra), waiting: blind.filter(r => r.status === 'paid' || r.status === 'processing').length },
    feeExact: known.filter(r => r.feeBy !== 'rate').length, costRate: known.filter(r => r.costBy === 'rate').length,
    dispute: { orders: rows.length - count.length, paid: sum(rows.filter(r => r.dispute), r => r.paid) },
  };
}

// Вклад каждого ключа в результат. Разрезы независимы: одна продажа стоит и в своей игре, и в своём источнике, складывать их нельзя.
export function split(rows, key) {
  const by = new Map();
  for (const r of rows) { const k = key(r); by.set(k, [...(by.get(k) || []), r]); }
  return [...by].map(([k, list]) => ({ key: k, ...totals(list) }));
}
// Что изменилось: разница результата с прошлым периодом по тому же разрезу, сначала самая заметная.
export function shift(cur, prev, key) {
  const a = new Map(split(cur, key).map(x => [x.key, x])), b = new Map(split(prev, key).map(x => [x.key, x]));
  return [...new Set([...a.keys(), ...b.keys()])].map(k => ({ key: k, cur: a.get(k)?.result || 0, prev: b.get(k)?.result || 0, delta: (a.get(k)?.result || 0) - (b.get(k)?.result || 0),
    orders: a.get(k)?.orders || 0, was: b.get(k)?.orders || 0 })).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta) || String(x.key).localeCompare(String(y.key)));
}
// Крупнейшая продажа по результату: насколько итог держится на ней одной.
export function biggest(rows) {
  const known = rows.filter(r => r.result != null);
  return known.length ? known.reduce((a, b) => b.result > a.result ? b : a) : null;
}
