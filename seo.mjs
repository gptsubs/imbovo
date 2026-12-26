// SEO Vaigame: у каждой игры свой адрес — vaigame.com/roblox, vaigame.com/steam. Сервер отдаёт ту же страницу магазина,
// но с заголовком и описанием под поисковые запросы, разметкой Schema.org и блоком «как купить, цены, вопросы» —
// его видят и поисковики без JavaScript, и покупатели; покупают на этой же странице (экран игры строит app.js).
// Плюс sitemap.xml и IndexNow: Яндекс узнаёт о новых и изменённых страницах в тот же день.
// Тексты — по запросам из Wordstat (декабрь 2026): «купить робуксы», «пополнить стим», «кристаллы геншин», «юси пубг»…

import { topupPrice } from './price-protection.mjs';

// Адрес страницы: id игры, если он понятен человеку; иначе — как игру называют в поиске.
const SLUG = {
  pubg: 'pubg-mobile', genshin: 'genshin-impact', hsr: 'honkai-star-rail', mlbb: 'mobile-legends', zzz: 'zenless-zone-zero',
  nikke: 'goddess-of-victory-nikke', 'r6-mobile': 'rainbow-six-mobile', nintendo: 'nintendo-eshop', 'ea-fc': 'ea-sports-fc',
};
// Адреса, занятые сайтом: игра с таким id своей страницы не получит.
const RESERVED = new Set(['api', 'admin', 'admin.html', 'assets', 'vendor', 'brands', 'logos', 'avatars', 'game-icons', 'r', 'legal', 'index', 'robots',
  'sitemap', 'blog', 'favicon', 'account', 'reviews', 'invite', 'game', 'search', 'login', 'pay', 'help', 'podarki', 'new-year']);
export const slugOf = g => SLUG[g.id] || g.id;
const SLUG_OK = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const validGameSlug = slug => SLUG_OK.test(slug) && !RESERVED.has(slug);

// Свои тексты для самых востребованных игр. {min} — цена самого дешёвого товара в наличии.
// title ≤ ~65 знаков (столько показывают Яндекс и Google), description ≤ ~160.
const COPY = {
  'marvel-rivals': {
    title: 'Купить Lattice в Marvel Rivals от {min} по UID | Vaigame',
    desc: 'Пополнение Lattice в Марвел Райвалс по UID игрока. Сравните пакеты и цены в рублях. Оплата по СБП без передачи пароля от аккаунта.',
    intro: 'Для пополнения Marvel Rivals скопируйте UID из профиля игрока. Если дарите Lattice, уточните у получателя номер его профиля до оплаты.',
  },
  'wuthering-waves': {
    title: 'Донат в Wuthering Waves — Лунит по UID и серверу | Vaigame',
    desc: 'Пополнение Wuthering Waves (Вува) по UID персонажа и серверу. Сравните номиналы Лунита, выберите нужный товар и оплатите заказ по СБП.',
    intro: 'Скопируйте UID персонажа в Wuthering Waves. Выберите тот же сервер, который используете при входе в игру. Для зачисления пароль не потребуется.',
  },
  'wild-rift': {
    title: 'Купить Wild Cores для Wild Rift от {min} — код | Vaigame',
    desc: 'Донат в Вайлд Рифт кодом Wild Cores. Проверьте регион аккаунта и количество валюты, оплатите по СБП и заберите код в «Моих покупках».',
    h2: 'Как купить Wild Cores для League of Legends: Wild Rift',
  },
  '8-ball-pool': {
    title: 'Купить монеты и кэш в 8 Ball Pool по Unique ID | Vaigame',
    desc: 'Пополнение 8 Ball Pool по Unique ID игрока. Выберите нужную валюту по названию пакета и сравните цены в рублях. Оплата по СБП без пароля.',
    intro: 'Для пополнения укажите Unique ID из профиля 8 Ball Pool. Перед оплатой сверьте все цифры идентификатора и название игровой валюты.',
  },
  'delta-force': {
    title: 'Донат в Delta Force — купить монеты от {min} по ID | Vaigame',
    desc: 'Монеты для Дельта Форс по ID игрока. Выберите пакет и проверьте общую сумму с бонусом. Пополнение без пароля, оплата по СБП.',
  },
  'arena-breakout': {
    title: 'Донат в Arena Breakout — облигации по ID от {min} | Vaigame',
    desc: 'Донат в Арена Брейкаут по ID игрока. Сравните пакеты облигаций и их стоимость в рублях. Перед оплатой проверьте версию игры и ID.',
  },
  'arena-breakout-infinite': {
    title: 'Купить облигации Arena Breakout: Infinite по ID | Vaigame',
    desc: 'Донат в Arena Breakout: Infinite по ID игрока. Перед оплатой проверьте, что в названии игры есть Infinite. Цены в рублях, оплата по СБП.',
  },
  roblox: {
    title: 'Купить робуксы Роблокс (Roblox) от {min} — коды и карты | Vaigame',
    desc: 'Донат Роблокс: робуксы официальными кодами Roblox, подарочные карты и подписка Roblox Plus. Оплата по СБП, коды — в «Моих покупках» за 1–5 минут, их можно подарить.',
    h2: 'Как купить робуксы на Vaigame',
    intro: 'Робуксы продаём официальными кодами Roblox (Global) — такими же, как подарочные карты в магазинах. После оплаты код появится в «Моих покупках»: активируйте его в своём аккаунте Roblox, и робуксы придут на баланс. Код можно подарить — отправьте его другу.',
  },
  steam: {
    title: 'Пополнить Steam (Стим) в России от {min} — по логину | Vaigame',
    desc: 'Пополнение баланса Steam из России по логину — себе или другу. Сумму выбираете сами, оплата по СБП, деньги приходят на кошелёк Steam за несколько минут.',
    h2: 'Как пополнить Steam на Vaigame',
    intro: 'Пополняем кошелёк Steam по логину — тому, с которым вы входите в Steam, а не по нику из профиля. Сумму выбираете сами, оплачиваете по СБП из приложения банка, деньги приходят на баланс Steam. Пароль от аккаунта не нужен.',
  },
  pubg: {
    title: 'Донат ПАБГ Мобайл — купить UC PUBG Mobile от {min} по ID | Vaigame',
    desc: 'Юси (UC) для PUBG Mobile по ID игрока: пакеты UC, Elite Pass, Prime и Prime Plus — себе или другу. Оплата по СБП, UC приходят на аккаунт за 1–5 минут.',
    h2: 'Как купить UC в PUBG Mobile',
    intro: 'Юси зачисляем на аккаунт PUBG Mobile по ID игрока — он написан в профиле под ником. Пароль и вход в игру не нужны: укажите ID, оплатите по СБП, и UC придут на аккаунт. Здесь же — Elite Pass, Prime и Prime Plus.',
  },
  genshin: {
    title: 'Донат Геншин — кристаллы Genshin Impact и Луна по UID | Vaigame',
    desc: 'Донат Genshin Impact по UID: кристаллы сотворения и Благословение полой луны — себе или другу. Оплата по СБП, начисление за 1–5 минут без пароля от аккаунта.',
    h2: 'Как задонатить в Genshin Impact',
    intro: 'Кристаллы сотворения зачисляем по UID и серверу. UID виден в правом нижнем углу экрана в игре и в профиле. Выберите пакет или Благословение полой луны, укажите UID и сервер, оплатите по СБП — кристаллы придут в игру. Пароль от аккаунта HoYoverse не нужен.',
  },
  hsr: {
    title: 'Донат Honkai: Star Rail — осколки по UID от {min} | Vaigame',
    desc: 'Пополнение Honkai: Star Rail по UID: осколки и Пропуск снабжения экспресса. Оплата по СБП, начисление в игру за 1–5 минут, пароль не нужен.',
    h2: 'Как задонатить в Honkai: Star Rail',
    intro: 'Осколки зачисляем по UID и серверу — UID виден в профиле Первопроходца. Выберите пакет или Пропуск снабжения экспресса, укажите UID и сервер, оплатите по СБП — осколки придут на аккаунт. Входить в аккаунт HoYoverse нам не нужно.',
  },
  mlbb: {
    title: 'Купить алмазы Mobile Legends (МЛББ) от {min} — донат | Vaigame',
    desc: 'Донат Mobile Legends: Bang Bang по ID и Zone ID: алмазы для аккаунтов России и Global, Weekly Diamond Pass. Оплата по СБП, алмазы за 1–5 минут.',
    h2: 'Как купить алмазы в Mobile Legends',
    intro: 'Алмазы зачисляем по ID игрока и Zone ID — оба числа видны в профиле, Zone ID в скобках рядом с ID. Есть пакеты для аккаунтов региона Россия и Global — регион указан в названии. Укажите ID, оплатите по СБП, и алмазы придут на аккаунт. Пароль не нужен.',
  },
  'free-fire': {
    title: 'Купить алмазы Free Fire (Фри Фаер) от {min} — донат по ID | Vaigame',
    desc: 'Донат Free Fire по ID игрока: алмазы для СНГ и Global, недельный и месячный абонемент — себе или другу. Оплата по СБП, алмазы приходят за 1–5 минут.',
    h2: 'Как купить алмазы в Free Fire',
    intro: 'Алмазы Free Fire зачисляем по ID игрока — он указан в профиле под ником. Есть пакеты для аккаунтов СНГ и Global — регион указан в названии. Укажите ID, оплатите по СБП, и алмазы придут на аккаунт. Пароль и вход в аккаунт не нужны.',
  },
  valorant: {
    title: 'Купить Valorant Points (Валорант) — коды VP по регионам | Vaigame',
    desc: 'Коды Valorant Points для пополнения счёта Riot. Сверьте регион аккаунта и номинал в VP перед оплатой по СБП. Код появится в «Моих покупках».',
    h2: 'Как купить VP для Valorant',
    intro: 'VP продаём кодами Riot Games. После оплаты код появится в «Моих покупках» — активируйте его в клиенте Valorant или Riot, и Valorant Points придут на баланс. Обратите внимание на регион кода: он указан в названии товара.',
  },
  'telegram-premium': {
    title: 'Купить ТГ Премиум (Telegram Premium) на 3, 6, 12 месяцев | Vaigame',
    desc: 'Telegram Premium по username на 3, 6 или 12 месяцев — себе или в подарок, без входа в аккаунт. Оплата по СБП из любого российского банка.',
    h2: 'Как купить Telegram Premium',
    intro: 'Подписку Telegram Premium подключаем по username — имени пользователя, которое начинается с @. Пароль и код из Telegram не нужны. Подписку можно оформить и на чужой аккаунт — в подарок.',
  },
  'telegram-stars': {
    title: 'Купить звёзды Telegram от {min} — по username | Vaigame',
    desc: 'Звёзды Telegram (Telegram Stars) по username: без входа в аккаунт и без пароля. Оплата по СБП, звёзды приходят за 1–5 минут.',
    h2: 'Как купить звёзды Telegram',
    intro: 'Звёзды Telegram отправляем по username — имени пользователя, которое начинается с @. Пароль и код из Telegram не нужны. Звёзды можно отправить и на чужой аккаунт — в подарок.',
  },
  'xbox-game-pass': {
    title: 'Купить Xbox Game Pass — подписка от {min} | Vaigame',
    desc: 'Xbox Game Pass официальными кодами Microsoft: Essential, Premium и Ultimate. Регион: {regions}. Оплата по СБП, код — через 1–5 минут.',
    h2: 'Как купить Xbox Game Pass',
    intro: 'Подписку Xbox Game Pass продаём кодами Microsoft. После оплаты код появится в «Моих покупках» — активируйте его в аккаунте Microsoft на консоли или на сайте Xbox. Срок и вид подписки указаны в названии товара.',
  },
  'app-store': {
    title: 'Пополнить Apple ID: карты App Store ({regions}) от {min} | Vaigame',
    desc: 'Подарочные карты App Store и iTunes для Apple ID. Регион карт: {regions} — он должен совпадать со страной Apple ID. Оплата по СБП, код — за 1–5 минут.',
    h2: 'Как пополнить App Store',
    intro: 'Пополняем Apple ID подарочными картами App Store и iTunes. Регион карт: {regions} — он должен совпадать со страной вашего Apple ID, иначе карта не активируется. После оплаты код появится в «Моих покупках» — введите его в App Store.',
  },
  'google-play': {
    title: 'Купить подарочную карту Google Play от {min} | Vaigame',
    desc: 'Карты для пополнения Google Play ({regions}). Сверьте страну и валюту аккаунта перед оплатой. Код карты появится в «Моих покупках».',
    h2: 'Как пополнить Google Play',
    intro: 'Пополняем Google Play подарочными картами. Регион карт: {regions} — он должен совпадать со страной аккаунта Google. После оплаты код появится в «Моих покупках» — активируйте его в приложении Google Play.',
  },
  playstation: {
    title: 'Карты PSN: пополнить PlayStation Store от {min} | Vaigame',
    desc: 'Подарочные карты PlayStation Store (PSN) для пополнения кошелька. Регион карт: {regions}. Оплата по СБП, код — за 1–5 минут; карту можно подарить.',
    h2: 'Как пополнить PlayStation Store',
    intro: 'Пополняем кошелёк PlayStation Network картами PlayStation Store. Регион карт: {regions} — он должен совпадать с регионом аккаунта PSN. После оплаты код появится в «Моих покупках» — активируйте его на консоли или на сайте PlayStation.',
  },
  'discord-nitro': {
    title: 'Купить Discord Nitro (Дискорд Нитро) в России — коды | Vaigame',
    desc: 'Подписка Discord Nitro кодом: оплата по СБП из России, код — в «Моих покупках» через 1–5 минут после оплаты. Код можно подарить другу.',
    h2: 'Как купить Discord Nitro',
    intro: 'Discord Nitro продаём кодом. После оплаты код появится в «Моих покупках» — активируйте его в настройках Discord. Срок подписки указан в названии товара.',
  },
  'battle-net': {
    title: 'Пополнить Battle.net в России — карты от {min} | Vaigame',
    desc: 'Карты пополнения Battle.net для кошелька Blizzard. Регион карт: {regions}. Оплата по СБП, код — в «Моих покупках» через 1–5 минут.',
    h2: 'Как пополнить Battle.net',
    intro: 'Пополняем кошелёк Battle.net подарочными картами. Регион карт: {regions} — он должен совпадать с регионом аккаунта. После оплаты код появится в «Моих покупках» — активируйте его в приложении Battle.net.',
  },
  zzz: {
    title: 'Донат в Zenless Zone Zero (ЗЗЗ) — монохромы по UID | Vaigame',
    desc: 'Монохромы и Интернот-подписка в Zenless Zone Zero. Укажите UID и сервер своего персонажа, сверьте сумму в рублях и оплатите по СБП. Пароль не нужен.',
    h2: 'Как задонатить в Zenless Zone Zero',
    intro: 'Монохромы зачисляем по UID и серверу — UID виден в профиле прокси. Выберите пакет или Интернот-подписку, укажите UID и сервер, оплатите по СБП — монохромы придут на аккаунт. Входить в аккаунт HoYoverse нам не нужно.',
  },
};

