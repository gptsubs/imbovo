// Два поставщика Steam: у самого дешёвого предел 15 000 ₽ за раз, и он может пропасть. Отдельный файл: FoxReload отдаёт цены
// по категориям с паузами, и один обход идёт больше двадцати секунд.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FOX_USD, sbp, SHARE, steamShop, TOPUP } from './steam-shop.mjs';

const shop = await steamShop({ FOXRELOAD_API_KEY: 'test' });
test.after(shop.close);
const setRate = usdRate => shop.boss('admin/suppliers/settings', { usdRate });
const order = async sum => (await shop.ann('orders', { ...TOPUP, amount: sum, expectedTotal: sbp(await shop.price(sum)) })).order;
async function buy(sum, from, rate) { // rate — курс сменился, пока покупатель платил
  const { id } = await order(sum);
  await shop.ann(`orders/${id}/pay`, {});
  if (rate) await setRate(rate);
  await shop.paid(id);
  const o = shop.state(id);
  assert.equal(o.sup_supplier, from);
  assert.ok(o.amount * 0.96 >= o.sup_cost_rub, `${o.amount} × 0,96 против ${o.sup_cost_rub}`);
}

test('Цена покрывает и запасного поставщика: он выполнит заказ, если дешёвый пропал или не продаёт столько за раз', async () => {
  const d = await shop.look(), { low } = await shop.region('RUB');
  assert.equal(shop.row(d, 'RUB').supplier, 'foxreload');
  assert.ok(SHARE > FOX_USD * 1.01, 'одного процента сверху дешёвой закупки на запасного не хватило бы');
  const unit = usd => Math.ceil(usd * 86 / 0.9984 * 1e6) / 1e6, share = +SHARE.toFixed(8);
  assert.deepEqual(low, [[15000, unit(share)], [null, unit(share * 1.01)]]);
  // Больше 15 000 ₽ продаёт только второй. Курс вырос на 0,9 % — покупаем, на 1,6 % — просим оформить заказ заново.
  const { id } = await order(20000);
  await buy(20000, 'bulkepin', 86.8);
  await setRate(87.4);
  await shop.ann(`orders/${id}/pay`, {}, 'PRICE_CHANGED');
  await setRate(0);
  shop.fox = null;
  await buy(1000, 'bulkepin');
  await buy(100, 'bulkepin');
});

test('Рублями у FoxReload дешевле, но этот кошелёк пуст: платим из долларового', async () => {
  shop.fox = '0.99'; // 990 ₽ против $11,60 × 86 = 997,60 ₽
  await buy(1000, 'foxreload');
  assert.deepEqual(shop.bought.at(-1), { currency: 'usd', total: '11.6000' });
});
