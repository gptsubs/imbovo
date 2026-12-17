// SEO Vaigame: у каждой игры свой адрес — vaigame.com/roblox, vaigame.com/steam. Сервер отдаёт ту же страницу магазина,
// но с заголовком и описанием под поисковые запросы, разметкой Schema.org и блоком «как купить, цены, вопросы» —
// его видят и поисковики без JavaScript, и покупатели; покупают на этой же странице (экран игры строит app.js).
// Плюс sitemap.xml и IndexNow: Яндекс узнаёт о новых и изменённых страницах в тот же день.
// Тексты — по запросам из Wordstat (декабрь 2026): «купить робуксы», «пополнить стим», «кристаллы геншин», «юси пубг»…

// Адрес страницы: id игры, если он понятен человеку; иначе — как игру называют в поиске.
const SLUG = {
  pubg: 'pubg-mobile', genshin: 'genshin-impact', hsr: 'honkai-star-rail', mlbb: 'mobile-legends', zzz: 'zenless-zone-zero',
  nikke: 'goddess-of-victory-nikke', 'r6-mobile': 'rainbow-six-mobile', nintendo: 'nintendo-eshop', 'ea-fc': 'ea-sports-fc',
};
// Адреса, занятые сайтом: игра с таким id своей страницы не получит.
const RESERVED = new Set(['api', 'admin', 'admin.html', 'assets', 'vendor', 'brands', 'logos', 'avatars', 'game-icons', 'r', 'legal', 'index', 'robots',
  'sitemap', 'blog', 'favicon', 'account', 'reviews', 'invite', 'game', 'search', 'login', 'pay', 'help']);
