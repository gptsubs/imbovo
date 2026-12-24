import { createHash, createHmac } from 'node:crypto';

// Один источник для расчёта стоимости, оформления призов и публичного каталога акции.
export const DAY = 86_400_000, MSK = 3 * 3600_000;
export const END = Date.parse('2027-01-11T00:00:00+03:00');
export const BONUS_END = Date.parse('2027-02-01T00:00:00+03:00');
export const CAP = 2500, CHECK = 250, KEYS = 5, RESTORES = 3;
export const RULES = 'ny-2027.4', RULES_DATE = '24.12.2026', REWARD_MIN = 300;
export const STREAK = [{ days:7, keys:2 }, { days:14, keys:3 }];
export const midnight = ms => Math.floor((ms + MSK) / DAY) * DAY - MSK;
export const day = (ms, start) => Math.floor((midnight(ms) - midnight(start)) / DAY) + 1;
export const doorPoints = ms => ['2026-12-31','2027-01-07'].includes(new Date(ms + MSK).toISOString().slice(0,10)) ? 30 : 15;
export const digest = s => createHash('sha256').update(s).digest('hex');
export const roll = (secret, client, n) => createHmac('sha256', secret).update(`${client}:${n}`).digest().readUInt32BE(0) % 10000;
export const INITIAL = [150, 65, 30, 15, 10, 3];
const NB = '\u00a0', num = n => n.toLocaleString('ru-RU'), KEY_PRICE = 250;
export const IT = {
  r50: { t: '50 Robux', g: 'roblox', gn: 'Roblox', v: 68, delivery: 'code' },
  u60: { t: '60 UC', g: 'pubg', gn: 'PUBG Mobile', v: 85 },
  ml35: { t: '35 алмазов', s: '35 алмазов MLBB', g: 'mlbb', gn: 'Mobile Legends', v: 61 },
  ff110: { t: '110 алмазов', s: '110 алмазов Free Fire', g: 'ff', gn: 'Free Fire', v: 79 },
  mr100: { t: '100 Lattice', g: 'mr', gn: 'Marvel Rivals', v: 79 },
  df60: { t: '60 монет', s: '60 монет Delta Force', g: 'df', gn: 'Delta Force', v: 79 },
  r100: { t: '100 Robux', g: 'roblox', gn: 'Roblox', v: 129, delivery: 'code' },
  prime: { t: 'PUBG Prime', sub: 'на месяц', g: 'pubg', gn: 'PUBG Mobile', v: 96 },
  c60: { t: '60 кристаллов', s: '60 кристаллов Genshin', g: 'genshin', gn: 'Genshin Impact', v: 99 },
  ml55: { t: '55 алмазов', s: '55 алмазов MLBB', g: 'mlbb', gn: 'Mobile Legends', v: 92 },
  wdp: { t: 'Weekly Diamond Pass', g: 'mlbb', gn: 'Mobile Legends', v: 169 },
  ffw: { t: 'Недельный абонемент', s: 'недельный абонемент Free Fire', g: 'ff', gn: 'Free Fire', v: 157 },
  st100: { t: '100 ₽ в Steam', sub: 'пополнение', g: 'steam', gn: 'Steam', v: 100 },
  st150: { t: '150 ₽ в Steam', sub: 'пополнение', g: 'steam', gn: 'Steam', v: 150 },
  r200: { t: '200 Robux', sub: '2 кода по 100', g: 'roblox', gn: 'Roblox', v: 258, delivery: 'code' },
  u120: { t: '120 UC', g: 'pubg', gn: 'PUBG Mobile', v: 170 },
  crew: { t: 'Fortnite Crew', sub: 'на месяц', g: 'fortnite', gn: 'Fortnite', v: 269, delivery: 'activation' },
  r300: { t: '300 Robux', g: 'roblox', gn: 'Roblox', v: 369, delivery: 'code' },
  ff341: { t: '341 алмаз', s: '341 алмаз Free Fire', g: 'ff', gn: 'Free Fire', v: 240 },
  st250: { t: '250 ₽ в Steam', sub: 'пополнение', g: 'steam', gn: 'Steam', v: 250 },
  r500: { t: '500 Robux', g: 'roblox', gn: 'Roblox', v: 519, delivery: 'code' },
  welkin: { t: 'Благословение полой луны', s: 'Благословение луны', g: 'genshin', gn: 'Genshin Impact', v: 489 },
  u325: { t: '325 UC', g: 'pubg', gn: 'PUBG Mobile', v: 420 },
  st500: { t: '500 ₽ в Steam', sub: 'пополнение', g: 'steam', gn: 'Steam', v: 500 },
  mc: { t: 'Ключ Minecraft', sub: 'для ПК', g: 'mc', gn: 'Java & Bedrock', v: 1562, delivery: 'code' },
  tgp: { t: 'Telegram Premium', s: 'Telegram Premium', sub: '3 месяца', g: 'tg', gn: 'Telegram', v: 1170 },
  st1000: { t: '1 000 ₽ в Steam', sub: 'пополнение', g: 'steam', gn: 'Steam', v: 1000 },
};
// Бонусы учитываются отдельно от денежного баланса, при возврате восстанавливаются.
for (const v of [50, 80, 150, 200, 400, 1000]) IT['b' + v] = { t: `${num(v)}${NB}₽ бонусами`, sub: 'на любые товары', g: 'bal', gn: 'Бонусный баланс', v };
export const TIERS = [
  { id: 'd1', name: 'Донат', p: 60, lvl: 1, items: ['r50', 'u60', 'ml35', 'ff110', 'mr100', 'df60', 'b50'] },
  { id: 'd2', name: 'Донат побольше', p: 24, lvl: 1, items: ['r100', 'c60', 'prime', 'ml55', 'b80'] },
  { id: 'd3', name: 'Steam или Robux', p: 10, lvl: 2, items: ['st150', 'r200', 'u120', 'b150'] },
  { id: 'd4', name: 'Хороший приз', p: 4, lvl: 2, items: ['crew', 'r300', 'ff341', 'st250', 'b200'] },
  { id: 'd5', name: 'Крупный приз', p: 1.6, lvl: 3, cap: 10, items: ['r500', 'welkin', 'u325', 'st500', 'b400'] },
  { id: 'd6', name: 'Джекпот', p: 0.4, lvl: 3, cap: 3, items: ['mc', 'tgp', 'st1000', 'b1000'] },
];
// Для одинаковых товаров берём уровень из подарка. Три позиции есть только
// за баллы, они расходуют запас сопоставимой стоимости (индексы с нуля).
const exchangeOnly = { st100:1, ffw:2, wdp:2 };
export const SHOP = [
  { id: 'key', t: '1 снежинка', sub: 'для подарка', price: KEY_PRICE, pic: 'ic-flk', keys: 1 },
  { id: 'ml35', price: 600 }, { id: 'r50', price: 700 }, { id: 'ff110', price: 800 }, { id: 'u60', price: 850 },
  { id: 'prime', price: 950 }, { id: 'c60', price: 1000 }, { id: 'st100', price: 1200 }, { id: 'r100', price: 1300 },
  { id: 'ffw', price: 1550 }, { id: 'wdp', price: 1700 }, { id: 'crew', price: 2700 }, { id: 'st250', price: 3000 },
  { id: 'r300', price: 3700 }, { id: 'u325', price: 4200 }, { id: 'welkin', price: 4900 }, { id: 'r500', price: 5200 },
].map(product => {
  if (product.id==='key') return product;
  const tier = exchangeOnly[product.id] ?? TIERS.findIndex(t=>t.items.includes(product.id));
  if (!TIERS[tier]) throw new Error('Не указан уровень фонда для '+product.id);
  return { ...product, tier };
});

