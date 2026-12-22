// Сводки CRM: источники, игры, путь покупателя, повторные покупки, выдача и поставщики. Здесь только счёт: данные на входе, строки на выходе.
// Люди и заказы считаются отдельно, у каждой доли есть числитель и знаменатель. Два правила дат:
// деньги — по дню, когда пришла оплата; доля оплативших — по дню оформления, с окном ожидания 7 дней.
import { totals } from './crm-money.mjs';
import { PAY_WINDOW, tryCat } from './crm-cases.mjs';
import { median, mskDay, sum } from './crm-text.mjs';
import { DIRECT, SERVICE, UNKNOWN } from './crm-visits.mjs';

const DAY = 864e5, MSK = 3 * 3600e3;
export const STEPS_SINCE = '2026-12-22'; // с этого дня сайт отмечает выбор пакета и переход к оплате
const uniq = (list, f) => new Set(list.map(f)).size;

// ───────── Источник ─────────
// Метка сайта (последний источник до заказа). Нет метки — Метрика по номеру посетителя: последний день посещений не позже заказа.
// Посещение видно, а перехода не было — прямой заход. Нет ни метки, ни посещения — неизвестно, и причина названа. model='label' — только метки.
export function sourcing({ sourceOf, who = null, model = '' }) {
  const real = g => g && ![DIRECT, UNKNOWN, SERVICE].includes(g) && !g.startsWith(DIRECT);
  return x => {
    const label = x.src ? sourceOf(x.src) : null, dark = by => ({ group: UNKNOWN, by });
    if (real(label)) return { group: label, by: 'label' };
    if (model === 'label') return dark('nolabel');
    if (!x.ym) return dark('none');
    if (!who) return dark('late');
    const day = mskDay(x.at), past = (who.get(x.ym) || []).filter(v => v.day <= day), came = [...new Set(past.filter(v => v.day === past.at(-1).day).map(v => v.group))];
    if (!came.length) return dark('unseen');
    const from = came.filter(g => real(g) || g === UNKNOWN);
    return !from.length ? { group: DIRECT, by: 'direct' } : from.length === 1 && real(from[0]) ? { group: from[0], by: 'metrika' } : dark('many');
  };
}

// ───────── Игры и источники ─────────
// Оформили — по дню заказа, оплаты и результат — по дню оплаты. Расход рекламы стоит только в строке источника: на товары его не делим.
export function tables(d, A, B, sourceOf) {
  const inside = t => t >= A && t < B, games = new Map(), sources = new Map();
  const row = (map, key) => map.get(key) || map.set(key, { regs: 0, ordered: new Set(), orders: 0, rows: [], blind: new Set() }).get(key);
  for (const p of d.people) {
    if (p.out) continue;
    if (inside(p.at)) row(sources, sourceOf(p).group).regs++;
    for (const b of p.all) if (inside(b.at)) {
      const s = row(sources, sourceOf(b).group);
      s.ordered.add(p.id); s.orders += b.lines.length;
      for (const l of b.lines) { const g = row(games, l.game); g.ordered.add(p.id); g.orders++; if (!b.ym) g.blind.add(p.id); }
    }
  }
  for (const r of d.rows) if (inside(r.paidAt)) { row(games, r.game).rows.push(r); row(sources, sourceOf(r).group).rows.push(r); }
  const pack = map => new Map([...map].map(([k, x]) => [k, { regs: x.regs, ordered: x.ordered.size, made: x.orders, blind: x.blind.size, ...totals(x.rows) }]));
  return { games: pack(games), sources: pack(sources) };
}