export const slugOf = g => SLUG[g.id] || g.id;
const SLUG_OK = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Свои тексты для самых востребованных игр. {min} — цена самого дешёвого товара в наличии.
// title ≤ ~65 знаков (столько показывают Яндекс и Google), description ≤ ~160.
const COPY = {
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
    title: 'Донат Геншин: кристаллы Genshin Impact и Луна от {min} | Vaigame',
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
    title: 'Купить Valorant Points (VP) от {min} — коды | Vaigame',
    desc: 'Valorant Points (VP) официальными кодами Riot: номиналы на любой бюджет. Оплата по СБП, код — в «Моих покупках» через 1–5 минут, его можно подарить.',
    h2: 'Как купить VP для Valorant',
    intro: 'VP продаём кодами Riot Games. После оплаты код появится в «Моих покупках» — активируйте его в клиенте Valorant или Riot, и Valorant Points придут на баланс. Обратите внимание на регион кода: он указан в названии товара.',
  },
  minecraft: {
    title: 'Купить Minecraft (Майнкрафт): лицензия и Minecoins от {min} | Vaigame',
    desc: 'Лицензионные ключи Minecraft и Minecoins официальными кодами. Оплата по СБП, код — в «Моих покупках» через 1–5 минут после оплаты, его можно подарить.',
    h2: 'Как купить Minecraft и Minecoins',
    intro: 'Ключи Minecraft и Minecoins продаём официальными кодами. После оплаты код появится в «Моих покупках» — активируйте его в аккаунте Microsoft. Какая версия и для какой платформы код — написано в названии товара.',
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
    title: 'Пополнить Google Play — подарочные карты от {min} | Vaigame',
    desc: 'Подарочные карты Google Play. Регион карт: {regions}. Оплата по СБП, код — в «Моих покупках» через 1–5 минут после оплаты; карту можно подарить.',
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
    title: 'Купить Discord Nitro (Дискорд Нитро) в России от {min} | Vaigame',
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
    title: 'Донат Zenless Zone Zero — монохромы по UID от {min} | Vaigame',
    desc: 'Пополнение Zenless Zone Zero по UID: монохромы и Интернот-подписка. Оплата по СБП, начисление за 1–5 минут без пароля от аккаунта.',
    h2: 'Как задонатить в Zenless Zone Zero',
    intro: 'Монохромы зачисляем по UID и серверу — UID виден в профиле прокси. Выберите пакет или Интернот-подписку, укажите UID и сервер, оплатите по СБП — монохромы придут на аккаунт. Входить в аккаунт HoYoverse нам не нужно.',
  },
  fortnite: {
    title: 'Купить В-баксы Fortnite и Fortnite Crew от {min} | Vaigame',
    desc: 'В-баксы (V-Bucks) и Fortnite Crew на ваш аккаунт Epic Games: оплатите по СБП, затем в «Моих покупках» войдите в Epic прямо на сайте — покупка придёт на аккаунт.',
    h2: 'Как купить V-Bucks',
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
const inStock = g => (g.packages || []).filter(p => p.price > 0 && !p.soldOut);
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
const fill = (t, g) => t.replace('{min}', minPrice(g) ? rub(minPrice(g)) : '').replace(/ от {2,}/, ' ').replace(/\s+—\s+\|/, ' |')
  .replace(/\{regions\}/g, regionsOf(g).join(', ') || 'указан в названии товара');

// Заголовок, описание, подзаголовок и вступление страницы игры: свои — для популярных, для остальных — по шаблону.
export function copyOf(g) {
  const c = COPY[g.id] || {};
  const min = minPrice(g), price = min ? ` от ${rub(min)}` : '';
  const d = deliveryOf(g), cur = g.cur || '';
  const field = lc(g.field?.label || 'ID игрока');
  const isCur = g.cat === 'cur', what = isCur ? `${acc(cur)} ${g.name}` : g.name;
  const by = { login: 'по логину', username: 'по username', code: 'официальными кодами', id: `по ${/^uid/i.test(g.field?.label || '') ? 'UID' : 'ID игрока'}` }[d];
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
    ? `${cur} ${g.name} официальными кодами.${reg} Оплата по СБП, код — в «Моих покупках» через 1–5 минут после оплаты.`
    : `${isCur ? `${cur} ${g.name}` : g.name} — пополнение ${by}, без пароля от аккаунта. Оплата по СБП, зачисление за 1–5 минут после оплаты.`);
  const h2 = c.h2 || (isCur ? `Как купить ${acc(cur)} ${g.name}` : /карт/i.test(cur) ? `Как пополнить ${g.name}` : `Как купить ${g.name}`);
  const intro = c.intro ? fill(c.intro, g) : g.desc || (act
    ? `После оплаты по СБП откройте «Мои покупки», нажмите «Активировать» и войдите в ${actAccount(g)} — покупка придёт на этот аккаунт.`
    : d === 'code'
    ? `${cur} ${g.name} продаём официальными кодами. После оплаты код появится в «Моих покупках» — активируйте его в своём аккаунте. Номинал и регион кода указаны в названии товара.`
    : `${cur} ${g.name} зачисляем ${by} — его можно найти в профиле в игре (${field}). Укажите его при заказе, оплатите по СБП, и покупка придёт на аккаунт. Пароль от аккаунта не нужен.`);
  return { title, desc, h2, intro };
}

