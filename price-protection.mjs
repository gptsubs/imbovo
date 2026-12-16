// Покупатель платит в целых рублях. Процент магазина считается со всей
// суммы платежа, включая добавленную покупателю комиссию.
export const buyerFee = (price, pct) => pct > 0 ? Math.ceil(price * pct / 100) : 0;
export const proceeds = (amount, shopPct) => amount * (100 - shopPct) / 100;
export const covers = (net, cost) => net + 1e-9 >= cost;

// Ищем наименьшую цену с учётом ступенек округления. Деление на коэффициент
// и последующий ceil иногда завышают её на рубль.
export function minimumPrice(cost, buyerPct, shopPct) {
  if (!(cost > 0 && Number.isFinite(cost) && buyerPct >= 0 && Number.isFinite(buyerPct)
      && shopPct >= 0 && shopPct < 100)) throw new RangeError('Не удалось рассчитать стоимость');
  let lo = 1, hi = Math.ceil(cost * 100 / (100 - shopPct));
  if (!Number.isSafeInteger(hi)) throw new RangeError('Цена вне диапазона');
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (covers(proceeds(mid + buyerFee(mid, buyerPct), shopPct), cost)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// Прежде чем поднимать цену, проверяем резерв. Сортировку самой закупки
// по долларам не меняем. Без денег у всех остаётся ручная выдача с
// пополнением баланса, поэтому берём лучший из имеющихся прайсов.
export function cheapestCost(offers) {
  const known = offers.filter(x => Number.isFinite(x.costRub) && x.costRub > 0 && !x.error);
  const funded = known.filter(x => x.payable === true);
  return (funded.length ? funded : known).reduce((a, x) => !a || x.costRub < a.costRub ? x : a, null);
}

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
  const save = db.prepare(`INSERT INTO price_floors (lot,cost,sid,at,source) VALUES (?,?,?,?,?)
    ON CONFLICT(lot) DO UPDATE SET cost=excluded.cost,sid=excluded.sid,at=excluded.at,source=excluded.source
    WHERE excluded.at>price_floors.at OR (excluded.at=price_floors.at AND
      (excluded.cost<>price_floors.cost OR excluded.sid<>price_floors.sid OR excluded.source<>price_floors.source))`);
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
