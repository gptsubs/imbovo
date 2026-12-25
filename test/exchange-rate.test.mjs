// Биржевой курс доллара и цена пополнения Steam: что принимаем, чему не верим и что делаем, когда биржа молчит.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createExchangeRate, usdtPrice } from '../exchange-rate.mjs';
import { buyerFee, covers, proceeds, topupLow, topupPrice } from '../price-protection.mjs';

const MIN = 60e3, HOUR = 60 * MIN;
const answer = (askPrice, x = {}) => ({ code: 0, isWorking: 1, data: [{ symbol: 'BTC/RUB', askPrice: 9e6, bidPrice: 9e6 }, { symbol: 'USDT/RUB', askPrice, bidPrice: askPrice - 0.01, ...x }] });

// Биржа, часы и память магазина под управлением теста. reply — цена, готовый ответ или ошибка.
function market({ saved = null, near = 82 } = {}) {
  const m = { t: 1e12, reply: 86, saved, asked: 0 };
  const open = () => createExchangeRate({ load: () => m.saved, save: s => { m.saved = structuredClone(s); }, near: () => near, now: () => m.t,
    request: async () => {
      m.asked++;
      if (m.reply instanceof Error) throw m.reply;
      const body = typeof m.reply === 'number' ? answer(m.reply) : m.reply;
      return { ok: !body.status, status: body.status || 200, json: async () => body };
    } });
  m.fx = open();
  m.restart = () => { m.fx = open(); };
  // Следующая проверка через десять минут: курс, по которому после неё считаем.
  m.next = async (reply, pause = 10 * MIN, force = false) => { m.reply = reply; m.t += pause; await m.fx.refresh(force); return m.fx.rate(); };
  return m;
}

test('Берём цену покупки USDT, а непонятный ответ не принимаем', () => {
  assert.equal(usdtPrice(answer(86.13)), 86.13);
  for (const bad of [null, {}, { code: 1, data: answer(86).data }, { ...answer(86), isWorking: 0 }, { code: 0, data: 'нет' }, { code: 0, data: [] },
    answer(0), answer('нет'), answer(86, { bidPrice: 0 }), answer(86, { bidPrice: 80 }), answer(86, { bidPrice: 90 })]) {
    assert.throws(() => usdtPrice(bad), /не назвала курс/);
  }
});

test('Курс меняется, только когда биржа ушла на 0,5 %', async () => {
  const m = market();
  assert.equal(m.fx.rate(), null);
  assert.equal(await m.next(86), 86);
  assert.equal(await m.next(86.4), 86);
  assert.equal(await m.next(85.6), 86);
  assert.equal(m.fx.status().last, 85.6, 'а последнюю цену биржи помним');
  assert.equal(await m.next(86.5), 86.5, 'накопилось 0,58 %');
  assert.equal(await m.next(86.1), 86.5);
  assert.equal(m.fx.status().at, m.t, 'время проверки обновляется и без смены курса');
});

test('Резкому скачку верим, когда он держится несколько минут, странной цене не верим совсем', async () => {
  const m = market();
  await m.next(86);
  assert.equal(await m.next(95), 86);
  assert.match(m.fx.status().error, /резко изменился с 86 до 95/);
  assert.equal(await m.next(86.1), 86, 'скачок не подтвердился');
  assert.equal(m.fx.status().error, null);
  assert.equal(await m.next(95), 86, 'прошлое подозрение забыто');
  assert.equal(await m.next(96, MIN, true), 86, 'кнопка «Обновить» через минуту скачок не подтверждает');
  assert.equal(await m.next(100, 2 * MIN, true), 86, 'снова другая цена — ждём заново');
  assert.equal(await m.next(96, 2 * MIN, true), 86);
  assert.equal(await m.next(96, 5 * MIN), 96, 'следующий обход принял');
  // Курс поставщика — 82: на четверть выше и на двадцатую ниже биржа не бывает.
  for (const price of [103, 77, 8.6, 860]) for (let i = 0; i < 3; i++) assert.equal(await m.next(price), 96);
  assert.match(m.fx.status().error, /странный курс/);
  const alone = market({ near: null });
  for (const price of [8.6, 860]) assert.equal(await alone.next(price), null);
  assert.equal(await alone.next(103), 103, 'сравнить не с чем — смотрим только на разумные границы');
});

test('Биржа молчит: остаёмся на последнем курсе, через три часа говорим об этом', async () => {
  const m = market();
  await m.next(86);
  const lost = Object.assign(new TypeError('fetch failed'), { cause: 1 }), slow = Object.assign(new Error('x'), { name: 'TimeoutError' });
  for (const [reply, text] of [[lost, 'нет связи с биржей'], [slow, 'биржа не ответила за 10 секунд'], [{ status: 502 }, 'биржа ответила 502'], [new SyntaxError('<html>'), 'биржа ответила непонятно']]) {
    assert.equal(await m.next(reply), 86);
    assert.equal(m.fx.status().error, text);
  }
  assert.equal(m.fx.status().silent, false);
  m.t += 3 * HOUR;
  assert.equal(m.fx.status().silent, true);
  m.restart();
  assert.equal(m.fx.rate(), 86, 'перезапуск курс не сбрасывает');
  assert.equal(m.fx.status().silent, true);
  await m.next(86.5);
  assert.deepEqual([m.fx.rate(), m.fx.status().silent], [86.5, false]);
});