// Как покупатель получает товар — так же определяет app.js (PO.topupHead, подсказка у поля получателя).
export function deliveryOf(g) {
  const f = g.field || {};
  if (f.format === 'steam') return 'login';
  if (f.format === 'tg' || /username/i.test(f.label || '')) return 'username';
  if (/email|почт/i.test(f.label || '')) return 'code';
  return 'id';
}
const offered = g => (g.packages || []).filter(p => p.price > 0 && !p.soldOut);
// Пополнение через вход в аккаунт (act: 'login') — добавка к обычному: заголовки, цены «от» и «пароль не нужен» — не про него.
// Такие товары есть в таблице цен, в разметке предложений и в своём абзаце (loginMore). Других у игры нет — говорим о них.
const viaLogin = p => p.act === 'login';
const inStock = g => { const all = offered(g), plain = all.filter(p => !viaLogin(p)); return plain.length ? plain : all; };
const loginOnly = g => inStock(g).some(viaLogin);
// Товары, которые покупатель активирует сам на нашем сайте (поставщик ByPrice, поле act в каталоге): кода он не видит —
// в «Моих покупках» кнопка «Активировать» и вход в аккаунт игры. Без этого страница Fortnite обещала «код в «Моих покупках»».
const ACT_ACCOUNT = { fortnite: 'аккаунт Epic Games', roblox: 'аккаунт Roblox' };
const siteAct = g => { const p = inStock(g); return p.length > 0 && p.every(x => x.act); };
const actAccount = g => ACT_ACCOUNT[inStock(g)[0]?.act] || 'свой аккаунт';
export function minPrice(g) {
  if (g.custom) return Math.max(1, Math.round(Number(g.custom.min) || 0)) || null;
  const p = inStock(g).map(x => x.price);
  return p.length ? Math.min(...p) : null;
}
// Цена пополнения Steam — не сама сумма: в неё входят наценка и защита от убытка.
const topupRub = (g, sum) => topupPrice(sum, g.custom.regions?.find(r => r.cur === 'RUB'), Number(g.custom.fee) || 0);
const rub = n => Math.round(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' ₽';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lc = s => String(s || '').toLowerCase();
// Валюта после «купить»: русские слова — строчными и в винительном падеже (платина → платину), названия латиницей — как есть (V-Bucks, NC).
const acc = cur => /[а-яё]/i.test(cur) ? lc(cur).replace(/^([а-яё]+)а$/, '$1у') : String(cur || '');
// Регионы карт и кодов — из названий товаров: «$10 (США)», «500 TRY (Турция)», «20 € (Европа)».
const REGION = /(Россия|СНГ|Турция|США|Польша|Европа|Казахстан|Индия|Бразилия|Аргентина|Великобритания|Global|EU|US|NA)/;
const REGION_RU = { EU: 'Европа', US: 'США', NA: 'Северная Америка' };
export function regionsOf(g) {
  const out = [];
  for (const p of inStock(g)) for (const m of String(p.title).matchAll(/\(([^)]+)\)/g)) for (const part of m[1].split(/[,/]/)) {
    const t = part.trim(), r = REGION_RU[t] || t;
    if (REGION.test(t) && /^[\p{L} ]+$/u.test(t) && !out.includes(r)) out.push(r);
  }
  return out;
}
// Для заголовка о валюте подходит только цена валюты. У подписок и пропусков свои суммы.
const MAIN_PACK = {
  roblox: /^[\d\s]+Robux\b/i, pubg: /^[\d\s]+UC\b/i, mlbb: /^[\d\s]+алмаз/i, 'free-fire': /^[\d\s]+алмаз/i,
  nikke: /^[\d\s]+гем/i, 'afk-journey': /^[\d\s]+кристалл/i, 'super-sus': /^[\d\s]+Goldstar\b/i,
  'magic-chess-go-go': /^[\d\s]+алмаз/i, 'battle-net': /^(?:\$|[\d\s]+€)/,
};
function titleMin(g) {
  const pattern = MAIN_PACK[g.id];
  return pattern ? cheapest(g, pattern)?.price : minPrice(g);
}
function fill(t, g) {
  const min = titleMin(g);
  return t.replace(/ от \{min\}/g, min ? ' от ' + rub(min) : '')
    .replace(/\{regions\}/g, regionsOf(g).join(', ') || 'указан в названии товара');
}

// Не подписываем несколько разных товаров одной минимальной ценой.
// Пример всегда состоит из названия и цены одного доступного пакета.
function cheapest(g, pattern) {
  return inStock(g).filter(p => pattern.test(p.title)).sort((a, b) => a.price - b.price)[0];
}
function minecraftItems(g) {
  const key = cheapest(g, /Java\s*&\s*Bedrock.*\bPC\b/i);
  const coins = cheapest(g, /^[\d\s]+Minecoins\b/i);
  return { key, coins, prices: [
    key && `Ключ Java & Bedrock для ПК — ${rub(key.price)}`,
    coins && `${coins.title.match(/^[\d\s]+Minecoins/i)[0]} — ${rub(coins.price)}`,
  ].filter(Boolean) };
}
function fortniteItems(g) {
  const bucks = cheapest(g, /^[\d\s]+V-Bucks\b/i);
  const crew = cheapest(g, /Fortnite Crew/i);
  return { bucks, crew, prices: [
    bucks && `${bucks.title.match(/^[\d\s]+V-Bucks/i)[0]} — ${rub(bucks.price)}`,
    crew && `Fortnite Crew${/\b1\s+месяц(?![а-я])/i.test(crew.title) ? ' на месяц' : ''} — ${rub(crew.price)}`,
  ].filter(Boolean) };
}
// У игры в наличии только товары через вход в аккаунт: обычные тексты обещали бы пополнение по ID и без пароля.
function loginCopy(g) {
  const what = g.cat === 'cur' ? `${acc(g.cur)} ${g.name}` : g.name;
  return {
    title: `Купить ${what} — вход в аккаунт | Vaigame`,
    desc: `${g.name}: пополнение через вход в аккаунт ${g.login}. После оплаты по СБП понадобятся почта и пароль от аккаунта. Цены в рублях видны до оплаты.`,
    intro: `Чтобы пополнить ${g.name}, поставщик входит в аккаунт ${g.login}. Почту и пароль введите после оплаты в «Моих покупках».`,
  };
}
function gameCopy(g) {
  if (g.id === 'minecraft') {
    const { key, coins, prices } = minecraftItems(g);
    const product = listRu([key && 'ключ Minecraft Java & Bedrock для ПК', coins && (key ? 'Minecoins' : 'Minecoins для Minecraft')].filter(Boolean));
    return {
      title: product ? `Купить ${product} | Vaigame` : 'Minecraft — товары и цены | Vaigame',
      desc: `Цены на коды для Майнкрафта. ${prices.length ? prices.join('. ') + '. ' : ''}После оплаты по СБП заберите код в «Моих покупках».`,
      h2: 'Как купить код для Minecraft',
      intro: 'Сверьте название товара с тем, что хотите получить. После оплаты откройте «Мои покупки» и активируйте код в нужном аккаунте Microsoft.',
    };
  }
  if (g.id === 'fortnite') {
    const { bucks, crew, prices } = fortniteItems(g);
    const product = listRu([bucks && 'В-баксы в Fortnite', crew && 'подписку Fortnite Crew'].filter(Boolean));
    const delivery = siteAct(g) ? 'Откройте «Мои покупки» после оплаты и войдите в Epic Games для активации.' : 'Условия получения указаны при выборе товара. Оплата по СБП, итоговая сумма видна до оплаты.';
    return {
      title: product ? `Купить ${product} | Vaigame` : 'Fortnite — товары и цены | Vaigame',
      desc: `Донат в Фортнайт. ${prices.length ? prices.join('. ') + '. ' : ''}${delivery}`,
      h2: 'Как получить покупку в Fortnite',
      intro: siteAct(g) ? 'Покупка поступит на тот аккаунт Epic Games, в который вы войдёте при активации. Если в браузере уже открыт другой аккаунт, проверьте его до подтверждения.' : delivery,
    };
  }
  if (g.id === 'where-winds-meet') {
    const jade = cheapest(g, /Echo Beads/i);
    if (jade) return {
      title: 'Донат в Where Winds Meet — нефрит по ID персонажа | Vaigame',
      desc: `Пополнение Where Winds Meet без пароля. ${jade.title} — ${rub(jade.price)}. Введите ID персонажа и оплатите заказ по СБП.`,
      h2: 'Как купить нефрит в Where Winds Meet',
    };
  }
  if (g.id === 'blood-strike') {
    const gold = cheapest(g, /^\d[\d\s]*голд/i), pass = has(g, /Strike Pass/i);
    const products = listRu([gold && 'золото', pass && 'Strike Pass'].filter(Boolean)) || 'донат';
    return {
      title: `Купить ${products} в Blood Strike по ID | Vaigame`,
      desc: `Донат в Блад Страйк по ID игрока. ${gold ? gold.title + ' — ' + rub(gold.price) + '. ' : ''}Выберите товар и проверьте номер получателя до оплаты по СБП. Пароль не нужен.`,
      h2: 'Как пополнить Blood Strike по ID',
      intro: 'Скопируйте ID игрока из профиля Blood Strike и вставьте в поле получателя. Если покупаете другу, попросите его прислать именно номер, а не игровой ник.',
    };
  }
  if (g.id === 'genshin' && !has(g, /^[\d\s]+кристалл/i) && has(g, /Благословение полой луны/i)) return {
    title: 'Купить Благословение полой луны в Genshin Impact по UID | Vaigame',
    desc: 'Благословение полой луны в Геншин Импакт. Сверьте UID и сервер своего персонажа перед оплатой по СБП. Пароль от аккаунта не нужен.',
    h2: 'Как купить Благословение полой луны',
    intro: 'Скопируйте UID из профиля Genshin Impact и выберите сервер персонажа. Проверьте оба поля перед оплатой.',
  };
  if (g.id === 'genshin' && !has(g, /Благословение полой луны/i)) return {
    title: 'Донат Геншин — кристаллы сотворения Genshin Impact по UID | Vaigame',
    desc: 'Пополнение Genshin Impact по UID и серверу. Проверьте номер игрока, выберите пакет кристаллов сотворения и оплатите заказ по СБП. Пароль не нужен.',
    h2: 'Как купить кристаллы сотворения',
    intro: 'Скопируйте UID из профиля Genshin Impact и выберите сервер своего персонажа. Проверьте оба поля перед оплатой.',
  };
  return COPY[g.id] || {};
}

