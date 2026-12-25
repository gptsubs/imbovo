// Курс доллара и пополнение Steam целиком: биржа → цена на сайте → заказ → оплата → закупка.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sbp, steamShop, TOPUP } from './steam-shop.mjs';

const shop = await steamShop();
test.after(shop.close);
const { boss, ann, sql, region, price, look, row, state } = shop;

test('Цен поставщиков ещё не видели: пополнение уже не продаём один к одному', async () => {
  await shop.until(async () => (await region('USD'))?.rate === 86, 'курс не загрузился');
  sql(`DELETE FROM settings WHERE key='topup_costs'`);
  // 1000 ₽ по курсу поставщика — $12,20, по нашему — 1049 ₽: столько стоит без его скидки, и ещё 1 % запаса.
  assert.equal(await price(), 1061);
  await ann('orders', { ...TOPUP, expectedTotal: 1040 }, 'PRICE_CHANGED');
});

test('Себестоимость считаем по бирже, пополнение не дешевле закупки', async () => {
  const d = await look();
  assert.deepEqual([d.rate, d.autoRate, d.rateSource, d.exchange.last, d.exchange.fee, d.exchange.error], [86, 86, 'exchange', 86, 0, null]);
  // 1000 ₽ / 82 × 0,97 = $11,83, по 86 ₽ — 1017 ₽: один к одному было бы в минус.
  const ru = row(d, 'RUB');
  assert.deepEqual([ru.costRub, ru.facePrice, ru.price, await price()], [1017, 1000, 1030, 1030]);
  assert.ok(ru.profitRub > 0 && ru.profitRub < 15, String(ru.profitRub));
  assert.equal((await region('USD')).rate, 86);
  assert.equal((await region('KZT')).rate, +(86 / 460).toFixed(6));
  assert.equal(row(d, 'USD').price, 860, 'доллары продаём по курсу: он и так выше закупки');
  assert.equal((await region('USD')).low, undefined, 'порог, который ни на что не влияет, в открытом каталоге не видно');
  // Готовая страница, которую отдаёт сервер, показывает то же самое.
  const page = await shop.page('/steam');
  assert.ok(page.includes(`"low":${JSON.stringify((await region('RUB')).low)}`));
  assert.ok(page.includes('Столько придёт на кошелёк'));
  assert.ok(!page.includes('Без наценки'));
});

test('Заказ создаётся только на ту сумму, которую видел покупатель, и закупается без убытка', async () => {
  const total = sbp(await price());
  // Старая вкладка: суммы нет или она посчитана один к одному.
  for (const expectedTotal of [undefined, 1040, total - 1, String(total)]) await ann('orders', { ...TOPUP, expectedTotal }, 'PRICE_CHANGED');
  const { order } = await ann('orders', { ...TOPUP, expectedTotal: total });
  assert.equal(order.amount, total);
  await ann(`orders/${order.id}/pay`, {});
  await shop.paid(order.id);
  const o = state(order.id);
  assert.deepEqual([o.sup_supplier, o.sup_status, Math.round(o.sup_cost_rub)], ['bulkepin', 'completed', 1017]);
  assert.ok(o.amount * 0.96 > o.sup_cost_rub);
  assert.deepEqual(shop.bought.at(-1), { steamLogin: 'gordon_f', currency: 'RUB', amount: 1000 });
});

let lastCart;
test('Скидка не уводит пополнение в минус, а корзина считает так же', async () => {
  sql(`INSERT INTO promos(code,type,value,active) VALUES('NY10','percent',10,1)`);
  const now = await price();
  await ann('orders', { ...TOPUP, promoCode: 'NY10', expectedTotal: sbp(now - Math.round(now * 0.1)) }, 'DISCOUNT_UNAVAILABLE');
  const cart = { items: [{ gameId: 'steam', packageId: null, amount: 1000, region: 'RUB', quantity: 1, account: 'gordon_f', extra: {} }], payMethod: 'SBP', useBonus: false };
  const buy = async (key, extra, want) => {
    const { quote, total } = await ann('cart/quote', { ...cart, ...extra });
    lastCart = { ...cart, ...extra, quote, expectedTotal: total, reqKey: key };
    return [total, await ann('cart/checkout', lastCart, want)];
  };
  await buy('cart-key-1', { promoCode: 'NY10' }, 'DISCOUNT_UNAVAILABLE');
  const [total, done] = await buy('cart-key-2');
  assert.equal(total, sbp(now));
  await shop.paid(done.orders[0].id);
  await buy('cart-key-3'); // эту корзину пока не оплатили
});