// Истощённый старший уровень переходит к четвёртому. Дальше берём
// ближайший младший из доступных, а если таких нет — ближайший старший.
export function distribution(stock) {
  const available = stock.map(x => x > 0);
  const target = TIERS.map((_, i) => {
    if (available[i]) return i;
    for (let j = Math.min(3, i - 1); j >= 0; j--) if (available[j]) return j;
    return available.indexOf(true);
  });
  const units = TIERS.map(() => 0);
  let edge = 0;
  const ranges = TIERS.map((t, i) => {
    const size = Math.round(t.p * 100), from = edge;
    edge += size;
    if (target[i] >= 0) units[target[i]] += size;
    return { from, to: edge - 1, tier: target[i] };
  });
  return { ranges, odds: units.map(n => n / 100) };
}

// Для двух составных призов создаём по два заказа с разными ключами закупки.
const packages = {
  r50: ['roblox','r50'], r100: ['roblox','r100'], r200: ['roblox','r100',2], r300: ['roblox','r300'], r500: ['roblox','r500'],
  u60: ['pubg','u60'], u120: ['pubg','u60',2], prime: ['pubg','prime1'], u325: ['pubg','u325'],
  ml35: ['mlbb','d35_ru'], ml55: ['mlbb','d55_ru'], wdp: ['mlbb','wpass_gl'],
  ff110: ['free-fire','d110_cis'], ff341: ['free-fire','d341_cis'], ffw: ['free-fire','week_cis'],
  c60: ['genshin','c60'], welkin: ['genshin','welkin'], crew: ['fortnite','crew1m'],
  mr100: ['marvel-rivals','l100'], df60: ['delta-force','c60'], mc: ['minecraft','java_pc'], tgp: ['telegram-premium','m3'],
};
for (const [id, it] of Object.entries(IT)) {
  if (it.g === 'bal') continue;
  const [gameId, packageId, quantity = 1] = it.g === 'steam' ? ['steam', null] : packages[id];
  const region = packageId?.endsWith('_ru') ? 'Россия' : packageId?.endsWith('_cis') ? 'СНГ / RU'
    : packageId?.endsWith('_gl') || gameId === 'roblox' ? 'Global' : gameId === 'steam' ? 'Россия · RUB' : '';
  Object.assign(it, { gameId, packageId, quantity, region });
  if (quantity > 1 && gameId === 'pubg') it.sub = '2 пополнения по 60';
}