// Заголовок, описание, подзаголовок и вступление страницы игры: свои — для популярных, для остальных — по шаблону.
export function copyOf(g) {
  const c = loginOnly(g) ? loginCopy(g) : gameCopy(g);
  const min = titleMin(g), price = min ? ` от ${rub(min)}` : '';
  const d = deliveryOf(g), cur = g.cur || '';
  const isCur = g.cat === 'cur', what = isCur ? `${acc(cur)} ${g.name}` : g.name;
  const by = { login: 'по логину', username: 'по username', code: 'официальными кодами', id: `по ${g.field?.label || 'ID игрока'}` }[d];
  // Первый вариант не длиннее 70 знаков (дальше поисковик обрежет заголовок).
  const fit = (...v) => v.find(t => t.length <= 70) || v[v.length - 1];
  const short = d === 'id' ? `по ${/^uid/i.test(g.field?.label || '') ? 'UID' : 'ID'}` : by;
  const act = siteAct(g);
  const title = c.title ? fill(c.title, g)
    : g.cat === 'cards' ? fit(`${g.name}: ${lc(cur) || 'коды'}${price} | Vaigame`, `${g.name}${price} | Vaigame`)
    : act ? fit(`Купить ${what}${price} | Vaigame`, `Купить ${what} | Vaigame`)
    : d === 'code' ? fit(`Купить ${what}${price} — коды | Vaigame`, `Купить ${what}${price} | Vaigame`, `Купить ${what} | Vaigame`)
    : fit(`Купить ${what}${price} — пополнение ${by} | Vaigame`, `Купить ${what}${price} ${by} | Vaigame`, `Купить ${what}${price} ${short} | Vaigame`,
      `Купить ${what}${price} | Vaigame`, `Купить ${what} | Vaigame`);
  const reg = g.cat === 'cards' && regionsOf(g).length ? ` Регион: ${regionsOf(g).join(', ')}.` : '';
  const desc = c.desc ? fill(c.desc, g) : act
    ? `${isCur ? `${cur} ${g.name}` : g.name}: оплата по СБП, затем в «Моих покупках» войдите в ${actAccount(g)} прямо на сайте — покупка придёт на этот аккаунт.`
    : (d === 'code'
    ? `${cur} ${g.name} официальными кодами.${reg} Оплата по СБП. Код появится в разделе «Мои покупки» после оплаты.`
    : `${isCur ? `${cur} ${g.name}` : g.name} — пополнение ${by}, без пароля от аккаунта. Оплата по СБП. Статус заказа виден в «Моих покупках».`);
  const h2 = c.h2 || (isCur ? `Как купить ${acc(cur)} ${g.name}` : /карт/i.test(cur) ? `Как пополнить ${g.name}` : `Как купить ${g.name}`);
  const intro = c.intro ? fill(c.intro, g) : g.desc || (act
    ? `После оплаты по СБП откройте «Мои покупки», нажмите «Активировать» и войдите в ${actAccount(g)} — покупка придёт на этот аккаунт.`
    : d === 'code'
    ? `${cur} ${g.name} продаём официальными кодами. После оплаты код появится в «Моих покупках» — активируйте его в своём аккаунте. Номинал и регион кода указаны в названии товара.`
    : `${cur} ${g.name} зачисляем ${by}. Скопируйте номер получателя из профиля в игре и проверьте его перед оплатой по СБП. Пароль от аккаунта не нужен.`);
  return { title, desc, h2, intro };
}

