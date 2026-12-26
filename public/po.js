/* Витрина в стиле Playerok — выбрана из 10 тестовых вариантов каталога (декабрь 2026).
   Главная: ряд иконок игр, быстрый виджет пополнения и «Популярное» — карточки товаров с баннерами игр.
   Страница игры: вкладки подразделов и такие же карточки; выбранный товар оформляется в правой панели «Ваш заказ» (app.js).
   Порядок игр и товаров — по витринам конкурентов (ниже), своих счётчиков продаж здесь нет и не показываем. */
(function () {
  const PO = (window.PO = {});
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Сервер даёт только адреса существующих страниц. Для демо и остальных игр оставляем старый маршрут.
  const paths = JSON.parse(document.getElementById('games')?.dataset.gamePaths || '{}');
  PO.gamePath = id => Object.hasOwn(paths, id) ? paths[id] : '';
  PO.gameUrl = (g, pkg) => (PO.gamePath(g.id) || '#/game/' + encodeURIComponent(g.id))
    + (pkg ? '?p=' + encodeURIComponent(pkg) : '');
  PO.gameLink = g => g.partner ? `href="${esc(g.partner)}" target="_blank" rel="noopener"` : `href="${esc(PO.gameUrl(g))}"`;
  // «10 000», как toLocaleString('ru-RU'), но без него: первый вызов на телефоне занимает до четверти секунды.
  const fmt = PO.fmt = n => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '\u00a0');
  const rub = n => fmt(n) + ' ₽';
  const money = (n, sign) => (sign === '$' ? '$' + fmt(n) : fmt(n) + ' ' + (sign || '₽'));
  const icon = g => g.iconUrl || 'assets/games/' + g.icon;
  const $ = s => document.querySelector(s);
  const $$ = (s, root) => [...(root || document).querySelectorAll(s)];
  const store = {
    get(k, d) { try { const v = sessionStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  const svg = (id, cls) => `<svg class="i${cls ? ' ' + cls : ''}"><use href="#i-${id}"/></svg>`;

  // Порядок игр и товаров по популярности — общий с админкой, в rank.js. Не загрузился — порядок каталога, витрина работает.
  const RANK = window.VGRank || { GAME_ORDER: [], sortGames: gs => gs.slice(), sortPackages: (id, ps) => ps, gameMonth: () => 1, pkgWeights: (m, ps) => ps.map(() => 7), steamScore: () => 0 };
  PO.GAME_ORDER = RANK.GAME_ORDER;

  const GROUP = { steam: 'wallets', playstation: 'wallets', 'app-store': 'wallets', 'google-play': 'wallets', xbox: 'wallets',
    'battle-net': 'wallets', nintendo: 'wallets', 'telegram-premium': 'subs', 'xbox-game-pass': 'subs', 'discord-nitro': 'subs', exitlag: 'subs' };

  // Как приходит товар: по типу выдачи у поставщика. Подарочные карты (поле «Email для связи») — код в «Мои покупки»,
  // пополнения — по ID игрока.
  const KIND = { steam: 'login', 'telegram-premium': 'tg' };
  const kindOf = g => KIND[g.id] || (/email/i.test((g.field && g.field.label) || '') ? 'code' : 'id');
  const DELIV = {
    login: { how: 'По логину Steam', eta: '1–5 мин', auto: true },
    code: { how: 'Код в разделе «Мои покупки»', eta: 'сразу', auto: true },
    id: { how: 'По ID игрока', eta: '~2 мин', auto: true },
    tg: { how: 'На ваш @username', eta: '~5 мин', auto: true },
  };

  // Товар «через вход в аккаунт»: поставщик пополняет, войдя в игру под почтой и паролем покупателя. Их спрашиваем после оплаты.
  const viaLogin = p => !!p && p.act === 'login';
  const noLogin = g => (g.packages || []).some(p => !viaLogin(p)); // у игры есть и товары, которым пароль не нужен
  // Какие поля получателя нужны именно этому товару: для входа в аккаунт сервер Genshin, например, не нужен.
  const skipExtra = (f, pkg) => viaLogin(pkg) && f.login === false;
  PO.extraFor = (g, pkg) => (g.extra || []).filter(f => !skipExtra(f, pkg));
  // Подпись под полями получателя — до оплаты покупатель должен знать, спросим ли мы пароль.
  PO.accNote = (g, pkg) => {
    if (viaLogin(pkg)) {
      return `После оплаты попросим почту и пароль от аккаунта ${g.login}: поставщик войдёт в него и пополнит. Вход через Google, Apple и соцсети не подойдёт.`
        + (g.loginNote ? ` ${g.loginNote}` : '')
        + (noLogin(g) ? ` Сомневаетесь — выберите пополнение по ${g.field.label}.` : '');
    }
    const code = /email|почт/i.test(g.field.label || '');
    return `${g.field.format === 'steam' ? 'Нужен логин для входа в Steam, а не ник из профиля. ' : ''}${code ? 'Код появится в «Моих покупках».' : 'Проверьте данные перед оплатой.'} ${
      (g.packages || []).some(viaLogin) ? 'Для этого товара пароль от аккаунта не нужен.' : 'Пароль от аккаунта мы не спрашиваем никогда.'}`;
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

  const PASS_RE = /пропуск|подписк|абонемент|благословени|премиум|weekly|\bpass\b|\bprime\b|\bvip\b|интернот|недельн|месячн/i;
  const isPass = t => PASS_RE.test(String(t).replace(/\s*\(.*?\)/g, '')); // «660 UC (Royale Pass)» — это валюта, не пропуск
  const SUB_GAMES = ['telegram-premium', 'xbox-game-pass', 'discord-nitro', 'exitlag'];

  // Баннеры игр (assets/banners/<id>.webp, 4:3): официальный арт из Google Play, Steam, Microsoft Store и с сайтов игр.
  // У кошельков и сервисов без своего арта (Steam, PlayStation, App Store…) баннера нет — у них остаётся фирменный цвет с иконкой.
  const BANNERS = new Set(('telegram-premium battle-net xbox-game-pass roblox pubg genshin free-fire mlbb delta-force hsr zzz arena-breakout ' +
    'fortnite blood-strike valorant minecraft wuthering-waves arena-breakout-infinite apex-legends arknights-endfield league-of-legends ' +
    'marvel-rivals ea-fc super-sus where-winds-meet pubg-new-state state-of-survival honor-of-kings whiteout-survival stumble-guys ' +
    'pubg-battlegrounds wild-rift modern-warships bullet-echo pixel-gun-3d lords-mobile identity-v 8-ball-pool farlight-84 ' +
    'love-and-deepspace nikke afk-journey eggy-party crossout-mobile modern-strike magic-chess-go-go r6-mobile kingshot').split(' '));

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
    out.big = (m[1] ? '$' : '') + fmt(out.amount);
    out.unit = m[1] ? 'USD' : (m[3] || '').trim();
    return out;
  }

  // Подписки (Game Pass, Discord, Telegram, ExitLag) делятся по тарифу. У игр пропуски и подписки — свой подраздел,
  // у кошельков — регионы. Остальное — по виду валюты.
  function subOf(g, p) {
    const t = p.title, id = g.id;
    if (p._sub) return p._sub;
    if (viaLogin(p) && noLogin(g)) return ['login', 'Через вход в аккаунт']; // а если вход нужен всем — делим как обычно
    if (id === 'xbox-game-pass') { const tier = t.split(/\s/)[0]; return [tier.toLowerCase(), tier]; }
    if (id === 'discord-nitro') return /basic/i.test(t) ? ['basic', 'Nitro Basic'] : ['nitro', 'Nitro'];
    if (SUB_GAMES.includes(id)) return ['main', g.cur];
    if (id === 'arknights-endfield') return /набор/i.test(t) ? ['packs', 'Наборы'] : /пропуск|протокол/i.test(t) ? ['pass', 'Пропуски'] : ['main', g.cur];
    if (isPass(t)) return ['pass', 'Пропуски'];
    if (id === 'fortnite') return /карта/i.test(t) ? ['cards', 'Подарочные карты'] : /набор/i.test(t) ? ['packs', 'Наборы'] : ['vb', 'V-Bucks'];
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
  const TIER_GAMES = ['xbox-game-pass', 'discord-nitro']; // группы — тарифы одной подписки
  // Название подраздела пропусков — по тому, что в нём лежит.
  const SUBLIKE = /подписк|абонемент|премиум|благословени|газет|\bprime\b|\bvip\b/i;
  const passName = list => {
    const s = list.filter(p => SUBLIKE.test(p.title) && !/пропуск|\bpass\b/i.test(p.title)).length;
    return !s ? 'Пропуски' : s === list.length ? 'Подписки' : 'Пропуски и подписки';
  };

  /* ───────── Данные витрины ───────── */
  const GROUPS = [
    { id: 'currency', name: 'Игровая валюта', short: 'Валюта' },
    { id: 'wallets', name: 'Кошельки и карты', short: 'Кошельки' },
    { id: 'subs', name: 'Подписки', short: 'Подписки' },
  ];
  // Игры, добавленные в админке, — по их категории.
  const groupOf = g => GROUP[g.id] || (g.cat === 'cards' || g.cat === 'steam' ? 'wallets' : g.cat === 'tg' ? 'subs' : 'currency');
  const color = g => COLOR[g.id] || '#7b3cff';
  // Картинка карточки — баннер с уже «вшитыми» затемнением и размытием снизу (assets/cards, делается из assets/banners):
  // одним слоем, поэтому при наведении и анимации картинка не может выглянуть из-под затемнения.
  // ?v= — версия всех карточек: scripts/build-cards.sh подставляет её сам, и после выкладки браузер не держит старые картинки час в кэше.
  const CARDS_V = 'a7a13d79';
  const banner = g => (BANNERS.has(g.id) && !g.manual ? 'assets/cards/' + g.id + '.webp?v=' + CARDS_V : '');
  const deliv = g => { const d = DELIV[kindOf(g)]; return d.how + ' · ' + d.eta; };

  // Регионы Steam — как на странице игры: регион без курса (демо, поставщик не ответил) не показываем.
  PO.steamRegions = g => {
    const rs = ((g.custom && g.custom.regions) || []).filter(r => r.cur === 'RUB' || r.rate > 0);
    if (!rs.some(r => r.cur === 'RUB')) rs.unshift({ cur: 'RUB', label: 'Россия', sign: '₽', rate: 1, quick: [500, 1000, 2500, 5000, 10000] });
    return rs;
  };
  const steamLimits = (g, r) => (r.cur === 'RUB' ? [g.custom.min || 1, g.custom.max || 1e9] : [r.min || 1, r.max || 1e9]);
  // Цена в рублях — та же формула, что topupPrice на сервере: сумма по курсу и с наценкой, но не дешевле закупки (low).
  const steamPrice = PO.steamPrice = (g, sum, r) => {
    const fee = +(g.custom && g.custom.fee) || 0;
    const price = !r || r.cur === 'RUB' ? Math.round(sum * (1 + fee / 100)) : Math.ceil(sum * r.rate * (1 + fee / 100));
    const low = ((r && r.low) || []).find(([max]) => !max || sum <= max);
    return Math.max(price, Math.ceil(sum * (low ? low[1] : 0)));
  };
  // Та же сумма просто по курсу, без наценки: разница с ценой — «Наценка сервиса».
  const atRate = (sum, r) => (!r || r.cur === 'RUB' ? sum : Math.ceil(sum * r.rate));
  PO.steamFee = (g, sum, r) => Math.max(0, steamPrice(g, sum, r) - atRate(sum, r));
  const REGION_KEY = 'vaigame-steam-region'; // app.js хранит выбранный регион Steam в localStorage (JSON)
  const savedRegion = () => { try { return JSON.parse(localStorage.getItem(REGION_KEY)); } catch (e) { return null; } };
  const saveRegion = cur => { try { localStorage.setItem(REGION_KEY, JSON.stringify(cur)); } catch (e) {} };

  // Steam продаётся на любую сумму; для витрины берём быстрые суммы каждого региона.
  function steamLots(g) {
    const out = [];
    PO.steamRegions(g).forEach(r => (r.quick || []).forEach((a, i) => out.push({
      id: r.cur.toLowerCase() + '-' + a, title: `${money(a, r.sign)} на баланс Steam`, price: steamPrice(g, a, r),
      _sub: [r.cur.toLowerCase(), `${r.label} · ${r.sign}`], _score: RANK.steamScore(r.cur, i),
      steam: { cur: r.cur, sign: r.sign, amount: a },
    })));
    return out.sort((a, b) => b._score - a._score);
  }

  const D = {}; // по id игры: { g, group, items, byId, subs }
  let list = []; // игры по популярности
  let all = []; // все товары по весу — для «Популярного»
  // Вес товара только для порядка (игра — по месту в рейтинге, товар — по Ципфу). Нигде не показывается.
  PO.prepare = games => {
    const raw = games.filter(g => !g.hidden);
    list = RANK.sortGames(raw);
    all = [];
    list.forEach((g, rank) => {
      // Самый покупаемый товар — первым: он же выбран по умолчанию на странице игры.
      if (g.packages && g.packages.length) RANK.sortPackages(g.id, g.packages);
      const ps = g.custom ? steamLots(g) : (g.packages || []);
      const lw = RANK.pkgWeights(RANK.gameMonth(rank), ps);
      const items = ps.map((p, i) => {
        const pt = parseTitle(p.title);
        const [sub, subName] = subOf(g, p);
        const it = { id: p.id, g, title: p.title, price: p.price, sub, subName, big: pt.big, unit: pt.unit, note: pt.note,
          w: lw[i], steam: p.steam, login: viaLogin(p), out: !!p.soldOut }; // out — нет ни у одного поставщика: видно, но не купить
        if (p.steam) { it.big = money(p.steam.amount, p.steam.sign); it.unit = 'на баланс Steam'; it.note = subName.split(' · ')[0]; }
        return it;
      });
      const bySub = {};
      items.forEach(p => (bySub[p.sub] = bySub[p.sub] || []).push(p));
      if (bySub.pass) { const n = passName(bySub.pass); bySub.pass.forEach(p => (p.subName = n)); }
      // Порядок групп (вкладки и группы в списке): пропуски и подписки — после валюты, товары через вход в аккаунт — последними;
      // тарифы подписок — от дешёвого (Essential → Premium → Ultimate); остальное (регионы, виды валюты) — самая покупаемая группа первой.
      const minPrice = id => Math.min(...bySub[id].map(p => p.price || 0));
      const subs = Object.keys(bySub).map(id => ({ id, name: bySub[id][0].subName, count: bySub[id].length, w: bySub[id].reduce((a, p) => a + p.w, 0) }))
        .sort((a, b) => (a.id === 'login') - (b.id === 'login') || (a.id === 'pass') - (b.id === 'pass')
          || (TIER_GAMES.includes(g.id) ? minPrice(a.id) - minPrice(b.id) : b.w - a.w));
      D[g.id] = { g, group: groupOf(g), items, byId: Object.fromEntries(items.map(p => [p.id, p])), subs };
      // Steam в «Популярном» — одна карточка без суммы: «Пополнение Steam» и регионы. Чего нет в наличии — не советуем;
      // товар, для которого нужен пароль от аккаунта, тоже: его выбирают на странице игры, где это объяснено.
      if (!g.partner) all.push(...(g.custom ? items.slice(0, 1) : items.filter(p => !p.out && !p.login)));
    });
    all.sort((a, b) => b.w - a.w);
  };
  // Самые покупаемые, не больше perGame от одной игры (чтобы витрина не состояла из одного Steam).
  const topLots = (n, filter, perGame) => {
    const src = filter ? all.filter(filter) : all;
    const out = [], cnt = {};
    for (const p of src) { if (out.length >= n) break; if ((cnt[p.g.id] || 0) < perGame) { out.push(p); cnt[p.g.id] = (cnt[p.g.id] || 0) + 1; } }
    for (const p of src) { if (out.length >= n) break; if (!out.includes(p)) out.push(p); }
    return out.sort((a, b) => b.w - a.w);
  };

  // Товары игры группами (как вкладки: популярная группа первой), внутри группы — от дешёвого к дорогому.
  // Так и на странице игры, и в «Что купить» быстрого пополнения. Выбран по умолчанию всё равно самый покупаемый (d.items[0]).
  const lotGroups = d => d.subs.map(s => ({ id: s.id, name: s.name,
    items: d.items.filter(p => p.sub === s.id).sort((a, b) => (a.price || 0) - (b.price || 0)) }));

  /* ───────── Карточка товара: баннер игры, номинал и подпись ───────── */
  const art = p => {
    const g = p.g, bn = banner(g), txt = !p.big;
    const len = String(p.big).length; // длинный номинал («10 000 ₽», «256 000») — мельче, чтобы влез в карточку
    const label = `${txt ? '' : `<b${len >= 9 ? ' class="xl"' : len >= 7 ? ' class="l"' : ''}>${esc(p.big)}</b>`}<span class="po-u">${esc(txt ? p.title.replace(/\s*\(.*\)/, '') : p.unit)}</span>${p.note ? `<small>${esc(p.note)}</small>` : ''}`;
    const ok = `<span class="po-ok">${svg('check')}</span>`;
    return bn
      ? `<span class="po-art ban${txt ? ' txt' : ''}"><img class="po-bg" src="${bn}" alt="" loading="lazy"><img class="po-ic" src="${esc(icon(g))}" alt="" loading="lazy">${ok}${label}</span>`
      : `<span class="po-art${txt ? ' txt' : ''}" style="--c:${color(g)}"><img class="po-ic0" src="${esc(icon(g))}" alt="" loading="lazy">${ok}${label}</span>`;
  };

  /* ───────── Страница игры: вкладки и карточки товаров ─────────
     Карточки — button.pack[data-id] внутри .packs: выбор товара и правую панель «Ваш заказ» ведёт app.js. */
  const limit = () => (window.matchMedia && matchMedia('(max-width:900px)').matches ? 6 : 12);
  PO.lots = (g, sel, lim = limit()) => {
    const d = D[g.id]; if (!d || !d.items.length) return '<div class="packs"></div>';
    const groups = lotGroups(d), shown = groups.flatMap(x => x.items);
    const si = shown.findIndex(p => p.id === sel);
    const cut = shown.length > lim + 2 && si < lim ? lim : 0; // прячем, только если под кнопкой хотя бы 3 товара
    let n = 0;
    const cards = groups.map(x => {
      // Заголовок группы — только в «Все товары» и если групп больше одной; спрятан, если все её товары под «Показать ещё».
      const head = groups.length > 1 ? `<div class="po-gh" data-po-gh="${esc(x.id)}"${cut && n >= cut ? ' hidden' : ''}>${esc(x.name)}</div>` : '';
      return head + x.items.map(p => `<button type="button" class="po-card${p.id === sel ? ' on' : ''}${p.out ? ' out' : ''}" data-id="${esc(p.id)}" aria-pressed="${p.id === sel}" data-sub="${esc(p.sub)}"${cut && n++ >= cut ? ' data-po-rest hidden' : ''}>${art(p)}<span class="po-ci"><b>${esc(p.title)}</b></span><span class="po-pr">${p.out ? '<span class="po-na">Нет в наличии</span>' : rub(p.price)}</span></button>`).join('');
    }).join('');
    return `<div class="po-lots" data-lim="${lim}">
      ${d.subs.length > 1 ? `<div class="po-tabs">${[{ id: '', name: 'Все товары', count: d.items.length }, ...d.subs].map((s, i) =>
        `<button type="button" class="chip${i ? '' : ' on'}" data-po-tab="${esc(s.id)}">${esc(s.name)} <span>${s.count}</span></button>`).join('')}</div>` : ''}
      <div class="packs po-cards">${cards}</div>
      ${cut ? `<button type="button" class="po-more" data-po-more>Показать ещё ${shown.length - cut}</button>` : ''}
    </div>`;
  };
  function applyTab(box, tab, open) {
    if (open) box.dataset.open = '1';
    open = !!box.dataset.open;
    $$('.po-card', box).forEach(c => {
      c.hidden = tab ? c.dataset.sub !== tab : !open && c.hasAttribute('data-po-rest') && !c.classList.contains('on');
    });
    $$('[data-po-gh]', box).forEach(h => {
      h.hidden = !!tab || !$$('.po-card', box).some(c => c.dataset.sub === h.dataset.poGh && !c.hidden);
    });
    $$('[data-po-tab]', box).forEach(b => b.classList.toggle('on', b.dataset.poTab === tab));
    const more = box.querySelector('[data-po-more]');
    if (more) more.hidden = !!tab || open;
    // Выбранный товар скрылся вкладкой — выбираем первый видимый, чтобы «Ваш заказ» не показывал невидимый лот.
    const on = box.querySelector('.po-card.on');
    if ((!on && tab) || on?.hidden) box.querySelector('.po-card:not([hidden])')?.click();
  }
  /* ───────── Пополнение на свою сумму (Steam и другие игры с g.custom): баннер и форма ─────────
     Готовых сумм нет: покупатель вводит сумму сам. Поля и их обработчики — в app.js (renderGame). */
  const IN_CUR = { '₸': 'тенге', '₴': 'гривнах', '$': 'долларах', '€': 'евро' };
  const listOr = a => (a.length > 1 ? a.slice(0, -1).join(', ') + ' или ' + a[a.length - 1] : a.join(''));
  PO.topupHead = (g, regions) => {
    const base = regions.find(r => r.cur === 'RUB') || regions[0], fee = PO.steamFee(g, 1000, base);
    const [min, max] = steamLimits(g, base);
    const other = regions.filter(r => r !== base).map(r => IN_CUR[r.sign] || r.cur);
    const by = g.field.format === 'steam' ? 'Зачисляем по логину' : g.field.format === 'tg' ? 'Зачисляем по username'
      : /email|почт/i.test(g.field.label || '') ? 'Код будет в «Моих покупках»' : 'Зачисляем по ID аккаунта';
    const text = g.desc || `${by}. Сумму выбираете сами — от ${money(min, base.sign)} до ${money(max, base.sign)}${other.length ? `, а также в ${listOr(other)}` : ''}.`;
    return `<section class="po-tu-ban" style="--c:${color(g)}">
      <div class="po-tu-txt">
        <span class="po-tu-eye">Пополнение на свою сумму</span>
        <h1>${esc(g.name)}</h1>
        <p>${esc(text)}</p>
        <div class="po-tu-chips"><span>${svg('bolt')}1–5 минут</span><span>${svg('lock')}Без пароля</span>${fee ? '' : `<span>${svg('check')}Без наценки</span>`}</div>
      </div>
      <div class="po-tu-art" aria-hidden="true">
        <img class="po-tu-logo" src="${esc(icon(g))}" alt="">
        ${regions.slice(0, 4).map((r, i) => `<span class="po-coin c${i}">${esc(r.sign)}</span>`).join('')}
      </div>
    </section>`;
  };
  // Форма слева: регион аккаунта, сумма (крупное поле) и «куда зачислить» — поля аккаунта из app.js (accHtml).
  PO.topupForm = (g, regions, region, accHtml) => {
    let n = 0;
    const step = t => `<div class="step-title"><i>${++n}</i>${t}</div>`;
    return `<div class="po-tu">
      ${regions.length > 1 ? `<div>${step('Регион аккаунта')}
        <div class="po-regs" id="gRegion">${regions.map(r => `<button type="button" class="po-reg${r.cur === region.cur ? ' on' : ''}" data-cur="${esc(r.cur)}"><span class="po-reg-s">${esc(r.sign)}</span><b>${esc(r.label)}</b><small>${esc(r.cur)}</small></button>`).join('')}</div>
        <p class="note reg-note">Регион — страна, в которой зарегистрирован аккаунт ${esc(g.name)}. Его валюта видна в ${esc(g.name)} рядом с балансом.</p></div>` : ''}
      <div>${step('Сумма пополнения')}
        <label class="po-amt" id="gAmtBox"><input id="gAmount" inputmode="numeric" autocomplete="off" placeholder="0" aria-describedby="gAmtLbl"><span class="po-amt-s" id="gAmtSign">${esc(region.sign)}</span></label>
        <p class="po-amt-hint" id="gAmtLbl"></p></div>
      <div>${step('Куда зачислить')}${accHtml}</div>
    </div>`;
  };
  // Сумма с пробелами между разрядами прямо при вводе («10 000»); курсор остаётся после той же цифры.
  PO.groupDigits = el => {
    const pos = el.selectionStart == null ? el.value.length : el.selectionStart;
    const whole = el.value.replace(/[.,]\d{1,2}$/, ''); // копейки («100,50») отбрасываем
    const before = whole.slice(0, pos).replace(/\D/g, '').length;
    const digits = whole.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 7);
    const out = digits ? fmt(+digits) : '';
    if (out === el.value) return;
    el.value = out;
    let i = 0;
    for (let seen = 0; i < out.length && seen < before; i++) if (/\d/.test(out[i])) seen++;
    try { el.setSelectionRange(i, i); } catch (e) {}
  };

  /* ───────── Страница игры целиком ─────────
     Одна разметка на двоих: сервер кладёт её прямо в страницу (storefront.mjs), и цены видны до загрузки скриптов,
     а app.js рисует ту же и, если она совпала, только подключает кнопки. Личных данных здесь нет. */
  // Товар из ссылки ?p= не подменяем другим, даже если его больше нет; без ссылки — самый покупаемый из тех, что в наличии.
  PO.pick = (g, want) => want ? g.packages.find(p => p.id === want) : g.packages.find(p => !p.soldOut) || g.packages[0];
  const PAY_SHORT = { SBP: 'СБП', CARD: 'карты РФ', CRYPTO: 'криптовалюта' };
  // cat — раздел каталога, pkg — выбранный товар, region — регион пополнения, pay — способы оплаты, cart — есть корзина,
  // home — адрес главной, lim — сколько карточек видно сразу (по умолчанию — по ширине экрана).
  PO.gamePage = (g, { cat, pkg, region, pay, cart, home, lim }) => {
    const custom = !!g.custom, email = /email|почт/i.test((g.field && g.field.label) || '');
    const login = (g.packages || []).filter(viaLogin).length;
    const how = !login ? 'выдача за 1–5 минут · без пароля от аккаунта'
      : login === g.packages.length ? 'пополнение через вход в аккаунт' : `по ${g.field.label} — за 1–5 минут и без пароля`;
    // Поля «куда зачислить»: у пакетов — в панели «Ваш заказ», у пополнения на свою сумму — в форме слева, рядом с суммой.
    const accHtml = `
          <div class="sum-acc">
            <label class="field"><span>${esc(g.field.label)}</span><input id="gAccount" class="ym-hide-content ym-disable-keys" placeholder="${esc(g.field.placeholder)}" autocomplete="off"${email ? ' type="email" inputmode="email"' : ''}></label>
            ${(g.extra || []).map(f => f.options
              ? `<label class="field x-field"${skipExtra(f, pkg) ? ' hidden' : ''}><span>${esc(f.label)}</span><select data-extra="${esc(f.key)}" required><option value="">Выберите</option>${f.options.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select></label>`
              : `<label class="field x-field"${skipExtra(f, pkg) ? ' hidden' : ''}><span>${esc(f.label)}</span><input data-extra="${esc(f.key)}" class="ym-hide-content ym-disable-keys" placeholder="${esc(f.placeholder || '')}" autocomplete="off"${/\\d/.test(f.pattern || '') ? ' inputmode="numeric"' : ''}></label>${f.hint ? `<p class="note">${esc(f.hint)}</p>` : ''}`).join('')}
            <p class="err" id="gAccErr" hidden></p>
            <p class="note" id="gAccNote">${esc(PO.accNote(g, pkg))}</p>
          </div>`;
    const regions = custom ? PO.steamRegions(g) : [];
    return `
      <nav class="crumbs"><a href="${home}">Главная</a><span>/</span>${cat.name !== g.name ? `<span>${esc(cat.name)}</span><span>/</span>` : ''}<span>${esc(g.name)}</span></nav>
      ${custom ? PO.topupHead(g, regions) : `<div class="g-head"><img src="${esc(icon(g))}" alt="" width="112" height="112"><div><h1>${esc(g.name)}</h1><p>${esc(g.cur)} · ${esc(how)}</p>${g.desc ? `<p class="g-desc">${esc(g.desc)}</p>` : ''}</div></div>`}
      <div class="g-body">
        <div>
          ${custom ? PO.topupForm(g, regions, region, accHtml) : `<div class="g-block">
            <div class="step-title"><i>1</i>Выберите пакет</div>
            <p class="err" role="status" id="gMissing"${pkg ? ' hidden' : ''}>Товар по этой ссылке больше недоступен. Выберите другой пакет.</p>
            ${PO.lots(g, pkg && pkg.id, lim)}
          </div>`}
        </div>
        <aside class="card dark summary">
          <div class="stock-lot" hidden>
            <h3 id="watchTitle"></h3>
            <p class="stock-status">Нет в наличии</p>
            <div id="watchLot"></div>
          </div>
          <h3>Ваш заказ</h3>
          <div style="margin-top:14px">
            <div class="row"><span>Игра</span><b>${esc(g.name)}</b></div>
            <div class="row"><span>Товар</span><b id="sItem">—</b></div>
            ${custom ? `<div class="row" id="sRateRow" hidden><span>Курс</span><b id="sRate">—</b></div>
            <div class="row" id="sSvcRow" hidden><span>Наценка сервиса</span><b id="sSvc">—</b></div>` : ''}
            <div class="row" id="sDiscRow" hidden><span id="sDiscLbl">Скидка</span><b id="sDisc" style="color:var(--ok)">—</b></div>
            <div class="row ym-hide-content" id="sBonusRow" hidden><span>Бонусы</span><b id="sBonus"></b></div>
            <div class="row" id="sFeeRow"><span id="sFeeLbl">Комиссия</span><b id="sFee">0 ₽</b></div>
          </div>
          ${custom ? '' : '<p class="pack-desc" id="gPackDesc" hidden></p>'}
          ${custom ? '' : accHtml}
          <label id="gBonusRow" class="ny-use ym-hide-content" hidden><input type="checkbox" id="gBonus" checked><span id="gBonusText"></span></label>
          <div class="pay-pick" id="gPay" hidden></div>
          <button type="button" class="promo-open" id="gPromoOpen">Есть промокод?</button>
          <div class="promo-row" id="gPromoRow" hidden><input id="gPromo" placeholder="Промокод" autocomplete="off" maxlength="24"><button type="button" id="gPromoBtn">Применить</button></div>
          <p class="note" id="gPromoMsg" hidden style="margin-top:6px"></p>
          <p class="note ref-note" id="gRefNote" hidden></p>
          <div class="sum"><span>К оплате</span><b id="sTotal">—</b></div>
          <p class="note bal-note" id="gBalNote" hidden></p>
          <p class="err" id="gErr" hidden></p>
          <button type="button" class="btn-line" id="gNoDiscount" hidden>Посмотреть сумму без скидки</button>
          ${cart ? '<button class="cart-add" id="gCart" type="button"><svg class="i"><use href="#i-cart"/></svg>В корзину</button>' : ''}
          <button class="cta" id="gBuy" type="button" style="width:100%;margin-top:18px">Перейти к оплате <svg class="i"><use href="#i-arrow"/></svg></button>
          ${g.recordWarning ? `<p class="rec-note" id="gRecNote"><svg class="i"><use href="#i-rec"/></svg><span>Код выдаётся в «Моих покупках». Перед открытием кода обязательно включите запись экрана — без видеозаписи претензии «код уже активирован» не принимаются. После открытия кода возврат невозможен.</span></p>` : ''}
          <p class="note"><span id="gPayNote">Оплата: ${(pay && pay.length ? pay : Object.keys(PAY_SHORT)).map(m => PAY_SHORT[m]).filter(Boolean).join(', ')}.</span> Нажимая кнопку, вы принимаете <a class="legal-link" href="legal.html#offer" target="_blank">оферту</a>.</p>
        </aside>
      </div>
      <section class="sec" id="gReviews" hidden></section>
      <div class="m-buy off" id="mBuy"><span><small id="mBuyT">—</small><b id="mBuyP">—</b></span>${cart ? '<button class="cart-add" id="mCart" type="button" aria-label="В корзину"><svg class="i"><use href="#i-cart"/></svg></button>' : ''}<button type="button" class="cta" id="mWatch" hidden>Уведомить в Telegram</button><button type="button" class="cta" id="mBuyGo">Оформить <svg class="i"><use href="#i-arrow"/></svg></button></div>`;
  };

  // После отрисовки страницы игры: данные, введённые в виджете на главной (товар из ссылки ?p= выбирает app.js).
  const FILL = 'vaigame-po-fill';
  PO.fill = g => {
    const f = store.get(FILL, null);
    if (!f || f.g !== g.id) return;
    store.set(FILL, null);
    const acc = $('#gAccount'), amt = $('#gAmount');
    if (acc && f.a) acc.value = f.a;
    if (amt && f.v) { amt.value = String(f.v); amt.dispatchEvent(new Event('input')); }
  };

  /* ───────── Главная ───────── */
  const QUICK = ['steam', 'playstation', 'app-store', 'roblox', 'pubg', 'telegram-premium'];
  // Кошельки из быстрого пополнения (Steam, PlayStation, App Store) в «Популярное → Все» не дублируем — они сбоку.
  // В фильтре «Кошельки» они есть.
  const inQuickWallets = g => QUICK.includes(g.id) && groupOf(g) === 'wallets';
  const CARDS = 8, MORE = 20; // «Популярное»: 2 ряда по 4 рядом с виджетом, ниже — ещё 4 ряда по 5
  const MORE_MOBILE = 8; // на телефоне из нижних сначала видно 4 ряда по 2, остальное — по «Показать ещё»
  const st = { feed: 'all', q: null, reg: null, amount: 0, pack: {}, acc: {}, all: false };
  const allBtn = () => st.all
    ? `<span class="po-plus">−</span><span class="po-gn">Свернуть</span>`
    : `<span class="po-plus">${list.length}</span><span class="po-gn">Все игры</span>`;

  PO.home = el => {
    if (!el) return;
    const gi = g => `<a class="po-g" ${PO.gameLink(g)}>
      <span class="po-gi"><img src="${esc(icon(g))}" alt="" loading="lazy" width="58" height="58">${g.fresh ? '<i class="po-new">new</i>' : ''}</span><span class="po-gn">${esc(g.name)}</span></a>`;
    el.innerHTML = `
      <div class="po-games" id="poGames">
        <a class="po-subs" href="https://gptsubs.com/?utm_source=vaigame&amp;utm_medium=referral&amp;utm_campaign=ai_subscriptions&amp;utm_content=catalog_banner" target="_blank" rel="noopener"
           aria-label="Подписки на нейросети ChatGPT, Claude и Gemini на gptsubs.com, откроется в новой вкладке">
          <span class="po-subs-icons" aria-hidden="true">
            <img src="assets/games/chatgpt.webp" alt="" width="33" height="33">
            <img src="assets/games/claude.webp" alt="" width="33" height="33">
            <img src="assets/games/gemini.svg" alt="" width="33" height="33">
          </span>
          <b>Подписки на нейросети</b>
          <span class="po-subs-site">gptsubs.com<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6m0-6L10 14M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/></svg></span>
        </a>
        <div class="po-icons">${list.map(gi).join('')}<button type="button" class="po-g po-g-all" data-po-all aria-expanded="false">${allBtn()}</button></div>
      </div>
      <div class="po-row">
        <div class="po-quick" id="poQuick"></div>
        <div class="po-feed">
          <div class="po-fh"><h2 class="h2">Популярное</h2>${[{ id: 'all', short: 'Все' }, ...GROUPS].map(x =>
            `<button type="button" class="chip" data-po-feed="${x.id}">${x.short}</button>`).join('')}</div>
          <div class="po-cards" id="poFeed"></div>
        </div>
      </div>
      <div class="po-cards po-cards-more" id="poFeedMore"></div>
      <button type="button" class="po-more po-more-m" data-po-feedmore hidden></button>`;
    PO.showAll(st.all);
    renderQuick();
    renderFeed();
  };
  PO.showAll = on => {
    st.all = !!on;
    const box = $('#poGames'); if (!box) return;
    box.classList.toggle('all', st.all);
    const b = box.querySelector('[data-po-all]');
    b.setAttribute('aria-expanded', String(st.all));
    b.innerHTML = allBtn();
  };

  // «Россия, Казахстан, Украина и другие регионы» — из регионов, которые сейчас продаются.
  const steamRegionsText = g => {
    const ls = PO.steamRegions(g).map(r => r.label), i = ls.indexOf('Другие регионы');
    if (i < 0) return ls.join(', ');
    ls.splice(i, 1);
    return ls.length ? ls.join(', ') + ' и другие регионы' : 'Любой регион';
  };
  const feedCard = p => p.steam
    ? `<a class="po-c" href="${esc(PO.gameUrl(p.g))}">
        ${art({ ...p, big: '', title: 'Пополнение Steam', note: PO.steamRegions(p.g).map(r => r.sign).join(' · ') })}<span class="po-ci"><b>Баланс Steam</b><small>${esc(steamRegionsText(p.g))}</small></span></a>`
    : `<a class="po-c" href="${esc(PO.gameUrl(p.g, p.id))}">
        ${art(p)}<span class="po-ci"><b>${esc(p.title)}</b><small>${esc(p.g.name)}</small></span><span class="po-pr">${rub(p.price)}</span></a>`;
  function renderFeed() {
    const box = $('#poFeed'); if (!box) return;
    const f = st.feed === 'all' ? p => !inQuickWallets(p.g) : p => D[p.g.id].group === st.feed;
    const per = st.feed === 'all' ? 1 : 2;
    const top = topLots(CARDS, f, per);
    // Ниже — по одной карточке от игры: у игр из верхних рядов — следующий по продажам товар, у остальных — самый
    // продаваемый. Если игр меньше (фильтр «Кошельки», «Подписки») — добираем следующими по продажам.
    const more = topLots(MORE, p => !top.includes(p) && (!f || f(p)), 1);
    box.innerHTML = top.map(feedCard).join('');
    const mbox = $('#poFeedMore'), mbtn = $('[data-po-feedmore]');
    if (mbox) {
      mbox.innerHTML = more.map(feedCard).join('');
      mbox.hidden = !more.length;
      mbtn.hidden = mbox.classList.contains('open') || more.length <= MORE_MOBILE;
      mbtn.textContent = `Показать ещё ${more.length - MORE_MOBILE}`;
    }
    $$('[data-po-feed]').forEach(b => b.classList.toggle('on', b.dataset.poFeed === st.feed));
  }

  const quickGames = () => QUICK.map(id => D[id]).filter(d => d && (d.g.custom || d.items.some(p => !p.out))).map(d => d.g);
  const quickRegion = g => { const rs = PO.steamRegions(g); return rs.find(x => x.cur === st.reg) || rs[0]; };
  const quickPrice = g => rub(g.custom ? steamPrice(g, st.amount || 0, quickRegion(g)) : D[g.id].byId[st.pack[g.id]].price);
  // «Что купить» — в том же порядке, что на странице игры (lotGroups).
  const packOptions = (d, sel) => {
    const opt = p => `<option value="${esc(p.id)}"${p.id === sel ? ' selected' : ''}${p.out ? ' disabled' : ''}>${esc(p.title)} — ${p.out ? 'нет в наличии' : rub(p.price)}</option>`;
    const groups = lotGroups(d);
    return groups.length > 1
      ? groups.map(x => `<optgroup label="${esc(x.name)}">${x.items.map(opt).join('')}</optgroup>`).join('')
      : groups[0].items.map(opt).join('');
  };
  function renderQuick() {
    const box = $('#poQuick'); if (!box) return;
    const tabs = quickGames();
    box.hidden = !tabs.length;
    if (!tabs.length) return;
    if (!tabs.some(g => g.id === st.q)) st.q = tabs[0].id;
    const g = D[st.q].g, email = /email|почт/i.test(g.field.label || '');
    const acc = `<label class="po-fld"><span>${esc(g.field.label)}</span><input class="po-in" id="poAcc" placeholder="${esc(g.field.placeholder || '')}" autocomplete="off" value="${esc(st.acc[g.id] || '')}"${email ? ' type="email" inputmode="email"' : ''}></label>`;
    let form;
    if (g.custom) {
      const rs = PO.steamRegions(g);
      if (!st.reg) st.reg = (rs.find(x => x.cur === savedRegion()) || rs[0]).cur;
      const r = quickRegion(g), [min, max] = steamLimits(g, r);
      form = `${acc}
        ${rs.length > 1 ? `<div class="po-seg" role="group" aria-label="Регион аккаунта">${rs.map(x => `<button type="button" class="${x === r ? 'on' : ''}" data-po-reg="${esc(x.cur)}">${esc(x.label)} ${esc(x.sign)}</button>`).join('')}</div>` : ''}
        <label class="po-fld"><span>Сумма — от ${money(min, r.sign)} до ${money(max, r.sign)}</span><span class="po-inw"><input class="po-in po-in-amt" id="poAmt" inputmode="numeric" autocomplete="off" placeholder="0" value="${st.amount ? fmt(st.amount) : ''}"><i>${esc(r.sign)}</i></span></label>`;
    } else {
      const d = D[g.id];
      if (!d.byId[st.pack[g.id]] || d.byId[st.pack[g.id]].out) st.pack[g.id] = (d.items.find(p => !p.out) || d.items[0]).id; // самый покупаемый из тех, что в наличии
      form = `${acc}
        <label class="po-fld"><span>Что купить</span><select class="po-in" id="poPack">${packOptions(d, st.pack[g.id])}</select></label>
        <p class="po-note">${svg('bolt')}${esc(deliv(g))}</p>`;
    }
    box.innerHTML = `
      <div class="po-qt" role="tablist">${tabs.map(x => `<button type="button" role="tab" aria-selected="${x.id === g.id}" class="${x.id === g.id ? 'on' : ''}" data-po-q="${esc(x.id)}" title="${esc(x.name)}"><img src="${esc(icon(x))}" alt="${esc(x.name)}"></button>`).join('')}</div>
      <div class="po-qf">
        <div><h3>${g.custom ? 'Пополнить Steam' : esc(g.name)}</h3><p class="po-sub">${g.custom ? 'По логину, в валюте вашего кошелька' : esc(GROUPS.find(x => x.id === D[g.id].group).name)}</p></div>
        ${form}
        <div class="po-tot"><span>Цена</span><b id="poPrice">${quickPrice(g)}</b></div>
        <p class="po-err" id="poErr"></p>
        <button type="button" class="cta po-buy" data-po-buy>Купить ${svg('arrow')}</button>
      </div>`;
  }
  function syncQuick() {
    const g = D[st.q].g;
    $('#poPrice').textContent = quickPrice(g);
    $('#poErr').textContent = '';
  }
  // «Купить» ведёт на страницу игры: там уже выбран товар и подставлены данные, оплата — из панели «Ваш заказ».
  function quickBuy() {
    const g = D[st.q].g, acc = ($('#poAcc') || {}).value || '';
    if (g.custom) {
      const r = quickRegion(g), [min, max] = steamLimits(g, r), a = Math.round(+st.amount || 0);
      if (a < min || a > max) { $('#poErr').textContent = a ? `Сумма от ${money(min, r.sign)} до ${money(max, r.sign)}` : 'Введите сумму пополнения'; $('#poAmt').focus(); return; }
      saveRegion(r.cur);
      store.set(FILL, { g: g.id, a: acc.trim(), v: a });
      location.assign(PO.gameUrl(g));
    } else {
      store.set(FILL, { g: g.id, a: acc.trim() });
      location.assign(PO.gameUrl(g, st.pack[g.id]));
    }
  }

  document.addEventListener('click', e => {
    const t = e.target;
    let b;
    if (window.VGEarlyTap && t.closest('#view-game')) return; // app.js ещё не готов: нажатие запомнил и повторит theme.js
    if ((b = t.closest('[data-po-tab]'))) return applyTab(b.closest('.po-lots'), b.dataset.poTab);
    if ((b = t.closest('[data-po-more]'))) return applyTab(b.closest('.po-lots'), '', true);
    if ((b = t.closest('[data-po-feedmore]'))) { $('#poFeedMore').classList.add('open'); b.hidden = true; return; }
    if ((b = t.closest('[data-po-all]'))) return PO.showAll(!st.all);
    if ((b = t.closest('[data-po-feed]'))) { st.feed = b.dataset.poFeed; return renderFeed(); }
    if ((b = t.closest('[data-po-q]'))) { st.q = b.dataset.poQ; return renderQuick(); }
    if ((b = t.closest('[data-po-reg]'))) {
      st.reg = b.dataset.poReg;
      return renderQuick();
    }
    if ((b = t.closest('[data-po-buy]'))) return quickBuy();
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'poAmt') { PO.groupDigits(e.target); st.amount = +e.target.value.replace(/\D/g, '') || 0; syncQuick(); }
    if (e.target.id === 'poAcc') st.acc[st.q] = e.target.value;
  });
  document.addEventListener('change', e => { if (e.target.id === 'poPack') { st.pack[st.q] = e.target.value; syncQuick(); } });
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.target.id === 'poAcc' || e.target.id === 'poAmt')) { e.preventDefault(); quickBuy(); }
  });
})();
