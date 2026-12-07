/* Vaigame — общие данные, поиск и оболочка для 10 вариантов каталога.
   Это макеты для сравнения раскладки товаров, а не боевой код магазина.
   Каталог и цены берутся вживую из /api/catalog (как на сайте), порядок — по продажам у конкурентов. */
(function () {
  'use strict';
  const V = (window.VG = {});
  const $ = s => document.querySelector(s);

  V.VARIANTS = [
    { n: 1, comp: 'FunPay', name: 'Справочник и таблица', desc: 'Список игр с подразделами-ссылками. Внутри игры — вкладки подразделов и плотная таблица товаров, отсортированная по покупкам.' },
    { n: 2, comp: 'Playerok', name: 'Лента карточек', desc: 'Ряд иконок игр, быстрый виджет пополнения и крупные карточки самых покупаемых товаров.' },
    { n: 3, comp: 'Plati.market', name: 'Фильтры и рейтинг продаж', desc: 'Фильтры слева, обложки по популярности. Внутри — «Лучшее предложение» и рейтинг с числом продаж.' },
    { n: 4, comp: 'Kupikod', name: 'Три колонки с корзиной', desc: 'Главная — «моментальная покупка» в одном блоке. Внутри — список игр слева, паки в центре, корзина справа.' },
    { n: 5, comp: 'DTF Маркет', name: 'Виджет и плитки с метками', desc: 'Сверху форма пополнения Steam, PlayStation и App Store, ниже плитки с метками «Хит продаж», «Выгодно».' },
    { n: 6, comp: 'RuStore Киоск', name: 'Полки разделов', desc: 'Поиск и «Популярно», дальше полки по разделам — по 6 позиций и кнопка «Ещё».' },
    { n: 7, comp: 'Codashop', name: 'Покупка по шагам', desc: 'Страница игры — шаги 1-2-3: ввести ID, выбрать товар (сначала «хиты для вас»), оплатить.' },
    { n: 8, comp: 'Eneba', name: 'Ряды товаров', desc: 'Ряды конкретных товаров-бестселлеров с ценой и «Смотреть все». Внутри — варианты списком и блок покупки.' },
    { n: 9, comp: 'Zaka-Zaka', name: 'Вкладки-топы и живая лента', desc: 'Вкладки «Популярные / Валюта / Кошельки…» — ровно 10 строк. Справа — лента последних покупок.' },
    { n: 10, comp: 'LootBar', name: 'Обложки с продажами', desc: 'Крупные обложки игр с числом покупок, два ряда и «Все (N)». Внутри — сетка паков и итог справа.' },
  ];

  /* Порядок игр — от самых покупаемых. Сводный рейтинг (Борда) по витринам конкурентов, декабрь 2026:
     Plati.market — счётчик «Продано» (вес ×2) и раздел «Популярные»; Kupikod — «Хиты» и список игровой валюты;
     Playerok — ряд популярных игр; RuStore Киоск — «Популярно», «Рекомендуем», «Игровая валюта»;
     LootBar — «Популярные игры с пополнением»; DTF Маркет — витрина. Учитывались только игры, которые есть у нас.
     Игр, которых нет на этих витринах, — в порядке нашего каталога, после остальных. */
  const GAME_ORDER = ['steam', 'playstation', 'app-store', 'roblox', 'pubg', 'xbox-game-pass', 'genshin', 'free-fire', 'mlbb',
    'xbox', 'battle-net', 'delta-force', 'telegram-premium', 'nintendo', 'hsr', 'zzz', 'arena-breakout', 'fortnite', 'blood-strike',
    'valorant', 'minecraft', 'wuthering-waves', 'arena-breakout-infinite', 'apex-legends', 'discord-nitro', 'arknights-endfield',
    'league-of-legends', 'marvel-rivals', 'ea-fc', 'super-sus', 'where-winds-meet', 'pubg-new-state', 'state-of-survival',
    'honor-of-kings', 'google-play'];

  /* Порядок товаров внутри игры: метки «Популярный»/«Best seller» у Midasbuy и Codashop, товар по умолчанию у Kupikod,
     первые позиции у LootBar и Playerok. Пропуски и подписки обычно продаются чаще всего. Остальные — после, как в каталоге. */
  const PKG_ORDER = {
    roblox: ['r500', 'r1000', 'r800', 'gc10_us', 'r2000', 'r300', 'r4500', 'r10000'],
    pubg: ['u325', 'u60', 'u660', 'ep50', 'u1800', 'prime1', 'u3850', 'u8100'],
    genshin: ['welkin', 'c60', 'c330', 'c1090', 'c2240', 'c3880', 'c8080'],
    hsr: ['pass', 'o60', 'o330', 'o1090', 'o2240', 'o3880'],
    mlbb: ['wpass_ru', 'd275_ru', 'd165_ru', 'd565_ru', 'wpass_gl', 'd86_gl', 'd257_gl', 'd1155_ru', 'd55_ru', 'twilight_gl'],
    'free-fire': ['d110_cis', 'd341_cis', 'week_cis', 'd572_cis', 'month_cis', 'd1166_cis', 'd520_gl'],
    valorant: ['vp475_ru', 'vp1000_ru', 'vp1000_eu', 'vp2050_ru', 'vp240_ru', 'vp10_us', 'vp500_tr', 'vp3650_ru'],
    minecraft: ['java_pc', 'm1720', 'm330', 'm3500'],
    'telegram-premium': ['m3', 'm12', 'm6'],
    'arknights-endfield': ['mpass', 'o6', 'o26', 'o40', 'o68'],
    'delta-force': ['c320', 'c60', 'c460', 'c750', 'c1480'],
    zzz: ['interknot', 'm60', 'm330', 'm1090', 'm2240', 'm3880'],
    'wuthering-waves': ['sub', 'l60', 'l330', 'l1090', 'l2240'],
    'where-winds-meet': ['mpass', 'n60', 'n180', 'n300', 'n600', 'n900'],
    'blood-strike': ['g105', 'g320', 'pass_elite', 'g540', 'g1100', 'g2260'],
    'honor-of-kings': ['weekly', 't80', 't240', 't400', 't560', 't830', 't1245', 't2508'],
    'arena-breakout': ['b66', 'b335', 'b675', 'b1690', 'b3400', 'b6820'],
    'arena-breakout-infinite': ['b100', 'b500', 'bp_adv', 'b1000', 'b2500', 'b5000'],
    'marvel-rivals': ['l500', 'l100', 'l1000', 'l2180', 'l5680', 'l11680'],
    'whiteout-survival': ['fs99', 'fs299', 'fs499', 'fs999', 'fs1999', 'fs4999'],
    'stumble-guys': ['g800', 'g250', 'g1600', 'g5000'],
    playstation: ['tr250', 'tr500', 'tr1000', 'us10', 'tr750', 'tr1500', 'us25', 'tr2000', 'us5', 'us50', 'tr3000', 'us100', 'pl100', 'us75'],
    'xbox-game-pass': ['prem1', 'ult3', 'ess1', 'prem3', 'ess3', 'ess6', 'ess12'],
    'app-store': ['tr100', 'tr200', 'tr250', 'tr400', 'tr50', 'tr500', 'tr750', 'tr1000', 'tr1500', 'tr2000'],
    'google-play': ['us10', 'us5', 'tr100', 'us15', 'tr250', 'us25', 'tr500', 'us50', 'tr1000', 'us100'],
    'discord-nitro': ['nitro1', 'basic1'],
    fortnite: ['eu10', 'eu25', 'eu50'],
    'battle-net': ['us20', 'eu20', 'us10', 'wow60_eu', 'us50', 'eu50', 'us5', 'eu100'],
    nintendo: ['us10', 'us20', 'eu15', 'us5', 'eu25', 'us35', 'us50', 'eu50'],
    xbox: ['us10', 'us20', 'us25', 'eu10', 'us15', 'eu25', 'us50', 'us5'],
  };

  V.GROUPS = [
    { id: 'currency', name: 'Игровая валюта', short: 'Валюта', icon: 'coin' },
    { id: 'wallets', name: 'Кошельки и карты', short: 'Кошельки', icon: 'card' },
    { id: 'subs', name: 'Подписки', short: 'Подписки', icon: 'crown' },
  ];
  const GROUP = { steam: 'wallets', playstation: 'wallets', 'app-store': 'wallets', 'google-play': 'wallets', xbox: 'wallets',
    'battle-net': 'wallets', nintendo: 'wallets', 'telegram-premium': 'subs', 'xbox-game-pass': 'subs', 'discord-nitro': 'subs', exitlag: 'subs' };

  // Как приходит товар: по типу выдачи у поставщика. Подарочные карты (поле «Email для кода») — код в «Мои покупки»,
  // пополнения — по ID игрока; у Arknights поставщика нет — вручную.
  const KIND = { steam: 'login', 'telegram-premium': 'tg', 'arknights-endfield': 'manual' };
  const kindOf = g => KIND[g.id] || (/email/i.test((g.field && g.field.label) || '') ? 'code' : 'id');
  const DELIV = {
    login: { how: 'По логину Steam', eta: '1–5 мин', auto: true },
    code: { how: 'Код в «Мои покупки»', eta: 'сразу', auto: true },
    id: { how: 'По ID игрока', eta: '~2 мин', auto: true },
    tg: { how: 'На ваш @username', eta: '~5 мин', auto: true },
    manual: { how: 'Оператор вручную', eta: 'до 30 мин', auto: false },
  };

  const COLOR = { steam: '#2a6ab3', playstation: '#0070d1', 'app-store': '#0a84ff', pubg: '#e0a100', roblox: '#335fff',
    'xbox-game-pass': '#107c10', genshin: '#5b6fd6', mlbb: '#2d5fe0', 'free-fire': '#ff7a00', 'telegram-premium': '#27a7e7',
    'delta-force': '#3d8b37', hsr: '#7b5cd6', zzz: '#e7b400', 'arena-breakout': '#8d6e63', 'blood-strike': '#d63a2f',
    valorant: '#ff4655', 'wuthering-waves': '#3ab0c8', minecraft: '#5b8c32', 'arena-breakout-infinite': '#607d8b',
    'discord-nitro': '#5865f2', 'arknights-endfield': '#d9b23a', 'marvel-rivals': '#e53935', 'where-winds-meet': '#b08d57',
    'honor-of-kings': '#d4a017', 'google-play': '#34a853', 'whiteout-survival': '#4fc3f7', 'stumble-guys': '#f5b400',
    xbox: '#107c10', 'battle-net': '#148eff', nintendo: '#e60012', fortnite: '#7d4cdb', 'apex-legends': '#cd3333',
    'league-of-legends': '#c89b3c', 'ea-fc': '#1db954', 'super-sus': '#9b59ff', 'pubg-new-state': '#3a6df0',
    'state-of-survival': '#c0392b', 'pubg-battlegrounds': '#d9a400', 'wild-rift': '#2b8fd6', exitlag: '#e8442e',
    'modern-warships': '#2e6f9e', 'bullet-echo': '#d35400', 'pixel-gun-3d': '#43a047', 'lords-mobile': '#b8860b',
    'identity-v': '#6d4c41', '8-ball-pool': '#1e88e5', 'farlight-84': '#ff8f00', 'love-and-deepspace': '#c2185b',
    nikke: '#8e7cc3', 'afk-journey': '#26a69a', 'eggy-party': '#ffb300', 'crossout-mobile': '#795548',
    'modern-strike': '#546e7a', 'magic-chess-go-go': '#5e35b1', 'r6-mobile': '#37474f', kingshot: '#a1887f' };

  const ALIAS = { steam: 'стим стиме кошелек баланс', playstation: 'пс псн psn ps плейстейшен сони ps plus', 'app-store': 'эпл апл айтюнс itunes apple айфон',
    pubg: 'пабг пубг юс uc пубг мобайл прайм', roblox: 'роблокс робуксы робукс robux', 'xbox-game-pass': 'иксбокс хбокс гейм пасс', genshin: 'геншин гиншин кристаллы',
    mlbb: 'млбб мобайл легендс мобла алмазы', 'free-fire': 'фри фаер фрифаер алмазы', 'telegram-premium': 'телеграм телеграмм тг премиум',
    'delta-force': 'дельта форс', hsr: 'хср хонкай стар рейл осколки', zzz: 'ззз зензлесс', 'arena-breakout': 'арена брейкаут',
    'blood-strike': 'блуд страйк блад', valorant: 'валорант вп vp', 'wuthering-waves': 'вува вутеринг', minecraft: 'майнкрафт майн минекоины',
    'arena-breakout-infinite': 'арена брейкаут инфинит', 'discord-nitro': 'дискорд нитро', 'arknights-endfield': 'арнайтс эндфилд',
    'marvel-rivals': 'марвел ривалс', 'where-winds-meet': 'вэа виндс мит', 'honor-of-kings': 'хонор оф кингс', 'google-play': 'гугл плей андроид',
    'whiteout-survival': 'вайтаут', 'stumble-guys': 'стамбл гайс', xbox: 'иксбокс хбокс майкрософт microsoft', 'battle-net': 'батлнет баттлнет близзард blizzard варкрафт вов wow',
    nintendo: 'нинтендо свитч switch ешоп', fortnite: 'фортнайт вбаксы в баксы vbucks', 'apex-legends': 'апекс', 'league-of-legends': 'лол лига легенд рп lol',
    'ea-fc': 'фифа fifa фс fc поинтс', 'super-sus': 'супер сас', 'pubg-new-state': 'пубг нью стейт', 'state-of-survival': 'стейт оф сурвайвал',
    'pubg-battlegrounds': 'пубг пк пабг пк батлграунд джи коин', 'wild-rift': 'вайлд рифт лол', exitlag: 'экзитлаг пинг',
    'modern-warships': 'модерн варшипс', 'bullet-echo': 'буллет эхо', 'pixel-gun-3d': 'пиксель ган', 'lords-mobile': 'лордс мобайл',
    'identity-v': 'айдентити', '8-ball-pool': 'бильярд 8 бол пул', 'farlight-84': 'фарлайт', 'love-and-deepspace': 'лав энд дипспейс',
    nikke: 'никке', 'afk-journey': 'афк джорни', 'eggy-party': 'эгги пати', 'crossout-mobile': 'кроссаут', 'modern-strike': 'модерн страйк',
    'magic-chess-go-go': 'мэджик чесс шахматы', 'r6-mobile': 'радуга р6 rainbow six', kingshot: 'кингшот' };

  const PASS_RE = /пропуск|подписк|абонемент|благословени|премиум|weekly|\bpass\b|\bprime\b|\bvip\b|интернот|недельн|месячн/i;
  const isPass = t => PASS_RE.test(String(t).replace(/\s*\(.*?\)/g, '')); // «660 UC (Royale Pass)» — это валюта, не пропуск
  const SUB_GAMES = ['telegram-premium', 'xbox-game-pass', 'discord-nitro', 'exitlag'];

  /* ───────── Утилиты ───────── */
  V.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  V.fmt = n => Math.round(n).toLocaleString('ru-RU');
  V.rub = n => V.fmt(n) + '\u00a0₽';
  V.money = (n, sign) => sign === '$' ? '$' + V.fmt(n) : V.fmt(n) + '\u00a0' + (sign || '₽');
  V.plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? f[2] : b > 1 && b < 5 ? f[1] : b === 1 ? f[0] : f[2]; };
  V.short = n => {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '').replace('.', ',') + '\u00a0млн';
    if (n >= 1e4) return Math.round(n / 1e3) + '\u00a0тыс.';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '').replace('.', ',') + '\u00a0тыс.';
    return String(n);
  };
  V.buys = n => V.short(n) + ' ' + (n >= 1000 ? 'покупок' : V.plural(n, ['покупка', 'покупки', 'покупок']));
  V.asset = p => /^(data:|https?:|\/)/.test(p) ? p : (window.VG_ASSET_BASE != null ? window.VG_ASSET_BASE : '/') + p;
  V.icon = g => V.asset(g.iconUrl || 'assets/games/' + g.icon);
  V.color = g => COLOR[g.id] || '#7b3cff';
  // Баннеры игр (assets/banners/<id>.webp, 4:3): официальный арт из Google Play, Steam, Microsoft Store и с сайтов игр.
  // У кошельков и сервисов без своего арта (Steam, PlayStation, App Store…) баннера нет — у них остаётся фирменный цвет с иконкой.
  const BANNERS = new Set(('telegram-premium battle-net xbox-game-pass roblox pubg genshin free-fire mlbb delta-force hsr zzz arena-breakout ' +
    'fortnite blood-strike valorant minecraft wuthering-waves arena-breakout-infinite apex-legends arknights-endfield league-of-legends ' +
    'marvel-rivals ea-fc super-sus where-winds-meet pubg-new-state state-of-survival honor-of-kings whiteout-survival stumble-guys ' +
    'pubg-battlegrounds wild-rift modern-warships bullet-echo pixel-gun-3d lords-mobile identity-v 8-ball-pool farlight-84 ' +
    'love-and-deepspace nikke afk-journey eggy-party crossout-mobile modern-strike magic-chess-go-go r6-mobile kingshot').split(' '));
  V.banner = g => (BANNERS.has(g.id) && !g.manual ? V.asset('assets/banners/' + g.id + '.webp') : '');

  const ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    left: '<path d="M15 6l-6 6 6 6"/>',
    right: '<path d="M9 6l6 6-6 6"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    fire: '<path d="M12 3c1 3.5 5 5.4 5 10a5 5 0 0 1-10 0c0-2.4 1.4-4 2.5-5 .3 1.6 1.2 2.6 2.3 3 0-3.2-.8-5.7.2-8z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.1 7.5 9.5 4.3-1.4 7.5-4.9 7.5-9.5V6z"/><path d="m9 12 2 2 4-4"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18"/>',
    coin: '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
    crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
    trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    chev: '<path d="m6 9 6 6 6-6"/>',
    sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    cart: '<path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 8H6"/><circle cx="10" cy="20" r="1.2"/><circle cx="17" cy="20" r="1.2"/>',
    sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    send: '<path d="m21 3-9.5 18-2-8-8-2z"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    gift: '<rect x="3" y="8" width="18" height="5" rx="1"/><path d="M5 13v8h14v-8M12 8v13M12 8S10.5 3 8 4s0 4 4 4zm0 0s1.5-5 4-4 0 4-4 4z"/>',
  };
  V.i = (n, cls) => `<svg class="i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  /* ───────── Данные ───────── */
  // «1 000» и «1000» должны находиться одинаково, поэтому пробелы между разрядами убираем.
  const norm = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/(\d)[\s\u00a0\u202f]+(?=\d{3}(?!\d))/g, '$1').replace(/[^a-zа-я0-9$+ ]+/g, ' ').replace(/\s+/g, ' ').trim();

  // Подпись собираем из кусков, обрезая висящие «—», «-» и «:».
  const joinNote = (...a) => a.map(s => String(s || '').replace(/[\s—–:-]+$/, '').trim()).filter(Boolean).join(' · ');
  // Срок: «Подписка на 1 месяц», «VIP на 7 дней», «WoW: 60 дней игрового времени», «Интернот-подписка (30 дн.)».
  const PERIOD = /(?:на\s+)?(\d+)\s*(месяц[а-яё]*|дн[а-яё.]*|день)/i;

  function parseTitle(t) {
    const out = { amount: null, big: '', unit: '', note: '' };
    let rest = String(t), note = '';
    const pm = rest.match(/\(([^)]*)\)/);
    if (pm) { note = pm[1]; rest = rest.replace(pm[0], '').trim(); }
    out.note = note;
    const per = rest.match(PERIOD) || note.match(PERIOD);
    if (per) {
      out.big = per[1];
      out.unit = /^м/i.test(per[2]) ? 'мес.' : 'дн.';
      out.note = per.input === rest ? joinNote(rest.slice(0, per.index), note) : rest;
      return out;
    }
    let m = rest.match(/^(\$)?\s*(\d[\d\s  ]*)\s*(.*)$/);
    if (!m) {
      // Число в середине или в конце: «Riot Access 500 TRY», «Карта 10 €», «Roblox Gift Card $10» — приставку уносим в подпись.
      m = rest.match(/(\$)?(\d[\d\s  ]*)\s*([A-Za-zА-Яа-яЁё$₽€].*)?$/);
      if (m) out.note = joinNote(rest.slice(0, m.index), note);
    }
    if (!m) { out.unit = rest; return out; }
    out.amount = +m[2].replace(/\D/g, '');
    out.big = (m[1] ? '$' : '') + V.fmt(out.amount);
    out.unit = m[1] ? 'USD' : (m[3] || '').trim();
    return out;
  }

  // Подписки (Game Pass, Discord, Telegram, ExitLag) делятся по тарифу. У игр пропуски и подписки — свой подраздел,
  // у кошельков — регионы. Остальное — по виду валюты.
  function subOf(g, p) {
    const t = p.title, id = g.id;
    if (p._sub) return p._sub;
    if (id === 'xbox-game-pass') { const tier = t.split(/\s/)[0]; return [tier.toLowerCase(), tier]; }
    if (id === 'discord-nitro') return /basic/i.test(t) ? ['basic', 'Nitro Basic'] : ['nitro', 'Nitro'];
    if (SUB_GAMES.includes(id)) return ['main', g.cur];
    if (isPass(t)) return ['pass', 'Пропуски'];
    if (id === 'roblox') return /gift card/i.test(t) ? ['cards', 'Подарочные карты'] : ['robux', 'Робуксы'];
    if (id === 'mlbb') return /global/i.test(t) ? ['gl', 'Алмазы · Global'] : ['ru', 'Алмазы · Россия'];
    if (id === 'free-fire') return /global|eu/i.test(t) ? ['gl', 'Global'] : ['cis', 'СНГ / RU'];
    if (id === 'valorant') return /riot access/i.test(t) ? ['ra', 'Riot Access'] : /европ/i.test(t) ? ['eu', 'VP · Европа'] : ['ru', 'VP · Россия'];
    if (id === 'minecraft') return /ключ/i.test(t) ? ['key', 'Ключ игры'] : ['coins', 'Minecoins'];
    if (id === 'pixel-gun-3d') return /монет/i.test(t) ? ['coins', 'Монеты'] : ['gems', 'Гемы'];
    if (id === '8-ball-pool') return /монет/i.test(t) ? ['coins', 'Монеты'] : ['cash', 'Кэш'];
    if (id === 'bullet-echo') return /геро/i.test(t) ? ['heroes', 'Карты героев'] : ['bucks', 'Баксы'];
    if (id === 'battle-net' && /warcraft/i.test(t)) return ['wow', 'World of Warcraft'];
    if (GROUP[id] === 'wallets') {
      if (/TRY|Турц/.test(t)) return ['tr', 'Турция · TRY'];
      if (/PLN|Польш/.test(t)) return ['pl', 'Польша · PLN'];
      if (/€|\bEU\b|Европ/.test(t)) return ['eu', 'Европа · EUR'];
      if (/\$|\bUS\b|США/.test(t)) return ['us', 'США · USD'];
    }
    return ['main', g.cur];
  }
  // Название подраздела пропусков — по тому, что в нём лежит.
  const SUBLIKE = /подписк|абонемент|премиум|благословени|газет|\bprime\b|\bvip\b/i;
  const passName = list => {
    const s = list.filter(p => SUBLIKE.test(p.title) && !/пропуск|\bpass\b/i.test(p.title)).length;
    return !s ? 'Пропуски' : s === list.length ? 'Подписки' : 'Пропуски и подписки';
  };

  function steamProducts(g) {
    const regs = (g.custom && g.custom.regions) || [{ cur: 'RUB', label: 'Россия', sign: '₽', quick: [500, 1000, 2500, 5000, 10000], rate: 1 }];
    const RW = { RUB: 1, KZT: 0.36, USD: 0.26, UAH: 0.2 };
    const AW = [0.78, 1, 0.56, 0.36, 0.16];
    const fee = (g.custom && +g.custom.fee) || 0;
    const out = [];
    regs.forEach(r => (r.quick || []).forEach((a, i) => {
      out.push({ id: r.cur.toLowerCase() + '-' + a, title: `${V.money(a, r.sign)} на баланс Steam`, price: Math.ceil(a * (r.rate || 1) * (1 + fee / 100)),
        _sub: [r.cur.toLowerCase(), `${r.label} · ${r.sign}`], _score: (RW[r.cur] || 0.15) * (AW[i] == null ? 0.1 : AW[i]), steam: { cur: r.cur, sign: r.sign, amount: a } });
    }));
    return out;
  }
  V.steamRegions = g => (g.custom && g.custom.regions) || [{ cur: 'RUB', label: 'Россия', sign: '₽', quick: [500, 1000, 2500, 5000, 10000], rate: 1, min: 100, max: 50000 }];
  V.steamPrice = (g, amount, cur) => {
    const r = V.steamRegions(g).find(x => x.cur === cur) || V.steamRegions(g)[0];
    const fee = (g.custom && +g.custom.fee) || 0;
    return Math.ceil((+amount || 0) * (r.rate || 1) * (1 + fee / 100));
  };

  const lc = s => s.charAt(0).toLowerCase() + s.slice(1);
  function describe(g) {
    if (g.id === 'steam') return 'Пополнение кошелька Steam по логину — в рублях, тенге, гривнах или долларах. На баланс приходит вся сумма.';
    if (g.group === 'wallets') return `Карты пополнения ${g.name}: код приходит в «Мои покупки» сразу после оплаты.`;
    if (g.group === 'subs') return `${g.name}: ${lc(g.delivery.how)}, ${g.delivery.eta === 'сразу' ? 'сразу после оплаты' : g.delivery.eta}.`;
    return `${g.cur} для ${g.name} — ${lc(g.delivery.how)}, ${g.delivery.eta}. Без пароля от аккаунта.`;
  }

  function build(data) {
    const raw = (data.games || []).filter(g => g.id !== 'telegram-stars' && !g.hidden);
    raw.forEach((g, i) => { g._r = GAME_ORDER.indexOf(g.id); if (g._r < 0) g._r = 100 + i; });
    raw.sort((a, b) => a._r - b._r);
    V.games = raw.map((g, rank) => {
      g.rank = rank;
      g.group = GROUP[g.id] || 'currency';
      g.groupName = V.GROUPS.find(x => x.id === g.group).name;
      g.kind = kindOf(g);
      g.delivery = DELIV[g.kind];
      g.desc = describe(g);
      g.img = V.icon(g);
      let ps = g.id === 'steam' ? steamProducts(g) : (g.packages || []).map(p => ({ ...p }));
      const ord = PKG_ORDER[g.id];
      ps.forEach((p, i) => { p._o = g.id === 'steam' ? -p._score : ord && ord.includes(p.id) ? ord.indexOf(p.id) : 50 + i; });
      ps.sort((a, b) => a._o - b._o);
      // Условные продажи за 30 дней: игра — по месту в рейтинге, товары — по распределению Ципфа.
      const month = Math.round((4800 * Math.pow(0.85, rank) + 40) * 4.3);
      const w = ps.map((_, i) => 1 / Math.pow(i + 1, 0.95)), sw = w.reduce((a, b) => a + b, 0) || 1;
      g.products = ps.map((p, i) => {
        const pt = parseTitle(p.title);
        const [sub, subName] = subOf(g, p);
        const prod = { id: p.id, gid: g.id, g, title: p.title, price: p.price, sub, subName, rank: i,
          sold: Math.max(7, Math.round(month * w[i] / sw)), amount: pt.amount, big: pt.big, unit: pt.unit, note: pt.note,
          pass: isPass(p.title) || SUB_GAMES.includes(g.id), hit: i === 0, value: false };
        if (p.steam) { prod.big = V.money(p.steam.amount, p.steam.sign); prod.unit = 'на баланс Steam'; prod.note = subName.split(' · ')[0]; prod.steam = p.steam; }
        return prod;
      });
      // «Выгодно» — самая низкая цена за единицу внутри подраздела (если в нём от трёх номиналов).
      const bySub = {};
      g.products.forEach(p => (bySub[p.sub] = bySub[p.sub] || []).push(p));
      if (bySub.pass) { const n = passName(bySub.pass); bySub.pass.forEach(p => (p.subName = n)); }
      g.subs = Object.keys(bySub).map(id => ({ id, name: bySub[id][0].subName, count: bySub[id].length, sold: bySub[id].reduce((a, p) => a + p.sold, 0) }))
        .sort((a, b) => b.sold - a.sold);
      if (g.group === 'currency') Object.values(bySub).forEach(list => {
        const nums = list.filter(p => p.amount && !p.pass);
        if (nums.length >= 3) nums.reduce((best, p) => (p.price / p.amount < best.price / best.amount ? p : best)).value = true;
      });
      g.sold = g.products.reduce((a, p) => a + p.sold, 0);
      g.minPrice = g.products.length ? Math.min(...g.products.map(p => p.price)) : 0;
      // Игра ищется и по названиям своих разделов; товар — только по своему разделу, иначе «пропуск» найдёт все UC.
      g._base = norm([g.name, g.cur, ALIAS[g.id] || '', g.groupName].join(' '));
      g._s = g._base + ' ' + norm(g.subs.map(s => s.name).join(' '));
      return g;
    });
    V.byId = {};
    V.games.forEach(g => (V.byId[g.id] = g));
    V.products = V.games.flatMap(g => g.products).sort((a, b) => b.sold - a.sold);
    V.products.forEach(p => (p._s = norm(p.title + ' ' + p.subName) + ' ' + p.g._base));
    V.totalSold = V.products.reduce((a, p) => a + p.sold, 0);
  }

  V.load = async () => {
    let data = window.VG_DATA;
    if (!data) {
      try {
        const r = await fetch('/api/catalog', { headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        data = await r.json();
      } catch (e) {
        data = await (await fetch('/catalog.json')).json();
      }
    }
    build(data);
  };

  // Слова ищутся как подстрока («робукс» найдёт «робуксы»), числа — с начала числа: «500» не найдёт «2 500».
  // Товары с точным числом — выше остальных, дальше по покупкам.
  const isNum = t => /^\d+$/.test(t);
  const toks = s => s.split(' ').map(x => x.replace(/^\$/, ''));
  V.search = (q, lim) => {
    lim = lim || { g: 6, p: 6 };
    const terms = norm(q).split(' ').filter(Boolean);
    if (!terms.length) return { games: [], products: [] };
    const nums = terms.filter(isNum);
    const hit = s => { const tk = toks(s); return terms.every(t => (isNum(t) ? tk.some(x => x.startsWith(t)) : s.includes(t))); };
    const exact = s => { const tk = toks(s); return nums.every(t => tk.includes(t)) ? 1 : 0; };
    const products = V.products.filter(p => hit(p._s));
    if (nums.length) products.sort((a, b) => exact(b._s) - exact(a._s));
    return { games: V.games.filter(g => hit(g._s)).slice(0, lim.g), products: products.slice(0, lim.p) };
  };
  // Буква для алфавита: названия с цифры («8 Ball Pool») — под «#».
  V.letter = g => { const c = g.name[0].toUpperCase(); return /\d/.test(c) ? '#' : c; };
  V.topGames = (n, group) => V.games.filter(g => !group || group === 'all' || g.group === group).slice(0, n);
  V.productsOf = (g, sub) => g.products.filter(p => !sub || p.sub === sub);
  // Самые покупаемые товары, не больше perGame от одной игры (чтобы витрина не состояла из одного Steam).
  V.topProducts = (n, filter, perGame) => {
    const list = filter ? V.products.filter(filter) : V.products;
    const out = [], cnt = {};
    for (const p of list) { if (out.length >= n) break; if ((cnt[p.gid] || 0) < (perGame || n)) { out.push(p); cnt[p.gid] = (cnt[p.gid] || 0) + 1; } }
    for (const p of list) { if (out.length >= n) break; if (!out.includes(p)) out.push(p); }
    return out.sort((a, b) => b.sold - a.sold);
  };
  V.steamLimits = (g, cur) => {
    const r = V.steamRegions(g).find(x => x.cur === cur) || V.steamRegions(g)[0];
    return { min: r.min || (g.custom && g.custom.min) || 1, max: r.max || (g.custom && g.custom.max) || 1e9, sign: r.sign, label: r.label, cur: r.cur };
  };
  // Покупка Steam на свою сумму: возвращает текст ошибки или открывает окно покупки.
  V.buySteam = (amount, cur) => {
    const g = V.byId.steam; if (!g) return '';
    const L = V.steamLimits(g, cur), a = Math.round(+amount || 0);
    if (a < L.min || a > L.max) return `Сумма от ${V.money(L.min, L.sign)} до ${V.money(L.max, L.sign)}`;
    V.buy('steam', null, { id: 'custom', title: `${V.money(a, L.sign)} на баланс Steam`, price: V.steamPrice(g, a, L.cur), subName: L.label });
    return '';
  };
  V.pickWeighted = filter => {
    const list = filter ? V.products.filter(filter) : V.products;
    let r = Math.random() * list.reduce((a, p) => a + p.sold, 0);
    for (const p of list) { r -= p.sold; if (r <= 0) return p; }
    return list[0];
  };

  /* Мелкие куски разметки, которые повторяются в вариантах */
  V.dl = (g, short) => g.delivery.auto
    ? `<span class="dl">${V.i('bolt')}${short ? 'Моментально' : 'Автовыдача · ' + V.esc(g.delivery.eta)}</span>`
    : `<span class="dl man">${V.i('clock')}${V.esc(g.delivery.eta)}</span>`;
  V.badges = p => (p.hit ? `<span class="bdg b-hit">${V.i('fire')}Хит</span>` : '') + (p.value ? `<span class="bdg b-val">Выгодно</span>` : '');
  // ban = true: фоном баннер игры (если есть), иконка — маленькой плашкой в углу.
  V.art = (p, cls, ban) => {
    const g = p.g;
    const txt = !p.big, bn = ban && V.banner(g);
    const label = `${txt ? '' : `<b>${V.esc(p.big)}</b>`}<span>${V.esc(txt ? p.title.replace(/\s*\(.*\)/, '') : p.unit)}</span>${p.note ? `<small>${V.esc(p.note)}</small>` : ''}`;
    if (bn) return `<div class="art ban${txt ? ' txt' : ''}${cls ? ' ' + cls : ''}"><img class="art-bg" src="${bn}" alt="" loading="lazy"><img class="art-ic" src="${V.icon(g)}" alt="" loading="lazy">${label}</div>`;
    return `<div class="art${txt ? ' txt' : ''}${cls ? ' ' + cls : ''}" style="--c:${V.color(g)}"><img src="${V.icon(g)}" alt="" loading="lazy">${label}</div>`;
  };
  V.more = (shown, total, what) => total > shown
    ? `<div class="more">Показаны ${shown} ${what || 'самых покупаемых'} из ${total}. Остальное — <button type="button" data-focus-search>${V.i('search')}через поиск</button></div>` : '';

  /* ───────── Оболочка ───────── */
  const SUPPORT = 'https://t.me/vaigame_bot?start=support';
  function shell() {
    const n = V.n;
    const app = document.getElementById('app');
    app.className = 'app';
    app.innerHTML = `
      <aside class="side">
        <a class="brand" href="/" title="Vaigame"><img src="${V.asset('assets/icon.svg')}" alt=""><span class="stk"><b>VAI</b><b>GAME</b></span></a>
        <div class="sep"></div>
        <nav class="nav">
          <a href="/">${V.i('home')}<span>Главная</span></a>
          <a class="on" href="#/">${V.i('grid')}<span>Каталог игр</span></a>
          <a href="/#/account">${V.i('bag')}<span>Мои покупки</span></a>
          <a href="/#/reviews">${V.i('star')}<span>Отзывы</span></a>
        </nav>
        <div class="slabel">Варианты каталога</div>
        <div class="svs">${V.VARIANTS.map(v => `<a class="sv${v.n === n ? ' on' : ''}" data-vlink="${v.n}" href="${v.n}.html" title="${V.esc(v.comp + ' — ' + v.name)}"><span class="sv-n">${v.n}</span><span class="sv-t">${V.esc(v.comp)}</span></a>`).join('')}</div>
        ${V.meta ? `<div class="snote"><b>${V.esc(V.meta.name)}.</b> Макет: порядок — по продажам у конкурентов, цифры «купили» условные. Листать варианты — <kbd>←</kbd> <kbd>→</kbd></div>` : ''}
        <div class="side-foot">
          <nav class="nav">
            <a href="index.html">${V.i('list')}<span>Все варианты</span></a>
            <a href="${SUPPORT}" target="_blank" rel="noopener">${V.i('help')}<span>Поддержка 24/7</span></a>
          </nav>
        </div>
      </aside>
      <div class="main">
        <header class="top">
          <a class="brand-m" href="/"><img src="${V.asset('assets/icon.svg')}" alt="Vaigame"></a>
          <div class="sbox">
            <a class="sbox-cat" href="#/">${V.i('grid')}<span>Каталог</span></a>
            <input id="q" type="search" data-search placeholder="Найти игру или товар" autocomplete="off" aria-label="Поиск по каталогу">
            <kbd>/</kbd>${V.i('search')}
          </div>
          <button class="tbtn" type="button" data-theme-toggle title="Сменить тему">${V.i('moon', 'tm')}${V.i('sun', 'ts')}</button>
          <a class="tbtn hm" href="/#/account" title="Мои покупки">${V.i('bag')}</a>
          <a class="tbtn hm" href="/#/account" title="Аккаунт">${V.i('user')}</a>
        </header>
        <main id="view"></main>
      </div>
      ${V.meta ? `<nav class="vbar" aria-label="Варианты">
        <a class="vb-a" data-vlink="${n === 1 ? 10 : n - 1}" href="${n === 1 ? 10 : n - 1}.html" title="Предыдущий вариант">${V.i('left')}</a>
        <a class="vb-m" href="index.html" title="Все варианты"><b>${n}/10</b><span>как у ${V.esc(V.meta.comp)}</span><em>${V.esc(V.meta.name)}</em></a>
        <span class="vb-tag">макет · продажи условные</span>
        <a class="vb-a" data-vlink="${n === 10 ? 1 : n + 1}" href="${n === 10 ? 1 : n + 1}.html" title="Следующий вариант">${V.i('right')}</a>
      </nav>` : ''}
      <div id="sres" class="sres" hidden></div>
      <div id="modal" class="modal" hidden></div>`;
  }
  function syncLinks() {
    const h = location.hash && location.hash !== '#/' ? location.hash : '';
    document.querySelectorAll('[data-vlink]').forEach(a => (a.href = a.dataset.vlink + '.html' + h));
  }

  /* ───────── Поиск ───────── */
  let sInput = null, sIdx = -1;
  function anchorRect() { const box = sInput.closest('.sbox') || sInput; return box.getBoundingClientRect(); }
  function placeSearch() {
    if (!sInput) return;
    const r = anchorRect(), box = $('#sres');
    const w = Math.min(Math.max(r.width, 380), innerWidth - 20);
    box.style.top = Math.round(r.bottom + 8) + 'px';
    box.style.left = Math.round(Math.max(10, Math.min(r.left, innerWidth - w - 10))) + 'px';
    box.style.width = Math.round(w) + 'px';
  }
  const gRow = (g, i) => `<a class="sr-i" data-i="${i}" href="#/g/${g.id}"><img src="${V.icon(g)}" alt=""><div><b>${V.esc(g.name)}</b><span>${V.esc(g.groupName)} · от ${V.rub(g.minPrice)}</span></div><em>${V.i('arrow')}</em></a>`;
  const pRow = (p, i) => `<div class="sr-i" data-i="${i}" data-buy="${p.gid}|${p.id}"><img src="${V.icon(p.g)}" alt=""><div><b>${V.esc(p.title)}</b><span>${V.esc(p.g.name)} · ${V.esc(p.subName)}</span></div><em>${V.rub(p.price)}</em></div>`;
  function showSearch(inp) {
    if (!V.games) return;
    sInput = inp;
    const q = inp.value.trim(), box = $('#sres');
    if (!q) {
      box.innerHTML = `<div class="sr-h">Чаще всего покупают</div>${V.games.slice(0, 6).map(gRow).join('')}<div class="sr-foot">Всего ${V.games.length} ${V.plural(V.games.length, ['игра', 'игры', 'игр'])} и сервисов, ${V.products.length} товаров — начните вводить название</div>`;
    } else {
      const r = V.search(q);
      box.innerHTML = (r.games.length ? `<div class="sr-h">Игры и сервисы</div>${r.games.map(gRow).join('')}` : '') +
        (r.products.length ? `<div class="sr-h">Товары</div>${r.products.map((p, i) => pRow(p, r.games.length + i)).join('')}` : '') ||
        `<div class="sr-empty">Ничего не нашли по «${V.esc(q)}». Попробуйте по-другому: «пабг», «робуксы», «стим».</div>`;
    }
    sIdx = -1;
    placeSearch();
    box.hidden = false;
  }
  function hideSearch() { const box = $('#sres'); if (box) box.hidden = true; sIdx = -1; }
  V.focusSearch = () => { const q = $('#q'); if (!q) return; q.focus(); showSearch(q); };

  /* ───────── Покупка и «шторка» ───────── */
  const typed = g => { const el = document.querySelector(`#view [data-keep="f-${g.id}"]`); return el ? el.value : (kept['f-' + g.id] || ''); };
  V.buy = (gid, pid, extra) => {
    const g = V.byId[gid]; if (!g) return;
    const p = g.products.find(x => x.id === pid) || extra;
    if (!p) return;
    const m = $('#modal');
    m.innerHTML = `<div class="m-back" data-close></div><div class="m-card" role="dialog" aria-modal="true">
      <button class="m-x" type="button" data-close aria-label="Закрыть">${V.i('x')}</button>
      <div class="m-head"><img src="${V.icon(g)}" alt=""><div><b>${V.esc(p.title)}</b><span>${V.esc(g.name)}${p.subName ? ' · ' + V.esc(p.subName) : ''}</span></div></div>
      <label class="fld"><span>${V.esc((g.field && g.field.label) || 'Почта для кода')}</span><input class="inp" value="${V.esc(typed(g))}" placeholder="${V.esc((g.field && g.field.placeholder) || 'you@example.com')}"></label>
      <div class="m-rows"><div><span>Выдача</span><b>${V.esc(g.delivery.how)} · ${V.esc(g.delivery.eta)}</b></div><div><span>Цена</span><b>${V.rub(p.price)}</b></div></div>
      <a class="btn pri wide" href="/#/game/${g.id}">Перейти к оплате · ${V.rub(p.price)}</a>
      <p class="m-note">Это макет каталога. Кнопка откроет настоящую страницу «${V.esc(g.name)}» на Vaigame — там оплата и комиссия способа оплаты.</p>
    </div>`;
    m.hidden = false;
    const inp = m.querySelector('input'); if (inp && matchMedia('(pointer:fine)').matches) inp.focus();
  };
  V.sheet = (title, html) => {
    const m = $('#modal');
    m.innerHTML = `<div class="m-back" data-close></div><div class="m-card wide" role="dialog" aria-modal="true">
      <button class="m-x" type="button" data-close aria-label="Закрыть">${V.i('x')}</button><div class="m-title">${V.esc(title)}</div>${html}</div>`;
    m.hidden = false;
  };
  V.sheetGames = (title, games) => V.sheet(title, `<div class="sh-grid">${games.map(g => `<a class="sh-g" href="#/g/${g.id}" data-close-after><img src="${V.icon(g)}" alt=""><span>${V.esc(g.name)}</span></a>`).join('')}</div>`);
  function closeModal() { const m = $('#modal'); if (m) { m.hidden = true; m.innerHTML = ''; } }

  /* ───────── Роутер и события ───────── */
  V.state = {};
  function route() {
    const m = location.hash.match(/^#\/g\/([\w-]+)(?:\/([\w-]+))?/);
    const g = m && V.byId[m[1]];
    V.view = g ? 'game' : 'home';
    V.game = g || null;
    V.sub = g && m[2] && g.subs.some(s => s.id === m[2]) ? m[2] : null;
    hideSearch();
    closeModal();
    if (V.impl.onRoute) V.impl.onRoute(V.game, V.sub);
    V.render();
    window.scrollTo(0, 0);
    syncLinks();
    document.title = (g ? g.name + ' · ' : '') + (V.meta ? `Вариант ${V.n} — как у ${V.meta.comp}` : 'Варианты каталога') + ' · Vaigame';
  }
  // Поля с data-keep="ключ" переживают перерисовку (логин, ID игрока, промокод).
  const kept = {};
  V.render = () => {
    const el = $('#view');
    if (!el || !V.games) return;
    el.querySelectorAll('[data-keep]').forEach(x => (kept[x.dataset.keep] = x.value));
    el.innerHTML = V.view === 'game' ? V.impl.game(V.game, V.sub) : V.impl.home();
    el.querySelectorAll('[data-keep]').forEach(x => { if (kept[x.dataset.keep] != null) x.value = kept[x.dataset.keep]; });
    if (V.impl.after) V.impl.after(el);
  };
  V.field = (g, cls) => `<input class="${cls || 'inp'}" data-keep="f-${g.id}" placeholder="${V.esc((g.field && g.field.placeholder) || '')}" autocomplete="off" aria-label="${V.esc((g.field && g.field.label) || 'Получатель')}">`;

  function go(delta) {
    if (!V.meta) return;
    let n = V.n + delta; if (n < 1) n = 10; if (n > 10) n = 1;
    location.href = n + '.html' + (location.hash && location.hash !== '#/' ? location.hash : '');
  }

  function bind() {
    document.addEventListener('click', e => {
      const t = e.target;
      if (t.closest('[data-close]')) { e.preventDefault(); closeModal(); return; }
      if (t.closest('[data-close-after]')) closeModal();
      const el = t.closest('[data-buy],[data-act],[data-theme-toggle],[data-focus-search]');
      const sres = $('#sres');
      if (sres && !sres.hidden && !t.closest('#sres') && !t.closest('[data-search]')) hideSearch();
      if (!el) { if (t.closest('#sres a')) hideSearch(); return; }
      if (el.hasAttribute('data-theme-toggle')) {
        const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        if (window.__setTheme) window.__setTheme(next); else document.documentElement.setAttribute('data-theme', next);
        return;
      }
      if (el.hasAttribute('data-focus-search')) { e.preventDefault(); V.focusSearch(); return; }
      if (el.dataset.buy) { e.preventDefault(); hideSearch(); const [gid, pid] = el.dataset.buy.split('|'); V.buy(gid, pid); return; }
      if (el.dataset.act) {
        const fn = V.impl.actions && V.impl.actions[el.dataset.act];
        if (fn) { e.preventDefault(); if (fn(el.dataset.arg, el, e) !== false) V.render(); }
      }
    });
    document.addEventListener('input', e => {
      const t = e.target;
      if (t.matches('[data-search]')) { showSearch(t); return; }
      const fn = t.dataset.inp && V.impl.inputs && V.impl.inputs[t.dataset.inp];
      if (fn) fn(t.value, t, e);
    });
    document.addEventListener('change', e => {
      const t = e.target;
      const fn = t.dataset.chg && V.impl.actions && V.impl.actions[t.dataset.chg];
      if (fn && fn(t.value, t, e) !== false) V.render();
    });
    document.addEventListener('focusin', e => { if (e.target.matches('[data-search]')) showSearch(e.target); });
    document.addEventListener('keydown', e => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
      const sres = $('#sres');
      if (e.key === 'Escape') { if (!$('#modal').hidden) closeModal(); else hideSearch(); if (typing) document.activeElement.blur(); return; }
      if (typing && sres && !sres.hidden && document.activeElement.matches('[data-search]')) {
        const items = [...sres.querySelectorAll('.sr-i')];
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          sIdx = (sIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(items.length, 1);
          items.forEach((x, i) => x.classList.toggle('act', i === sIdx));
          if (items[sIdx]) items[sIdx].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter') {
          const it = items[sIdx >= 0 ? sIdx : 0];
          if (it) { e.preventDefault(); it.click(); document.activeElement.blur(); }
        }
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') { e.preventDefault(); V.focusSearch(); }
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
    });
    addEventListener('resize', placeSearch);
    addEventListener('scroll', placeSearch, { passive: true });
  }

  V.mount = impl => {
    V.impl = impl || {};
    V.n = +document.body.dataset.v || 0;
    V.meta = V.VARIANTS.find(x => x.n === V.n) || null;
    shell();
    bind();
    V.load().then(() => {
      route();
      addEventListener('hashchange', route);
    }).catch(err => {
      $('#view').innerHTML = `<div class="empty">Не удалось загрузить каталог: ${V.esc(err && err.message)}</div>`;
    });
  };
})();
