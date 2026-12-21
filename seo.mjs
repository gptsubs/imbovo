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
  'sitemap', 'blog', 'favicon', 'account', 'reviews', 'invite', 'game', 'search', 'login', 'pay', 'help', 'podarki', 'new-year']);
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

// Свой текст и свои вопросы для 10 самых востребованных игр (17.12.2026, решение владельца «а и б»): без них страницы игр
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
      h: 'Кристаллы сотворения и Благословение полой луны',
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
    const key = has(g, /Java & Bedrock/i);
    return {
      h: 'Лицензия Minecraft и Minecoins',
      p: [
        key ? 'Ключ Minecraft: Java & Bedrock Edition для ПК — это обе версии игры одной покупкой. Его активируют на сайте minecraft.net/redeem: войдите в аккаунт Microsoft и введите код — игра появится в лаунчере Minecraft.' : '',
        has(g, /Minecoins/i) ? 'Minecoins — валюта Marketplace в Bedrock-версии: на них покупают скины, карты и наборы текстур. В Java-версии Minecoins не используются.' : '',
      ],
      qa: [
        ['Можно подарить Minecraft?', 'Да: ключ или код Minecoins можно переслать — получатель активирует его в своём аккаунте Microsoft.'],
        ...(key ? [['Ключ подойдёт для телефона или консоли?', 'Нет: это версия для компьютера (Java и Bedrock для ПК). Для телефонов и консолей Minecraft покупают отдельно в их магазинах.']] : []),
      ],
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
    h: 'Discord Nitro и Nitro Basic',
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
  const f = MORE[g.id];
  if (!f || g.partner) return null;
  const m = f(g, catalog);
  const p = m.p.filter(Boolean);
  return p.length || m.qa.length ? { h: m.h, p, qa: m.qa } : null;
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
    if (!SLUG_OK.test(s) || RESERVED.has(s) || seen.has(s)) return false;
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
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(title.replace(/ \| Vaigame$/, ''))}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`)
    .replace('</head>', `<link rel="canonical" href="${esc(url)}">\n<meta property="og:url" content="${esc(url)}">\n<meta property="og:type" content="website">\n<meta property="og:site_name" content="Vaigame">\n<meta property="og:locale" content="ru_RU">${image ? `\n<meta property="og:image" content="${esc(image)}">` : ''}\n${extra}</head>`);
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
  const own = moreOf(g, catalog), q = faq(g, own);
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
    ${own?.p.length ? `<div class="seo-card seo-about"><h3>${esc(own.h)}</h3>${own.p.map(t => `<p>${esc(t)}</p>`).join('')}</div>` : ''}
    <div class="seo-grid">
      <div class="seo-card"><h3>Цены</h3><table class="seo-prices"><tbody>${rows}</tbody></table>${more}<p class="seo-note">Цены — в рублях, комиссия СБП добавляется при оплате.</p></div>
      <div class="seo-card"><h3>Как это работает</h3><ol class="seo-steps">${steps(g).map(s => `<li>${esc(s)}</li>`).join('')}</ol></div>
    </div>
    <div class="seo-card seo-faq"><h3>Частые вопросы</h3>${q.map(([n, a]) => `<details><summary>${esc(n)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
    ${related.length ? `<p class="seo-rel">Ещё в разделе «${esc(cat?.name || 'Каталог')}»: ${related.map(x => `<a href="/${slugOf(x)}">${esc(x.name)}</a>`).join(', ')}.</p>` : ''}
    ${giftKind(g) ? `<p class="seo-rel">Выбираете подарок? <a href="/${GIFTS}">Что подарить геймеру</a> — все способы и цены.</p>` : ''}
  </section>`;
  // Пока app.js не построил экран покупки — заголовок игры (его же видят поисковики без JavaScript).
  const placeholder = `<nav class="crumbs"><a href="/">Главная</a><span>/</span>${cat && cat.name !== g.name ? `<span>${esc(cat.name)}</span><span>/</span>` : ''}<span>${esc(g.name)}</span></nav>
    <div class="g-head"><img src="${esc(icon)}" alt="" width="112" height="112"><div><h1>${esc(g.name)}</h1><p>${esc(g.cur || '')} · выдача за 1–5 минут</p></div></div>`;
  const shell = homeLinks(html).replaceAll('href="#/', 'href="/#/');
  return hideHome(head(shell, { title: c.title, desc: c.desc, url, image, extra: schema.map(ld).join('\n') + '\n' }))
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
  const tile = g => `<a class="gf-tile" href="/${slugOf(g)}"><img src="${esc(icon(g))}" alt="" width="48" height="48" loading="lazy"><span><b>${esc(g.name)}</b><small>${esc(g.cat === 'cards' ? giftHow(g) : [g.cur, giftHow(g)].filter(Boolean).join(' · '))}</small>${minPrice(g) ? `<em>от ${rub(minPrice(g))}</em>` : ''}</span></a>`;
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
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&family=Unbounded:wght@700;800&display=swap" rel="stylesheet">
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
  giftGames(catalog).map(g => [slugOf(g), g.name, minPrice(g), giftHow(g)])]));

// Отпечаток страницы для IndexNow и lastmod в sitemap: меняется, когда меняются заголовок, описание или цены.
const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
export function fingerprint(g, catalog) {
  const c = copyOf(g), m = moreOf(g, catalog);
  const parts = [c.title, c.desc, c.intro, g.name, (g.packages || []).map(p => [p.title, p.price, !!p.soldOut]), g.custom ? [g.custom.min, g.custom.max] : null];
  // Свой текст — в отпечаток только там, где он есть: у остальных страниц отпечаток прежний (лишних отправок в IndexNow нет).
  if (m) parts.push(m.p, m.qa);
  return fnv(JSON.stringify(parts));
}
// Главная: меняется вместе с заголовком и описанием (число игр в описании).
export const homeFingerprint = catalog => 'home-' + fnv(JSON.stringify([HOME_TITLE, homeDesc(catalog)]));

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
- [Подарки геймерам](${base}/${GIFTS}): что подарить и как — валюта по ID друга, код или карта, Steam по логину, Telegram Premium по username
- [Программа «Пригласи друга»](${base}/legal.html#referral)
`;
}