test('Биржа ещё ни разу не ответила: курса нет, а испорченная запись не мешает', async () => {
  for (const saved of [null, 'x', { rate: 0, last: 0, at: 1 }, { rate: 86 }, { rate: NaN, last: 86, at: 1 }]) assert.equal(market({ saved }).fx.rate(), null);
  const m = market();
  await m.next(new Error('нет'));
  assert.equal(m.fx.status().silent, false);
  m.t += 4 * HOUR;
  assert.equal(m.fx.status().silent, true);
});

test('Спрашиваем раз в десять минут, после сбоя — в следующий обход, по кнопке — не чаще раза в минуту', async () => {
  const m = market();
  await Promise.all([m.fx.refresh(), m.fx.refresh(true)]);
  assert.equal(m.asked, 1);
  const go = async (pause, force) => { const was = m.asked; m.t += pause; await m.fx.refresh(force); return m.asked - was; };
  assert.equal(await go(5 * MIN), 0);
  assert.equal(await go(5 * MIN), 1);
  assert.equal(await go(MIN / 2, true), 0);
  assert.equal(await go(MIN / 2, true), 1);
  m.reply = new Error('сбой');
  assert.equal(await go(10 * MIN), 1);
  assert.equal(await go(5 * MIN), 1);
});

const fees = [[0, 0], [4, 4]];
test('Пополнение не продаём дешевле закупки, а запас переживает сдвиг курса', () => {
  // 1000 ₽ на кошелёк обходятся в 1017 ₽.
  const ru = { cur: 'RUB', rate: 1, low: [[null, topupLow([1.017], fees)]] };
  assert.equal(topupPrice(1000, ru), 1029);
  assert.equal(topupPrice(1000, { cur: 'RUB', rate: 1 }), 1000, 'закупать не у кого — один к одному');
  assert.equal(topupPrice(1000, ru, 5), 1050, 'своя наценка больше защиты');
  assert.equal(topupPrice(10, { cur: 'USD', rate: 86.13, low: [[null, topupLow([83.1], fees)]] }), 862, 'по курсу и так дороже закупки');
  for (const set of [fees, [[0, 0]], [[0, 0], [4, 4], [7, 3.25], [0, 4]]]) for (const unit of [0.18, 1.017, 1.9, 83.1]) for (const spare of [1, 1.004, 1.024, 1.05]) {
    const low = [[null, topupLow([unit * spare, unit], set)]], worst = Math.max(1.01, spare) * unit;
    for (const sum of [1, 99, 100, 101, 777, 1000, 15000, 49999, 50000]) {
      const price = topupPrice(sum, { cur: 'RUB', rate: 1, low });
      for (const [buyer, shop] of set) assert.ok(covers(proceeds(price + buyerFee(price, buyer), shop), sum * worst), `${sum} по ${unit} × ${spare}, комиссии ${buyer}/${shop}`);
      assert.ok(price <= Math.ceil(Math.max(sum, sum * worst / Math.min(1, ...set.map(([b, s]) => (1 + b / 100) * (1 - s / 100))))) + 1, 'и не дороже нужного');
    }
  }
});

test('Страница считает цену пополнения так же, как сервер', () => {
  const none = () => null, ctx = vm.createContext({ window: {}, document: { getElementById: none, querySelector: none, addEventListener: none } });
  for (const f of ['rank.js', 'po.js']) vm.runInContext(readFileSync(new URL('../public/' + f, import.meta.url), 'utf8'), ctx);
  const { PO } = ctx.window;
  const regions = [undefined, { cur: 'RUB', rate: 1 }, { cur: 'RUB', rate: 1, low: [[null, 1.028872]] }, { cur: 'KZT', rate: 0.188012 }, { cur: 'KZT', rate: 0.188012, low: [[1000, 0], [null, 0.1931]] },
    { cur: 'USD', rate: 86.13, low: [[null, 84.02]] }, { cur: 'RUB', rate: 1, low: [[333, 1.028872], [12345, 1.04], [null, 1.05]] }];
  for (const fee of [0, 2.5, 5]) for (const region of regions) for (const sum of [1, 100, 333, 1000, 12345, 50000]) {
    assert.equal(PO.steamPrice({ custom: { fee } }, sum, region), topupPrice(sum, region, fee), JSON.stringify([fee, region, sum]));
  }
  // «Наценка сервиса» — всё, что сверх курса, даже если наценку никто не ставил.
  assert.equal(PO.steamFee({ custom: { fee: 0 } }, 1000, regions[2]), 29);
  assert.equal(PO.steamFee({ custom: { fee: 0 } }, 1000, regions[1]), 0);
  assert.equal(PO.steamFee({ custom: { fee: 0 } }, 10, regions[5]), 0);
  assert.equal(PO.steamFee({ custom: { fee: 5 } }, 10, regions[5]), 43);
});