test('Курс вырос: по старой сумме заплатить нельзя. Приз ивента всё равно выдаётся', async () => {
  const was = await price(), { order } = await ann('orders', { ...TOPUP, expectedTotal: sbp(was) }), before = shop.bought.length;
  // Призы «100 ₽ в Steam»: у первого бюджет 100 ₽, а закупка чуть дороже. У второго бюджета не хватает и с надбавкой в четверть.
  const prize = (id, budget) => {
    sql(`INSERT INTO orders(id,user_id,game_id,package_id,title,account,account_data,amount,status,pay_method,payment_id,ny_award,ny_budget)
      VALUES(?,?,'steam',NULL,'Новогодний приз · Steam · 100 ₽ в Steam','gordon_f','{"account":"gordon_f","sum":100,"currency":"RUB"}',0,'paid','GIFT',?,1,?)`, id, shop.annId, 'gift-' + id, budget);
    sql('INSERT INTO ny_dispatch(order_id) VALUES(?)', id);
  };
  prize('VG-PRIZE01', 100); prize('VG-PRIZE02', 80);
  await shop.stop();
  shop.usdt = 88;
  await shop.boot();
  await shop.until(async () => (await region('USD')).rate === 88, 'курс не обновился');
  assert.equal(await price(), 1054, 'цена идёт за курсом сразу, обхода поставщиков не ждёт');
  assert.ok(was < 1054);
  await ann(`orders/${order.id}/pay`, {}, 'PRICE_CHANGED');
  await ann('cart/checkout', lastCart, 'PRICE_CHANGED');
  assert.equal(state(order.id).status, 'pending');
  await shop.until(() => state('VG-PRIZE01').status === 'done' && state('VG-PRIZE02').sup_status === 'error', () => 'приз не выдан: ' + state('VG-PRIZE01').sup_error);
  assert.ok(state('VG-PRIZE01').sup_cost_rub > 100);
  assert.equal(shop.bought.length, before + 1, 'купили только первый приз');
});

test('Биржа замолчала: считаем по последнему курсу, а не по курсу поставщика', async () => {
  await shop.stop();
  shop.usdt = null;
  await shop.boot();
  const d = await look();
  assert.deepEqual([d.rate, d.rateSource, d.exchange.error], [88, 'exchange', 'биржа ответила 502']);
  assert.equal((await boss('admin/health')).issues.some(i => i.kind === 'rate'), false, 'полчаса тишины — ещё не повод');
  await shop.stop();
  sql(`UPDATE settings SET value=json_set(value,'$.at',?) WHERE key='usd_market'`, Date.now() - 4 * 3600e3);
  await shop.boot(); await look();
  const { issues } = await boss('admin/health?refresh=1');
  assert.deepEqual(issues.filter(i => i.kind === 'rate').map(i => [i.sev, i.info.rate, i.info.error]), [['warn', 88, 'биржа ответила 502']]);
});

test('Админ добавляет расходы на обмен, ставит свой курс, выключает автозакупку и меняет поставщика', async () => {
  const set = (body, want) => boss('admin/suppliers/settings', body, want), get = () => boss('admin/suppliers');
  await set({ exchangeFee: 2.5 });
  assert.deepEqual([(await get()).rate, (await region('USD')).rate], [90.2, 90.2]);
  for (const exchangeFee of [-1, 21, 'много']) await set({ exchangeFee }, 400);
  await set({ usdRate: 95, maxLossPct: 1, exchangeFee: 50 }, 400);
  let d = await get();
  assert.deepEqual([d.rate, d.maxLossPct], [90.2, 0], 'ошибка в одном поле — не сохраняем ничего');
  await set({ usdRate: 100 });
  d = await get();
  assert.deepEqual([d.rate, d.rateSource, d.autoRate], [100, 'manual', 90.2]);
  assert.equal((await boss('admin/health?refresh=1')).issues.some(i => i.kind === 'rate'), false, 'свой курс — биржа не нужна');
  await set({ usdRate: 0, exchangeFee: 0 });
  assert.equal((await get()).rate, 88);
  // Вручную пополнение покупают по той же цене: без автозакупки цена не падает до номинала.
  const lot = { gameId: 'steam', packageId: '' };
  await boss('admin/suppliers/auto', { ...lot, auto: false });
  assert.deepEqual([await price(), row(await get(), 'RUB').price], [1054, 1054]);
  await ann('orders', { ...TOPUP, expectedTotal: 1040 }, 'PRICE_CHANGED');
  await boss('admin/suppliers/auto', { ...lot, auto: true });
  // Выбрали поставщика, цен которого не знаем: пока он не ответит, считаем без скидки.
  await boss('admin/suppliers/pick', { ...lot, pick: 'foxreload' });
  assert.equal(await price(), 1086);
  await boss('admin/suppliers/pick', { ...lot, pick: null });
  assert.equal(await price(), 1054);
});

test('Подарок открыли, а приз ещё не выбрали: вкладка «Ивент» считает бюджет', async () => {
  const t = Date.now();
  sql(`INSERT INTO ny_members(user_id,telegram,joined,rules) VALUES(?,'777',?,'x')`, shop.annId, t);
  sql(`INSERT INTO ny_pairs(id,user_id,secret,hash,client) VALUES(1,?,'s','h','c')`, shop.annId);
  sql(`INSERT INTO ny_gifts(user_id,pair_id,nonce,roll,tier,stock,created) VALUES(?,1,1,10,0,'[1,1,1,1,1,1]',?)`, shop.annId, t);
  assert.ok((await boss('admin/winter')).budget.total > 0);
});