// Шаги «как купить» — по способу выдачи.
function steps(g) {
  const d = deliveryOf(g), f = g.field?.label || 'ID игрока';
  if (d === 'login') return ['Введите сумму пополнения и логин Steam — тот, с которым входите в Steam, а не ник из профиля.', 'Оплатите по СБП — в приложении банка или по QR-коду.', 'Деньги придут на баланс Steam; статус заказа виден в «Моих покупках».'];
  if (d === 'username') return [`Выберите срок подписки и укажите ${f.toLowerCase()} получателя.`, 'Оплатите по СБП — в приложении банка или по QR-коду.', 'Подписку подключим за 1–5 минут; статус заказа — в «Моих покупках».'];
  if (siteAct(g)) return ['Выберите товар и нажмите «Купить».', 'Оплатите по СБП — в приложении банка или по QR-коду.', `В «Моих покупках» нажмите «Активировать» и войдите в ${actAccount(g)} — покупка придёт на этот аккаунт.`];
  if (d === 'code') return ['Выберите номинал и нажмите «Купить».', 'Оплатите по СБП — в приложении банка или по QR-коду.', `Через 1–5 минут код появится в «Моих покупках». Нажмите «Получить код» и активируйте его в аккаунте ${g.name}.`];
  return [`Выберите пакет и укажите ${f} — его видно в профиле в игре.`, 'Оплатите по СБП — в приложении банка или по QR-коду.', 'Покупка придёт на аккаунт за 1–5 минут; статус заказа — в «Моих покупках».'];
}
// Вопросы — только то, что правда для всех заказов (как на главной).
function faq(g) {
  const d = deliveryOf(g);
  const q = [
    ['Сколько ждать?', 'Большинство заказов выдаём за 1–5 минут после оплаты. Статус заказа виден в разделе «Мои покупки».'],
    ['Как оплатить?', 'По СБП — в приложении любого российского банка или по QR-коду. Комиссия СБП добавляется к цене, итоговую сумму видно до оплаты.'],
    ['Что если покупка не пришла?', 'Напишите в поддержку и укажите номер заказа — выдадим товар или вернём деньги полностью.'],
  ];
  // Активация на сайте — вход в аккаунт получателя, отдельного кода нет: «переслать код» было бы неправдой, вопрос о подарке не задаём.
  if (siteAct(g)) return q;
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
    if (!SLUG_OK.test(s) || RESERVED.has(s) || seen.has(s)) return false;
    seen.add(s); return true;
  });
}
export const gameBySlug = (catalog, slug) => seoGames(catalog).find(g => slugOf(g) === slug) || null;
// Старый адрес по id игры (vaigame.com/pubg) — куда перенаправить: на страницу с понятным адресом (/pubg-mobile).
export const aliasOf = (catalog, id) => { const g = seoGames(catalog).find(x => x.id === id && slugOf(x) !== id); return g ? slugOf(g) : null; };

// JSON внутри <script type="application/ld+json">: «<» экранируем, чтобы текст из каталога не закрыл тег.
const ld = obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