// ───────── Люди за период ─────────
// Строка на каждого, кто когда-либо платил. on — что с ним было в этом периоде: купил впервые или вернулся, купил дважды; пусто — в периоде не платил.
export function buyers(d, A, B) {
  const by = new Map();
  for (const r of d.rows) {
    if (r.dispute) continue;
    const x = by.get(r.uid) || by.set(r.uid, { uid: r.uid, first: Infinity, last: 0, buys: new Set(), now: new Set(), paid: 0 }).get(r.uid);
    x.first = Math.min(x.first, r.paidAt); x.last = Math.max(x.last, r.paidAt); x.buys.add(r.buy);
    if (r.paidAt >= A && r.paidAt < B) { x.now.add(r.buy); x.paid += r.paid + r.extra; }
  }
  return [...by.values()].map(x => ({ ...x, buys: x.buys.size, now: x.now.size, on: x.now.size ? [x.first < A ? 'back' : 'fresh', ...(x.now.size > 1 ? ['second'] : [])] : [] }));
}
export const joined = (d, A, B) => d.people.filter(p => !p.out && p.at >= A && p.at < B);
export function people(d, A, B) {
  const all = buyers(d, A, B), n = k => all.filter(x => x.on.includes(k)).length;
  return { regs: joined(d, A, B).length, buyers: all.filter(x => x.now).length, fresh: n('fresh'), back: n('back'), second: n('second'), all: all.length, again: all.filter(x => x.buys > 1).length };
}
// По неделе первой оплаты: сколько купили снова за 7 и 30 дней. Считаем только тех, у кого этот срок уже прошёл.
export function weeks(d, t) {
  const by = new Map();
  for (const r of d.rows) if (!r.dispute) by.set(r.uid, (by.get(r.uid) || new Map()).set(r.buy, Math.min(by.get(r.uid)?.get(r.buy) ?? Infinity, r.paidAt)));
  const out = new Map();
  for (const buys of by.values()) {
    const at = [...buys.values()].sort((a, b) => a - b), local = at[0] + MSK, day = Math.floor(local / DAY);
    const week = new Date((day - (day + 3) % 7) * DAY).toISOString().slice(0, 10); // понедельник
    const x = out.get(week) || out.set(week, { week, size: 0, d7: { of: 0, n: 0, wait: 0 }, d30: { of: 0, n: 0, wait: 0 } }).get(week);
    x.size++;
    for (const [k, n] of [['d7', 7], ['d30', 30]]) {
      if (t - at[0] < n * DAY) x[k].wait++;
      else { x[k].of++; if (at[1] - at[0] <= n * DAY) x[k].n++; }
    }
  }
  return [...out.values()].sort((a, b) => b.week.localeCompare(a.week)).slice(0, 12);
}

// ───────── Путь покупателя ─────────
// Заказы, оформленные за период, и что с ними стало за 7 дней: on — пройденные шаги, cat — чем кончилась неоплаченная попытка.
// Заказ отменил сам магазин, когда вышел срок счёта, — причина в счёте; отменил админ — так и пишем. Заказы, созданные админом, шагов не имеют: сайт они не проходили.
export const way = (d, A, B) => d.people.flatMap(p => p.out ? [] : p.all.filter(b => b.at >= A && b.at < B).map(b => {
  const paid = b.paid && b.paidAt - b.at <= PAY_WINDOW;
  return { p, b, cat: b.paid ? '' : b.open || b.gone ? tryCat(b.try) : 'canceled',
    on: b.manual ? [] : ['order', ...(b.paid || b.try.step >= 2 ? ['open'] : []), ...(paid ? ['paid'] : []), ...(paid && b.lines.every(l => !l.row || l.row.doneAt) ? ['done'] : [])] };
}));
// drops — причины, которые подтверждены событиями платёжки. Нет события — так и пишем.
export function path(d, A, B, seen = null) {
  const inside = t => t >= A && t < B, all = way(d, A, B), made = all.filter(x => x.on.length), at = k => made.filter(x => x.on.includes(k));
  const orders = list => sum(list, x => x.b.lines.length), persons = list => uniq(list, x => x.p.id), paid = at('paid'), late = made.filter(x => x.b.paid && !paid.includes(x));
  const steps = ['order', 'open', 'paid', 'done'].map(key => ({ key, people: persons(at(key)), orders: orders(at(key)) }));
  // Причины: по людям — чем кончилась покупка, по заказам — чем кончилась каждая попытка.
  const count = list => [...list.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map())].map(([cat, n]) => ({ cat, n })).sort((a, b) => b.n - a.n);
  const payers = new Set(paid.map(x => x.p.id)), stay = new Map();
  for (const { p, b } of made) if (!payers.has(p.id)) { const i = p.intents.find(i => i.tries.some(x => x.id === b.id)); if (i) stay.set(p.id, i.cat); }
  const blind = made.filter(x => !x.b.paid && x.b.try.state === 'UNREAD');
  const aside = d.people.flatMap(p => p.out ? p.all.filter(b => inside(b.at) && !b.manual).map(b => ({ p, b })) : []); // «Не клиент», заблокированные и боты без оплат
  const linked = seen?.clients ? uniq(made.filter(x => x.b.ym && seen.clients.has(x.b.ym)), x => x.p.id) : null;
  return { steps, unread: { people: persons(blind), orders: orders(blind) }, late: orders(late), wait: orders(made.filter(x => x.b.open && d.t - x.b.at < PAY_WINDOW)), manual: orders(all.filter(x => !x.on.length)),
    drops: { people: count([...stay.values()]), orders: count(made.filter(x => !x.b.paid).map(x => x.cat)) }, linked, out: { people: persons(aside), orders: orders(aside) },
    site: seen ? seen.people : null, page: seen?.gamePages ?? null, lot: seen?.steps ? seen.steps.get('lot') || 0 : null, pay: seen?.steps ? seen.steps.get('pay') || 0 : null };
}