// Свой текст и свои вопросы для игр: без них страницы игр
// на 75–84 % повторяли друг друга. Только правда: что продаём — из каталога (функции от игры: пропал товар — пропала фраза),
// остальное — устойчивые факты об играх. Вопросы встают в начало «Частых вопросов» и в разметку FAQPage.
const has = (g, re) => inStock(g).some(p => re.test(p.title));
const listRu = (a, and = 'и') => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${and} ${a[a.length - 1]}`;
const num = s => Number(String(s).replace(/\s/g, ''));
// «325 UC (300+25)» — пакет с бонусом: основная часть и бонус (только если сумма сходится с названием).
function bonusOf(g) {
  for (const p of inStock(g)) {
    const m = String(p.title).match(/^(\d[\d\s]*)\s+([^(]+?)\s*\((\d[\d\s]*)\+(\d[\d\s]*)\)\s*$/);
    if (m && num(m[3]) + num(m[4]) === num(m[1])) return { title: p.title, base: m[3].trim(), bonus: m[4].trim(), unit: m[2].trim() };
  }
  return null;
}
const months = n => n % 10 === 1 && n % 100 !== 11 ? 'месяц' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'месяца' : 'месяцев';
const REG_ACC = { 'Турция': ['турецкого', 'в лирах (TRY)'], 'США': ['американского', 'в долларах'], 'Польша': ['польского', 'в злотых (PLN)'],
  'Европа': ['европейского', 'в евро'], 'Индия': ['индийского', 'в рупиях'] };
const MORE = {
  'marvel-rivals': g => {
    const packs = inStock(g).filter(p => /Lattice/i.test(p.title));
    return {
      h: 'Как выбрать пакет Lattice',
      p: [packs.length > 1 && `Количество валюты указано в названии пакета. Например, «${packs[0].title}» стоит ${rub(packs[0].price)}, а «${packs[1].title}» — ${rub(packs[1].price)}. Комиссию СБП увидите отдельно перед оплатой.`],
      qa: [['Для заказа нужен ник или UID?', 'Введите UID игрока — числовой идентификатор профиля Marvel Rivals. Ник для зачисления не подходит.']],
    };
  },
  'wuthering-waves': g => {
    const servers = g.extra?.find(x => x.key === 'server')?.options?.map(x => x[1]) || [];
    const sub = inStock(g).find(p => /подписк/i.test(p.title));
    return {
      h: 'Сервер персонажа в Wuthering Waves',
      p: [servers.length && `В заказе доступны серверы ${listRu(servers.map(s => '«' + s + '»'))}. Ориентируйтесь на сервер персонажа, даже если находитесь в другой стране.`,
        sub && has(g, /^\d.*лунит/i) && `«${sub.title}» — подписка. Для разовой покупки выберите пакет с нужным количеством Лунита в названии.`],
      qa: [],
    };
  },
  'wild-rift': (g, catalog) => ({
    h: 'Как проверить код перед покупкой',
    p: [has(g, /Wild Cores/i) && seoGames(catalog).some(x => x.id === 'league-of-legends')
      && 'Для Wild Rift выбирайте Wild Cores. Карты Riot Points для League of Legends на ПК относятся к другой игре.',
      g.recordWarning && 'Запустите запись экрана до нажатия «Получить код». На записи должны быть видны открытие кода и попытка его активации.'],
    qa: [],
  }),
  '8-ball-pool': g => {
    const coins = cheapest(g, /монет/i), cash = cheapest(g, /кэш/i);
    return {
      h: 'Как различить монеты и кэш',
      p: [coins && cash && `В 8 Ball Pool две разные валюты. «${coins.title}» за ${rub(coins.price)} пополнит баланс монет, а «${cash.title}» за ${rub(cash.price)} — баланс кэша. Сверьте значок валюты у выбранного предмета в игре.`],
      qa: [],
    };
  },
  'xbox-game-pass': g => {
    const names = ['Essential', 'Premium', 'Ultimate'].filter(n => inStock(g).some(p => p.title.startsWith(n)));
    return {
      h: 'Вид и срок подписки Game Pass',
      p: [names.length > 1 && `Сначала выберите тариф — ${listRu(names, 'или')}. Затем проверьте число месяцев в той же строке. Один и тот же срок бывает у разных тарифов.`,
        regionsOf(g).length && `Регион доступных кодов — ${listRu(regionsOf(g))}. Сверьте его с регионом аккаунта Microsoft до оплаты.`],
      qa: [],
    };
  },
  'google-play': g => {
    const usa = cheapest(g, /\(США\)/), tr = cheapest(g, /\(Турция\)/);
    return {
      h: 'Как выбрать валюту карты Google Play',
      p: [usa && tr && `Например, «${usa.title}» пополняет баланс в долларах, а «${tr.title}» — в турецких лирах. В правой колонке таблицы показано, сколько стоит каждая карта в рублях.`],
      qa: [],
    };
  },
  roblox: g => ({
    h: 'Коды Robux и карты Roblox',
    p: [
      'Робуксы — валюта Roblox: на них покупают вещи для аватара, игровые пропуска и бонусы внутри режимов.',
      has(g, /Robux/) && has(g, /Gift Card/i) ? 'Код Robux сразу зачисляет столько робуксов, сколько указано в названии, а карта Roblox Gift Card пополняет баланс аккаунта в долларах — робуксы на эти деньги покупают уже в Roblox.' : '',
      'Код вводят на сайте roblox.com/redeem: войдите в свой аккаунт и введите код — он сразу зачислится.',
      inStock(g).some(p => p.act && /Roblox Plus/i.test(p.title)) ? 'Подписку Roblox Plus активируют на нашем сайте: после оплаты в «Моих покупках» нажмите «Активировать» и войдите в аккаунт Roblox.' : '',
    ],
    qa: [['Как подарить робуксы другу?', 'Купите код Robux и перешлите его другу — он введёт код на roblox.com/redeem в своём аккаунте. Пароль друга не нужен. Код можно купить заранее: он хранится в «Моих покупках», пока вы его не откроете.']],
  }),
  steam: g => {
    const r = g.custom?.regions || [], ru = r.find(x => x.cur === 'RUB');
    return {
      h: 'Пополнение Steam по логину',
      p: [
        'Деньги приходят на кошелёк Steam: на них покупают игры и дополнения в магазине Steam и предметы на Торговой площадке.',
        r.length > 1 ? `При заказе выберите регион аккаунта: ${listRu(r.map(x => /^Другие/.test(x.label) ? 'другие страны' : x.label))}.${ru ? ` Для российского аккаунта сумма — от ${rub(ru.min || g.custom.min)} до ${rub(ru.max || g.custom.max)}, для остальных — в валюте региона.` : ''}` : '',
        'Логин — имя, с которым вы входите в Steam; с ником в профиле он обычно не совпадает. Его видно в Steam на странице «Об аккаунте» — она открывается из меню с вашим ником в правом верхнем углу.',
      ],
      qa: [
        ['Как пополнить Steam другу?', 'Укажите логин друга (не ник) и регион его аккаунта — деньги придут на его кошелёк Steam. Пароль и доступ к аккаунту не нужны.'],
        ['Есть подарочные карты Steam?', 'Карт Steam мы не продаём — пополняем кошелёк напрямую по логину. Получателю ничего не нужно активировать: деньги сами приходят на баланс.'],
      ],
    };
  },
  pubg: (g, catalog) => {
    const b = bonusOf(g), extra = [has(g, /PUBG Prime\b/) && has(g, /Prime Plus/) ? 'подписки Prime и Prime Plus' : has(g, /Prime/) ? 'подписка Prime' : '', has(g, /Elite Pass/) ? 'Elite Pass' : ''].filter(Boolean).join(', а также ');
    const pc = catalog && seoGames(catalog).find(x => x.id === 'pubg-battlegrounds');
    return {
      h: 'UC и пропуска PUBG Mobile',
      p: [
        'UC — валюта PUBG Mobile: на неё покупают пропуск сезона, костюмы и скины оружия.',
        b ? `В скобках указан бонус: «${b.title}» — это ${b.base} ${b.unit} и ещё ${b.bonus} бонусных.` : '',
        extra ? `Кроме UC здесь есть ${extra} — они тоже приходят на аккаунт по ID игрока.` : '',
      ],
      qa: [
        ['Где найти ID в PUBG Mobile?', 'В профиле: нажмите на свой аватар в левом верхнем углу главного экрана — ID указан под ником.'],
        ['Как подарить UC другу?', 'Укажите при заказе ID друга — UC придут на его аккаунт. Пароль и вход в игру не нужны.'],
        ...(pc ? [['Эти UC подойдут для PUBG на компьютере?', `Нет, UC — валюта мобильной PUBG Mobile. Для PUBG: Battlegrounds на компьютере нужны ${pc.cur || 'G-Coin'} — они на отдельной странице.`]] : []),
      ],
    };
  },
  genshin: g => {
    const b = bonusOf(g), srv = ((g.extra || []).find(x => x.key === 'server')?.options || []).map(o => o[1]);
    return {
      h: has(g, /Благословение полой луны/i) ? 'Кристаллы сотворения и Благословение полой луны' : 'Кристаллы сотворения',
      p: [
        'Кристаллы сотворения — платная валюта Genshin Impact: их обменивают на камни истока один к одному и тратят на молитвы, а ещё покупают за них наряды персонажей.',
        has(g, /Благословение полой луны/) ? 'Благословение полой луны — подписка на 30 дней: 300 кристаллов сотворения сразу и по 90 камней истока каждый день, когда вы заходите в игру.' : '',
        b ? `В скобках указан бонус: «${b.title}» — это ${b.base} кристаллов и ещё ${b.bonus} бонусных.` : '',
      ],
      qa: [
        ['Где найти UID и сервер?', `UID — номер в правом нижнем углу экрана в игре. Сервер выберите тот же, на котором играете${srv.length ? `: ${listRu(srv, 'или')}` : ''}.`],
        ['Как подарить кристаллы в Genshin Impact?', 'Укажите UID и сервер друга — кристаллы придут на его аккаунт. Пароль от аккаунта HoYoverse не нужен.'],
      ],
    };
  },
  minecraft: g => {
    const { key, coins } = minecraftItems(g);
    return {
      h: key && coins ? 'Чем ключ игры отличается от Minecoins' : key ? 'Лицензия Minecraft для ПК' : 'Коды для Minecraft',
      p: [
        key && `Ключ Minecraft: Java & Bedrock для ПК стоит ${rub(key.price)}. Он открывает обе версии игры на компьютере. На minecraft.net/redeem войдите в аккаунт Microsoft, в котором хотите сохранить игру, и введите ключ.`,
        coins && `Код на ${coins.title.match(/^[\d\s]+Minecoins/i)[0]} стоит ${rub(coins.price)}. За Minecoins покупают карты, скины и текстуры в магазине Bedrock Edition. Для запуска самой игры нужна лицензия.`,
      ],
      qa: [
        ...(coins ? [['Можно ли потратить Minecoins в Java Edition?', 'Нет. Minecoins предназначены для магазина Minecraft Marketplace в Bedrock Edition.']] : []),
        ...(key ? [['Ключ подойдёт для телефона или консоли?', 'Нет. Ключ Java & Bedrock для ПК даёт доступ к игре на компьютере. Для телефона или консоли нужна версия для соответствующей платформы.']] : []),
      ],
    };
  },
  fortnite: g => {
    const { bucks, crew } = fortniteItems(g);
    return {
      h: bucks && crew ? 'В-баксы или Fortnite Crew' : 'Выбор товара для Fortnite',
      p: [
        bucks && `Для разового пополнения выберите пакет V-Bucks. Например, «${bucks.title}» стоит ${rub(bucks.price)}.`,
        crew && `«${crew.title}» за ${rub(crew.price)} — отдельная подписка. Срок указан в названии товара.`,
      ],
      qa: siteAct(g) ? [
        ['Где найти код для Fortnite?', 'Отдельного кода нет. В разделе «Мои покупки» откройте заказ и нажмите «Активировать». Войдите в Epic Games и проверьте, что выбрали нужный аккаунт.'],
      ] : [],
    };
  },
  'blood-strike': g => {
    const b = bonusOf(g);
    const passes = inStock(g).filter(p => /Strike Pass/i.test(p.title)).map(p => p.title);
    return {
      h: 'Как читать номиналы Blood Strike',
      p: [
        b && `В пакете «${b.title}» уже учтён бонус. В скобках указаны две части суммы — ${b.base} основных и ${b.bonus} бонусных единиц золота.`,
        passes.length && `${listRu(passes)} — ${passes.length === 1 ? 'боевой пропуск' : 'боевые пропуска'}. Для пополнения баланса выберите строку с количеством золота.`,
      ],
      qa: b ? [['Нужно ли прибавлять бонус к числу перед скобками?', `Нет. В этом примере на баланс поступит ${num(b.base) + num(b.bonus)} единиц золота. Бонус второй раз не прибавляется.`]] : [],
    };
  },
  'where-winds-meet': g => {
    const pack = cheapest(g, /Echo Beads/i);
    return {
      h: 'Как выбрать нефрит в Where Winds Meet',
      p: [pack && `У пакетов нефрита есть пометка Echo Beads. Например, «${pack.title}» стоит ${rub(pack.price)}. Сумма в рублях указана отдельно от количества игровой валюты.`,
        has(g, /пропуск/i) && pack && 'Если вам нужен пропуск, выберите строку с его названием. Пакеты Echo Beads предназначены для пополнения баланса.'],
      qa: [['Какой номер нужен для зачисления?', 'Укажите ID персонажа, которому предназначена покупка. Проверьте номер в профиле этого персонажа перед оплатой.']],
    };
  },
  valorant: g => {
    const vp = inStock(g).filter(p => /\bVP\b/i.test(p.title));
    const pair = vp.find(p => vp.some(q => q !== p && q.title.split('(')[0].trim() === p.title.split('(')[0].trim() && q.title !== p.title));
    return {
      h: 'Как выбрать код для Валоранта',
      p: [pair && `У одного номинала, например ${pair.title.split('(')[0].trim()}, бывают коды для разных регионов. Сравните пометку в скобках с регионом аккаунта Riot.`,
        has(g, /Riot Access/i) && 'У Riot Access номинал карты указан в валюте карты. Это не количество Valorant Points. Если вам нужно определённое число очков, смотрите позиции с пометкой VP.'],
      qa: [],
    };
  },
  'free-fire': g => {
    const packs = inStock(g).filter(p => /алмаз/i.test(p.title));
    const labels = [...new Set(packs.map(p => p.title.match(/\(([^)]+)\)/)?.[1]).filter(Boolean))];
    return {
      h: 'Регион пополнения Free Fire',
      p: [labels.length > 1 && `Для алмазов доступны варианты ${listRu(labels.map(r => '«' + r + '»'))}. При выборе ориентируйтесь на регион игрового аккаунта, даже если оплачиваете из другой страны.`,
        has(g, /абонемент/i) && packs.length && 'Разовый пакет обозначен числом алмазов. У абонемента в названии указан срок действия.'],
      qa: [],
    };
  },
  'telegram-premium': g => {
    const m = inStock(g).map(p => ({ n: Number((String(p.title).match(/(\d+)\s*месяц/) || [])[1]), price: p.price })).filter(x => x.n > 0).sort((a, b) => a.n - b.n);
    const per = m.map(x => x.price / x.n), cheaper = m.length > 1 && per.every((v, i) => !i || v < per[i - 1]);
    return {
      h: 'Что даёт Telegram Premium',
      p: [
        'Premium снимает лимиты и добавляет функции: файлы до 4 ГБ, расшифровка голосовых сообщений в текст, эмодзи-статус, больше каналов и папок и отключение рекламы в каналах.',
        cheaper ? `Чем длиннее срок, тем дешевле месяц: подписка на ${m[m.length - 1].n} ${months(m[m.length - 1].n)} выходит около ${rub(per[per.length - 1])} в месяц.` : '',
        'Username — имя после @ в профиле Telegram. Если его нет, задайте его в настройках Telegram: без username подписку не подключить.',
      ],
      qa: [
        ['Как подарить Telegram Premium?', 'Укажите username друга — подписка подключится на его аккаунт. Пароль и код из Telegram не нужны.'],
        ...(m.length ? [['На какой срок можно купить Premium?', `На ${listRu(m.map(x => String(x.n)), 'или')} ${months(m[m.length - 1].n)} — срок выбираете при заказе.`]] : []),
      ],
    };
  },
  'app-store': g => {
    const reg = regionsOf(g);
    return {
      h: 'Карты App Store для Apple ID',
      p: [
        'Карта пополняет баланс Apple ID: с него оплачивают приложения, игры и покупки внутри них, а также подписки — например, iCloud+ и Apple Music.',
        reg.length ? `Регион карт: ${listRu(reg)}. Карта активируется только на Apple ID этой страны — на аккаунт другой страны её не ввести.` : '',
        'Как активировать на iPhone: App Store → фото профиля в правом верхнем углу → «Погасить подарочную карту или код» → введите код.',
      ],
      qa: [
        ['Можно подарить карту App Store?', 'Да, если у получателя Apple ID той же страны, что и карта: перешлите ему код из «Моих покупок».'],
        ...(reg.length && !reg.includes('Россия') ? [['Подойдёт ли карта для российского Apple ID?', `Нет: наши карты — для Apple ID региона ${listRu(reg)}. Пополнить ими можно только аккаунт этой страны.`]] : []),
      ],
    };
  },
  playstation: g => {
    const reg = regionsOf(g), pick = reg.filter(r => REG_ACC[r]);
    return {
      h: 'Карты PlayStation Store (PSN)',
      p: [
        'Карта пополняет кошелёк аккаунта PlayStation Network: с него покупают игры и дополнения в PlayStation Store и оплачивают подписку PlayStation Plus.',
        reg.length ? `Регионы карт: ${listRu(reg)}. Регион карты должен совпадать с регионом аккаунта PSN, а сменить регион у аккаунта нельзя — проверьте его до покупки.` : '',
        'Код активируют в PlayStation Store — на консоли или на сайте, войдя в свой аккаунт.',
      ],
      qa: [
        ...(pick.length ? [['Какую карту PSN выбрать?', `Ту, что совпадает с регионом аккаунта: ${pick.map((r, i) => i ? `для ${REG_ACC[r][0]} — ${REG_ACC[r][1]}` : `для ${REG_ACC[r][0]} аккаунта — карты ${REG_ACC[r][1]}`).join(', ')}.`]] : []),
        ['Можно подарить карту PSN?', 'Да: перешлите код другу с аккаунтом того же региона — он активирует его сам.'],
      ],
    };
  },
  'discord-nitro': g => ({
    h: has(g, /Nitro Basic/i) ? 'Discord Nitro и Nitro Basic' : 'Discord Nitro',
    p: [
      has(g, /Nitro Basic/i) && inStock(g).some(p => /^Nitro\b/i.test(p.title) && !/Basic/i.test(p.title))
        ? 'Nitro — полная подписка Discord: два буста для сервера, большие лимиты на загрузку файлов, стримы в высоком качестве и оформление профиля. Nitro Basic — облегчённая версия: свои эмодзи на любых серверах и увеличенный лимит файлов, но без бустов.' : '',
      'Код активируют в своём аккаунте Discord — в приложении для компьютера или в браузере. Срок подписки указан в названии товара.',
    ],
    qa: [['Можно подарить Discord Nitro?', 'Да: перешлите код другу — он активирует его в своём аккаунте Discord.']],
  }),
  mlbb: g => {
    const reg = regionsOf(g);
    return {
      h: 'Алмазы Mobile Legends: Bang Bang',
      p: [
        'Алмазы — валюта Mobile Legends: на них покупают героев, облики и пропуски.',
        has(g, /Weekly Diamond Pass/i) ? 'Weekly Diamond Pass — недельный пропуск: алмазы по нему начисляются частями каждый день в течение недели.' : '',
        reg.includes('Россия') && reg.includes('Global') ? 'Пакеты с пометкой «Россия» — для аккаунтов российского региона, «Global» — для остальных. Не уверены в регионе аккаунта — напишите в поддержку до оплаты.' : '',
      ],
      qa: [
        ['Где найти ID и Zone ID?', 'В профиле: нажмите на аватар в левом верхнем углу — под ником указан ID, а в скобках после него Zone ID, например 123456789 (2345).'],
        ['Как подарить алмазы в Mobile Legends?', 'Укажите ID и Zone ID друга — алмазы придут на его аккаунт. Пароль не нужен.'],
      ],
    };
  },
};
// Свой текст игры: { h, p: [абзацы], qa: [[вопрос, ответ]] } или null.
export function moreOf(g, catalog) {
  const f = loginOnly(g) ? null : MORE[g.id], login = loginMore(g);
  if (!(f || login) || g.partner) return null;
  const m = f ? f(g, catalog) : { h: 'Пополнение через вход в аккаунт', p: [], qa: [] };
  const p = [...m.p, login?.p].filter(Boolean), qa = [...m.qa, ...(login?.qa || [])];
  return p.length || qa.length ? { h: m.h, p, qa } : null;
}
// Товары через вход в аккаунт: что для них нужно и чем они отличаются от обычных. Примеры цен — из каталога.
function loginMore(g) {
  const lots = offered(g).filter(viaLogin), by = g.field?.label || 'ID', mixed = !loginOnly(g);
  if (!lots.length) return null;
  const pair = lots.map(p => [p, inStock(g).find(x => mixed && x.title === p.title.replace(/,? ?вход в аккаунт/, '').replace(/ ?\(\)/, ''))]).findLast(x => x[1]?.price > x[0].price);
  const only = listRu(['Благословение полой луны', 'Жемчужный гимн', 'Жемчужный хор', 'Летопись сфер', 'Эпос сфер'].filter(n => lots.some(p => p.title.startsWith(n)) && !(mixed && inStock(g).some(p => p.title.startsWith(n)))));
  return {
    p: `${mixed ? 'Товары с пометкой «вход в аккаунт»' : g.name} пополняем через вход в аккаунт ${g.login}: после оплаты вы вводите почту и пароль в «Моих покупках», а поставщик входит в аккаунт и зачисляет покупку.${
      pair ? ` Так «${pair[1].title}» стоит ${rub(pair[0].price)}, а по ${by} — ${rub(pair[1].price)}.` : ''}${mixed && only ? ` Только так можно купить ${only}.` : ''}`,
    qa: [['Нужен ли пароль от аккаунта?', `${mixed ? `Для пополнения по ${by} — нет. Для товаров с пометкой «вход в аккаунт» — да` : 'Да'}: поставщик входит в аккаунт под вашей почтой и паролем. Вход через Google, Apple и соцсети не подходит. В базе пароль мы не сохраняем, а после пополнения его лучше сменить.${g.loginNote ? ' ' + g.loginNote : ''}`],
      ...(g.loginTip ? [['Что сделать перед пополнением?', g.loginTip]] : [])],
  };
}

// Шаги «как купить» — по способу выдачи.
function steps(g) {
  const d = deliveryOf(g), f = g.field?.label || 'ID игрока';
  if (d === 'login') return ['Введите сумму пополнения и логин Steam — тот, с которым входите в Steam, а не ник из профиля.', 'Оплатите по СБП — в приложении банка или по QR-коду.', 'Деньги придут на баланс Steam; статус заказа виден в «Моих покупках».'];
  if (d === 'username') return [`Выберите срок подписки и укажите ${f.toLowerCase()} получателя.`, 'Оплатите по СБП — в приложении банка или по QR-коду.', 'Проверить статус подписки можно в «Моих покупках».'];
  if (loginOnly(g)) return [`Выберите пакет и укажите ${listRu([f, ...(g.extra || []).filter(x => x.login !== false).map(x => x.label)])}.`, 'Оплатите по СБП — в приложении банка или по QR-коду.', `В «Моих покупках» введите почту и пароль от аккаунта ${g.login}. После пополнения заказ станет «Выполнен».`];
  if (siteAct(g)) return ['Выберите товар и нажмите «Купить».', 'Оплатите по СБП — в приложении банка или по QR-коду.', `В «Моих покупках» нажмите «Активировать» и войдите в ${actAccount(g)} — покупка придёт на этот аккаунт.`];
  if (d === 'code' && inStock(g).some(x => x.act)) return [
    'Проверьте название товара и его регион, затем нажмите «Купить».',
    'Оплатите по СБП и откройте заказ в разделе «Мои покупки».',
    'Для кода нажмите «Получить код». Если видите «Активировать», нажмите эту кнопку и следуйте инструкции на сайте.',
  ];
  if (d === 'code') return ['Выберите номинал и нажмите «Купить».', 'Оплатите по СБП — в приложении банка или по QR-коду.', `После оплаты откройте «Мои покупки». Нажмите «Получить код» и активируйте его в аккаунте ${g.id === 'minecraft' ? 'Microsoft' : g.name}.`];
  const fields = [f, ...(g.extra || []).map(x => x.label).filter(Boolean)];
  return [`Выберите пакет и укажите ${listRu(fields)}. Сверьте данные с профилем в игре.`, 'Оплатите по СБП в приложении банка или по QR-коду.', 'Статус заказа можно проверить в «Моих покупках».'];
}
// Вопросы — только то, что правда для всех заказов (как на главной); свои вопросы игры (moreOf) — первыми.
function faq(g, more) {
  const d = deliveryOf(g), own = more?.qa || [];
  const q = [...own,
    ['Сколько ждать?', 'Большинство заказов выдаём за 1–5 минут после оплаты. Статус заказа виден в разделе «Мои покупки».'],
    ['Как оплатить?', 'По СБП — в приложении любого российского банка или по QR-коду. Комиссия СБП добавляется к цене, итоговую сумму видно до оплаты.'],
    ['Что если покупка не пришла?', 'Напишите в поддержку и укажите номер заказа — выдадим товар или вернём деньги полностью.'],
  ];
  // Активация на сайте — вход в аккаунт получателя, отдельного кода нет: «переслать код» было бы неправдой, вопрос о подарке не задаём.
  if (siteAct(g) || own.some(([n]) => /подар/i.test(n))) return q;
  if (d === 'code') q.push(['Можно купить в подарок?', 'Да: код можно переслать другу — он активирует его в своём аккаунте.']);
  else if (d === 'id' || d === 'username') q.push(['Можно купить в подарок?', `Да: при оформлении укажите ${d === 'username' ? 'username' : 'ID'} друга.`]);
  return q;
}

// Страницы для поиска: видимые игры с товарами или пополнением на свою сумму (не ссылки на партнёров).
export function seoGames(catalog) {
  const seen = new Set();
  return catalog.games.filter(g => {
    if (g.partner || !(g.custom || inStock(g).length)) return false;
    const s = slugOf(g);
    if (!validGameSlug(s) || seen.has(s)) return false;
    seen.add(s); return true;
  });
}
export const gameBySlug = (catalog, slug) => seoGames(catalog).find(g => slugOf(g) === slug) || null;
// Старый адрес по id игры (vaigame.com/pubg) — куда перенаправить: на страницу с понятным адресом (/pubg-mobile).
export const aliasOf = (catalog, id) => { const g = seoGames(catalog).find(x => x.id === id && slugOf(x) !== id); return g ? slugOf(g) : null; };

// Одна таблица доступных адресов для баннеров в HTML и ссылок, которые строит витрина.
// В статическом демо нет сервера страниц, поэтому в исходном шаблоне остаются ссылки с #.
export function storefrontLinks(html, catalog) {
  const paths = Object.fromEntries(seoGames(catalog).map(g => [g.id, '/' + slugOf(g)]));
  for (const g of catalog.games) {
    if (!g.partner && !g.hidden && validGameSlug(slugOf(g)) && g.packages?.some(p => p.soldOut && !p.hidden))
      paths[g.id] = '/' + slugOf(g);
  }
  return html
    .replace('id="games"', () => `id="games" data-game-paths="${esc(JSON.stringify(paths))}"`)
    .replace(/href="#\/game\/([\w-]+)"/g, (link, id) => Object.hasOwn(paths, id) ? `href="${paths[id]}"` : link);
}

// Из отдельного документа возвращаемся на главную вместе с её заголовком и canonical.
export function homeLinks(html) {
  return html.replace(/href="#\/" data-scroll="(games|faq)"/g, 'href="/#$1" data-scroll="$1"')
    .replaceAll('href="#/"', 'href="/"');
}

// JSON внутри <script type="application/ld+json">: «<» экранируем, чтобы текст из каталога не закрыл тег.
const ld = obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

function head(html, { title, desc, url, image, extra = '' }) {
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${esc(desc)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, () => `<meta property="og:title" content="${esc(title.replace(/ \| Vaigame$/, ''))}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, () => `<meta property="og:description" content="${esc(desc)}">`)
    .replace('</head>', () => `<link rel="canonical" href="${esc(url)}">\n<meta property="og:url" content="${esc(url)}">\n<meta property="og:type" content="website">\n<meta property="og:site_name" content="Vaigame">\n<meta property="og:locale" content="ru_RU">${image ? `\n<meta property="og:image" content="${esc(image)}">` : ''}\n${extra}</head>`);
}
// Ссылки на все игры — внизу каждой страницы: по ним поисковики находят страницы игр.
function gamesNav(catalog, current) {
  const links = seoGames(catalog).map(g => g.id === current ? `<span>${esc(g.name)}</span>` : `<a href="/${slugOf(g)}">${esc(g.name)}</a>`);
  const gifts = giftGames(catalog).length ? `<a class="f-gift" href="/${GIFTS}">Подарки геймерам</a>` : '';
  return `<nav class="f-games" aria-label="Все игры"><h4>Игры и сервисы</h4><div>${gifts}${links.join('')}</div></nav>`;
}

