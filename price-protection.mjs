// Покупатель платит в целых рублях. Процент магазина считается со всей
// суммы платежа, включая добавленную покупателю комиссию.
export const buyerFee = (price, pct) => pct > 0 ? Math.ceil(price * pct / 100) : 0;
export const proceeds = (amount, shopPct) => amount * (100 - shopPct) / 100;
export const covers = (net, cost) => net + 1e-9 >= cost;

// Ищем наименьшую цену с учётом ступенек округления. Деление на коэффициент
// и последующий ceil иногда завышают её на рубль. Комиссию покупателя берём
// округлённой вниз: в корзине её считают с общей суммы и делят между товарами.
export function minimumPrice(cost, buyerPct, shopPct) {
  if (!(cost > 0 && Number.isFinite(cost) && buyerPct >= 0 && Number.isFinite(buyerPct)
      && shopPct >= 0 && shopPct < 100)) throw new RangeError('Не удалось рассчитать стоимость');
  let lo = 1, hi = Math.ceil(cost * 100 / (100 - shopPct));
  if (!Number.isSafeInteger(hi)) throw new RangeError('Цена вне диапазона');
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (covers(proceeds(mid + Math.floor(mid * buyerPct / 100), shopPct), cost)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// Пополнение на свою сумму (Steam): сумма × курс валюты кошелька × наценка, но не дешевле закупки. region.low — сколько рублей
// брать за единицу валюты, чтобы после комиссии хватило поставщику. Большую сумму за один раз продают не все, поэтому это
// ступени: [[15000, 1.03], [null, 1.04]] — до 15 000 и дальше. Та же формула — steamPrice в public/po.js.
export function topupPrice(sum, region, fee = 0) {
  const price = !region || region.cur === 'RUB' ? Math.round(sum * (1 + fee / 100)) : Math.ceil(sum * region.rate * (1 + fee / 100));
  return Math.max(price, Math.ceil(sum * (region?.low?.find(([max]) => !max || sum <= max)?.[1] || 0)));
}
// costs — закупка единицы валюты у каждого поставщика, fees — комиссии [покупателя, магазина] по способам оплаты, %.
// Самую дешёвую закупку берём с запасом 1 %: между оформлением и закупкой курс успевает сдвинуться, а убыточную закупку магазин
// не начинает. И цена не ниже, чем у остальных: самый дешёвый пропадёт — заказ выполнит следующий.
// Кто дороже лучшего больше чем на 5 %, не в счёт: за чужой сбой в прайсе покупатель не платит.
export function topupLow(costs, fees) {
  const best = Math.min(...costs), cost = Math.max(best * 1.01, ...costs.filter(x => x <= best * 1.05));
  return Math.ceil(Math.max(...fees.map(([buyer, shop]) => cost / ((1 + buyer / 100) * (1 - shop / 100)))) * 1e6) / 1e6;
}

// offers — [закупка единицы валюты, сколько продаёт за один раз (null — без предела)] у каждого поставщика.
// Считаем по тем, кто продаёт такую сумму, а если её не продаёт никто — по всем.
export function topupSellers(offers, sum) {
  const able = offers.filter(([, max]) => !max || sum <= max);
  return (able.length ? able : offers).map(([cost]) => cost);
}
export function topupSteps(offers, fees) {
  const limits = [...new Set(offers.map(([, max]) => max || Infinity))].sort((a, b) => a - b);
  return limits.map((max, i) => [i < limits.length - 1 ? max : null, topupLow(topupSellers(offers, max), fees)]);
}

// Один порядок для витрины, админки и закупки. Средства влияют только
// на выбор между предложениями с одинаковой фактической себестоимостью.
export function rankedOffers(offers) {
  const funded = x => x.payable === true ? 2 : x.payable === false ? 0 : 1;
  return offers.filter(x => !x.error && x.available !== false && x.ready !== false && Number.isFinite(x.costRub) && x.costRub > 0)
    .sort((a, b) => a.costRub - b.costRub || funded(b) - funded(a)
      || String(a.sid || '').localeCompare(String(b.sid || '')));
}

export function cheapestCost(offers) {
  return rankedOffers(offers)[0] || null;
}

// Сравниваем суммы к списанию после округления поставщиком. Исходную
// десятичную строку оставляем для totalPrice в запросе FoxReload.
// other — второй кошелёк: в дешёвом денег не хватает, а в нём хватает. Платим из него (asPaid),
// иначе от движения курса заказы встали бы при полном кошельке.
export function foxPayment(usd, rub, rate, balances) {
  const ways = ['usd', 'rub'].map(cur => {
    const total = cur === 'usd' ? usd : rub;
    const costRub = cur === 'usd' ? Number(total) * rate : Number(total);
    return { cur, total, costRub, cmpUsd: cur === 'usd' ? Number(total) : costRub / rate,
      payable: balances?.[cur] == null ? null : balances[cur] >= Number(total) };
  });
  const best = cheapestCost(ways);
  const other = best?.payable === false && ways.find(x => x.payable && x.costRub > 0);
  return other ? { ...best, other } : best;
}
export const asPaid = quotes => quotes.map(q => q.other || q);

const DAY = 86400_000;
const keyOf = (game, pkg) => game + '|' + pkg;
const finite = n => Number.isFinite(n) ? n : null;

export function createPriceBook(db) {
  // Отдельно от ручных цен. Перезапуск не снимает защиту, а снятие защиты
  // никогда не восстанавливает поверх свежей правки старый прайс.
  db.exec(`
    CREATE TABLE IF NOT EXISTS price_floors (
      lot TEXT PRIMARY KEY, cost REAL NOT NULL, sid TEXT NOT NULL, at INTEGER NOT NULL, source TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS supplier_prices (
      lot TEXT NOT NULL, sid TEXT NOT NULL, since INTEGER NOT NULL, seen INTEGER NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(lot,sid,since)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS supplier_prices_seen ON supplier_prices(seen);
  `);
  // Прайсы загружаются в разном порядке. Смена победителя среди свежих
  // предложений каталога обновляет порог даже при более ранней метке цены.
  // Время последней проверки не откатываем. Котировку заказа может заменить
  // только более свежий прайс или другая проверка заказа.
  const save = db.prepare(`INSERT INTO price_floors (lot,cost,sid,at,source) VALUES (?,?,?,?,?)
    ON CONFLICT(lot) DO UPDATE SET cost=excluded.cost,sid=excluded.sid,
      at=MAX(price_floors.at,excluded.at),source=excluded.source
    WHERE excluded.at>price_floors.at
      OR (excluded.source='catalog' AND price_floors.source='catalog' AND excluded.sid<>price_floors.sid)
      OR (excluded.at=price_floors.at AND (price_floors.source='catalog' OR excluded.source<>'catalog')
          AND (excluded.cost<>price_floors.cost OR excluded.sid<>price_floors.sid OR excluded.source<>price_floors.source))`);
  const remove = db.prepare('DELETE FROM price_floors WHERE lot=?');
  const get = db.prepare('SELECT * FROM price_floors WHERE lot=?');
  const all = db.prepare('SELECT * FROM price_floors');
  const insert = db.prepare('INSERT INTO supplier_prices(lot,sid,since,seen,data) VALUES(?,?,?,?,?)');
  const touch = db.prepare('UPDATE supplier_prices SET seen=? WHERE lot=? AND sid=? AND since=?');
  const last = db.prepare('SELECT since,seen,data FROM supplier_prices WHERE lot=? AND sid=? ORDER BY since DESC LIMIT 1');
  const prune = db.prepare('DELETE FROM supplier_prices WHERE seen < ?');
  const timeline = db.prepare(`SELECT sid,since,seen,data FROM supplier_prices WHERE lot=? AND seen>=?
    ORDER BY since DESC, sid LIMIT 501`);
  let prunedAt = 0;
  function record({ lot, sid, at, usd, rub, cost, currency, rate, available, payable, retail, source }) {
    // Никаких произвольных полей из API или заказа. Храним обе цены FoxReload,
    // чтобы можно было отличить смену валюты списания от изменения прайса.
    const data = JSON.stringify({ usd: finite(usd), rub: finite(rub), cost: finite(cost),
      currency: currency === 'rub' || currency === 'usd' ? currency : null, rate: finite(rate),
      available: available ?? null, payable: payable ?? null, retail: finite(retail),
      source: ['quote', 'archive'].includes(source) ? source : 'catalog' });
    const prev = last.get(lot, sid);
    if (prev && prev.seen >= at) return;
    if (prev && prev.data === data && at - prev.seen < 3 * 3600_000) touch.run(at, lot, sid, prev.since);
    else insert.run(lot, sid, at, at, data);
  }
  return {
    keyOf, record,
    current: (game, pkg) => get.get(keyOf(game, pkg)),
    floors: () => new Map(all.all().map(row => [row.lot, row])),
    clear: (game, pkg) => remove.run(keyOf(game, pkg)),
    update(game, pkg, candidate, at, source) {
      if (!candidate || !(candidate.costRub > 0) || !Number.isFinite(candidate.costRub)) return;
      save.run(keyOf(game, pkg), candidate.costRub, candidate.sid, at, source);
    },
    prune(now) {
      if (now - prunedAt < DAY) return;
      prune.run(now - 90 * DAY);
      prunedAt = now;
    },
    history(lot, now = Date.now()) {
      const entries = timeline.all(lot, now - 90 * DAY);
      return { more: entries.length > 500, entries: entries.slice(0, 500).map(({ data, ...row }) => ({ ...row, ...JSON.parse(data) })) };
    },
  };
}