// ───────── Выдача и поставщики ─────────
export const delivered = (d, A, B) => d.rows.filter(r => r.paidAt >= A && r.paidAt < B && r.doneAt && !r.dispute)
  .map(r => ({ id: r.id, uid: r.uid, title: r.title, paidAt: r.paidAt, ms: Math.max(0, r.doneAt - r.paidAt), exact: r.doneExact })).sort((a, b) => b.ms - a.ms);
export function deliveries(d, A, B) {
  const list = delivered(d, A, B);
  return { n: list.length, median: median(list.map(x => x.ms)), slow: list[0] || null, over: list.filter(x => x.ms > 30 * 60e3).length };
}
// Работа поставщика по событиям закупки: сколько закупок начали, сколько выполнено и как быстро, где зависло или не хватило денег.
export function suppliers(d, A, B, nameOf) {
  const out = new Map(), row = (map, key, x) => map.get(key) || map.set(key, { ...x, tries: 0, done: 0, times: [], fails: 0, slow: 0, funds: 0, back: 0, rows: [] }).get(key);
  const lots = new Map();
  for (const r of d.rows) {
    if (!(r.paidAt >= A && r.paidAt < B)) continue;
    const lot = sid => row(lots, [sid, r.game, r.pkg || r.title].join('|'), { sid, game: r.game, title: r.title });
    const both = (sid, f) => { if (sid) { f(row(out, sid, { sid, name: nameOf(sid) })); f(lot(sid)); } };
    let start = null, offers = [];
    for (const e of d.F.events.get(r.id) || []) {
      if (e.kind === 'quotes') offers = e.offers || [];
      else if (e.kind === 'exhausted' && e.reason === 'funds') both(offers.find(o => o.reason === 'funds')?.sid, x => x.funds++);
      else if (e.kind === 'start') { start = e; both(e.sid, x => x.tries++); }
      else if (e.kind === 'status' && e.status === 'completed' && start?.sid === e.sid) { both(e.sid, x => { x.done++; x.times.push(e.at - start.at); }); start = null; }
      else if (['declined', 'stock_wait', 'stopped'].includes(e.kind) || e.kind === 'status' && ['failed', 'cancelled', 'refunded'].includes(e.status)) {
        const sid = e.sid || start?.sid;
        both(sid, x => { e.kind === 'stock_wait' ? x.slow++ : x.fails++; });
        if (start?.sid === sid) start = null;
      }
    }
    if (r.supplier) both(r.supplier, x => { x.rows.push(r); if (r.back) x.back++; });
  }
  const pack = x => { const { times, rows, ...rest } = x, m = totals(rows); return { ...rest, median: median(times), longest: times.length ? Math.max(...times) : null, orders: m.orders, result: m.result, known: m.known }; };
  return [...out.values()].map(x => ({ ...pack(x), lots: [...lots.values()].filter(l => l.sid === x.sid).map(pack).sort((a, b) => b.tries - a.tries || b.result - a.result) })).sort((a, b) => b.tries - a.tries || b.result - a.result);
}

// ───────── Почему не сходится со «Статистикой» ─────────
// Там — все оплаченные заказы по дню оформления, вместе с проверочными. Каждый лишний или недостающий заказ отнесён к одной причине.
export function reconcile(d, A, B) {
  const inside = t => t >= A && t < B, here = new Map(), there = new Map();
  for (const r of d.allRows) if (!r.dispute && inside(r.paidAt) && !d.skip.has(r.uid)) here.set(r.id, { sum: r.paid + r.extra, row: r });
  for (const o of d.statOrders) if (inside(o.at)) there.set(o.id, o);
  const why = new Map(), add = (key, n, s) => { const x = why.get(key) || why.set(key, { key, orders: 0, sum: 0 }).get(key); x.orders += n; x.sum += s; };
  for (const [id, x] of here) if (!there.has(id)) add(x.row.full ? 'refund' : 'paidnow', 1, x.sum);
  for (const [id, o] of there) if (!here.has(id)) add(o.admin || o.test ? 'admin' : d.skip.has(o.uid) ? 'skip' : 'paidother', -1, -o.sum);
  return { orders: there.size, paid: sum([...there.values()], o => o.sum), diff: [...why.values()].filter(x => x.orders || x.sum) };
}