// Главная внутри страницы игры скрыта, но поисковики видят её текст.
// Чтобы у страницы игры не было чужого заголовка и повтора текста главной: h1 главной → h2 (стиль у них общий),
// Яндекс не индексирует блок (<!--noindex-->), Google не берёт из него сниппет (data-nosnippet).
function hideHome(html) {
  const a = html.indexOf('<div id="view-home">'), b = html.indexOf('<div id="view-game"');
  if (a < 0 || b < a) return html;
  let home = html.slice(a, b);
  const end = home.lastIndexOf('</div>');
  if (end < 0) return html;
  home = home.slice(0, end) + '<!--/noindex-->' + home.slice(end);
  home = home.replace('<div id="view-home">', '<div id="view-home" hidden data-nosnippet><!--noindex-->').replace(/<(\/?)h1>/g, '<$1h2>')
    .replace(/<img /g, '<img loading="lazy" '); // не видно — не качаем
  return html.slice(0, a) + home + html.slice(b);
}

// У магазина один продавец. У каждого пакета своя цена, а не общий диапазон
// цен разных продавцов. Игра и все её предложения остаются на одном URL.
function gameOffers(g) {
  const common = { '@type': 'Offer', priceCurrency: 'RUB', availability: 'https://schema.org/InStock',
    seller: { '@type': 'Organization', name: 'Vaigame' } };
  if (g.custom) {
    const [min, max] = [minPrice(g), Number(g.custom.max)].map(sum => topupRub(g, sum));
    return { ...common, name: 'Пополнение на свою сумму', price: min,
      priceSpecification: { '@type': 'PriceSpecification', priceCurrency: 'RUB', minPrice: min, ...(max >= min ? { maxPrice: max } : {}) } };
  }
  return offered(g).map(p => ({ ...common, name: p.title, sku: `${g.id}:${p.id}`, price: p.price }));
}

