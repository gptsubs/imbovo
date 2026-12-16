// Каталог конкретного зеркала. Остаток товара с входом в аккаунт
// не означает, что его можно выдать по нику. Запросов на покупку нет.
const products = [
  [2, 'x1 Brawl Pass', 'bp_gift'], [12, 'Brawl Pass Plus', 'bp_plus'], [20, 'Pro Pass', 'pro_pass'],
  ...[33, 88, 187, 360, 1045, 2200, 3000, 4400].map((n, i) => [26 + i, String(n), 'g' + n]),
];

export function brawlInventory(data) {
  if (!data.categories?.some(c => c.id === 1 && c.name === 'Brawl Stars') || !Array.isArray(data.items)) {
    throw Error('Не удалось сверить категорию');
  }
  return products.map(([id, name, pkg]) => {
    const matches = data.items.filter(p => p.id === id);
    const item = matches[0], gift = id === 2 || id === 12;
    if (matches.length !== 1 || item.category_id !== 1 || item.name !== name || item.currency !== 'RUB'
      || !Number.isSafeInteger(item.price_minor) || item.price_minor < 1 ||
      !Number.isSafeInteger(item.available_quantity) || item.available_quantity < 0) return { id, pkg, gift, unknown: true };
    const desc = String(item.description || '').replace(/<[^>]*>/g, '');
    return { id, pkg, gift, cost: item.price_minor / 100, stock: item.available_quantity,
      login: /выхожу с аккаунта|прошу у вас код/i.test(desc), mismatch: id === 2 && /pass\s+plus/i.test(desc),
      warning: gift && /отката.{0,30}5\s*[-–]\s*8\s*%/i.test(desc) };
  });
}

export function createBrawlInventory(key, request = fetch) {
  let result, pending, at = 0;
  return async function read(force = false) {
    if (!key) return null;
    if (pending) return pending;
    if (result && Date.now() - at < (force || result.error ? 60_000 : 15 * 60_000)) return result;
    pending = (async () => {
      try {
        const r = await request('https://gordstore.vip/api/v1/catalog?currency=RUB', {
          method: 'GET', headers: { 'X-API-Key': key }, signal: AbortSignal.timeout(8000), redirect: 'error',
        });
        if (!r.ok) throw Error('Нет ответа');
        const items = brawlInventory(await r.json());
        result = { items, checkedAt: new Date().toISOString() };
      } catch {
        result = { error: true, items: [], checkedAt: new Date().toISOString() };
      } finally { at = Date.now(); }
      return result;
    })().finally(() => { pending = null; });
    return pending;
  };
}
