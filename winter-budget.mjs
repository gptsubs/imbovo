import { CAP, IT, TIERS } from './winter-rules.mjs';

export const EVENT_BUDGET = 30_000;
const LEVELS = [50,75,90];
const cents = v => Math.round(v*100);
const rub = k => (k/100).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';

// В расчёте копейки. Стоимость исполненной закупки заменяет оценку, а не
// прибавляется к ней. Скидка переходит из кошелька в резерв заказа и далее в расход.
export function createWinterBudget({db,clock,quote,rate,sendNotice}) {
  const prizes = db.prepare("SELECT id,user_id,origin,item,price,state FROM ny_awards WHERE state<>'returned' AND item<>'key'");
  const orders = db.prepare('SELECT ny_award,status,sup_status,sup_cost_rub,sup_cost_usd FROM orders WHERE ny_award IS NOT NULL');
  const pending = db.prepare('SELECT user_id,tier FROM ny_gifts WHERE chosen IS NULL');
  const credits = db.prepare('SELECT coalesce(sum(remaining),0) total FROM ny_credits WHERE expires>?');
  const uses = db.prepare(`SELECT status,sum(ny_bonus) total FROM orders
    WHERE ny_bonus>0 AND status IN ('pending','paid','processing','done') GROUP BY status`);
  const notices = db.prepare('SELECT * FROM ny_budget_notices ORDER BY percent');
  const enqueue = db.prepare('INSERT OR IGNORE INTO ny_budget_notices(percent,amount,created) VALUES(?,?,?)');
  const claim = db.prepare(`UPDATE ny_budget_notices SET retry_at=? WHERE sent IS NULL AND retry_at<=? RETURNING percent,amount`);
  const delivered = db.prepare('UPDATE ny_budget_notices SET sent=? WHERE percent=?');
  function snapshot() {
    const now=clock(), parts=new Map(), limits=new Map(), costs=new Map();
    const by={gift:0,shop:0,super:0,bonus:0,open:0};
    let actual=0;
    function unit(it) {
      if (!costs.has(it)) {
        const q=it.gameId ? quote?.(it) : null; // у бонусов на счёт закупки нет
        costs.set(it, cents(Number.isFinite(q) && q>0 ? q : it.v/(it.quantity || 1)));
      }
      return costs.get(it);
    }
    for (const o of orders.all()) {
      if (!parts.has(o.ny_award)) parts.set(o.ny_award,[]);
      parts.get(o.ny_award).push(o);
    }
    for (const a of prizes.all()) {
      limits.set(a.user_id,(limits.get(a.user_id)||0)+a.price);
      const it=IT[a.item];
      if (!it || it.g==='bal') {
        // У выданного бонуса источник учёта — остаток и оплаченные им заказы.
        if (a.state!=='issued') by.bonus+=cents(a.price);
        continue;
      }
      const rows=parts.get(a.id) || [];
      let amount=0;
      for (const order of rows) {
        const recorded=order.sup_cost_rub || (order.sup_cost_usd && order.sup_cost_usd*rate?.());
        const ok=Number.isFinite(recorded) && recorded>0 && !['failed','cancelled','refunded'].includes(order.sup_status);
        const cost=ok ? cents(recorded) : unit(it);
        if (ok && (order.sup_status==='completed' || order.status==='done')) actual+=cost;
        amount+=cost;
      }
      by[a.origin]+=amount+Math.max(0,it.quantity-rows.length)*unit(it);
    }
    by.bonus+=cents(credits.get(now).total);
    for (const row of uses.all()) {
      by.bonus+=cents(row.total);
      if (row.status!=='pending') actual+=cents(row.total);
    }
    for (const g of pending.all()) {
      const left=Math.max(0,CAP-(limits.get(g.user_id)||0));
      const variants=TIERS[g.tier].items.map(id=>IT[id]).filter(it=>it.v<=left);
      by.open+=variants.length ? Math.max(...variants.map(it=>unit(it)*(it.quantity||1))) : cents(left);
    }
    const total=Object.values(by).reduce((a,b)=>a+b,0);
    const history=notices.all();
    return {limit:EVENT_BUDGET,total:total/100,actual:actual/100,reserved:(total-actual)/100,
      by:Object.fromEntries(Object.entries(by).map(([k,v])=>[k,v/100])),configured:!!sendNotice,
      alerts:LEVELS.map(percent=>{
        const row=history.find(x=>x.percent===percent);
        return {percent,threshold:EVENT_BUDGET*percent/100,created:row?.created,sent:row?.sent};
      })};
  }
  async function notify() {
    const now=clock(), b=snapshot(), total=cents(b.total);
    for (const a of b.alerts) {
      if (a.created==null && total>=cents(a.threshold)) enqueue.run(a.percent,total,now);
    }
    if (!sendNotice) return;
    // Одна отправка при пересечении нескольких порогов. Аренда переживает
    // конкурентные тики, неудачная отправка не отменяет выдачу участнику.
    const queue=claim.all(now+120000,now).sort((a,b)=>a.percent-b.percent);
    if (!queue.length) return;
    const marks=queue.map(q=>q.percent+'%').join(', ');
    const peak=Math.max(...queue.map(q=>q.amount));
    const text=[`Vaigame · Новогодняя акция · достигнут порог бюджета ${marks}`,
      `На момент срабатывания — ${rub(peak)} из ${rub(cents(b.limit))}.`,
      `Сейчас учтено ${rub(total)}, в том числе исполнено ${rub(cents(b.actual))}, в резерве ${rub(cents(b.reserved))}.`,
      total>cents(b.limit) ? 'Превышение — '+rub(total-cents(b.limit))+'.' : 'Свободно — '+rub(cents(b.limit)-total)+'.',
      'Проверьте раздел «Ивент» в админке. Выдача продолжается.'].join('\n');
    await sendNotice(text);
    for (const q of queue) delivered.run(clock(),q.percent);
  }
  return {snapshot,notify};
}