// Страница игры: та же index.html, но с заголовками, разметкой и блоком для поиска. view — готовый экран покупки (storefront.mjs).
export function renderLanding(html, { catalog, game: g, base, view = null }) {
  const url = `${base}/${slugOf(g)}`;
  const c = copyOf(g);
  const cat = catalog.categories.find(x => x.id === g.cat);
  const icon = g.iconUrl || `assets/games/${g.icon}`;
  const image = /^https?:/.test(icon) ? icon : `${base}/${icon.replace(/^\//, '')}`;
  const pk = offered(g);
  const min = minPrice(g), max = Number(g.custom?.max);
  const own = moreOf(g, catalog), q = faq(g, own);
  const schema = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Vaigame', item: `${base}/` },
      { '@type': 'ListItem', position: 2, name: g.name, item: url }] },
    { '@context': 'https://schema.org', '@type': 'Product', name: g.name, description: c.desc, image, url,
      brand: { '@type': 'Brand', name: g.name }, offers: gameOffers(g) },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: q.map(([n, a]) => ({ '@type': 'Question', name: n, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ];
  // В таблице — все товары в наличии, у пополнения на свою сумму — пределы.
  const rows = g.custom
    ? `<tr><td>Пополнение на свою сумму</td><td>от ${rub(min || 0)}${max ? ` до ${rub(max)}` : ''}</td></tr>`
    : pk.map(p => `<tr><td>${esc(p.title)}</td><td>${rub(p.price)}</td></tr>`).join('');
  const related = seoGames(catalog).filter(x => x.id !== g.id && x.cat === g.cat).slice(0, 8);
  const section = `<section class="sec seo" id="seo" data-for="game:${esc(g.id)}">
    <h2>${esc(c.h2)}</h2>
    <p class="seo-lead">${esc(c.intro)}</p>
    ${own?.p.length ? `<div class="seo-card seo-about"><h3>${esc(own.h)}</h3>${own.p.map(t => `<p>${esc(t)}</p>`).join('')}</div>` : ''}
    <div class="seo-grid">
      <div class="seo-card"><h3>Цены</h3><table class="seo-prices"><tbody>${rows}</tbody></table><p class="seo-note">${g.custom ? 'Столько придёт на кошелёк. Цена вместе с комиссией СБП видна до оплаты.' : 'Цены — в рублях, комиссия СБП добавляется при оплате.'}</p></div>
      <div class="seo-card"><h3>Как это работает</h3><ol class="seo-steps">${steps(g).map(s => `<li>${esc(s)}</li>`).join('')}</ol></div>
    </div>
    <div class="seo-card seo-faq"><h3>Частые вопросы</h3>${q.map(([n, a]) => `<details><summary>${esc(n)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
    ${related.length ? `<p class="seo-rel">Ещё в разделе «${esc(cat?.name || 'Каталог')}»: ${related.map(x => `<a href="/${slugOf(x)}">${esc(x.name)}</a>`).join(', ')}.</p>` : ''}
    ${giftKind(g) ? `<p class="seo-rel">Выбираете подарок? <a href="/${GIFTS}">Что подарить геймеру</a> — все способы и цены.</p>` : ''}
  </section>`;
  // Готового экрана нет — хотя бы заголовок игры, пока app.js не построит остальное.
  view ??= `<nav class="crumbs"><a href="/">Главная</a><span>/</span>${cat && cat.name !== g.name ? `<span>${esc(cat.name)}</span><span>/</span>` : ''}<span>${esc(g.name)}</span></nav>
    <div class="g-head"><img src="${esc(icon)}" alt="" width="112" height="112"><div><h1>${esc(g.name)}</h1><p>${esc(g.cur || '')} · большинство заказов за 1–5 минут</p></div></div>`;
  const shell = homeLinks(html).replaceAll('href="#/', 'href="/#/');
  return hideHome(head(shell, { title: c.title, desc: c.desc, url, image, extra: schema.map(ld).join('\n') + '\n' }))
    .replace('<body>', `<body data-landing="${esc(g.id)}">`)
    .replace('<div id="view-game" hidden></div>', () => `<div id="view-game">${view}</div>`)
    .replace('<!--seo-->', () => section)
    .replace('<!--seo-games-->', () => gamesNav(catalog, g.id));
}

// Старая ссылка работает, но без цен, формы оплаты и разметки предложений.
export function renderWaiting(html, { catalog, game: g, base }) {
  const url = base + '/' + slugOf(g);
  const title = g.name + ' — товары временно недоступны | Vaigame';
  const desc = `Товары ${g.name} временно недоступны. Подпишитесь на разовое уведомление в Telegram, чтобы узнать о поступлении и актуальных ценах.`;
  const icon = x => x.iconUrl || 'assets/games/' + x.icon;
  const similar = seoGames(catalog).filter(x => x.id !== g.id)
    .sort((a, b) => Number(b.cat === g.cat) - Number(a.cat === g.cat) || Number(!!b.popular) - Number(!!a.popular)).slice(0, 4);
  const slots = g.packages.length ? `<label class="stock-select">О чём сообщить
    <select id="watchChoice"><option value="">Любой товар игры</option>${g.packages.map(p => `<option value="${esc(p.id)}">${esc(p.title)}</option>`).join('')}</select></label>` : '';
  const content = `<nav class="crumbs"><a href="/">Главная</a><span>/</span><span>${esc(g.name)}</span></nav>
    <section class="stock-hero">
      <img class="stock-cover" src="${esc(icon(g))}" width="128" height="128" alt="">
      <div class="stock-info">
        <h1>${esc(g.name)}</h1>
        <p class="stock-status">Товары временно недоступны</p>
        <p class="stock-copy">Когда товары появятся в продаже, пришлём цены и ссылку на покупку в Telegram.</p>
        ${slots}<div id="watchGame"></div>
        <noscript>Включите JavaScript, чтобы подписаться на уведомление.</noscript>
      </div>
    </section>
    ${similar.length ? `<section class="stock-more">
      <div><h2 class="h2">Сейчас в наличии</h2><a href="/#games">Весь каталог <svg class="i"><use href="#i-arrow"/></svg></a></div>
      <div class="stock-related">${similar.map(x => `<a href="/${slugOf(x)}"><img src="${esc(icon(x))}" alt="" width="50" height="50"><b>${esc(x.name)}</b></a>`).join('')}</div>
    </section>` : ''}`;
  const shell = homeLinks(html).replaceAll('href="#/', 'href="/#/');
  return hideHome(head(shell, { title, desc, url, image: new URL(icon(g), base + '/').href }))
    .replace('<body>', () => `<body data-landing="${esc(g.id)}" data-waiting>`)
    .replace('<div id="view-game" hidden></div>', () => `<div id="view-game">${content}</div>`)
    .replace('<!--seo-games-->', () => gamesNav(catalog, g.id));
}

// Главная: каноничный адрес, разметка магазина и ссылки на все игры.
export function renderHome(html, { catalog, base }) {
  const schema = [
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'Vaigame', url: `${base}/`, logo: `${base}/icon-512.png`, email: 'support@vaigame.com' },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Vaigame', url: `${base}/`, inLanguage: 'ru' },
  ];
  return head(html, { title: HOME_TITLE, desc: homeDesc(catalog), url: `${base}/`, image: `${base}/icon-512.png`, extra: schema.map(ld).join('\n') + '\n' })
    .replace('<!--seo-->', '').replace('<!--seo-games-->', () => gamesNav(catalog, null));
}
export const HOME_TITLE = 'Vaigame — донат в игры: робуксы, UC, пополнение Steam';
// Описание главной. Сколько ещё игр — считаем по каталогу: админы скрывают и открывают игры, и «ещё 50» к 15.12.2026
// стало неправдой (в каталоге осталось 38). Округляем вниз до десятков, чтобы описание не менялось от каждой скрытой игры.
const HOME_NAMED = new Set(['steam', 'roblox', 'pubg', 'genshin']);
export function homeDesc(catalog) {
  const others = seoGames(catalog).filter(g => !HOME_NAMED.has(g.id)).length, tens = Math.floor((others - 1) / 10) * 10;
  return `Пополнение Steam, робуксы Roblox, UC PUBG Mobile, кристаллы Genshin Impact и ${tens >= 10 ? `более ${tens} других игр и сервисов` : 'другие игры и сервисы'}. Оплата по СБП, выдача за 1–5 минут.`;
}

// ───────── Страница «Подарки геймерам» (vaigame.com/podarki) ─────────
// Решение владельца 17.12.2026 («а и б»): спрос «подарок геймеру» 2 478 в месяц, «что подарить геймеру» 1 809, «… на Новый год» ~420
// (Wordstat, декабрь 2026). Отдельная страница, а не экран магазина: app.js её не знает и не прячет. Список подарков — из каталога:
// игры в наличии, кроме тех, где покупку активируют входом в аккаунт на нашем сайте (Fortnite) — такое не подаришь сюрпризом.
export const GIFTS = 'podarki';
export function giftKind(g) {
  if (g.partner || siteAct(g)) return null;
  const d = deliveryOf(g);
  return d === 'login' ? 'steam' : d === 'username' ? 'tg' : d;
}
// Порядок: что чаще дарят (по Wordstat) — первым, дальше популярные игры и порядок каталога.
const GIFT_TOP = ['roblox', 'playstation', 'steam', 'telegram-premium', 'app-store', 'minecraft', 'pubg', 'genshin', 'discord-nitro', 'valorant',
  'xbox', 'nintendo', 'google-play', 'mlbb', 'free-fire', 'xbox-game-pass', 'battle-net'];
export function giftGames(catalog) {
  const rank = g => { const i = GIFT_TOP.indexOf(g.id); return i >= 0 ? i : GIFT_TOP.length + (g.popular ? 0 : 1); };
  return seoGames(catalog).map((g, i) => [g, i]).filter(([g]) => giftKind(g))
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]);
}
// Новогодний вариант заголовков — с 1 декабря по 10 января (по Москве): в это время ищут «подарок геймеру на Новый год».
const nySeason = now => { const d = new Date(now + 3 * 3600e3), m = d.getUTCMonth(); return m === 11 || (m === 0 && d.getUTCDate() <= 10); };
function giftsCopy(catalog, now) {
  const gs = giftGames(catalog), on = id => gs.some(g => g.id === id), ny = nySeason(now);
  const cards = ['PlayStation', 'App Store'].filter((n, i) => on(['playstation', 'app-store'][i]));
  const parts = [on('roblox') && 'робуксы', cards.length && `карты ${listRu(cards)}`,
    gs.some(g => giftKind(g) === 'id') && `${listRu([on('pubg') && 'UC', (on('mlbb') || on('free-fire')) && 'алмазы'].filter(Boolean)) || 'валюта в игры'} по ID друга`,
    on('steam') && 'Steam по логину', on('telegram-premium') && 'Telegram Premium'].filter(Boolean);
  // Описание — не длиннее 175 знаков: лишнее с конца списка убираем.
  const desc = n => `${ny ? 'Подарок геймеру на Новый год' : 'Подарок геймеру'} без доставки: ${n ? parts.slice(0, n).join(', ') : 'донат, карты и подписки'}. Оплата по СБП, выдача за 1–5 минут.`;
  let n = parts.length;
  while (n > 0 && desc(n).length > 175) n--;
  return {
    ny,
    title: ny ? 'Что подарить геймеру на Новый год: донат и подарочные карты | Vaigame' : 'Что подарить геймеру: донат, подарочные карты и подписки | Vaigame',
    desc: desc(n),
    h1: ny ? 'Подарок геймеру на Новый год' : 'Подарок геймеру',
  };
}
// Как подарить — по способу выдачи; группа на странице — только если в ней есть игры.
const GIFT_WAYS = {
  code: { h: 'Подарочные карты и коды', way: 'Код или карта',
    text: 'Код появится в «Моих покупках» — откройте его и перешлите другу. У карт регион должен совпадать со страной аккаунта получателя.' },
  steam: { h: 'Пополнение Steam и Telegram Premium', way: 'Steam по логину', text: 'Укажите логин друга, с которым он входит в Steam (не ник), — деньги придут на его кошелёк.' },
  tg: { h: 'Пополнение Steam и Telegram Premium', way: 'Telegram по username', text: 'Укажите @username друга — Premium подключится на его аккаунт.' },
  id: { h: 'Валюта в игры по ID друга', way: 'По ID друга', text: 'Укажите ID или UID друга из его профиля в игре — валюта придёт прямо на его аккаунт.' },
};
const giftHow = g => {
  const k = giftKind(g), reg = g.cat === 'cards' ? regionsOf(g) : [];
  return k === 'code' ? (reg.length ? reg.join(', ') : 'код') : k === 'steam' ? 'по логину друга' : k === 'tg' ? 'по username друга'
    : `по ${/uid/i.test(g.field?.label || '') ? 'UID' : 'ID'} друга`;
};
function giftLabel(g) {
  if (g.id === 'minecraft') return 'Код для аккаунта Microsoft';
  return g.cat === 'cards' ? giftHow(g) : [g.cur, giftHow(g)].filter(Boolean).join(' · ');
}
function giftPrice(g) {
  if (g.id === 'minecraft') return minecraftItems(g).prices.join(' · ');
  if (MAIN_PACK[g.id] || ['8-ball-pool', 'blood-strike', 'genshin', 'discord-nitro'].includes(g.id)) {
    const item = inStock(g).filter(p => !p.act).sort((a, b) => a.price - b.price)[0];
    return item ? `${item.title} — ${rub(item.price)}` : '';
  }
  const min = minPrice(g);
  return min ? `от ${rub(g.custom ? topupRub(g, min) : min)}` : '';
}
function giftsFaq(catalog) {
  const on = id => giftGames(catalog).some(g => g.id === id);
  const consoles = [on('playstation') && 'PlayStation Store', on('xbox') && 'Xbox', on('nintendo') && 'Nintendo eShop'].filter(Boolean);
  const universal = [
    on('steam') ? 'Универсальный подарок для тех, кто играет на компьютере, — пополнение Steam по логину: деньги можно потратить на любые игры в Steam.' : '',
    consoles.length ? `Для консоли — карта ${listRu(consoles, 'или')} того же региона, что и аккаунт.` : '',
    'Если знаете любимую игру друга — валюту для неё по его ID или код.',
  ].filter(Boolean).join(' ');
  return [
    ['Что подарить геймеру, если не знаю, во что он играет?', universal],
    ['Нужен ли пароль от аккаунта друга?', 'Нет. Для пополнения по ID, логину Steam или username пароль не нужен, а код друг активирует сам в своём аккаунте.'],
    ['Как передать код?', 'После оплаты код появится в «Моих покупках». Откройте его и перешлите другу. Пока код не открыт, он хранится у вас — подарок можно купить заранее. Если у товара есть отметка о записи экрана, включите запись до открытия кода: без неё претензии по коду не принимаются.'],
    ['Когда придёт подарок?', 'Большинство заказов выдаём за 1–5 минут после оплаты. Пополнение по ID, логину или username придёт другу сразу после выдачи, код — когда вы его перешлёте.'],
    ['Можно ли вернуть подарок?', 'Пока код не открыт, от заказа можно отказаться и вернуть деньги. Зачисленный на аккаунт товар и открытый код вернуть нельзя. Если подарок не пришёл по нашей вине, выдадим его заново или вернём деньги — подробности в разделе «Возврат и обмен».'],
    ['Как оплатить?', 'По СБП — в приложении любого российского банка или по QR-коду. Комиссия СБП добавляется к цене, итоговую сумму видно до оплаты.'],
  ];
}
const GIFTS_CSS = `
.gf{max-width:1120px;margin:0 auto;padding:18px max(16px,env(safe-area-inset-right,0px)) 56px max(16px,env(safe-area-inset-left,0px))}
.gf-top{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.gf-top nav{display:flex;gap:6px;flex-wrap:wrap}
.gf-top nav a{padding:8px 14px;border-radius:12px;background:var(--chip);font-weight:600;font-size:14px}
.gf-top nav a:hover{background:var(--chip-hover)}
.gf .crumbs{margin-top:22px}
.gf-hero{margin-top:14px;padding:clamp(24px,4vw,44px);border-radius:var(--radius);border:1px solid var(--line);
  background:radial-gradient(90% 130% at 100% 0%,rgba(123,60,255,.38),transparent 62%),radial-gradient(60% 90% at 0% 100%,rgba(169,139,255,.12),transparent 70%),var(--surface)}
.gf-hero h1{font:800 clamp(30px,5.2vw,54px)/1.02 var(--display);letter-spacing:-.045em;max-width:780px;text-wrap:balance}
.gf-lead{color:var(--ink-2);line-height:1.6;margin-top:16px;max-width:720px;font-size:17px}
.gf-cta{display:inline-flex;align-items:center;gap:8px;margin-top:22px;padding:13px 22px;border-radius:14px;background:var(--lime);color:var(--lime-ink);font-weight:700}
.gf-cta:hover{background:var(--lime-hover)}
.gf-ny{display:flex;align-items:center;justify-content:space-between;gap:12px 20px;flex-wrap:wrap;margin-top:14px;padding:16px 20px;border-radius:18px;
  background:color-mix(in srgb,var(--lime) 12%,var(--surface));border:1px solid color-mix(in srgb,var(--lime) 35%,var(--line))}
.gf-ny p{line-height:1.5}
.gf-ny a{font-weight:700;color:var(--lime-hi);white-space:nowrap}
.gf-ny a:hover{text-decoration:underline}
.gf h2{font:700 clamp(22px,2.4vw,28px)/1.1 var(--display);letter-spacing:-.03em;text-wrap:balance}
.gf-sec{margin-top:44px;scroll-margin-top:16px}
.gf-sub{color:var(--ink-2);margin-top:8px;line-height:1.55;max-width:780px}
.gf-ways{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin-top:18px;list-style:none;counter-reset:w}
.gf-ways li{background:var(--surface);border:1px solid var(--line);border-radius:20px;padding:18px 20px;counter-increment:w}
.gf-ways b{display:flex;align-items:center;gap:10px;font-size:16px}
.gf-ways b::before{content:counter(w);display:grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--lime);color:var(--lime-ink);font-size:13px;flex:none}
.gf-ways p{color:var(--ink-2);line-height:1.5;margin-top:8px;font-size:14.5px}
.gf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px;margin-top:18px}
.gf-tile{display:flex;align-items:flex-start;gap:12px;padding:14px;border-radius:18px;background:var(--surface);border:1px solid var(--line);transition:border-color .15s,transform .15s}
.gf-tile:hover{border-color:var(--lime-2);transform:translateY(-1px)}
.gf-tile img{width:48px;height:48px;border-radius:12px;flex:none;object-fit:cover}
.gf-tile span{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.gf-tile b{font-weight:600;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.gf-tile small{color:var(--muted);font-size:13px;line-height:1.35}
.gf-tile em{font-style:normal;font-weight:700;font-size:14px;color:var(--lime-hi);margin-top:2px}
.gf .seo-faq{margin-top:18px}
.gf-foot{margin-top:56px;padding-top:22px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;gap:10px 20px;color:var(--muted);font-size:14px}
.gf-foot a:hover{color:var(--ink)}
@media (max-width:720px){.gf-lead{font-size:16px}.gf .seo-card{padding:18px}
  .gf-grid{grid-template-columns:1fr 1fr;gap:8px}.gf-tile{flex-direction:column;gap:10px;padding:12px}.gf-tile img{width:44px;height:44px}}
`;
// ny — сводка новогодней акции (winter.summary): пока акция идёт, на странице — строка со ссылкой на неё.
export function renderGifts({ catalog, base, ny = null, now = Date.now() }) {
  const url = `${base}/${GIFTS}`, c = giftsCopy(catalog, now), gs = giftGames(catalog), q = giftsFaq(catalog);
  const icon = g => g.iconUrl || `/assets/games/${g.icon}`;
  const kinds = ['code', 'steam', 'tg', 'id'].filter(k => gs.some(g => giftKind(g) === k));
  const groups = [];
  for (const k of kinds) { const h = GIFT_WAYS[k].h, x = groups.find(y => y.h === h); x ? x.kinds.push(k) : groups.push({ h, kinds: [k] }); }
  // Подпись: у карт — регионы (что это карты, сказано в заголовке группы), у остальных — что это и как дарится.
  const tile = g => {
    const price = giftPrice(g);
    return `<a class="gf-tile" href="/${slugOf(g)}"><img src="${esc(icon(g))}" alt="" width="48" height="48" loading="lazy"><span><b>${esc(g.name)}</b><small>${esc(giftLabel(g))}</small>${price ? `<em>${esc(price)}</em>` : ''}</span></a>`;
  };
  const nyOn = ny?.enabled && ny.active && Number(ny.end) > now;
  const nyLast = nyOn ? new Date(Number(ny.end) - 1 + 3 * 3600e3) : null;
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const schema = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Vaigame', item: `${base}/` },
      { '@type': 'ListItem', position: 2, name: 'Подарки геймерам', item: url }] },
    { '@context': 'https://schema.org', '@type': 'ItemList', name: c.h1, itemListElement: gs.map((g, i) => ({ '@type': 'ListItem', position: i + 1, name: g.name, url: `${base}/${slugOf(g)}` })) },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: q.map(([n, a]) => ({ '@type': 'Question', name: n, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ];
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#0f0f13">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(c.title)}</title>
<meta name="description" content="${esc(c.desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:title" content="${esc(c.title.replace(/ \| Vaigame$/, ''))}">
<meta property="og:description" content="${esc(c.desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Vaigame">
<meta property="og:locale" content="ru_RU">
<meta property="og:image" content="${esc(base)}/icon-512.png">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/assets/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/site.webmanifest">
<link rel="stylesheet" href="/styles.css?v=1">
<script src="/theme.js?v=1"></script>
<style>${GIFTS_CSS}</style>
${schema.map(ld).join('\n')}
</head>
<body>
<main class="gf">
  <header class="gf-top">
    <a class="brand" href="/"><img src="/assets/icon.svg" alt=""><span class="stk" aria-label="Vaigame"><b>VAI</b><b>GAME</b></span></a>
    <nav aria-label="Магазин"><a href="/">Каталог игр</a><a href="/#/account">Мои покупки</a></nav>
  </header>
  <nav class="crumbs" aria-label="Навигация"><a href="/">Главная</a><span>/</span><span>Подарки геймерам</span></nav>
  <section class="gf-hero">
    <h1>${esc(c.h1)}</h1>
    <p class="gf-lead">${c.ny ? 'Подарок к Новому году' : 'Подарок на день рождения или праздник'} — без доставки и без пароля от аккаунта: валюта в игру по ID друга, подарочная карта или код, пополнение Steam по логину, Telegram Premium по username. Оплата по СБП, большинство заказов выдаём за 1–5 минут.</p>
    <a class="gf-cta" href="#gifts">Выбрать подарок</a>
  </section>
  ${nyOn ? `<div class="gf-ny"><p><b>Новогодняя акция Vaigame</b> — до ${nyLast.getUTCDate()} ${MONTHS[nyLast.getUTCMonth()]} включительно. Подробности и правила — на странице акции.</p><a href="/new-year">Открыть акцию →</a></div>` : ''}
  <section class="gf-sec">
    <h2>Как подарить</h2>
    <p class="gf-sub">Способ зависит от товара — он указан под названием игры. Пароль от аккаунта друга не нужен ни в одном случае.</p>
    <ol class="gf-ways">${kinds.map(k => `<li><b>${esc(GIFT_WAYS[k].way)}</b><p>${esc(GIFT_WAYS[k].text)}</p></li>`).join('')}</ol>
  </section>
  ${groups.map((x, i) => `<section class="gf-sec"${i ? '' : ' id="gifts"'}>
    <h2>${esc(x.h)}</h2>
    <div class="gf-grid">${gs.filter(g => x.kinds.includes(giftKind(g))).map(tile).join('')}</div>
  </section>`).join('\n  ')}
  <section class="gf-sec">
    <h2>Частые вопросы</h2>
    <div class="seo-card seo-faq">${q.map(([n, a], i) => `<details${i ? '' : ' open'}><summary>${esc(n)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
  </section>
  <div class="gf-foot"><a href="/">Каталог игр</a><a href="/#/account">Мои покупки</a><a href="https://t.me/vaigame_bot?start=support" target="_blank" rel="noopener">Поддержка в Telegram</a><a href="/legal.html#refund">Возврат и обмен</a><a href="/legal.html#offer">Публичная оферта</a><span>© 2026 Vaigame</span></div>
</main>
<script src="/metrika.js?v=1" data-ym=""></script>
</body>
</html>
`;
}
export const giftsFingerprint = (catalog, now = Date.now()) => 'gifts-' + fnv(JSON.stringify([giftsCopy(catalog, now), giftsFaq(catalog),
  giftGames(catalog).map(g => [slugOf(g), g.name, giftLabel(g), g.custom ? g.custom.min : giftPrice(g)])])); // цена Steam идёт за курсом: это не новая страница

// Учитываем содержимое таблицы, способ получения и разметку, а не время сборки.
// Кнопки оформления, сортировка каталога и скрытые пакеты дату не меняют.
const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
export function fingerprint(g, catalog) {
  const own = moreOf(g, catalog);
  return fnv(JSON.stringify([slugOf(g), g.name, g.cur, g.iconUrl || g.icon, copyOf(g), own?.h, own?.p,
    steps(g), faq(g, own), g.custom ? [g.custom.min, g.custom.max] : gameOffers(g), !!giftKind(g)]));
}
// На главной каталог и баннеры ссылаются на прямые адреса игр.
export const homeFingerprint = catalog => 'home-' + fnv(JSON.stringify([HOME_TITLE, homeDesc(catalog),
  seoGames(catalog).map(g => [g.name, '/' + slugOf(g)]).sort((a, b) => a[1].localeCompare(b[1]))]));

export function sitemapXml({ catalog, base, lastmod = {} }) {
  const day = d => (d || new Date().toISOString()).slice(0, 10);
  const urls = [{ loc: `${base}/`, pr: '1.0', at: lastmod[`${base}/`] },
    ...(giftGames(catalog).length ? [{ loc: `${base}/${GIFTS}`, pr: '0.8', at: lastmod[`${base}/${GIFTS}`] }] : []),
    ...seoGames(catalog).map(g => ({ loc: `${base}/${slugOf(g)}`, pr: '0.8', at: lastmod[`${base}/${slugOf(g)}`] }))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${esc(u.loc)}</loc><lastmod>${day(u.at)}</lastmod><priority>${u.pr}</priority></url>`).join('\n')}\n</urlset>\n`;
}

// ───────── llms.txt: справка о магазине для ИИ-ассистентов (ChatGPT, Perplexity, Алиса…) ─────────
// Как у GPTSubs: факты, способы оплаты и цены берём из каталога и настроек при каждом запросе — вручную ничего не правим.
// Только то, что правда для всех заказов (как FAQ страниц игр и раздел «Возврат и обмен» в legal.html).
const PAY_TEXT = { SBP: 'СБП — в приложении любого российского банка или по QR-коду', CARD: 'банковская карта', CRYPTO: 'USDT' };
const lcRu = s => String(s || '').replace(/^[А-ЯЁ](?=[а-яё])/, c => c.toLowerCase());
const pct = n => String(n).replace('.', ',') + '%';
// Как покупка приходит к покупателю — одной фразой.
function howText(g) {
  const d = deliveryOf(g), f = g.field?.label || 'ID игрока', extra = (g.extra || []).map(x => lcRu(x.label)).filter(Boolean);
  if (d === 'login') return 'пополнение по логину Steam (не по нику), пароль не нужен';
  if (d === 'username') return `по ${f.replace(/^Username/, 'username')} получателя`;
  if (loginOnly(g)) return `пополнение через вход в аккаунт ${g.login}: после оплаты нужны почта и пароль`;
  if (d === 'code' && inStock(g).some(p => p.act)) return 'коды выдаются в «Моих покупках», для товаров с активацией войдите в аккаунт по инструкции на сайте';
  if (d === 'code') return 'официальный код — появляется в «Моих покупках» после оплаты, покупатель активирует его в своём аккаунте';
  return `пополнение по ${f}${extra.length ? ` (нужен также ${extra.join(', ')})` : ''}, пароль не нужен${offered(g).some(viaLogin) ? ' (кроме товаров с пометкой «вход в аккаунт»)' : ''}`;
}
// act(gameId, packageId) — товар, который покупатель активирует на сайте после оплаты (Roblox Plus, Fortnite): кода он не получает.
function priceLines(g, act) {
  if (g.custom) {
    const c = g.custom, regs = (c.regions || []).map(r => String(r.label || '').replace(/^Другие/, 'другие')).filter(Boolean);
    return [`- Пополнение на свою сумму: от ${rub(c.min)} до ${rub(c.max)}${regs.length ? ` для аккаунтов региона «${regs[0]}»` : ''} (столько придёт на кошелёк; цена зависит от курса и видна до оплаты)`,
      ...(regs.length > 1 ? [`- Другие регионы аккаунта: ${regs.slice(1).join(', ')} — сумма в валюте региона`] : [])];
  }
  const all = offered(g).sort((a, b) => a.price - b.price);
  return all.map(p => `- ${p.title} — ${rub(p.price)}${act(g.id, p.id) && !viaLogin(p) ? ' (активация на сайте после оплаты, в «Моих покупках»)' : ''}`);
}
export function llmsTxt({ catalog, base, payFees = [], act = () => null, day = new Date().toISOString().slice(0, 10) }) {
  // Популярные — первыми, дальше в порядке каталога.
  const games = seoGames(catalog).map((g, i) => [g, i]).sort((a, b) => (b[0].popular ? 1 : 0) - (a[0].popular ? 1 : 0) || a[1] - b[1]).map(x => x[0]);
  const short = payFees.map(f => f.label).join(', ') || 'СБП';
  const long = payFees.length ? payFees.map(f => PAY_TEXT[f.method] || f.label).join('; ') : PAY_TEXT.SBP;
  const fees = payFees.filter(f => f.fee > 0);
  const fee = !fees.length ? '' : payFees.length === 1 ? `; комиссия ${pct(fees[0].fee)} добавляется к цене, итоговая сумма видна до оплаты`
    : `; комиссия добавляется к цене (${fees.map(f => `${f.label} — ${pct(f.fee)}`).join(', ')}), итоговая сумма видна до оплаты`;
  // Все товары игры активируются на сайте (Fortnite) — кода нет: так и пишем, без правила записи экрана (сайт его тоже не показывает).
  const allAct = g => !g.custom && !loginOnly(g) && inStock(g).length > 0 && inStock(g).every(p => act(g.id, p.id));
  const actGames = games.filter(g => !g.custom && !loginOnly(g) && inStock(g).some(p => act(g.id, p.id))).map(g => g.name);
  const loginGames = games.filter(g => offered(g).some(viaLogin)).map(g => g.name);
  const block = g => {
    const whole = allAct(g), reg = g.cat === 'cards' && regionsOf(g).length ? ` Регион: ${regionsOf(g).join(', ')}.` : '';
    const how = whole ? 'покупатель активирует покупку сам на сайте после оплаты — в «Моих покупках» есть кнопка «Активировать» и инструкция' : howText(g);
    const rec = g.recordWarning && !whole ? ' Перед открытием кода включите запись экрана.' : '';
    return [`### ${g.name}`, `${g.cur ? `${g.cur}: ` : ''}${how}.${reg}${rec} Страница: ${base}/${slugOf(g)}`, ...priceLines(g, whole ? () => null : act), ''].join('\n');
  };
  return `# Vaigame

> Vaigame (${new URL(base).host}) — магазин игровой валюты, пополнений и подарочных карт для покупателей из России: ${games.slice(0, 6).map(g => g.name).join(', ')} и другие. Оплата: ${short}. Большинство заказов выдаём за 1–5 минут после оплаты.

Обновлено: ${day}. Цены и наличие в этом файле берутся из каталога магазина автоматически. Игр и сервисов в каталоге: ${games.length}.

## Ключевые факты

- Товары продаёт сам магазин Vaigame: это не площадка с частными продавцами.
- Как приходит покупка: пополнение по ID или UID игрока, по логину Steam или по username в Telegram — пароль от аккаунта для этого не нужен; коды и подарочные карты появляются в разделе «Мои покупки».
- Оплата: ${long}${fee}.
- Большинство заказов выдаём за 1–5 минут после оплаты; статус заказа виден в «Моих покупках».${actGames.length ? `
- Часть товаров (в ${actGames.length === 1 ? 'игре' : 'играх'} ${actGames.join(', ')}) покупатель активирует сам на сайте после оплаты: в «Моих покупках» есть кнопка «Активировать» и инструкция.` : ''}${loginGames.length ? `
- Товары с пометкой «вход в аккаунт» (${loginGames.join(', ')}) пополняются через вход в аккаунт игры: после оплаты покупатель вводит почту и пароль в «Моих покупках». Для остальных товаров этой игры пароль не нужен.` : ''}
- Если оплаченный товар не пришёл или код не работает по вине магазина, напишите в поддержку в течение 24 часов после оплаты или получения: после проверки магазин выдаст товар заново, заменит его или вернёт деньги полностью (тем же способом оплаты, до 10 рабочих дней).
- Коды: у игр, где это указано ниже, перед открытием кода в «Моих покупках» нужно включить запись экрана. Без видеозаписи претензии «код уже активирован» не принимаются; после открытия кода возврат возможен, только если на записи видно, что код был активирован раньше.
- Поддержка круглосуточно: Telegram-бот @vaigame_bot (https://t.me/vaigame_bot?start=support), почта support@vaigame.com.

## Игры и цены (в рублях)

${games.map(block).join('\n')}
## Документы и контакты

- [Публичная оферта](${base}/legal.html#offer): условия покупки.
- [Возврат и обмен](${base}/legal.html#refund)
- [Политика конфиденциальности](${base}/legal.html#privacy)
- Telegram-бот поддержки: https://t.me/vaigame_bot?start=support
- Почта: support@vaigame.com

## Optional

- [Каталог игр](${base}/)
- [Подарки геймерам](${base}/${GIFTS}): что подарить и как — валюта по ID друга, код или карта, Steam по логину, Telegram Premium по username
- [Программа «Пригласи друга»](${base}/legal.html#referral)
`;
}