function head(html, { title, desc, url, image, extra = '' }) {
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(title.replace(/ \| Vaigame$/, ''))}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`)
    .replace('</head>', `<link rel="canonical" href="${esc(url)}">\n<meta property="og:url" content="${esc(url)}">\n<meta property="og:type" content="website">\n<meta property="og:site_name" content="Vaigame">\n<meta property="og:locale" content="ru_RU">${image ? `\n<meta property="og:image" content="${esc(image)}">` : ''}\n${extra}</head>`);
}
// Ссылки на все игры — внизу каждой страницы: по ним поисковики находят страницы игр.
function gamesNav(catalog, current) {
  const links = seoGames(catalog).map(g => g.id === current ? `<span>${esc(g.name)}</span>` : `<a href="/${slugOf(g)}">${esc(g.name)}</a>`);
  return `<nav class="f-games" aria-label="Все игры"><h4>Игры и сервисы</h4><div>${links.join('')}</div></nav>`;
}

// Главная внутри страницы игры скрыта (откроется по «Каталог» без перезагрузки), но поисковики видят её текст.
// Чтобы у страницы игры не было чужого заголовка и повтора текста главной: h1 главной → h2 (стиль у них общий),
// Яндекс не индексирует блок (<!--noindex-->), Google не берёт из него сниппет (data-nosnippet).
function hideHome(html) {
  const a = html.indexOf('<div id="view-home">'), b = html.indexOf('<div id="view-game"');
  if (a < 0 || b < a) return html;
  let home = html.slice(a, b);
  const end = home.lastIndexOf('</div>');
  if (end < 0) return html;
  home = home.slice(0, end) + '<!--/noindex-->' + home.slice(end);
  home = home.replace('<div id="view-home">', '<div id="view-home" hidden data-nosnippet><!--noindex-->').replace(/<(\/?)h1>/g, '<$1h2>');
  return html.slice(0, a) + home + html.slice(b);
}

// Страница игры: та же index.html, но с заголовками, разметкой и блоком для поиска; экран покупки строит app.js.
export function renderLanding(html, { catalog, game: g, base }) {
  const url = `${base}/${slugOf(g)}`;
  const c = copyOf(g);
  const cat = catalog.categories.find(x => x.id === g.cat);
  const icon = g.iconUrl || `assets/games/${g.icon}`;
  const image = /^https?:/.test(icon) ? icon : `${base}/${icon.replace(/^\//, '')}`;
  const pk = inStock(g);
  const min = minPrice(g), max = pk.length ? Math.max(...pk.map(p => p.price)) : g.custom ? Math.round(Number(g.custom.max) || 0) : null;
  const q = faq(g);
  const schema = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Vaigame', item: `${base}/` },
      { '@type': 'ListItem', position: 2, name: g.name, item: url }] },
    { '@context': 'https://schema.org', '@type': 'Product', name: g.cat === 'cur' && g.cur ? `${g.cur} ${g.name}` : g.name, description: c.desc, image, url,
      brand: { '@type': 'Brand', name: g.name },
      ...(min ? { offers: { '@type': 'AggregateOffer', priceCurrency: 'RUB', lowPrice: min, ...(max ? { highPrice: max } : {}), offerCount: pk.length || 1,
        availability: 'https://schema.org/InStock', seller: { '@type': 'Organization', name: 'Vaigame' } } } : {}) },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: q.map(([n, a]) => ({ '@type': 'Question', name: n, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ];
  // Цены — до 12 товаров в наличии; у пополнения на свою сумму — пределы.
  const rows = g.custom
    ? `<tr><td>Пополнение на свою сумму</td><td>от ${rub(min || 0)}${max ? ` до ${rub(max)}` : ''}</td></tr>`
    : pk.slice(0, 12).map(p => `<tr><td>${esc(p.title)}</td><td>${rub(p.price)}</td></tr>`).join('');
  const more = !g.custom && pk.length > 12 ? `<p class="seo-more">И ещё ${pk.length - 12} — выберите выше.</p>` : '';
  const related = seoGames(catalog).filter(x => x.id !== g.id && x.cat === g.cat).slice(0, 8);
  const section = `<section class="sec seo" id="seo" data-for="game:${esc(g.id)}">
    <h2>${esc(c.h2)}</h2>
    <p class="seo-lead">${esc(c.intro)}</p>
    <div class="seo-grid">
      <div class="seo-card"><h3>Цены</h3><table class="seo-prices"><tbody>${rows}</tbody></table>${more}<p class="seo-note">Цены — в рублях, комиссия СБП добавляется при оплате.</p></div>
      <div class="seo-card"><h3>Как это работает</h3><ol class="seo-steps">${steps(g).map(s => `<li>${esc(s)}</li>`).join('')}</ol></div>
    </div>
    <div class="seo-card seo-faq"><h3>Частые вопросы</h3>${q.map(([n, a]) => `<details><summary>${esc(n)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
    ${related.length ? `<p class="seo-rel">Ещё в разделе «${esc(cat?.name || 'Каталог')}»: ${related.map(x => `<a href="/${slugOf(x)}">${esc(x.name)}</a>`).join(', ')}.</p>` : ''}
  </section>`;
  // Пока app.js не построил экран покупки — заголовок игры (его же видят поисковики без JavaScript).
  const placeholder = `<nav class="crumbs"><a href="/">Главная</a><span>/</span>${cat && cat.name !== g.name ? `<span>${esc(cat.name)}</span><span>/</span>` : ''}<span>${esc(g.name)}</span></nav>
    <div class="g-head"><img src="${esc(icon)}" alt="" width="112" height="112"><div><h1>${esc(g.name)}</h1><p>${esc(g.cur || '')} · выдача за 1–5 минут</p></div></div>`;
  return hideHome(head(html, { title: c.title, desc: c.desc, url, image, extra: schema.map(ld).join('\n') + '\n' }))
    .replace('<body>', `<body data-landing="${esc(g.id)}">`)
    .replace('<div id="view-game" hidden></div>', `<div id="view-game">${placeholder}</div>`)
    .replace('<!--seo-->', section)
    .replace('<!--seo-games-->', gamesNav(catalog, g.id));
}

// Главная: каноничный адрес, разметка магазина и ссылки на все игры.
export function renderHome(html, { catalog, base }) {
  const schema = [
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'Vaigame', url: `${base}/`, logo: `${base}/icon-512.png`, email: 'support@vaigame.com' },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Vaigame', url: `${base}/`, inLanguage: 'ru' },
  ];
  return head(html, { title: HOME_TITLE, desc: homeDesc(catalog), url: `${base}/`, image: `${base}/icon-512.png`, extra: schema.map(ld).join('\n') + '\n' })
    .replace('<!--seo-->', '').replace('<!--seo-games-->', gamesNav(catalog, null));
}
export const HOME_TITLE = 'Vaigame — донат в игры: робуксы, UC, пополнение Steam';
// Описание главной. Сколько ещё игр — считаем по каталогу: админы скрывают и открывают игры, и «ещё 50» к 15.12.2026
// стало неправдой (в каталоге осталось 38). Округляем вниз до десятков, чтобы описание не менялось от каждой скрытой игры.
const HOME_NAMED = new Set(['steam', 'roblox', 'pubg', 'genshin']);
export function homeDesc(catalog) {
  const others = seoGames(catalog).filter(g => !HOME_NAMED.has(g.id)).length, tens = Math.floor((others - 1) / 10) * 10;
  return `Пополнение Steam, робуксы Roblox, UC PUBG Mobile, кристаллы Genshin Impact и ${tens >= 10 ? `более ${tens} других игр и сервисов` : 'другие игры и сервисы'}. Оплата по СБП, выдача за 1–5 минут.`;
}

// Отпечаток страницы для IndexNow и lastmod в sitemap: меняется, когда меняются заголовок, описание или цены.
const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
export function fingerprint(g) {
  const c = copyOf(g);
  return fnv(JSON.stringify([c.title, c.desc, c.intro, g.name, (g.packages || []).map(p => [p.title, p.price, !!p.soldOut]), g.custom ? [g.custom.min, g.custom.max] : null]));
}
// Главная: меняется вместе с заголовком и описанием (число игр в описании).
export const homeFingerprint = catalog => 'home-' + fnv(JSON.stringify([HOME_TITLE, homeDesc(catalog)]));

export function sitemapXml({ catalog, base, lastmod = {} }) {
  const day = d => (d || new Date().toISOString()).slice(0, 10);
  const urls = [{ loc: `${base}/`, pr: '1.0', at: lastmod[`${base}/`] }, ...seoGames(catalog).map(g => ({ loc: `${base}/${slugOf(g)}`, pr: '0.8', at: lastmod[`${base}/${slugOf(g)}`] }))];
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
  if (d === 'code') return 'официальный код — появляется в «Моих покупках» после оплаты, покупатель активирует его в своём аккаунте';
  return `пополнение по ${f}${extra.length ? ` (нужен также ${extra.join(', ')})` : ''}, пароль не нужен`;
}
// act(gameId, packageId) — товар, который покупатель активирует на сайте после оплаты (Roblox Plus, Fortnite): кода он не получает.
function priceLines(g, act) {
  if (g.custom) {
    const c = g.custom, regs = (c.regions || []).map(r => String(r.label || '').replace(/^Другие/, 'другие')).filter(Boolean);
    return [`- Пополнение на свою сумму: от ${rub(c.min)} до ${rub(c.max)}${regs.length ? ` для аккаунтов региона «${regs[0]}»` : ''}`,
      ...(regs.length > 1 ? [`- Другие регионы аккаунта: ${regs.slice(1).join(', ')} — сумма в валюте региона`] : [])];
  }
  const all = inStock(g).sort((a, b) => a.price - b.price), top = all.slice(0, 10);
  return [...top.map(p => `- ${p.title} — ${rub(p.price)}${act(g.id, p.id) ? ' (активация на сайте после оплаты, в «Моих покупках»)' : ''}`),
    ...(all.length > top.length ? [`- …и ещё ${all.length - top.length} — на странице игры`] : [])];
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
  const allAct = g => !g.custom && inStock(g).length > 0 && inStock(g).every(p => act(g.id, p.id));
  const actGames = games.filter(g => !g.custom && inStock(g).some(p => act(g.id, p.id))).map(g => g.name);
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
- Часть товаров (в ${actGames.length === 1 ? 'игре' : 'играх'} ${actGames.join(', ')}) покупатель активирует сам на сайте после оплаты: в «Моих покупках» есть кнопка «Активировать» и инструкция.` : ''}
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
- [Программа «Пригласи друга»](${base}/legal.html#referral)
`;
}