export function recipient(it, contact, game, httpError) {
  if (!game || game.id !== it.gameId) throw httpError(409, 'Товар временно недоступен. Выберите другой вариант или обратитесь в поддержку.');
  // Получатель кода и активации — владелец заказа. Игнорируем даже данные
  // из старой вкладки, которая ещё предлагает ввести почту для связи.
  if (it.delivery === 'code' || it.delivery === 'activation') {
    const pkg = game.packages?.find(p => p.id === it.packageId);
    const activation = it.delivery === 'activation';
    if (!pkg || (activation ? pkg.act !== 'fortnite' : pkg.act)) {
      throw httpError(409, 'Не удалось подтвердить способ выдачи. Обновите страницу или напишите в поддержку.');
    }
    return { label: activation ? 'Активация через Epic Games' : 'Код в «Моих покупках»', data: { delivery: it.delivery } };
  }
  const value = v => typeof v === 'string' ? v.trim() : '';
  let account = value(contact?.account);
  if (!account || account.length > 120 || /[\u0000-\u001f]/.test(account)) throw httpError(400, 'Проверьте данные получателя.');
  if (game.field.format === 'steam') {
    if (!/^[A-Za-z0-9_]{3,64}$/.test(account)) throw httpError(400, 'Укажите логин для входа в Steam.');
  } else if (game.field.format === 'tg') {
    account = '@' + account.replace(/^@/, '');
    if (!/^@[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(account)) throw httpError(400, 'Проверьте имя пользователя Telegram.');
  } else if (!/^\d{3,24}$/.test(account)) throw httpError(400, 'Проверьте игровой ID. Используйте только цифры.');
  const data = { account }, label = [account];
  if (it.g === 'steam') Object.assign(data, { sum: it.v, currency: 'RUB' });
  for (const f of game.extra || []) {
    const x = value(contact?.extra?.[f.key]);
    const opt = f.options?.find(([k]) => k === x);
    if (!x || x.length > 60 || (f.options && !opt) || (f.pattern && !new RegExp(f.pattern).test(x))) {
      throw httpError(400, `Проверьте поле «${f.label}».`);
    }
    data[f.key] = x;
    label.push(opt ? opt[1] : f.label + ' ' + x);
  }
  return { label: label.join(' · '), data };
}
