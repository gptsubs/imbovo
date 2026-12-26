(async function () {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rub = n => (Number.isInteger(+n) ? PO.fmt(n) : Number(n).toLocaleString('ru-RU')) + ' ₽';
  const fmtPct = n => String(Number(n)).replace('.', ',') + '%';
  // Ключ повтора запроса: двойное нажатие или повтор после сбоя сети не создаст второй заказ или перевод.
  const newReqKey = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const icon = g => g.iconUrl || 'assets/games/' + g.icon;
  // Страница игры с настоящим адресом (/roblox): сервер ставит её id в <body data-landing>. Без «#/…» в адресе это экран этой игры.
  const LAND = document.body.dataset.landing || '';
  const WAITING = document.body.hasAttribute('data-waiting');
  let drawn = !!LAND; // страницу игры нарисовал сервер, и её ещё не меняли
  const BOOT_TITLE = document.title;
  const NY = $('#view-winter');
  const curHash = () => location.hash || (NY ? '#/winter' : LAND ? '#/game/' + LAND : '#/');
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };

  // На телефоне баланс и акция переезжают в раскрывающееся меню.
  // Один экземпляр каждого элемента сохраняет обработчики и счётчики.
  const more = $('#moreBtn'), menu = $('#moreNav'), tools = $('#shopTools');
  const compact = matchMedia('(max-width:760px)');
  function setMenu(open) {
    menu.hidden = !open;
    more.setAttribute('aria-expanded', String(open));
  }
  function placeTools() {
    if (tools.contains(document.activeElement)) more.focus();
    setMenu(false);
    (compact.matches ? menu : $('.top-actions')).prepend(tools);
  }
  placeTools();
  compact.addEventListener('change', placeTools);
  more.onclick = () => setMenu(menu.hidden);
  menu.addEventListener('click', e => {
    if (e.target.closest('a,button')) setMenu(false);
  });
  const closeOutside = e => {
    if (!menu.hidden && !menu.contains(e.target) && !more.contains(e.target)) setMenu(false);
  };
  document.addEventListener('click', closeOutside);
  document.addEventListener('focusin', closeOutside);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !menu.hidden) { setMenu(false); more.focus(); }
  });
  window.addEventListener('pagehide', () => setMenu(false));

  // ───────── Тосты ─────────
  let toastT;
  function toast(text, ms = 2800) {
    const t = $('#toast'); t.textContent = text; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms);
  }

  const meReady = API.me().catch(() => ({}));
  let catalog;
  try { catalog = await API.catalog(); }
  catch (e) { toast('Не удалось загрузить каталог. Обновите страницу.'); return; }
  const games = catalog.games;
  const byId = Object.fromEntries(games.map(g => [g.id, g]));
  // Порядок игр и товаров для витрины; товары каждой игры — от самого покупаемого (он выбран по умолчанию).
  PO.prepare(games);
  const minPrice = g => {
    if (g.custom) return 'от ' + rub(PO.steamPrice(g, g.custom.min, PO.steamRegions(g).find(r => r.cur === 'RUB')));
    const ps = g.packages.filter(p => !p.soldOut); // «от» — по тому, что можно купить
    return ps.length ? 'от ' + rub(Math.min(...ps.map(p => p.price))) : g.packages.length ? 'Нет в наличии' : '—';
  };
  let user = null;
  let winterWallet = { amount:0 }, winterPrice = null;
  const winterUI = window.createWinterUI?.({
    byId, toast, login:() => openAuth('Войдите для участия в новогодней акции.'),
    onAward:() => refreshOrdersDot(),
    telegram:() => user ? tgLogin?.open(true) : openAuth('Войдите для участия в новогодней акции.', null, false, true),
    wallet(value) {
      if (JSON.stringify(value) === JSON.stringify(winterWallet)) return;
      winterWallet = value;
      if ($('#accBonus')) $('#accBonus').innerHTML = bonusHtml();
      if (!$('#view-game').hidden && winterPrice) winterPrice();
    }
  });
  let supportBot = 'vaigame_bot';
  const supportUrl = start => `https://t.me/${supportBot}?start=${encodeURIComponent(start || 'support')}`;
  const customerChat = window.createSiteSupport({ API, supportUrl });

  const demo = await API.isDemo();
  if (demo) $('#demoBar').hidden = false;
  const tgLogin = demo ? null : window.createTelegramLogin({
    API,
    leave:link => { if (!link && gameCtx && !$('#view-game').hidden) gameCtx.save(authPay); },
    signedIn:u => signedIn(u, 'Telegram'),
    linked(event) {
      winterUI?.refresh();
      if (!$('#view-account').hidden) renderAccount();
      linkedToast(event);
    },
  });
  const linkedToast = event => toast(event ? 'Telegram привязан. Новогодний ивент открыт.' : 'Telegram привязан. Теперь можно входить и через него.', 5000);
  const cart = demo ? null : window.createStoreCart({
    byId,gameUrl:PO.gameUrl,icon,rub,esc,toast,newReqKey,getUser:()=>user,
    login:()=>openAuth('Аккаунт нужен, чтобы оплатить корзину. Товары сохранятся.',null,true),toBank,
    complete(r) {
      setBalance(r.balance);
      loadRefOffer(); winterUI?.refresh(); refreshOrdersDot();
      const products=r.orders.filter(o=>o.amount>0).map(ymProduct);
      if (!r.repeat && products.length) {
        ymGoal('order_create',{ order_price:products.reduce((v,p)=>v+p.price,0),currency:'RUB' });
        ymEcom({ add:{ products } });
      }
      if (r.confirmationUrl) return toBank(r.confirmationUrl,r.orders[0].id);
      ymPurchase(r.orders.find(o=>o.amount>0),r.orders);
      toast(r.status==='paid' ? 'Корзина оплачена. Статус каждого товара есть в «Моих покупках».' :
        'Проверяем общий счёт. Следите за статусом в «Моих покупках».');
      location.hash='#/account';
    },
  });
  // Способы оплаты, которые сейчас реально включены в платёжке (сервер берёт их из cisPay).
  let payMethods = null;
  const PAY_BADGES = { SBP: ['СБП'], CARD: ['Мир', 'Visa', 'Mastercard'], CRYPTO: ['USDT'] };
  const PAY_TEXT = { SBP: 'СБП — по QR-коду или кнопкой в приложении любого российского банка', CARD: 'карты «Мир», Visa и Mastercard российских банков', CRYPTO: 'криптовалюта USDT' };
  const payList = ms => ms.map(m => PAY_TEXT[m]).filter(Boolean);
  // Комиссия платёжной системы по способам оплаты: [{ method, label, fee }] — её платит покупатель, добавляется при оформлении.
  let payFees = [];
  let onPayFees = null;
  let onBalance = null; // страница игры перерисовывает способ оплаты, когда меняется баланс
  let mBuyObs = null, sumObs = null; // видна ли панель «Ваш заказ» (нижняя панель покупки) и какой она высоты
  let gameCtx = null; // открытая страница игры: back() — адрес с выбранным товаром, save() — запомнить введённое, holds() — то же ли введено в черновике
  const DRAFT = 'vaigame-draft';
  const draft = () => { try { return JSON.parse(sessionStorage.getItem(DRAFT)); } catch (e) { return null; } };
  const setDraft = d => { try { sessionStorage.setItem(DRAFT, JSON.stringify(d)); } catch (e) {} };
  const dropDraft = () => { try { sessionStorage.removeItem(DRAFT); } catch (e) {} };
  const FEE_NAME = { SBP: 'СБП', CARD: 'оплаты картой', CRYPTO: 'оплаты в USDT' };
  // Пределы пополнения баланса (null — пополнение недоступно).
  let topupLimits = { min: 100, max: 50000 };
  // «Пригласи друга»: общие условия (null — программа выключена) и скидка, которая ждёт этого покупателя.
  let refTerms = null, refOffer = null, refReady = null, onRefOffer = null, refUserKey;
  // Пришли по ссылке приглашения (/?ref=КОД): код уже запомнил сервер, из адреса его убираем, чтобы не разошёлся дальше.
  let refArrived = false;
  {
    const qs = new URLSearchParams(location.search);
    if (qs.has('ref')) {
      refArrived = true; qs.delete('ref');
      history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash);
    }
  }
  const loadRefOffer = () => API.refOffer().then(r => { refOffer = r.offer || null; }, () => { refOffer = null; }).then(() => {
    onRefOffer?.();
    if (refArrived) { refArrived = false; showRefBar(); }
  });
  function showRefBar() {
    if (!refOffer || refOffer.bound) return;
    const off = refOffer.gamesOff.map(id => byId[id]?.name).filter(Boolean);
    $('#refBarText').textContent = `Друг пригласил вас в Vaigame: скидка ${fmtPct(refOffer.pct)} на первую покупку, до ${rub(refOffer.max)}. Она применится сама при оформлении${off.length ? `, кроме ${off.join(', ')}` : ''}.`;
    $('#refBar').hidden = false;
  }
  $('#refBarX').onclick = () => ($('#refBar').hidden = true);
  const configReady = API.config().then(c => {
    if (c && 'topup' in c) topupLimits = c.topup;
    refTerms = c?.ref || null;
    $$('[data-ref-link]').forEach(a => (a.hidden = !refTerms));
    // Страницу «Пригласи друга» могли открыть раньше, чем пришли условия программы, — перерисуем.
    if (!$('#view-invite').hidden) renderInvite();
    if (c && Array.isArray(c.payFees)) { payFees = c.payFees.filter(p => PAY_TEXT[p.method]); onPayFees?.(); }
    if (c && c.supportBot) {
      supportBot = c.supportBot;
      $$('[data-support-link]').forEach(a => (a.href = supportUrl('support')));
    }
    if (c && Array.isArray(c.payMethods) && c.payMethods.some(m => PAY_TEXT[m])) {
      payMethods = c.payMethods.filter(m => PAY_TEXT[m]);
      $('#pays').innerHTML = payMethods.flatMap(m => PAY_BADGES[m]).map(t => `<span>${t}</span>`).join('');
      const t = payList(payMethods).join('; ');
      $('#faqPay').textContent = t.charAt(0).toUpperCase() + t.slice(1) + '.';
    }
  }).catch(() => {});

  // ───────── Cookie ─────────
  const consent = store.get('vaigame-cookies', null);
  if (!consent) $('#cookie').hidden = false;
  function setConsent(level) {
    store.set('vaigame-cookies', { level, at: new Date().toISOString() });
    $('#cookie').hidden = true;
    // Яндекс Метрика (metrika.js) работает, пока посетитель не выбрал «Только обязательные»: выключаем или включаем её сразу.
    window.VGTrack?.consent(level);
    // Сервер тоже перестаёт: ещё не отправленные оплаты этого покупателя в Метрику не уйдут.
    if (level === 'necessary' && user) API.analyticsOff?.().catch(() => {});
  }
  // Метрика: цели и «электронная коммерция». Оплату как цель шлёт сервер; здесь — покупка для отчётов о товарах,
  // один раз на заказ (вернулся с оплаты, увидел оплату в «Моих покупках» или оплатил с баланса).
  // Админы проверяют магазин своими заказами — в Метрику их действия не идут (как и оплаты с сервера).
  const ymGoal = (name, params) => { if (!user?.isAdmin) window.VGTrack?.goal(name, params); };
  const ymEcom = data => { if (!user?.isAdmin) window.VGTrack?.ecom(data); };
  const ymStep = name => { if (!user?.isAdmin) window.VGTrack?.step(name); };
  // Один id товара на всех шагах: у пополнения на свою сумму (Steam) — «topup».
  const ymProduct = o => ({ id: `${o.gameId}/${o.packageId || 'topup'}`, name: o.title, brand: byId[o.gameId]?.name || o.gameId, price: o.amount - (o.fee || 0), quantity: 1 });
  function ymPurchase(o,orders) {
    if (!o || !o.amount || !['paid', 'processing', 'done'].includes(o.status) || user?.isAdmin || !window.VGTrack?.on()) return;
    const seen = store.get('vaigame-ym-paid', []);
    const id=o.cartId || o.id;
    if (!Array.isArray(seen) || seen.includes(id)) return;
    const items=o.cartId ? orders?.filter(l=>l.cartId===id && l.amount>0) : [o];
    if (!items?.length) return;
    store.set('vaigame-ym-paid', [...seen, id].slice(-50));
    ymEcom({ purchase: { actionField: { id }, products: items.map(ymProduct) } });
  }
  window.addEventListener('storage', e => { if (e.key === 'vaigame-cookies' && e.newValue) $('#cookie').hidden = true; });
  // Высота баннера — в --cookie-h: нижняя панель «Оформить» на телефоне поднимается над ним, а не прячется под него.
  if (window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty('--cookie-h', $('#cookie').hidden ? '0px' : $('#cookie').offsetHeight + 12 + 'px')).observe($('#cookie'));
  $('#cookieAll').onclick = () => setConsent('all');
  $('#cookieMin').onclick = () => setConsent('necessary');
  $('#cookieSettings').onclick = () => ($('#cookie').hidden = false);

  // ───────── Каталог на главной ─────────
  // Нейросети продаёт партнёр GPTSubs: такие позиции ведут в его Telegram-бот.
  const priceOf = g => g.partner ? 'в GPTSubs ↗' : minPrice(g);
  // Витрина в стиле Playerok (po.js): иконки игр, быстрый виджет пополнения и «Популярное».
  if (!LAND) PO.home($('#games')); // на странице игры главной нет: туда ведёт отдельный адрес

  // ───────── Поиск ─────────
  // Порядок «Популярные игры и сервисы» — тот же рейтинг, что у каталога (po.js, GAME_ORDER); остальные — после, в порядке каталога.
  const TOP_ORDER = PO.GAME_ORDER;
  const rankOf = g => { const i = TOP_ORDER.indexOf(g.id); return i < 0 ? TOP_ORDER.length + games.indexOf(g) : i; };
  const ranked = [...games].sort((a, b) => rankOf(a) - rankOf(b));
  // Подпись в подсказках: кошельки и подписки — отдельно от игровой валюты.
  const WALLETS = ['steam', 'playstation', 'app-store', 'google-play', 'xbox', 'battle-net', 'nintendo'];
  const SUBS = ['telegram-premium', 'xbox-game-pass', 'discord-nitro', 'exitlag'];
  const groupOf = g => WALLETS.includes(g.id) ? 'Кошельки и карты' : SUBS.includes(g.id) ? 'Подписки'
    : catalog.categories.find(c => c.id === g.cat)?.name || g.cur;
  const SEARCH_ALIASES = {
    steam: 'стим стиме баланс кошелек',
    playstation: 'пс псн psn ps плейстейшен сони ps plus',
    'app-store': 'эпл апл айтюнс itunes apple айфон',
    roblox: 'роблокс робуксы робукс rbx robux код',
    pubg: 'пабг пубг мобайл юс юси uc прайм',
    'xbox-game-pass': 'иксбокс хбокс гейм пасс',
    genshin: 'геншин гиншин импакт примогемы кристаллы',
    'free-fire': 'фри фаер фрифаер фф ff алмазы',
    mlbb: 'мобайл леджендс легендс мобла млбб алмазы',
    xbox: 'иксбокс хбокс майкрософт microsoft',
    'battle-net': 'батлнет баттлнет близзард blizzard варкрафт вов wow',
    'delta-force': 'дельта форс',
    'telegram-premium': 'телеграм телеграмм тг премиум прем tg',
    'telegram-stars': 'телеграм телеграмм тг звезды старс tg',
    nintendo: 'нинтендо свитч switch ешоп',
    hsr: 'хонкай стар рейл хср осколки',
    zzz: 'зенлесс зенлес зензлесс ззз',
    'arena-breakout': 'арена брейкаут',
    fortnite: 'фортнайт вбаксы в баксы vbucks',
    'blood-strike': 'блад блуд страйк бладстрайк',
    valorant: 'валорант валик вп vp код riot',
    minecraft: 'майнкрафт майн майнкоины минекоины ключ java bedrock',
    'wuthering-waves': 'вува вузеринг вутеринг вейвс wuwa',
    'arena-breakout-infinite': 'арена брейкаут инфинит',
    'apex-legends': 'апекс',
    'discord-nitro': 'дискорд нитро',
    'arknights-endfield': 'аркнайтс арнайтс эндфилд',
    'league-of-legends': 'лол лига легенд рп lol',
    'marvel-rivals': 'марвел ривалс',
    'ea-fc': 'фифа fifa фс fc поинтс',
    'super-sus': 'супер сас',
    'where-winds-meet': 'ветер вэа виндс мит',
    'pubg-new-state': 'пубг нью стейт',
    'state-of-survival': 'стейт оф сурвайвал',
    'honor-of-kings': 'хонор оф кингс',
    'google-play': 'гугл плей андроид',
    'whiteout-survival': 'вайтаут',
    'stumble-guys': 'стамбл гайс',
    'pubg-battlegrounds': 'пубг пабг пк батлграунд джи коин',
    'wild-rift': 'вайлд рифт лол',
    exitlag: 'экзитлаг пинг',
    'modern-warships': 'модерн варшипс',
    'bullet-echo': 'буллет эхо',
    'pixel-gun-3d': 'пиксель ган',
    'lords-mobile': 'лордс мобайл',
    'identity-v': 'айдентити',
    '8-ball-pool': 'бильярд 8 бол пул',
    'farlight-84': 'фарлайт',
    'love-and-deepspace': 'лав энд дипспейс',
    nikke: 'никке',
    'afk-journey': 'афк джорни',
    'eggy-party': 'эгги пати',
    'crossout-mobile': 'кроссаут',
    'modern-strike': 'модерн страйк',
    'magic-chess-go-go': 'мэджик чесс шахматы',
    'r6-mobile': 'радуга р6 rainbow six',
    kingshot: 'кингшот',
  };
  const AI_QUERY_RE = /(gpt|гпт|чатгпт|chatgpt|openai|опенэй|claude|клод|клауд|anthropic|gemini|гемини|джемини|нейросет|нейронк|\bии\b|\bai\b|midjourney|миджорни|sora|perplexity|cursor|курсор|elevenlabs|gptsubs)/i;
  const AI_SUGGEST_HTML = `<a class="sug-promo" href="https://gptsubs.com/?utm_source=vaigame&amp;utm_medium=referral&amp;utm_campaign=ai_subscriptions&amp;utm_content=search_suggestion" target="_blank" rel="noopener">
    <span class="sug-icons" aria-hidden="true">
      <img src="assets/games/chatgpt.webp" alt="" width="26" height="26">
      <img src="assets/games/claude.webp" alt="" width="26" height="26">
      <img src="assets/games/gemini.svg" alt="" width="26" height="26">
    </span>
    <span><b>Подписки в GPT Subs ↗</b><small>ChatGPT, Claude, Gemini</small></span>
  </a>`;
  // «1 000» и «1000», «ё» и «е» ищутся одинаково, знаки препинания не мешают.
  const norm = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/(\d)[\s  ]+(?=\d{3}(?!\d))/g, '$1')
    .replace(/[^a-zа-я0-9$+ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const toks = s => s.split(' ').map(x => x.replace(/^\$/, ''));
  const isNum = t => /^\d+$/.test(t);
  // Слово без окончания: «1000 робуксов» найдёт «робуксы», «алмазов» — «алмазы».
  const stem = t => /[а-я]/.test(t) ? t.replace(/(ами|ями|ов|ев|ей|ам|ям|ах|ях|ом|ем|ой|ый|ий|ая|ое|ые|ых|их|а|я|ы|и|у|ю|е|о)$/, '') : t;
  // Слова ищутся как подстрока, числа — с начала числа: «500» найдёт «500» и «5 000», но не «2 500».
  const hasTerm = (s, tk, t) => isNum(t) ? tk.some(x => x.startsWith(t)) : s.includes(t) || (stem(t).length >= 3 && s.includes(stem(t)));
  const hay = new Map(ranked.map(g => [g.id, norm([g.name, g.cur, groupOf(g), SEARCH_ALIASES[g.id] || ''].join(' '))]));
  const lots = ranked.filter(g => !g.partner).flatMap(g => g.packages.map(p => ({ g, p, s: norm(p.title) + ' ' + hay.get(g.id) })));
  function find(query) {
    const terms = toks(norm(query)).filter(Boolean);
    if (!terms.length) return { gs: [], ps: [] };
    const hit = s => { const tk = toks(s); return terms.every(t => hasTerm(s, tk, t)); };
    // Товары с точным числом («1 000», а не «10 000») — выше остальных.
    const nums = terms.filter(isNum);
    const exact = s => nums.every(t => toks(s).includes(t)) ? 1 : 0;
    const ps = lots.filter(x => hit(x.s));
    if (nums.length) ps.sort((a, b) => exact(b.s) - exact(a.s));
    return { gs: ranked.filter(g => hit(hay.get(g.id))).slice(0, 6), ps: ps.slice(0, 6) };
  }
  const gameRow = g => `<a ${PO.gameLink(g)}><img src="${icon(g)}" alt="" width="36" height="36"><span class="sug-t"><b>${esc(g.name)}</b><small>${esc(groupOf(g))} · ${priceOf(g)}</small></span><em><svg class="i"><use href="#i-arrow"/></svg></em></a>`;
  // Товар открывает страницу игры, где он уже выбран.
  const lotRow = ({ g, p }) => `<a href="${esc(PO.gameUrl(g, p.id))}"><img src="${icon(g)}" alt="" width="36" height="36"><span class="sug-t"><b>${esc(p.title)}</b><small>${esc(g.name)}</small></span><em>${rub(p.price)}</em></a>`;
  function recentIds() {
    const list = store.get('vaigame-recent', []);
    if (!Array.isArray(list)) return [];
    return [...new Set(list)].filter(id => typeof id === 'string' && Object.hasOwn(byId, id)).slice(0, 8);
  }
  const q = $('#q'), sug = $('#suggest');
  // Доступная ширина зависит ещё и от суммы на балансе и счётчика баллов.
  const fitSearch = () => { q.placeholder = q.clientWidth < 184 ? 'Поиск' : 'Найти игру или товар'; };
  fitSearch();
  if (window.ResizeObserver) new ResizeObserver(fitSearch).observe(q);
  let hl = -1;
  function search() {
    const v = q.value.trim();
    hl = -1;
    if (!v) {
      const recent = recentIds().map(id => byId[id]);
      const popular = ranked.filter(g => !recent.includes(g)).slice(0, 6);
      sug.innerHTML = `${recent.length ? '<div class="sug-h">Недавние</div>' + recent.map(gameRow).join('') : ''}
        ${popular.length ? '<div class="sug-h">Популярные игры и сервисы</div>' + popular.map(gameRow).join('') : ''}
        <div class="sug-foot">Всего ${ranked.length} ${plural(ranked.length, 'игра', 'игры', 'игр')} и сервисов, ${lots.length} ${plural(lots.length, 'товар', 'товара', 'товаров')} — начните вводить название</div>`;
    } else {
      const { gs, ps } = find(v);
      sug.innerHTML = (AI_QUERY_RE.test(v) ? AI_SUGGEST_HTML : '')
        + (gs.length ? `<div class="sug-h">Игры и сервисы</div>${gs.map(gameRow).join('')}` : '')
        + (ps.length ? `<div class="sug-h">Товары</div>${ps.map(lotRow).join('')}` : '')
        || `<p>По запросу «${esc(v)}» ничего не найдено. Попробуйте «Roblox», «Steam» или «1000 робуксов».</p>`;
    }
    sug.scrollTop = 0;
    sug.hidden = false;
  }
  q.addEventListener('input', search);
  q.addEventListener('focus', search);
  document.addEventListener('focusin', e => {
    if (!e.target.closest('.search')) sug.hidden = true;
  });
  const closeSearch = () => {
    sug.hidden = true;
    if (document.activeElement?.closest('.search')) document.activeElement.blur();
  };
  $('#qBack').onclick = closeSearch;
  q.closest('.search').addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
  });
  q.addEventListener('keydown', e => {
    const items = sug.hidden ? [] : [...sug.querySelectorAll('a')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (sug.hidden) { search(); return; }
      if (!items.length) return;
      hl = e.key === 'ArrowDown' ? (hl + 1) % items.length : (hl <= 0 ? items.length : hl) - 1;
      items.forEach((a, i) => a.classList.toggle('hl', i === hl));
      items[hl].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      // В пустом поиске Enter без выбора стрелками ничего не открывает.
      const a = items[hl] || (q.value.trim() ? items[0] : null);
      if (a) { e.preventDefault(); a.click(); }
    }
  });
  // Выбор в списке закрывает его, даже если это открытая сейчас страница.
  sug.addEventListener('click', e => { if (e.target.closest('a')) { q.value = ''; closeSearch(); } });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) sug.hidden = true; });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); q.focus(); }
  });

  // ───────── Карусель ─────────
  const slides = $$('.slide');
  const dots = $('#dots');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let cur = 0, timer;
  slides.forEach((_, i) => { const d = document.createElement('button'); d.setAttribute('aria-label', 'Слайд ' + (i + 1)); d.onclick = () => go(i, true); dots.appendChild(d); });
  function go(i, byUser) {
    cur = i;
    slides.forEach((s, j) => {
      s.classList.toggle('on', j === i);
      s.inert = j !== i;
    });
    [...dots.children].forEach((d, j) => d.classList.toggle('on', j === i));
    if (byUser) restart();
  }
  function restart() {
    clearInterval(timer);
    if (hero.hidden || reducedMotion.matches || hero.matches(':focus-within')) return;
    timer = setInterval(() => go((cur + 1) % slides.length), 6000);
  }
  const step = d => go((cur + d + slides.length) % slides.length, true);
  $('#heroPrev').onclick = e => { e.stopPropagation(); step(-1); };
  $('#heroNext').onclick = e => { e.stopPropagation(); step(1); };
  // Листание: тап/клик по баннеру — следующий слайд, свайп или перетаскивание — в сторону жеста, стрелки клавиатуры.
  const hero = $('#hero');
  let sx = null, sy = 0, swiped = false;
  hero.addEventListener('pointerdown', e => { sx = e.clientX; sy = e.clientY; swiped = false; });
  hero.addEventListener('pointerup', e => {
    if (sx === null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { swiped = true; step(dx < 0 ? 1 : -1); }
  });
  hero.addEventListener('click', e => {
    if (swiped) { swiped = false; e.preventDefault(); return; }
    if (e.target.closest('a, button')) return;
    step(1);
  });
  hero.addEventListener('keydown', e => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); });
  reducedMotion.addEventListener('change', restart);
  hero.addEventListener('focusin', () => clearInterval(timer));
  hero.addEventListener('focusout', () => requestAnimationFrame(restart));
  hero.addEventListener('mouseenter', () => clearInterval(timer));
  hero.addEventListener('mouseleave', restart);
  hero.addEventListener('dragstart', e => e.preventDefault());
  go(0); restart();
  hero.addEventListener('vaigame:slider',restart);

  // ───────── Запрос новой игры в каталог ─────────
  const PENDING_REQ_KEY = 'pending_game_request';
  const grInput = $('#gameReqInput'), grBtn = $('#gameReqBtn'), grMsg = $('#gameReqMsg'), grHint = $('#gameReqHint');
  const setGrMsg = (text, kind) => {
    if (!grMsg) return;
    if (!text) { grMsg.hidden = true; grMsg.textContent = ''; grMsg.className = 'gr-msg'; return; }
    grMsg.textContent = text;
    grMsg.className = 'gr-msg ' + (kind || 'ok');
    grMsg.hidden = false;
  };
  const syncGrHint = () => {
    if (!grHint) return;
    grHint.textContent = user
      ? 'Можно отправить до 3 запросов в сутки.'
      : 'Войдите, чтобы отправить запрос.';
  };
  async function sendGameRequest(rawQuery, { fromPending = false } = {}) {
    const clean = String(rawQuery || '').replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim();
    setGrMsg('');
    if (clean.length < 2) {
      setGrMsg('Введите название игры или сервиса (минимум 2 символа).', 'err');
      grInput?.focus();
      return;
    }
    if (!user) {
      try { sessionStorage.setItem(PENDING_REQ_KEY, clean); } catch (e) {}
      openAuth('Войдите, чтобы отправить запрос на добавление игры.', () => flushPendingGameRequest());
      return;
    }
    if (grBtn) grBtn.disabled = true;
    try {
      await API.requestGame(clean);
      if (grInput) grInput.value = '';
      setGrMsg('Запрос принят! Учтём при следующем обновлении каталога', 'ok');
      if (fromPending) $('#game-request')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (ex) {
      setGrMsg(ex.message || 'Не удалось отправить запрос. Попробуйте ещё раз.', 'err');
      if (fromPending) $('#game-request')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } finally {
      if (grBtn) grBtn.disabled = false;
    }
  }
  async function flushPendingGameRequest() {
    if (!user) return;
    let pending = null;
    try { pending = sessionStorage.getItem(PENDING_REQ_KEY); } catch (e) {}
    if (!pending) return;
    try { sessionStorage.removeItem(PENDING_REQ_KEY); } catch (e) {}
    if (grInput) grInput.value = pending;
    await sendGameRequest(pending, { fromPending: true });
  }
  $('#gameReqForm')?.addEventListener('submit', e => {
    e.preventDefault();
    sendGameRequest(grInput.value);
  });
  grInput?.addEventListener('input', () => { if (grMsg && !grMsg.hidden) setGrMsg(''); });

  // Ссылки «к разделу на главной»; «Каталог» раскрывает все игры, возврат на главную — сворачивает.
  document.addEventListener('click', e => {
    if (e.target.closest('[data-nav="home"]')) {
      PO.showAll(false);
      if (curHash() === '#/' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        window.scrollTo(0, 0);
      }
    }
    const a = e.target.closest('[data-scroll]'); if (!a) return;
    if ((NY || LAND) && a.pathname === '/') return;
    e.preventDefault();
    const id = a.dataset.scroll;
    if (NY || LAND) { location.assign('/#' + id); return; } // динамические ссылки из корзины
    if (id === 'games') PO.showAll(true);
    if (curHash() !== '#/') { location.hash = '#/'; setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }), 60); }
    else document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  });

  // ───────── Аккаунт ─────────
  // Аватарка: фото, если загружено, иначе первая буква имени.
  const avaHtml = u => u?.avatar ? `<img src="${esc(u.avatar)}" alt="">` : esc((u?.name || '?').trim()[0]?.toUpperCase() || '?');
  function renderUser() {
    customerChat.user(user?.id||null);
    winterUI?.user(user?.id || null);
    cart?.syncUser();
    const profile = $('#userBtn');
    $('#meAva').hidden = !user;
    $('#meAva').innerHTML = user ? avaHtml(user) : '';
    $('#accountLabel').textContent = user ? 'Профиль' : 'Войти';
    profile.title = user ? 'Профиль и мои покупки' : 'Войти в профиль';
    profile.setAttribute('aria-label', profile.title);
    $('#balBtn').hidden = !user;
    $('#adminLink').hidden = !(user && user.isAdmin);
    $('#balAmt').textContent = user ? rub(user.balance || 0) : 'Баланс';
    $('#balBtn').setAttribute('aria-label', user ? `Баланс: ${rub(user.balance || 0)}. Пополнить` : 'Баланс');
    document.body.classList.toggle('authed', !!user);
    syncGrHint();
    onBalance?.();
    // Вошли, вышли или сменили аккаунт: привязка к пригласившему и скидка могли измениться.
    const key = user ? user.id : 0;
    if (key !== refUserKey) { refUserKey = key; refReady = loadRefOffer(); }
  }
  $('#userBtn').onclick = e => {
    if (!user) { e.preventDefault(); openAuth(); }
  };
  $('#balBtn').onclick = () => showBalance();

  // ───────── Вход и регистрация одним окном ─────────
  // По знакомой почте входим, по новой создаём аккаунт: раньше новички придумывали пароль на вкладке «Вход»
  // и получали «Неверный пароль». Проверяет сервер, поэтому каждая попытка видна в его логах.
  const authForm = $('#authForm'), authEmail = $('#authEmail'), authPass = $('#authPass'), authErr = $('#authErr'), authBtn = $('#authSubmit');
  let afterAuth = null;
  let authWhy = '';       // зачем открыли окно: строка под заголовком
  let authPay = false;    // окно открыто из заказа или корзины: новый аккаунт создаём сразу, без вопроса
  let authNew = false;    // почта новая, об этом уже сказали: кнопка создаёт аккаунт
  let authFilled = '';    // почта, которую подставили из заказа
  // viaBot — сразу показать вход через Telegram.
  function openAuth(reason, then, pay = false, viaBot = false) {
    afterAuth = then || null;
    authPay = pay;
    if (pay) ymStep('login');
    authWhy = reason || 'Здесь хранятся ваши заказы и коды.';
    // Почту из заказа или корзины второй раз не спрашиваем.
    const mail = $$('#gAccount[type="email"], #view-cart [data-field="account"][type="email"]')
      .filter(el => el.offsetParent).map(el => el.value.trim()).find(v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
    if (mail && (!authEmail.value.trim() || authEmail.value === authFilled)) authEmail.value = authFilled = mail;
    const sent = codeSent();
    authMode(sent?.email, sent && 60 - (Date.now() - sent.at) / 1000);
    showPass(false);
    $('#authModal').hidden = false;
    tgLogin?.prepare(pay);
    if (viaBot && tgLogin) return tgLogin.open(false);
    setTimeout(() => (codeTo ? authCode : authEmail.value ? authPass : authEmail).focus(), 30);
  }
  // Текст под паролем вместо подсказки. code — какое поле исправить; NO_ACCOUNT и INFO — не ошибка, а вопрос или сообщение.
  // offer — под текстом кнопка «Получить код на почту».
  function authSay(text = '', code = null, offer = false) {
    authErr.textContent = text;
    authErr.hidden = !text;
    $('#authHint').hidden = !!text;
    $('#authGetCode').hidden = !(offer && mailOn);
    authErr.classList.toggle('ask', code === 'NO_ACCOUNT' || code === 'INFO');
    authEmail.classList.toggle('invalid', code === 'EMAIL');
    authCode.classList.toggle('invalid', code === 'CODE');
    authPass.classList.toggle('invalid', code === 'PASSWORD');
  }
  function authAsk(isNew) {
    authNew = isNew;
    authBtn.textContent = codeTo ? authPay ? 'Сохранить и перейти к оплате' : 'Сохранить и войти'
      : isNew ? 'Создать аккаунт' : authPay ? 'Продолжить к оплате' : 'Продолжить';
  }
  function showPass(on) {
    authPass.type = on ? 'text' : 'password';
    $('#authShow').textContent = on ? 'Скрыть' : 'Показать';
    $('#authShow').setAttribute('aria-label', on ? 'Скрыть пароль' : 'Показать пароль');
  }
  $('#authShow').onmousedown = e => e.preventDefault(); // курсор остаётся в поле, клавиатура телефона не прячется
  $('#authShow').onclick = () => showPass(authPass.type === 'password');
  authEmail.oninput = () => { authSay(); authAsk(false); };
  authPass.oninput = () => { if (!authErr.classList.contains('ask')) authSay(); };
  authEmail.onkeydown = e => { if (e.key === 'Enter' && !authPass.value) { e.preventDefault(); authPass.focus(); } };

  // ───────── «Забыли пароль?» ─────────
  // Код приходит на почту, его вводят в этом же окне вместе с новым паролем: заказ не теряется.
  // Помним во вкладке, куда ушёл код: телефон может перезагрузить страницу, пока покупатель смотрит письмо.
  const authCode = $('#authCode'), authAgain = $('#authAgain'), CODE_KEY = 'vaigame-auth-code';
  let mailOn = false;     // сервер умеет отправлять письма
  let codeTo = '';        // почта, на которую ушёл код; пусто — обычный вход
  let againAt = 0, againTimer = null;
  function codeSent() {
    try { const s = JSON.parse(sessionStorage.getItem(CODE_KEY)); return s && Date.now() - s.at < 15 * 60e3 ? s : null; } catch (e) { return null; }
  }
  // email — показать ввод кода, без него — обычный вход. wait — через сколько секунд можно попросить ещё одно письмо.
  function authMode(email = '', wait = 0) {
    if (email !== codeTo) authPass.value = '';
    codeTo = email;
    authCode.value = '';
    authForm.classList.toggle('by-code', !!email);
    $('#authTitle').textContent = email ? 'Новый пароль' : 'Вход или регистрация';
    $('#authSub').textContent = email ? `Отправили код на ${email}. Если письма нет, проверьте «Спам».` : authWhy;
    $('#authPassName').textContent = email ? 'Новый пароль' : 'Пароль';
    authPass.autocomplete = email ? 'new-password' : 'current-password';
    authSay(); authAsk(false);
    againAt = Date.now() + wait * 1000;
    clearInterval(againTimer);
    if (email) { againTimer = setInterval(againTick, 500); againTick(); }
  }
  function againTick() {
    const s = Math.ceil((againAt - Date.now()) / 1000);
    authAgain.disabled = s > 0;
    authAgain.textContent = s > 0 ? `Новый код через ${s} с` : 'Отправить новый код';
    if (s <= 0) clearInterval(againTimer);
  }
  function authBusy(on) {
    for (const b of [authBtn, $('#authForgot'), $('#authGetCode'), $('#authBack')]) b.disabled = on;
    if (on) authAgain.disabled = true; else againTick();
  }
  async function sendCode(email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { authSay('Введите почту от аккаунта. На неё придёт код.', 'EMAIL'); return authEmail.focus(); }
    const again = !!codeTo;
    authBusy(true);
    try {
      const r = await API.forgot(email, authPay);
      try { sessionStorage.setItem(CODE_KEY, JSON.stringify({ email, at: Date.now() - (60 - r.wait) * 1000 })); } catch (e) {}
      authMode(email, r.wait);
      if (!r.sent) authSay(r.note || 'Код уже отправлен. Письмо может идти пару минут.', 'INFO');
      else if (again) authSay('Отправили новый код.', 'INFO');
      authCode.focus();
    } catch (ex) {
      if (again && ex.code === 'EMAIL') authMode();
      authSay(ex.message, ex.code);
      if (ex.code === 'EMAIL') authEmail.focus();
    }
    authBusy(false);
  }
  const forgetCode = () => { try { sessionStorage.removeItem(CODE_KEY); } catch (e) {} };
  for (const b of [$('#authForgot'), $('#authGetCode')]) b.onclick = async () => {
    const label = b.textContent;
    b.textContent = 'Отправляем код…';
    await sendCode(authEmail.value.trim());
    b.textContent = label;
  };
  authAgain.onclick = () => sendCode(codeTo);
  $('#authBack').onclick = () => { forgetCode(); authMode(); (authEmail.value ? authPass : authEmail).focus(); };
  // Код можно вставить вместе с пробелами или текстом вокруг: оставляем шесть цифр.
  authCode.oninput = () => {
    const v = authCode.value.replace(/\D/g, '').slice(0, 6);
    if (v !== authCode.value) authCode.value = v;
    if (!authErr.classList.contains('ask')) authSay();
  };
  authCode.onkeydown = e => { if (e.key === 'Enter' && !authPass.value) { e.preventDefault(); authPass.focus(); } };

  // ───────── Быстрый вход: Telegram, Google, Steam, Discord ─────────
  const PROVIDER_NAMES = { google: 'Google', discord: 'Discord', steam: 'Steam', telegram: 'Telegram' };
  API.providers().then(p => {
    let any = false;
    $$('.soc').forEach(b => { b.hidden = !p[b.dataset.provider]; any = any || !b.hidden; });
    $('#socNote').hidden = $('#socOr').hidden = !any;
    mailOn = !!p.mail;
    $('#authForgot').hidden = !mailOn;
  }).catch(() => {});
  // logins — после смены пароля: чем ещё можно войти в аккаунт, почту которого раньше не подтверждали.
  function signedIn(u, how, logins = []) {
    const reset = !!codeTo;
    user = u;
    if (u.isNew) ymGoal('signup');
    $('#authModal').hidden = true;
    tgLogin?.close();
    authPass.value = '';
    forgetCode(); authMode();
    showPass(false);
    renderUser();
    refreshOrdersDot();
    if (logins.length) toast(`Новый пароль сохранён. Войти сюда можно и через ${logins.join(' и ')}. Если это не вы, отвяжите этот вход в профиле.`, 10000);
    else toast(how ? `Вы вошли через ${how}. Привет, ${user.name}!` : reset ? 'Новый пароль сохранён. Вы вошли.' : u.isNew ? 'Аккаунт создан. Запомните почту и пароль.' : `С возвращением, ${user.name}!`);
    loadHomeReviews();
    // Введённое осталось на странице. Старый черновик создал бы второй такой же заказ или заказ с прежним ID игрока.
    // Если игру ещё не рисовали, страница загрузилась заново и введённое есть только в черновике.
    if (gameCtx) dropDraft();
    if (afterAuth) { const f = afterAuth; afterAuth = null; f(); }
    else {
      if (gameCtx && !$('#view-game').hidden) gameCtx.save();
      route(); flushPendingGameRequest();
    }
  }
  // Кнопкой «Telegram» управляет окно входа через бота (telegram-login.js).
  $$(tgLogin ? 'button.soc' : '.soc').forEach(b => (b.onclick = async () => {
    authSay(); authAsk(false);
    $$('.soc').forEach(x => (x.disabled = true));
    // Уходим на сайт провайдера: вернёмся на эту же страницу, введённое восстановится, а начатый заказ продолжится сам.
    const onGame = gameCtx && !$('#view-game').hidden;
    if (onGame) gameCtx.save(authPay);
    store.set('vaigame-after-auth', onGame ? gameCtx.back() : NY && !NY.hidden ? '#/winter' : location.hash);
    try { const r = await API.oauth(b.dataset.provider); if (r && r.user) signedIn(r.user, PROVIDER_NAMES[b.dataset.provider]); }
    catch (ex) { authSay(ex.message); }
    $$('.soc').forEach(x => (x.disabled = false));
  }));
  // Ушли в банк или соцсеть и вернулись кнопкой «Назад»: браузер показывает страницу из памяти — со старым входом
  // и выключенными кнопками. Без этого оплатить или войти было нельзя, пока не обновишь страницу.
  addEventListener('pageshow', async e => {
    if (!e.persisted) return;
    $$('.soc,#payBtn,#tuGo').forEach(b => (b.disabled = false));
    const now = await API.me().catch(() => null);
    if (now && now.user?.id !== user?.id) return location.reload();
    refreshOrdersDot();
    if (!$('#view-account').hidden) renderAccount();
    backFromBank(true);
  });
  // Возврат с сайта провайдера: #/auth-ok, #/auth-error?причина или #tgAuthResult=… от Telegram.
  async function handleAuthReturn() {
    // #tgAuthResult=… metrika.js уже убрал из адреса (до Метрики) и оставил в window.__vgTgAuth.
    const h = window.__vgTgAuth || location.hash;
    window.__vgTgAuth = null;
    if (h.startsWith('#tgAuthResult=')) {
      const back = store.get('vaigame-after-auth', null); store.set('vaigame-after-auth', null);
      history.replaceState(null, '', location.pathname + location.search + (/^#\/[\w/?=&%.-]*$/.test(back || '') ? back : '#/'));
      let linking = false;
      try { linking = localStorage.getItem('vaigame-tg-link') === '1'; localStorage.removeItem('vaigame-tg-link'); } catch (e) {}
      try {
        const b64 = h.slice('#tgAuthResult='.length).replace(/-/g, '+').replace(/_/g, '/');
        const data = JSON.parse(decodeURIComponent(escape(atob(b64))));
        if (linking) {
          try { await API.linkTelegram(data); location.hash = back === '#/winter' ? back : '#/account?linked=telegram'; }
          catch (ex) { location.hash = '#/account?link_error=' + encodeURIComponent(ex.message); }
          try { user = (await API.me()).user; } catch (e) {}
          renderUser(); route();
          return true;
        }
        signedIn((await API.telegram(data)).user, 'Telegram');
      } catch (ex) { toast(ex.message || 'Не удалось войти через Telegram'); }
      return true;
    }
    if (h.startsWith('#/auth-ok')) {
      const back = store.get('vaigame-after-auth', null); store.set('vaigame-after-auth', null);
      history.replaceState(null, '', location.pathname + location.search + (/^#\/[\w/?=&%.-]*$/.test(back || '') ? back : '#/'));
      try { user = (await API.me()).user; } catch (e) {}
      if (user) {
        if (/[?&]new=1/.test(h)) ymGoal('signup'); // аккаунт создан этим входом через соцсеть
        renderUser(); refreshOrdersDot(); toast(`Вы вошли. Привет, ${user.name}!`);
      }
      route();
      flushPendingGameRequest();
      return true;
    }
    if (h.startsWith('#/auth-error')) {
      const why = decodeURIComponent(h.split('?')[1] || '') || 'Не удалось войти';
      history.replaceState(null, '', location.pathname + location.search + '#/');
      route(); toast(why); openAuth(why);
      return true;
    }
    return false;
  }
  // Телефон выгрузил страницу, пока человек был в Telegram: ждём ответ бота дальше.
  // form — черновик, который страница игры уже забрала. Покупку продолжаем, только если открыта та же игра с теми же данными.
  function telegramReturn(form) {
    if (!tgLogin?.resume(!!user)) return;
    if (!form || $('#view-game').hidden || !gameCtx?.holds(form)) return dropDraft();
    const keep = () => setDraft({ ...form, buyAt: form.buyAt && Date.now() });
    keep(); // страницу могут выгрузить ещё раз
    authPay = !!form.buyAt;
    afterAuth = () => { gameCtx.holds(form) ? keep() : gameCtx.save(); route(); };
  }
  // Закрыли окно входа — начатую покупку сами не продолжаем, даже если вход потом подтвердят в боте.
  function closeModal(m) {
    if (m.hidden) return;
    m.hidden = true;
    if (m.id === 'authModal' || m.id === 'tgModal') { afterAuth = null; dropDraft(); tgLogin?.dismissed(); }
  }
  $$('.modal').forEach(m => m.addEventListener('click', e => {
    if (e.target === m || e.target.closest('[data-close]')) closeModal(m);
  }));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.modal').forEach(closeModal); });

  authForm.addEventListener('submit', async e => {
    e.preventDefault();
    const email = codeTo || authEmail.value.trim(), password = authPass.value;
    authBusy(true);
    try {
      const r = await (codeTo ? API.newPassword({ email, code: authCode.value, password }, authPay)
        : API.enter({ email, password, create: authPay || authNew, consent: true }, authPay));
      signedIn(r.user, null, r.logins);
    } catch (ex) {
      if (ex.code === 'NO_ACCOUNT') {
        authAsk(true);
        authSay(`Аккаунта с почтой ${email} ещё нет. Проверьте адрес и нажмите «Создать аккаунт».`, ex.code);
      } else {
        // Пароль не подошёл, вход закрыт из-за ошибок или пароля ещё нет: код из письма решает всё это.
        authSay(ex.message, ex.code, !codeTo && (ex.status === 401 || ex.status === 429 || ex.code === 'NO_PASSWORD'));
        if (ex.code === 'EMAIL') authEmail.focus();
        const el = ex.code === 'PASSWORD' ? authPass : ex.code === 'CODE' ? authCode : null;
        if (el) { el.focus(); el.select(); }
      }
    }
    authBusy(false);
  });

  // ───────── Баланс ─────────
  // Пополняется через платёжку (комиссия способа оплаты — только при пополнении), тратится на заказы без комиссии.
  function setBalance(n) {
    if (!user || typeof n !== 'number') return;
    user.balance = n;
    renderUser();
  }
  const TX_NAME = { topup: 'Пополнение', order: 'Оплата заказа', refund: 'Возврат за заказ', referral: 'С реферального баланса',
    supplement: 'Доплата за заказ', supplement_return: 'Возврат доплаты' };
  const txHtml = t => {
    const name = t.kind === 'admin' ? (t.amount > 0 ? 'Начисление' : 'Списание') : TX_NAME[t.kind] || 'Операция';
    const sub = [t.kind === 'admin' ? t.note : t.title, fmtDate(t.at)].filter(Boolean).join(' · ');
    return `<li><div><b>${esc(name)}${t.ref && ['order','refund','supplement','supplement_return'].includes(t.kind) ? ` <span>${esc(t.ref)}</span>` : ''}</b><small>${esc(sub)}</small></div>
      <em class="${t.amount > 0 ? 'in' : 'out'}">${t.amount > 0 ? '+' : '−'}${rub(Math.abs(t.amount))}</em></li>`;
  };
  const histHtml = list => list.length ? `<ul class="bal-hist">${list.map(txHtml).join('')}</ul>` : '<p class="note">Операций пока не было.</p>';

  // Окно баланса: остаток, пополнение, история. opts.amount — сразу подставить сумму (не хватает на заказ),
  // opts.returnTo — куда вернуться после оплаты (по умолчанию — на текущую страницу).
  const bonusHtml = () => winterWallet.amount ? `<p class="ny-wallet ym-hide-content"><a href="/new-year#nyHistory">Бонусы ${rub(winterWallet.amount)}</a> · используйте ${rub(winterWallet.expiring)} по ${new Date(winterWallet.expires-1).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p>` : '';
  async function showBalance(opts = {}) {
    if (!user) return openAuth('Войдите, чтобы открыть баланс.', () => showBalance(opts));
    const lim = topupLimits;
    let method = payFees[0]?.method || '';
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <h2>Баланс</h2>
      <div class="bal-now"><b id="tuNow">${rub(user.balance || 0)}</b></div>
      ${bonusHtml()}
      ${lim ? `<p class="sub-t">При оплате с баланса комиссии нет.</p>
      <div class="bal-quick" id="tuQuick">${[500, 1000, 2000, 5000].filter(v => v >= lim.min && v <= lim.max).map(v => `<button type="button" data-v="${v}">${rub(v)}</button>`).join('')}</div>
      <label class="field"><span>Сумма пополнения, от ${rub(lim.min)} до ${rub(lim.max)}</span><input id="tuAmount" inputmode="numeric" autocomplete="off" value="${Math.min(lim.max, Math.max(lim.min, Math.ceil(opts.amount || 1000)))}"></label>
      ${payFees.length > 1 ? `<div class="bal-pay" id="tuPay">${payFees.map(p => `<button type="button" data-pm="${esc(p.method)}"${p.method === method ? ' class="on"' : ''}>${esc(p.label)}${p.fee ? ` <small>+${p.fee}%</small>` : ''}</button>`).join('')}</div>` : ''}
      <div class="bal-sum" id="tuSum"></div>
      <p class="err" id="tuErr" hidden></p>
      <button class="cta" id="tuGo" type="button"></button>
      <p class="pay-via" id="tuVia"></p>` : '<p class="sub-t">Пополнение сейчас недоступно. Заказы можно оплатить с баланса.</p>'}
      <h3 class="bal-h">История</h3>
      <div id="tuHist"><p class="note">Загружаем…</p></div>
      <a class="btn-line bal-acc" href="#/account" data-close>Мои покупки</a>`;
    $('#payModal').hidden = false;
    API.balance().then(r => {
      setBalance(r.balance);
      if ($('#tuNow')) $('#tuNow').textContent = rub(r.balance);
      if ($('#tuHist')) $('#tuHist').innerHTML = histHtml(r.history);
    }).catch(e => { if ($('#tuHist')) $('#tuHist').innerHTML = `<p class="err">${esc(e.message)}</p>`; });
    if (!lim) return;
    const amountVal = () => parseInt($('#tuAmount').value.replace(/\D/g, ''), 10) || 0;
    const recalc = () => {
      const a = amountVal(), pm = payFees.find(p => p.method === method) || null;
      const fee = pm && pm.fee > 0 ? Math.ceil(a * pm.fee / 100) : 0;
      $('#tuSum').innerHTML = `<span>К оплате</span><b>${rub(a + fee)}</b>${fee ? `<small>${rub(a)} на баланс + комиссия ${esc(FEE_NAME[pm.method] || pm.label)} ${String(pm.fee).replace('.', ',')}% — ${rub(fee)}</small>` : ''}`;
      $('#tuGo').innerHTML = `Пополнить на ${rub(a)} <svg class="i"><use href="#i-bolt"/></svg>`;
      $('#tuGo').disabled = !(a >= lim.min && a <= lim.max);
      $('#tuVia').textContent = payMethods ? payViaText(method || (payMethods.length === 1 ? payMethods[0] : null)) : '';
      $$('#tuQuick button').forEach(b => b.classList.toggle('on', +b.dataset.v === a));
    };
    $('#tuAmount').addEventListener('input', recalc);
    $('#tuAmount').addEventListener('keydown', e => { if (e.key === 'Enter') $('#tuGo').click(); });
    $('#tuQuick').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { $('#tuAmount').value = b.dataset.v; recalc(); } };
    if ($('#tuPay')) $('#tuPay').onclick = e => {
      const b = e.target.closest('[data-pm]'); if (!b) return;
      method = b.dataset.pm;
      $$('#tuPay button').forEach(x => x.classList.toggle('on', x === b));
      recalc();
    };
    $('#tuGo').onclick = async () => {
      const a = amountVal(), btn = $('#tuGo');
      btn.disabled = true; $('#tuErr').hidden = true;
      try {
        // После оплаты вернёмся туда, откуда пополняли; со страницы игры — к тому же товару и с введёнными данными.
        const onGame = gameCtx && !$('#view-game').hidden;
        const back = opts.returnTo || (onGame ? gameCtx.back() : location.hash || '#/');
        const r = await API.topup({ amount: a, payMethod: method || undefined, returnTo: back });
        if (r.confirmationUrl) { if (onGame && back.startsWith('#/game/')) gameCtx.save(); location.href = r.confirmationUrl; return; }
        // Тестовый режим: деньги зачислены сразу.
        setBalance(r.balance);
        toast(`Баланс пополнен на ${rub(r.topup.amount)}`);
        if (!$('#view-account').hidden) renderAccount();
        if (opts.amount) $('#payModal').hidden = true; else showBalance(opts);
      } catch (ex) { $('#tuErr').textContent = ex.message; $('#tuErr').hidden = false; btn.disabled = false; }
    };
    recalc();
  }

  // Возврат со страницы оплаты пополнения: …?topup=TU-… (оплачено) или …?topup_failed=TU-…
  function takeTopupReturn() {
    const [path, query] = (location.hash || '#/').split('?');
    if (!query || !/(^|&)topup(_failed)?=/.test(query)) return;
    const qs = new URLSearchParams(query);
    const id = qs.get('topup'), failed = qs.get('topup_failed');
    qs.delete('topup'); qs.delete('topup_failed');
    const rest = qs.toString();
    history.replaceState(null, '', location.pathname + location.search + path + (rest ? '?' + rest : ''));
    if (failed) return toast('Пополнение не завершено. Если деньги списались, проверьте историю баланса.');
    if (!id || !user) return;
    // Банк может подтверждать платёж до пары минут — проверяем раз в 5 секунд.
    let tries = 0;
    const check = async () => {
      try {
        const r = await API.syncTopup(id);
        setBalance(r.balance);
        if (r.topup.status === 'paid') {
          if (!$('#view-account').hidden) renderAccount();
          return toast(`Баланс пополнен на ${rub(r.topup.amount)}`);
        }
      } catch (e) {}
      if (!tries) toast('Ждём подтверждения платежа — баланс обновится сам');
      if (++tries < 24) setTimeout(check, 5000);
      else toast('Платёж пока не подтверждён. Проверьте историю баланса чуть позже.');
    };
    check();
  }

  // ───────── Оформление и оплата ─────────
  // payload может быть функцией: тогда данные формы читаются уже после входа (подставится email аккаунта).
  // onCreated(order) — заказ создан (для ключа повтора на странице игры), onFailed(ex) — сервер заказ не принял.
  async function checkout(payload, errEl, onCreated, onFailed) {
    errEl.hidden = true;
    if (!user) return openAuth('Заказ сохранится в вашем аккаунте.', () => checkout(payload, errEl, onCreated, onFailed), true);
    if (typeof payload === 'function') { payload = payload(); if (!payload) return; }
    try {
      const { order, balance, repeat } = await API.createOrder(payload);
      if (order.bonus) winterUI?.refresh();
      if (!repeat && order.amount) { // повтор того же нажатия вернул уже созданный заказ — второй раз не считаем
        ymGoal('order_create', { order_price: order.amount - (order.fee || 0), currency: 'RUB' });
        ymEcom({ add: { products: [ymProduct(order)] } });
      }
      ymPurchase(order); // с баланса — уже оплачен
      onCreated?.(order);
      setBalance(balance);
      refreshOrdersDot();
      // Скидка друга — на один заказ: после заказа она могла закончиться, а код приглашения из поля промокода —
      // привязать покупателя (тогда скидка дальше применяется сама). «Ваш заказ» должен показать и то и другое.
      loadRefOffer();
      // С баланса заказ оплачен сразу — окно оплаты не нужно.
      if (order.status === 'pending') showPay(order);
      else { paid(order, byId[order.gameId]); $('#payModal').hidden = false; }
    } catch (ex) {
      errEl.textContent = ex.message; errEl.hidden = false;
      onFailed?.(ex);
      if (refOffer) loadRefOffer();
    }
  }

  const payViaText = m => m === 'SBP'
    ? 'Оплата через СБП: откроется защищённая страница платёжного сервиса cisPay с QR-кодом. Отсканируйте его камерой телефона или выберите свой банк, если платите с телефона.'
    : m === 'CARD' ? 'Откроется защищённая страница платёжного сервиса cisPay — там введёте данные банковской карты.'
    : m === 'CRYPTO' ? 'Откроется защищённая страница платёжного сервиса cisPay с адресом для оплаты в USDT.'
    : `Откроется защищённая страница платёжного сервиса cisPay, там выберете способ: ${esc(payList(payMethods).map(s => s.split(' — ')[0]).join(', '))}.`;

  function showPay(order, orders=[]) {
    if (order.cartId) return cart.resume(order,orders);
    const g = byId[order.gameId];
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <h2>Оплата заказа</h2>
      <p class="sub-t">${esc(order.title)}<br>Получатель: <b class="ym-hide-content">${esc(order.account)}</b></p>
      <div class="pay-sum">${rub(order.amount)}</div>
      ${order.bonus ? `<p class="pay-fee">Зарезервировано бонусами ${rub(order.bonus)}. При отмене неоплаченного заказа сохраняется исходный срок бонусов.</p>` : ''}
      ${order.fee ? `<p class="pay-fee">${rub(order.amount - order.fee)} + комиссия ${esc(FEE_NAME[order.payMethod] || 'платёжной системы')} ${rub(order.fee)}</p>` : ''}
      ${order.refDisc ? `<p class="pay-fee">Скидка друга ${rub(order.refDisc)} уже учтена.</p>` : ''}
      <div class="pay-box">Заказ <b>${esc(order.id)}</b>. ${order.act?.kind === 'login' ? `После оплаты попросим почту и пароль от аккаунта ${esc(order.act.service)}: без них пополнить его нельзя. Ввести их можно сразу или позже, в «Моих покупках».`
        : order.act ? `После оплаты войдёте в свой аккаунт ${ACT_ACC[order.act.kind] || ''} прямо на сайте — и мы подключим покупку. Активация будет ждать вас и в «Моих покупках».`
        : g?.recordWarning ? 'После оплаты код появится в разделе «Мои покупки».' : 'После оплаты заказ сразу уйдёт в выдачу, статус будет в разделе «Мои покупки».'}</div>
      ${payMethods ? `<p class="pay-via">${payViaText(order.payMethod || (payMethods.length === 1 ? payMethods[0] : null))}</p>` : ''}
      ${g?.recordWarning && !order.act ? `<p class="rec-note"><svg class="i"><use href="#i-rec"/></svg><span>Код выдаётся в «Моих покупках». Перед открытием кода обязательно включите запись экрана — без видеозаписи претензии «код уже активирован» не принимаются. После открытия кода возврат невозможен.</span></p>` : ''}
      <p class="err" id="payErr" hidden></p>
      <button class="cta" id="payBtn" type="button">Оплатить ${rub(order.amount)} <svg class="i"><use href="#i-bolt"/></svg></button>`;
    $('#payModal').hidden = false;
    $('#payBtn').onclick = async () => {
      const btn = $('#payBtn'); btn.disabled = true;
      try {
        const r = await API.pay(order.id);
        if (r.confirmationUrl) return toBank(r.confirmationUrl, order.id);
        markPaying(order.id, false);
        if (['canceled', 'refunded'].includes(r.order?.status)) throw new Error(`Заказ ${order.id} ${r.order.status === 'refunded' ? 'возвращён' : 'отменён'} — оплатить его нельзя.`);
        paid(r.order, g);
      } catch (ex) {
        $('#payErr').textContent = ex.message; $('#payErr').hidden = false; btn.disabled = false;
        if (ex.code === 'PRICE_CHANGED' && g) {
          btn.textContent = 'Проверить новую цену';
          btn.onclick = () => {
            const url = PO.gameUrl(g, order.packageId);
            if (url.startsWith('#')) { location.hash = url; location.reload(); }
            else location.assign(url);
          };
        }
      }
    };
  }

  const orderDate = s => new Date(s.replace(' ', 'T') + (/Z|\+/.test(s) ? '' : 'Z'));
  const fmtDate = s => s ? orderDate(s).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

  // Открытие выданного кода. Если у товара включено предупреждение — сначала требование записи экрана.
  async function doReveal(order, btn) {
    if (btn) btn.disabled = true;
    try {
      const r = await API.revealCode(order.id);
      $('#payModal').hidden = true;
      codeOut = order.id;
      toast('Код открыт');
      renderAccount();
      return r;
    } catch (ex) {
      if (btn) btn.disabled = false;
      if ($('#revErr')) { $('#revErr').textContent = ex.message; $('#revErr').hidden = false; } else toast(ex.message);
    }
  }
  function showReveal(order) {
    const g = byId[order.gameId];
    if (!g?.recordWarning) return doReveal(order);
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <h2>Перед открытием кода</h2>
      <p class="sub-t">${esc(order.title)} · заказ <b>${esc(order.id)}</b></p>
      <div class="rec-warn">
        ${order.winterPrize ? `<p>Перед открытием кода рекомендуем включить запись экрана. Если код не сработает, видео с номером заказа и попыткой активации поможет поддержке разобраться.</p>
        <p>Обратиться в поддержку можно и без записи.</p>` : `
        <p><b>1. Включите запись экрана прямо сейчас</b>, до нажатия кнопки ниже.</p>
        <p><b>2. На видео должно быть видно:</b> номер заказа ${esc(order.id)}, момент открытия кода и его активацию — без пауз и обрезки.</p>
        <p><b>3. Без видеозаписи претензии «код уже активирован» не принимаются.</b></p>
        <p><b>4. После открытия кода возврат невозможен</b> — кроме случая, когда на записи видно, что код был активирован до вас.</p>`}
      </div>
      <details class="rec-how"><summary>Как включить запись экрана</summary>
        <p><b>iPhone:</b> Пункт управления → круглая кнопка записи (если её нет: Настройки → Пункт управления → добавить «Запись экрана»).</p>
        <p><b>Android:</b> шторка уведомлений → «Запись экрана».</p>
        <p><b>Windows:</b> Win + Alt + R (Xbox Game Bar) или Win + Shift + S → «Запись». <b>Mac:</b> Cmd + Shift + 5.</p>
      </details>
      <p class="err" id="revErr" hidden></p>
      <button class="cta" id="revYes" type="button">${order.winterPrize ? 'Показать код приза' : 'Я записываю экран — показать код'}</button>
      <button class="btn-line rev-later" data-close type="button">Позже — код останется в «Моих покупках»</button>`;
    $('#payModal').hidden = false;
    $('#revYes').onclick = () => doReveal(order, $('#revYes'));
  }

  // ───────── Заказ ждёт оплаты ─────────
  // Последний заказ не оплачен — сутки напоминаем полоской под шапкой: его не нужно искать в «Моих покупках» и оформлять второй раз.
  // Какой заказ ушли оплачивать, помним в этой вкладке: вернулись кнопкой «Назад» — продолжаем с него же.
  const BANK_KEY = 'vaigame-bank', DUE_HIDE = 'vaigame-due-hide';
  let due = null;
  const showDue = () => { $('#dueBar').hidden = !due || !$('#view-account').hidden; };
  function setDue(o) {
    const sum = o && (o.cartId ? o.cartTotal : o.amount);
    due = sum > 0 && o.status === 'pending' && !payingSince(o) && minutesSince(o.createdAt) < 24 * 60 && store.get(DUE_HIDE) !== o.id ? o : null;
    if (due) {
      $('#dueHead').textContent = o.cartId ? 'Корзина ждёт оплаты' : 'Заказ ждёт оплаты';
      $('#dueText').textContent = `${rub(sum)} · ${o.cartId ? `${o.cartCount} шт.` : o.title}`; // сумма впереди: на телефоне длинное название обрежется
    }
    showDue();
  }
  function toBank(url, id) {
    ymStep('bank');
    try { sessionStorage.setItem(BANK_KEY, id); } catch (e) {}
    location.href = url;
  }
  // Сначала сверяем с платёжкой: заказ могли оплатить минуту назад. Не оплачен — окно оплаты, иначе — «Мои покупки» с его статусом.
  async function resumeOrder(id) {
    const { order } = await API.syncOrder(id);
    if (order.status !== 'pending') { location.hash = '#/account?paid=' + encodeURIComponent(id); return; }
    const { orders } = await API.orders(), o = orders.find(x => x.id === id);
    if (o && $('#payModal').hidden) showPay(o, orders);
  }
  function backFromBank(back) {
    let id = null;
    try { id = sessionStorage.getItem(BANK_KEY); sessionStorage.removeItem(BANK_KEY); } catch (e) {}
    if (back && id && user) resumeOrder(id).catch(() => {});
  }
  $('#duePay').onclick = async () => {
    const btn = $('#duePay'); btn.disabled = true;
    await resumeOrder(due.id).catch(e => toast(e.message));
    btn.disabled = false;
  };
  $('#dueX').onclick = () => { store.set(DUE_HIDE, due.id); setDue(null); };

  // ───────── Просьба об отзыве ─────────
  // Пять звёзд в заказе и в окне «Готово!»: нажатие открывает форму с уже выбранной оценкой.
  // Оценить можно любой выполненный заказ. Код уже открыт — спрашиваем про него.
  const asked = new Map();
  const codeWaits = o => o.hasCode && !o.code; // код выдан, но покупатель его ещё не забрал
  function askHtml(o) {
    if (o.status !== 'done' || o.review) return '';
    asked.set(o.id, o);
    return `<div class="rv-ask" data-ask="${esc(o.id)}">
      <p>${o.code ? '<b>Код подошёл?</b> Поставьте оценку' : `<b>${o.winterPrize ? 'Как вам приз?' : 'Как прошла покупка?'}</b>`}</p>
      <div class="ask-stars" role="group" aria-label="Оценка">${[1, 2, 3, 4, 5].map(n =>
        `<button type="button" data-rate="${n}" aria-label="${n} из 5"><svg class="i" aria-hidden="true"><use href="#i-star"/></svg></button>`).join('')}</div>
    </div>`;
  }
  let star = null, starAt = -Infinity;
  // Двойное нажатие по звезде: второе пришлось бы уже на форму или на фон за ней, поэтому его пропускаем.
  document.addEventListener('click', e => { if (performance.now() - starAt < 400) { e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-rate]');
    if (!b) return;
    showReviewForm(asked.get(b.closest('[data-ask]').dataset.ask), Number(b.dataset.rate));
    star = b; starAt = performance.now();
  });
  // Окно закрыли: введённые логин и пароль в нём не оставляем.
  // Курсор возвращается на ту же звезду: это важно тем, кто ходит по странице с клавиатуры.
  new MutationObserver(() => {
    if (!$('#payModal').hidden) return;
    $$('#actLogin,#actPass,#actQPass').forEach(i => { i.value = ''; });
    if (star?.isConnected) star.focus({ preventScroll: true });
    star = null;
  }).observe($('#payModal'), { attributes: true, attributeFilter: ['hidden'] });
  // Привлечь внимание к просьбе в «Моих покупках»: звёзды один раз пробегают волной.
  // Код ещё не забрали — не отвлекаем: сначала «Получить код», волна пойдёт, когда вернутся с кодом.
  // Просьба за краем экрана, под шапкой или под плашкой про cookie: reveal true — показать её, false — не трогать.
  function nudgeAsk(id, reveal) {
    const el = $(`#accOrders [data-ask="${CSS.escape(id)}"]`);
    if (!el || $('#view-account').hidden || codeWaits(asked.get(id))) return false;
    const { top, bottom } = el.getBoundingClientRect(), away = top < 130 || bottom > innerHeight - 150;
    if (away && reveal === false) return false;
    if (away && reveal) el.scrollIntoView({ block: 'center' });
    el.classList.remove('wave'); void el.offsetWidth; el.classList.add('wave');
    return true;
  }
  // Открыл или скопировал код и ушёл его активировать: вернулся на нашу вкладку — самое время спросить, подошёл ли код.
  let codeOut = null;
  const backWithCode = reveal => { if (codeOut && !document.hidden && $('#payModal').hidden && nudgeAsk(codeOut, reveal)) codeOut = null; };
  document.addEventListener('visibilitychange', () => backWithCode(true));
  window.addEventListener('focus', () => backWithCode(false)); // окно было на виду: под курсором страницу не двигаем

  const pendingClaim = a => a.state === 'review' || a.state === 'hold';
  function refreshOrdersDot(orders, claims = []) {
    const dot = $('#ordersDot');
    if (!dot) return;
    if (!user) { dot.hidden = true; setDue(null); return; }
    if (orders) {
      setDue(orders[0]);
      dot.hidden = !claims.some(pendingClaim) && !orders.some(o => o.status === 'pending' || o.status === 'paid' || o.status === 'processing');
      return;
    }
    (due ? API.syncOrder(due.id).catch(() => {}) : Promise.resolve()).then(() => API.orders())
      .then(r => refreshOrdersDot(r.orders, r.winterClaims)).catch(() => { dot.hidden = true; });
  }

  function paid(order, g) {
    refreshOrdersDot();
    // Активация на сайте: пока покупаем код, покупатель видит «обработку платежа», потом — вход в свой аккаунт.
    if (order.act) return showAct(order);
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <div class="big-ok"><svg class="i"><use href="#i-check"/></svg></div>
      <h2>Оплачено!</h2>
      <p class="sub-t">${esc(order.title)} для <b class="ym-hide-content">${esc(order.account)}</b>.</p>
      ${order.bonus ? `<p class="pay-fee">Списано бонусами ${rub(order.bonus)}</p>` : ''}
      ${order.payMethod === 'BALANCE' ? `<p class="pay-fee">Списано с баланса ${rub(order.amount)}, осталось ${rub(user?.balance || 0)}</p>` : ''}
      <div class="pay-box" id="payStatus"><span class="spinner"></span>Заказ <b>${esc(order.id)}</b> принят в выдачу, обычно это занимает пару минут.</div>
      <div id="payAsk"></div>
      <div id="payRewards" hidden></div>
      <a class="cta" href="#/account?order=${encodeURIComponent(order.id)}" data-close>Мои покупки</a>
      <a class="btn-line" href="#support" data-chat-link data-chat-order="${esc(order.id)}" style="display:block;text-align:center;margin-top:10px">Поддержка по заказу</a>`;
    const status = $('#payStatus'), rewards = $('#payRewards');
    const done = o => {
      status.textContent = codeWaits(o) ? '✅ Готово! Код ждёт в «Моих покупках».' : '✅ Готово! Заказ выполнен.';
      // Сначала кнопка к коду, звёзды под ней: на маленьком экране они вытеснили бы её за край окна.
      if (codeWaits(o)) $('#payBody .cta').after($('#payAsk'));
      $('#payAsk').innerHTML = askHtml(o);
      winterUI?.receipt(rewards,[order.id]);
    };
    if (order.status === 'done') return done(order);
    const poll = setInterval(async () => {
      if ($('#payModal').hidden || !status.isConnected) return clearInterval(poll);
      try {
        const { orders, winterClaims } = await API.orders();
        if ($('#payModal').hidden || !status.isConnected) return clearInterval(poll);
        refreshOrdersDot(orders, winterClaims);
        const o = orders.find(x => x.id === order.id);
        if (o?.status === 'done') { clearInterval(poll); done(o); }
      } catch (e) {}
    }, 1500);
  }

  // ───────── Активация на сайте (Roblox Plus, Fortnite) ─────────
  // Купленный код покупатель не видит: он входит в свой аккаунт прямо здесь, а мы подключаем покупку на этот аккаунт.
  // Состояния (с сервера): prep — платёж ещё обрабатывается (на деле покупаем код); wait — ждём входа; login — вход идёт
  // (код из письма, выбор аккаунта, вопрос Roblox); confirm — аккаунт найден; relogin — Epic просит войти ещё раз;
  // queued — подключаем; review — проверяем результат; done — готово; failed — не вышло, разбирается поддержка.
  // kind 'login' — пополнение через вход в аккаунт игры: wait — нужны почта и пароль, queued — поставщик пополняет, done — готово.
  const ACT_ACC = { roblox: 'Roblox', fortnite: 'Epic Games' };
  const actAcc = a => a.service || ACT_ACC[a.kind] || 'аккаунт';
  const ACT_TURN = ['wait', 'login', 'confirm', 'relogin']; // ход покупателя
  const RB_BUSY = ['starting', 'checking_account']; // Roblox: вход идёт сам, покупатель ждёт
  // Что-то идёт без покупателя — статус надо опрашивать.
  const actLive = a => !!a && (a.busy || a.state === 'prep' || a.state === 'queued' || a.state === 'review'
    || (a.state === 'confirm' && a.sent && !a.error) || (a.kind === 'roblox' && a.state === 'login' && RB_BUSY.includes(a.pstate)));
  const actOpen = o => !!o?.act && ['paid', 'processing'].includes(o.status);
  const actWhoText = a => a.kind === 'roblox'
    ? (a.account ? (a.account.displayName && a.account.name && a.account.displayName !== a.account.name ? `${a.account.displayName} (@${a.account.name})` : a.account.name || a.account.displayName || '') : '')
    : a.epicName || '';
  const crewPrize = o => o.winterPrize && o.gameId === 'fortnite' && o.packageId === 'crew1m';
  const actItem = o => crewPrize(o) ? 'Fortnite Crew на месяц' : String(o.title || '').replace(/^[^:]+:\s*/, '');
  let actTimer = null, actOff = null; // опрос и обработчики открытого окна активации: окно одно, прошлое снимаем
  function showAct(order) {
    clearTimeout(actTimer);
    actOff?.();
    let o = order, sending = false, recovery = false, shownKey = '', lastQ = null, off = false;
    let rbMethod = 'email', rbPass = ''; // Roblox: способ входа; пароль держим только в памяти окна — вдруг Roblox попросит его ещё раз
    const picked = new Set();
    const body = $('#payBody');
    const gone = () => off || !body.querySelector('[data-act-box]') || $('#payModal').hidden; // окно закрыли или в нём уже другой заказ
    const btnX = '<button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>';
    const help = `<a class="btn-line act-help" href="#support" data-chat-link data-chat-order="${esc(o.id)}">Поддержка по заказу</a>`;
    const wait = text => `<div class="pay-box act-wait"><span class="spinner"></span><span>${text}</span></div>`;
    const errP = a => `<p class="err" id="actErr"${a.error ? '' : ' hidden'}>${esc(a.error || '')}</p>`;
    const alt = (label = 'Другой аккаунт') => `<button type="button" class="btn-line act-alt" data-step="reset">${label}</button>`;
    // Вход в Epic: ссылка и поле для authorizationCode — и при первом входе, и при повторном.
    const epicForm = (a, action, btnText) => `
      <ol class="act-how">
        <li>Нажмите «Войти в Epic Games» — откроется сайт Epic. Войдите в аккаунт${a.epicName && action === 'reauth' ? ` <b>${esc(a.epicName)}</b>` : ''}.</li>
        <li>После входа откроется страница с текстом. Скопируйте значение <b>authorizationCode</b> — 32 буквы и цифры. Можно скопировать и весь текст.</li>
        <li>Вставьте его сюда. Код действует несколько минут — если не успели, получите новый.</li>
      </ol>
      <a class="btn-line act-epic" href="${esc(a.loginUrl || '')}" target="_blank" rel="noopener noreferrer">Войти в Epic Games <svg class="i"><use href="#i-arrow"/></svg></a>
      <label class="field"><span>Код из Epic Games</span><input id="actCode" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="authorizationCode"></label>
      ${errP(a)}
      <button class="cta" type="button" data-step="${action}">${btnText}</button>
      <p class="note">Пароль вводите только на сайте Epic Games — нам он не передаётся.</p>`;
    // Пополнение через вход в аккаунт игры: почту и пароль отправляем на сервер один раз, на странице они не остаются.
    // autocomplete="new-password" — чтобы браузер не подставил сюда пароль от самого Vaigame.
    const loginContent = a => {
      const acc = esc(actAcc(a)), uid = `UID <b class="ym-hide-content">${esc(o.account)}</b>`, item = esc(actItem(o).replace(/\s*\([^)]*\)$/, ''));
      const head = `<h2>Вход в аккаунт</h2><p class="sub-t">${item} · заказ <b>${esc(o.id)}</b></p>`;
      if (o.status === 'done' || a.state === 'done') return `
        <div class="big-ok"><svg class="i"><use href="#i-check"/></svg></div>
        <h2>Готово!</h2>
        <p class="sub-t">${item} — зачислено на ${uid}. Теперь лучше сменить пароль от аккаунта ${acc}.</p>
        ${askHtml(o)}
        <div id="actRewards" hidden></div>
        <a class="cta" href="#/account?order=${encodeURIComponent(o.id)}" data-close>Мои покупки</a>`;
      if (!actOpen(o)) return head + `<div class="pay-box">Заказ не в работе (${esc(ST[o.status] || o.status)}) — пополнить по нему нельзя. Вопрос можно задать в поддержке.</div>${help}`;
      if (a.state !== 'wait') return head + wait(`Данные получили, пополняем ${uid}.`)
        + `<p class="note">Окно можно закрыть: после пополнения заказ станет «Выполнен». Не получится войти — попросим здесь проверить почту и пароль. Может прийти письмо о новом входе: это поставщик. Пароль меняйте уже после пополнения.</p>${help}`;
      return head + `<p class="act-lead">Введите почту и пароль от аккаунта ${acc} с ${uid}.</p>
        ${a.tip ? `<p class="rec-note"><svg class="i"><use href="#i-lock"/></svg><span>${esc(a.tip)}</span></p>` : ''}
        <label class="field"><span>Почта ${acc}</span><input id="actLogin" class="ym-hide-content ym-disable-keys" type="email" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="254" placeholder="mail@example.ru"></label>
        <div class="field pw"><span><label for="actPass">Пароль ${acc}</label></span><input id="actPass" class="ym-hide-content ym-disable-keys" type="password" autocomplete="new-password" autocapitalize="off" spellcheck="false" maxlength="256"><button type="button" class="pw-show" data-pw-show aria-label="Показать пароль">Показать</button></div>
        ${errP(a)}
        <button class="cta" type="button" data-step="start">Отправить</button>
        <p class="note">Поставщик войдёт в аккаунт и пополнит его. Пароль нужен только на время пополнения, в базе мы его не сохраняем. Потом его лучше сменить. Подходит только вход по почте и паролю — через Google, Apple и соцсети не получится.</p>
        <p class="note">${a.warn ? esc(a.warn) + ' ' : ''}Передумали — напишите в поддержку, вернём деньги.</p>${help}`;
    };
    const content = a => {
      if (a.kind === 'login') return loginContent(a);
      const acc = actAcc(a), who = actWhoText(a), item = actItem(o);
      if (o.status === 'done' || a.state === 'done') return `
        <div class="big-ok"><svg class="i"><use href="#i-check"/></svg></div>
        <h2>Готово!</h2>
        <p class="sub-t">${crewPrize(o) ? 'Подписка Fortnite Crew на месяц подключена' : esc(item)+' — '+(a.kind === 'fortnite' ? 'зачислено' : 'подключено')}${who ? ` на аккаунт <b>${esc(who)}</b>` : ''}.${a.credited ? ` Начислено ${esc(Number(a.credited).toLocaleString('ru-RU'))} V-Bucks.` : ''}</p>
        ${askHtml(o)}
        <div id="actRewards" hidden></div>
        <a class="cta" href="#/account?order=${encodeURIComponent(o.id)}" data-close>Мои покупки</a>`;
      const head = `<h2>Активация</h2><p class="sub-t">${esc(item)} · заказ <b>${esc(o.id)}</b></p>`;
      if (!actOpen(o)) return head + `<div class="pay-box">Заказ не в работе (${esc(ST[o.status] || o.status)}) — активировать его нельзя. Вопрос можно задать в поддержке.</div>${help}`;
      if (a.state === 'prep') return head + wait(o.winterPrize ? `Готовим приз. Здесь появится вход в ${acc}.` : `Обрабатываем платёж — обычно это до минуты. Сразу после этого здесь появится вход в ${acc}.`)
        + `<p class="note">Окно можно закрыть: активация будет ждать вас в «Моих покупках».</p>`;
      if (a.busy) return head + wait('Выполняем шаг — иногда это занимает до минуты. Окно можно не закрывать.');
      if (a.state === 'queued') return head + wait(`${a.kind === 'fortnite' ? 'Зачисляем' : 'Подключаем Roblox Plus'}${who ? ` на аккаунт <b>${esc(who)}</b>` : ''} — обычно это несколько минут.`)
        + `<p class="note">Окно можно закрыть: когда всё будет готово, заказ станет «Выполнен».</p>`;
      if (a.state === 'review') return head + wait('Проверяем, что всё подключилось, — иногда это занимает до получаса.')
        + `<p class="note">Окно можно закрыть: когда проверка закончится, заказ станет «Выполнен». Если это затянется, мы напишем вам сами.</p>${help}`;
      if (a.state === 'failed') return head + `<div class="pay-box">Активация не прошла. Мы уже разбираемся — напишите в поддержку, номер заказа <b>${esc(o.id)}</b>.</div>${help}`;
      if (a.kind === 'fortnite') {
        if (a.state === 'wait') return head + `<p class="act-lead">Войдите в аккаунт Epic Games, на который зачислить покупку.</p>` + epicForm(a, 'start', 'Продолжить');
        if (a.state === 'relogin') return head + `<p class="act-lead">Epic Games попросил войти ещё раз — в тот же аккаунт. Покупка не потеряется.</p>` + epicForm(a, 'reauth', 'Отправить');
        if (a.state === 'confirm') {
          const till = a.until ? new Date(a.until).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
          return head + `<p class="act-lead">${crewPrize(o) ? 'Подключить подписку к этому аккаунту?' : 'Зачислить '+esc(item)+' на этот аккаунт?'}</p>
            <div class="act-who"><b>${esc(a.epicName || '—')}</b><small>Аккаунт Epic Games</small></div>
            ${a.sent && !a.error ? wait('Отправили подтверждение — ждём ответа…') : `
            ${errP(a)}
            <button class="cta" type="button" data-step="confirm">${a.sent ? 'Подтвердить ещё раз' : crewPrize(o) ? 'Подключить Fortnite Crew' : 'Да, зачислить'}</button>
            ${a.sent ? '' : alt('Это не мой аккаунт')}`}
            <p class="note">Проверьте ник: после подтверждения покупку нельзя перенести на другой аккаунт.${till && !a.sent ? ` Подтвердите до ${till}.` : ''}</p>`;
        }
      } else {
        if (a.state === 'wait') {
          const tabs = `<div class="tabs act-tabs" role="tablist">${[['email', 'Почта и код'], ['password', 'Логин и пароль']].map(([m, t]) =>
            `<button type="button" role="tab" data-rbm="${m}" class="${rbMethod === m ? 'on' : ''}" aria-selected="${rbMethod === m}">${t}</button>`).join('')}</div>`;
          if (rbMethod === 'password') return head + `<p class="act-lead">Войдите в аккаунт Roblox, на который подключить Roblox Plus.</p>${tabs}
            <label class="field"><span>Логин или почта Roblox</span><input id="actLogin" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="254"></label>
            <label class="field"><span>Пароль Roblox</span><input id="actPass" type="password" autocomplete="off" maxlength="1024"></label>
            ${errP(a)}
            <button class="cta" type="button" data-step="start">Войти</button>
            <p class="note">Пароль нужен только для входа в Roblox — мы его не сохраняем, а после подключения вход завершается. Если включена двухэтапная проверка, следующим шагом попросим код.</p>`;
          return head + `<p class="act-lead">Войдите в аккаунт Roblox, на который подключить Roblox Plus.</p>${tabs}
            <label class="field"><span>Почта аккаунта Roblox</span><input id="actEmail" type="email" inputmode="email" autocomplete="email" placeholder="mail@example.ru"></label>
            ${errP(a)}
            <button class="cta" type="button" data-step="start">Получить код</button>
            <p class="note">Roblox пришлёт на эту почту код для входа — пароль не нужен. Почты в аккаунте нет — войдите по логину и паролю.</p>`;
        }
        if (a.state === 'login') {
          const ps = a.pstate;
          if (RB_BUSY.includes(ps)) return head + wait('Входим в Roblox. Иногда Roblox проверяет вход дольше обычного — до пары минут.') + alt('Начать заново');
          if (ps === 'email_code' || ps === 'twofa') {
            if (a.accepted) return head + `<p class="act-lead">Код принят. Осталось продолжить вход.</p>${errP(a)}<button class="cta" type="button" data-step="next">Продолжить вход</button>${alt()}`;
            const m = recovery ? 'RecoveryCode' : a.media;
            const label = m === 'RecoveryCode' ? 'Резервный код Roblox' : m === 'SMS' ? 'Код из SMS' : m === 'Authenticator' ? 'Код из приложения-аутентификатора' : 'Код из письма Roblox';
            const lead = ps === 'email_code' ? 'Roblox отправил код на вашу почту. Письмо приходит за минуту-две — загляните и в «Спам».'
              : recovery ? 'Введите один из резервных кодов Roblox, которые вы сохраняли при включении двухэтапной проверки.'
              : `В аккаунте включена двухэтапная проверка. Введите ${m === 'SMS' ? 'код из SMS' : m === 'Authenticator' ? 'код из приложения-аутентификатора' : 'код из письма Roblox'}.`;
            return head + `<p class="act-lead">${lead}</p>
              <label class="field"><span>${label}</span><input id="actOtp" inputmode="${recovery ? 'text' : 'numeric'}" autocomplete="one-time-code" maxlength="40" placeholder="${recovery ? '' : '000000'}"></label>
              ${errP(a)}
              <button class="cta" type="button" data-step="otp">Войти</button>
              ${ps === 'twofa' ? `<button type="button" class="act-link" data-recovery>${recovery ? 'Ввести обычный код' : 'Нет доступа — ввести резервный код'}</button>` : ''}
              ${alt(rbMethod === 'password' ? 'Другой аккаунт' : 'Другая почта')}`;
          }
          if (ps === 'choose_account') return head + `<p class="act-lead">К этой почте привязано несколько аккаунтов Roblox. На какой подключить Roblox Plus?</p>
            <div class="act-list">${(a.choices || []).map(c => `<button type="button" class="act-acc" data-pick="${esc(c.id)}"><b>${esc(c.name)}</b><small>ID ${esc(c.id)}</small></button>`).join('')}</div>
            ${errP(a)}${alt('Другая почта')}`;
          if (ps === 'security_question' && a.question) {
            const q = a.question;
            return head + `<p class="act-lead">Roblox проверяет, что это вы: отметьте плейсы, в которых вы играли${q.count ? ` — ровно ${q.count}` : ''}.</p>
              <div class="act-q">${q.choices.map(c => `<button type="button" class="act-qc${picked.has(c.id) ? ' on' : ''}" data-q="${esc(c.id)}" aria-pressed="${picked.has(c.id)}">${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<i></i>'}<span>${esc(c.name)}</span></button>`).join('')}</div>
              ${q.needsPassword && !rbPass ? `<label class="field"><span>Пароль Roblox — Roblox просит ввести его ещё раз</span><input id="actQPass" type="password" autocomplete="off" maxlength="1024"></label>` : ''}
              ${errP(a)}
              <button class="cta" type="button" data-step="answer">Ответить</button>
              <button type="button" class="act-link" data-step="question">Не загрузилось — другой вопрос</button>
              ${alt('Начать заново')}`;
          }
          return head + wait('Ждём ответа Roblox…') + errP(a) + alt('Начать заново');
        }
        if (a.state === 'confirm') {
          const acc0 = a.account || {};
          return head + `<p class="act-lead">Подключить Roblox Plus на этот аккаунт?</p>
            <div class="act-who"><b>${esc(acc0.displayName || acc0.name || '—')}</b><small>${acc0.name ? `@${esc(acc0.name)} · ` : ''}ID ${esc(acc0.id || '—')}</small></div>
            ${a.sent && !a.error ? wait('Отправили подтверждение — ждём ответа…') : `
            ${errP(a)}
            <button class="cta" type="button" data-step="confirm">${a.sent ? 'Подтвердить ещё раз' : 'Да, подключить'}</button>
            ${a.sent ? '' : alt('Это не мой аккаунт')}`}
            <p class="note">После подтверждения подписка закрепится за этим аккаунтом — сменить его будет нельзя.</p>`;
        }
      }
      return head + wait('Обновляем статус…') + help;
    };
    // Перерисовываем, только когда что-то поменялось: иначе опрос стирал бы то, что покупатель вводит.
    const render = force => {
      const a = o.act || {};
      if (a.question && a.question.id !== lastQ) { lastQ = a.question.id; picked.clear(); }
      if (!['wait', 'login'].includes(a.state)) rbPass = ''; // вход закончился — пароль больше не нужен
      const key = JSON.stringify([o.status, a, recovery, [...picked], rbMethod]);
      if (!force && key === shownKey && body.querySelector('[data-act-box]')) return;
      const prevStep = (shownKey && JSON.parse(shownKey)[1]) || {};
      const keep = prevStep.state === a.state && prevStep.pstate === a.pstate
        ? Object.fromEntries($$('#payBody [data-act-box] input').map(i => [i.id, i.value])) : {};
      // Сменили способ входа Roblox — перенесём введённое: почта годится и как логин.
      if (keep.actEmail && !keep.actLogin) keep.actLogin = keep.actEmail;
      if (keep.actLogin && !keep.actEmail && keep.actLogin.includes('@')) keep.actEmail = keep.actLogin;
      shownKey = key;
      body.innerHTML = `${btnX}<div data-act-box>${content(a)}</div>`;
      if (o.status === 'done' && $('#actRewards')) {
        // Пока открыто окно, опрос профиля приостановлен. Сразу убираем
        // кнопку активации у выданного приза, не дожидаясь следующего опроса.
        if (o.winterPrize && !$('#view-account').hidden) renderAccount();
        winterUI?.receipt($('#actRewards'),[o.id]);
      }
      for (const [id, v] of Object.entries(keep)) { const el = document.getElementById(id); if (el && v) el.value = v; }
      $('#payModal').hidden = false;
      const first = body.querySelector('[data-act-box] input');
      if (first && !first.value && !matchMedia('(hover: none)').matches) first.focus({ preventScroll: true });
    };
    const schedule = () => {
      clearTimeout(actTimer);
      if (actLive(o.act) && actOpen(o)) actTimer = setTimeout(poll, o.act.state === 'prep' ? 2000 : 3000);
    };
    const poll = async () => {
      if (gone()) return;
      try { o = (await API.orderAct(o.id)).order; if (!gone()) render(); } catch (e) {}
      if (!gone()) schedule();
    };
    const showErr = text => { const el = $('#actErr'); if (el) { el.textContent = text; el.hidden = false; } else toast(text); };
    // Окно закрыли, пока отправляли: снова его не открываем, а список покупок обновляем.
    const shut = () => { if (!$('#view-account').hidden) renderAccount(); };
    const step = async (action, data, btn) => {
      if (sending) return;
      sending = true;
      if (btn) btn.disabled = true;
      try {
        const r = await API.actStep(o.id, { action, ...data });
        o = r.order;
        if (gone()) return shut();
        if (action === 'reset' || action === 'start') recovery = false;
        render(true);
      } catch (ex) {
        if (gone()) { toast(ex.message); return shut(); }
        // Не принят ответ с паролем — пусть покупатель введёт пароль сам (поле появится).
        const passAgain = action === 'answer' && !!data.password;
        if (passAgain) rbPass = '';
        // Сервер мог сменить шаг (вход истёк и т. п.) — подтянем его, а причину покажем под формой.
        try { o = (await API.orderAct(o.id)).order; render(passAgain); } catch (e) {}
        showErr(ex.message);
      } finally {
        sending = false;
        if (btn && document.body.contains(btn)) btn.disabled = false;
        if (!gone()) schedule();
      }
    };
    render(true);
    schedule();
    const box = () => body.querySelector('[data-act-box]');
    const onClick = e => {
      if (!box()) return actOff(); // окно заняла другая форма
      const qc = e.target.closest('[data-q]');
      if (qc) {
        const id = qc.dataset.q, max = o.act?.question?.count;
        if (picked.has(id)) picked.delete(id);
        else { if (max === 1) picked.clear(); if (!max || picked.size < max) picked.add(id); }
        return render();
      }
      if (e.target.closest('[data-recovery]')) { recovery = !recovery; return render(); }
      const show = e.target.closest('[data-pw-show]');
      if (show) {
        const field = $('#actPass'), on = field.type === 'password';
        field.type = on ? 'text' : 'password';
        show.textContent = on ? 'Скрыть' : 'Показать';
        show.setAttribute('aria-label', on ? 'Скрыть пароль' : 'Показать пароль');
        return;
      }
      const tm = e.target.closest('[data-rbm]');
      if (tm) {
        if (rbMethod !== tm.dataset.rbm) { rbMethod = tm.dataset.rbm === 'password' ? 'password' : 'email'; render(); $('#actErr')?.setAttribute('hidden', ''); }
        return;
      }
      const pk = e.target.closest('[data-pick]');
      if (pk) return step('pick', { userId: Number(pk.dataset.pick) }, pk);
      const b = e.target.closest('[data-step]');
      if (!b) return;
      const action = b.dataset.step;
      if (action === 'start' && o.act?.kind === 'login') {
        const login = $('#actLogin').value.trim(), password = $('#actPass').value, acc = actAcc(o.act);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(login)) { $('#actLogin').focus(); return showErr(login ? 'Проверьте почту — похоже, в ней ошибка.' : `Введите почту от аккаунта ${acc}.`); }
        if (!password.trim()) { $('#actPass').focus(); return showErr(`Введите пароль от аккаунта ${acc}.`); }
        return step('start', { login, password }, b);
      }
      if (action === 'start' && o.act?.kind === 'roblox') {
        if (rbMethod === 'password') {
          const login = ($('#actLogin')?.value || '').trim(), password = $('#actPass')?.value || '';
          if (login.length < 3 || /\s/.test(login)) return showErr('Укажите логин или почту аккаунта Roblox.');
          if (!password.trim()) return showErr('Введите пароль от аккаунта Roblox.');
          rbPass = password;
          return step('start', { method: 'password', login, password }, b);
        }
        const email = ($('#actEmail')?.value || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showErr('Проверьте почту — похоже, в ней ошибка.');
        rbPass = '';
        return step('start', { method: 'email', email }, b);
      }
      if (action === 'start' || action === 'reauth') {
        const code = ($('#actCode')?.value || '').trim();
        if (!code) return showErr('Вставьте код из Epic Games.');
        return step(action, { authCode: code }, b);
      }
      if (action === 'otp') {
        const otp = ($('#actOtp')?.value || '').replace(/\s+/g, '');
        if (!otp) return showErr('Введите код.');
        return step('otp', { otp, recovery }, b);
      }
      if (action === 'answer') {
        const q = o.act?.question;
        if (!picked.size) return showErr('Отметьте хотя бы один вариант.');
        if (q?.count && picked.size !== q.count) return showErr(`Нужно отметить ровно ${q.count}.`);
        if (!q?.needsPassword) return step('answer', { answers: [...picked] }, b);
        const password = rbPass || $('#actQPass')?.value || '';
        if (!password.trim()) return showErr('Введите пароль от аккаунта Roblox.');
        rbPass = password;
        return step('answer', { answers: [...picked], password }, b);
      }
      if (action === 'reset' && o.act?.state === 'confirm' && !confirm('Начать вход заново с другим аккаунтом?')) return;
      return step(action, {}, b);
    };
    const onKey = e => {
      if (!box()) return actOff();
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
      e.preventDefault();
      body.querySelector('[data-act-box] .cta[data-step]')?.click();
    };
    // «Показать пароль»: курсор остаётся в поле, клавиатура телефона не прячется.
    const onDown = e => { if (e.target.closest('[data-pw-show]')) e.preventDefault(); };
    body.addEventListener('click', onClick);
    body.addEventListener('keydown', onKey);
    body.addEventListener('mousedown', onDown);
    actOff = () => {
      body.removeEventListener('click', onClick); body.removeEventListener('keydown', onKey); body.removeEventListener('mousedown', onDown);
      clearTimeout(actTimer); actOff = null; off = true;
    };
  }

  // ───────── Страница игры ─────────
  function renderGame(g) {
    const recent = [g.id, ...recentIds().filter(x => x !== g.id)].slice(0, 8);
    store.set('vaigame-recent', recent);
    ymEcom({ detail: { products: (g.packages.length ? g.packages.slice(0, 30) : [{ id: 'topup', title: 'пополнение' }])
      .map(p => ({ id: `${g.id}/${p.id}`, name: `${g.name}: ${p.title}`, brand: g.name, ...(p.price ? { price: p.price } : {}) })) } });
    const cat = catalog.categories.find(c => c.id === g.cat);
    const custom = !!g.custom;
    const isEmailField = /email|почт/i.test(g.field?.label || '');
    // Пополнение на любую сумму (Steam): регион аккаунта = валюта кошелька, сумма вводится в ней, к оплате — в рублях по курсу.
    const regions = custom ? PO.steamRegions(g) : [];
    let region = custom ? (regions.find(r => r.cur === 'RUB') || regions[0]) : null; // запомненный регион ставит setRegion ниже
    // Ссылка на конкретный пакет переживает обновление страницы.
    const query = location.hash ? location.hash.split('?')[1] : location.search;
    const wantPkg = !custom && new URLSearchParams(query).get('p');
    let pkg = PO.pick(g, wantPkg);
    const view = $('#view-game'), page = document.createElement('template');
    // Ту же страницу уже нарисовал сервер — оставляем её: ничего не мигает, введённое не пропадает.
    const first = drawn, readyAt = first ? performance.now() : 0;
    drawn = false;
    page.innerHTML = PO.gamePage(g, { cat, pkg, region, pay: payMethods, cart: !!cart, home: LAND || NY ? '/' : '#/',
      lim: first ? +view.querySelector('.po-lots')?.dataset.lim || undefined : undefined });
    const nodes = [...page.content.childNodes];
    if (!first || nodes.length !== view.childNodes.length || !nodes.every((n, i) => n.isEqualNode(view.childNodes[i]))) {
      // Не совпала (например, её изменил переводчик в браузере) — рисуем заново, а введённое переносим.
      const fields = () => [...view.querySelectorAll('#gAccount,#gAmount,[data-extra]')], typed = first ? fields().map(el => el.value) : [];
      view.replaceChildren(page.content);
      typed.forEach((v, i) => { const el = fields()[i]; if (v && el) el.value = v; });
    }
    // Поля, которые покупатель успел заполнить, пока загружались скрипты.
    const early = new Map(first ? [...view.querySelectorAll('#gAccount,#gAmount,[data-extra]')].filter(el => el.value !== (el.defaultValue ?? '')).map(el => [el, el.value.trim()]) : []);
    if (isEmailField && user?.email && !$('#gAccount').value) $('#gAccount').value = user.email;
    loadGameReviews(g);

    let appliedPromo = null;
    // Скидка друга, которую покупатель видит в «Ваш заказ»: сервер сверит её и не спишет молча другую сумму.
    let shownRefDisc = 0, shownTotal = 0, shownBonus = 0, withoutDiscount = false;
    // Способ оплаты: 'BALANCE' — с баланса, '' — онлайн без выбора способа. Пока покупатель сам не выбрал (payChosen),
    // подставляем баланс, если его хватает, иначе первый онлайн-способ.
    let payPick = null, payChosen = false, pickHtml = '', lastShort = 0, busy = false;
    // Ключ повтора: двойной клик или повтор после обрыва связи не создадут второй заказ.
    let reqKey = newReqKey();
    const balNow = () => (user && user.balance) || 0;
    const payOpts = () => {
      const online = payFees.length ? payFees : [{ method: '', label: 'Онлайн', fee: 0 }];
      return balNow() > 0 ? [{ method: 'BALANCE', label: 'Баланс', fee: 0 }, ...online] : online;
    };
    const money = (n, r) => `${Number(n).toLocaleString('ru-RU')} ${r.sign}`;
    const amountVal = () => parseInt($('#gAmount').value.replace(/\D/g, ''), 10) || 0;
    const baseTotal = () => custom ? PO.steamPrice(g, amountVal(), region) : (pkg ? pkg.price : 0);
    // Сумму вводит покупатель (готовых сумм нет). Под полем — границы региона, при ошибке — красным.
    const limits = () => region.cur === 'RUB' ? [g.custom.min, g.custom.max] : [region.min, region.max];
    const amtCheck = () => {
      const [min, max] = limits(), v = amountVal();
      return !v ? 'Введите сумму пополнения.' : v < min || v > max ? `Сумма от ${money(min, region)} до ${money(max, region)}.` : '';
    };
    const amtHint = () => {
      const [min, max] = limits();
      $('#gAmtBox').classList.remove('bad');
      $('#gAmtLbl').textContent = `От ${money(min, region)} до ${money(max, region)}`;
    };
    const amtFail = (text, quiet) => {
      $('#gAmtBox').classList.add('bad');
      $('#gAmtLbl').textContent = text;
      if (!quiet) { $('#gAmtBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#gAmount').focus({ preventScroll: true }); }
      return null;
    };
    const renderRegion = () => {
      $('#gAmtSign').textContent = region.sign;
      amtHint();
      const bad = amountVal() && amtCheck();
      if (bad) amtFail(bad, true);
    };
    // Способ оплаты: выбор показываем, только если вариантов несколько (у каждого своя комиссия, с баланса — без неё).
    const renderPayPick = due => {
      const opts = payOpts();
      if (!payChosen || !opts.some(p => p.method === payPick)) {
        payChosen = false;
        payPick = balNow() > 0 && balNow() >= due ? 'BALANCE' : opts.find(p => p.method !== 'BALANCE').method;
      }
      const box = $('#gPay');
      box.hidden = opts.length < 2;
      const html = opts.length < 2 ? '' : `<span>Способ оплаты</span><div class="seg">${opts.map(p => `<button type="button" data-pm="${esc(p.method)}">${esc(p.label)}${p.method === 'BALANCE' ? ` <small>${rub(balNow())}</small>` : p.fee ? ` <small>+${p.fee}%</small>` : ''}</button>`).join('')}</div>`;
      if (html !== pickHtml) box.innerHTML = pickHtml = html;
      $$('#gPay [data-pm]').forEach(b => b.classList.toggle('on', b.dataset.pm === payPick));
    };
    // Сколько пополнить, чтобы хватило: не меньше минимума и не больше разового максимума пополнения.
    const topupFor = short => Math.min(topupLimits?.max || Infinity, Math.max(short, topupLimits?.min || 0));
    let hiddenTarget = null;
    if (!demo && wantPkg && !pkg) {
      const holder = $('#watchLot');
      API.stockTarget(g.id, wantPkg).then(({ item }) => {
        if (!item || pkg || !holder.isConnected) return;
        hiddenTarget = item;
        $('#gMissing').hidden = true;
        update();
      }).catch(() => {});
    }
    const gPayNoteText = $('#gPayNote')?.textContent || '';
    const update = () => {
      const rawTotal = baseTotal();
      if (custom) {
        const v = amountVal();
        $('#sItem').textContent = v ? 'Пополнение на ' + money(v, region) : 'Введите сумму';
        $('#sRateRow').hidden = region.cur === 'RUB';
        if (region.cur !== 'RUB') $('#sRate').textContent = `1 ${region.sign} ≈ ${region.rate.toLocaleString('ru-RU', { maximumFractionDigits: region.rate < 1 ? 3 : 2 })} ₽`;
        const svc = PO.steamFee(g, v, region);
        $('#sSvcRow').hidden = !svc;
        $('#sSvc').textContent = rub(svc);
      } else if (!pkg) {
        $('#sItem').textContent = 'Выберите пакет';
      } else {
        $('#sItem').textContent = pkg.title;
        // Описание выбранного товара (задаётся в админке).
        $('#gPackDesc').hidden = !pkg.desc;
        $('#gPackDesc').textContent = pkg.desc || '';
        // Активация на сайте: кода покупатель не получает — вместо записи экрана и «кода в покупках» объясняем вход в аккаунт.
        if ($('#gRecNote')) $('#gRecNote').hidden = !!pkg.act;
        $('#gAccNote').textContent = pkg.act && pkg.act !== 'login'
          ? `После оплаты войдёте в свой аккаунт ${ACT_ACC[pkg.act] || ''} прямо на сайте — и мы подключим покупку. ${pkg.act === 'roblox'
            ? 'Войти можно по почте и коду из письма Roblox или по логину и паролю — пароль мы не сохраняем.' : 'Пароль вводится только на сайте Epic Games — нам он не нужен.'}`
          : PO.accNote(g, pkg);
        // Поля, которые этому товару не нужны (сервер — при пополнении через вход в аккаунт), убираем.
        const need = PO.extraFor(g, pkg).map(f => f.key);
        extraEls.forEach(el => { el.closest('.field').hidden = !need.includes(el.dataset.extra); });
      }
      let finalTotal = rawTotal;
      // Скидка друга: по ссылке приглашения — сама, по коду в поле промокода — как промокод. С промокодом магазина не складывается.
      const refHere = !withoutDiscount && refOffer && !refOffer.gamesOff.includes(g.id) ? refOffer : null;
      const isRef = appliedPromo?.kind === 'ref';
      // Упёрлись в потолок скидки друга — пишем «максимум», иначе «−200 ₽ (5%)» на чеке в 6 000 ₽ выглядит как ошибка.
      const refPctLbl = (pct, max) => Math.round(rawTotal * pct / 100) > max ? 'максимум' : fmtPct(pct);
      if (appliedPromo && !appliedPromo.excluded && rawTotal > 0) {
        const disc = appliedPromo.type === 'percent'
          ? Math.min(rawTotal - 1, appliedPromo.max ?? Infinity, Math.round(rawTotal * appliedPromo.value / 100))
          : Math.min(rawTotal - 1, appliedPromo.value);
        finalTotal = Math.max(1, rawTotal - Math.max(0, disc));
        $('#sDiscRow').hidden = false;
        $('#sDiscLbl').textContent = isRef ? 'Скидка друга' : 'Скидка';
        $('#sDisc').textContent = `−${rub(Math.max(0, disc))} (${isRef ? refPctLbl(appliedPromo.value, appliedPromo.max ?? Infinity) : appliedPromo.code})`;
        shownRefDisc = isRef ? Math.max(0, disc) : 0;
      } else if (refHere && rawTotal > 1) {
        const disc = Math.max(0, Math.min(rawTotal - 1, refHere.max, Math.round(rawTotal * refHere.pct / 100)));
        finalTotal = rawTotal - disc;
        $('#sDiscRow').hidden = !disc;
        $('#sDiscLbl').textContent = 'Скидка друга';
        $('#sDisc').textContent = `−${rub(disc)} (${refPctLbl(refHere.pct, refHere.max)})`;
        shownRefDisc = disc;
      } else {
        $('#sDiscRow').hidden = true;
        shownRefDisc = 0;
      }
      const refNote = $('#gRefNote');
      refNote.textContent = withoutDiscount ? 'Этот заказ без скидки. Деньги ещё не списаны.'
        : refOffer && !refHere && !isRef ? `Скидка друга на ${g.name} не действует — она останется на следующую покупку.`
        : refHere && appliedPromo && !isRef ? 'Промокод и скидка друга не складываются. Скидка друга останется на следующую покупку.' : '';
      refNote.hidden = !refNote.textContent;
      // Комиссия платёжной системы — сверху, после скидки (так же считает сервер). С баланса — без комиссии.
      const available = user ? Math.max(0, Math.min(winterWallet.amount,finalTotal)) : 0;
      shownBonus = $('#gBonus').checked ? available : 0;
      $('#gBonusRow').hidden = !available;
      $('#gBonusText').textContent = `Списать ${rub(available)} из ${rub(winterWallet.amount)} бонусами`;
      $('#sBonusRow').hidden = !shownBonus;
      $('#sBonus').textContent = '−'+rub(shownBonus);
      finalTotal -= shownBonus;
      const allBonus = shownBonus > 0 && finalTotal===0;
      renderPayPick(finalTotal);
      if (allBonus) $('#gPay').hidden = true;
      $('#sFeeRow').hidden = allBonus;
      const pm = payFees.find(p => p.method === payPick) || null;
      const fee = pm && pm.fee > 0 ? Math.ceil(finalTotal * pm.fee / 100) : 0;
      $('#sFeeLbl').textContent = pm ? `Комиссия ${FEE_NAME[pm.method] || pm.label}${pm.fee ? ` ${String(pm.fee).replace('.', ',')}%` : ''}` : 'Комиссия';
      $('#sFee').textContent = rub(fee);
      shownTotal = finalTotal + fee;
      $('#sTotal').textContent = rub(shownTotal);
      // С баланса: сколько останется или сколько не хватает (тогда кнопка ведёт к пополнению на недостающую сумму).
      const fromBal = payPick === 'BALANCE', note = $('#gBalNote');
      lastShort = fromBal ? Math.max(0, finalTotal - balNow()) : 0;
      // Сумма Steam ещё не введена — про остаток на балансе говорить рано.
      note.hidden = !fromBal || finalTotal <= 0;
      if (allBonus) $('#gPayNote').textContent = 'Оплата полностью бонусами.';
      else if (fromBal) $('#gPayNote').textContent = 'Оплата с баланса.';
      else if (gPayNoteText) $('#gPayNote').textContent = gPayNoteText;
      if (fromBal) note.textContent = !lastShort
        ? `После оплаты на балансе останется ${rub(balNow() - finalTotal)}.`
        : topupLimits ? `На балансе ${rub(balNow())}, не хватает ${rub(lastShort)}.${lastShort > topupLimits.max ? ` За один раз можно пополнить до ${rub(topupLimits.max)}.` : lastShort < topupLimits.min ? ` Пополнить можно от ${rub(topupLimits.min)}.` : ''}`
        : `На балансе ${rub(balNow())}, не хватает ${rub(lastShort)}. Выберите другой способ оплаты.`;
      const buyBtn = $('#gBuy');
      // Нет ни у одного поставщика — купить нельзя (сервер тоже не примет заказ).
      const soldOut = !custom && (!pkg || pkg.soldOut);
      if (soldOut) note.hidden = true;
      const watch = !demo && !custom && (pkg?.soldOut ? pkg : !pkg && hiddenTarget);
      const aside = $('#view-game .summary');
      aside.classList.toggle('stock-mode', !!watch);
      $('.stock-lot').hidden = !watch;
      $('#mBuyGo').hidden = !!watch;
      $('#mWatch').hidden = !watch;
      if (cart) $('#mCart').hidden = !!watch;
      if (watch) {
        $('#watchTitle').textContent = watch.title || watch.name;
        StockWatch.button($('#watchLot'), g.id, watch.id || watch.pkg, user, toast, $('#mWatch'));
      }
      $('#mBuyGo').disabled = soldOut;
      if (cart) $('#gCart').disabled = $('#mCart').disabled = busy || soldOut;
      buyBtn.disabled = busy || soldOut || (fromBal && lastShort > 0 && !topupLimits);
      $('#mBuyT').textContent = $('#sItem').textContent;
      $('#mBuyP').textContent = watch ? 'Нет в наличии' : $('#sTotal').textContent;
      if (watch) $('#mBuyT').textContent = watch.title || watch.name;
      buyBtn.innerHTML = soldOut ? (pkg ? 'Нет в наличии' : 'Выберите пакет') : allBonus ? 'Оформить за бонусы' : !fromBal ? 'Перейти к оплате <svg class="i"><use href="#i-arrow"/></svg>'
        : lastShort ? `Пополнить баланс на ${rub(topupFor(lastShort))} <svg class="i"><use href="#i-plus"/></svg>`
        : 'Оплатить с баланса <svg class="i"><use href="#i-bolt"/></svg>';
    };
    const applyPromo = async code => {
      const msg = $('#gPromoMsg');
      if (!code) { appliedPromo = null; msg.hidden = true; update(); return; }
      try {
        const r = await API.checkPromo(code, baseTotal(), g.id);
        appliedPromo = r;
        msg.textContent = r.kind !== 'ref' ? `Промокод ${r.code} применён (−${rub(r.discount)})`
          : r.excluded ? `Код приглашения ${r.code} принят. На ${r.gameName || 'этот товар'} скидка не действует — она подождёт покупки в другой игре.`
          : `Код приглашения ${r.code} принят: скидка ${fmtPct(r.value)}, до ${rub(r.max)}`;
        msg.style.color = 'var(--ok)';
        msg.hidden = false;
      } catch (ex) {
        appliedPromo = null;
        msg.textContent = ex.message;
        msg.style.color = 'var(--danger)';
        msg.hidden = false;
      }
      if (document.body.contains(msg)) update();
    };
    const openPromo = () => { $('#gPromoOpen').hidden = true; $('#gPromoRow').hidden = false; };
    $('#gPromoOpen').onclick = () => { openPromo(); $('#gPromo').focus(); };
    $('#gPromoBtn').onclick = () => {
      withoutDiscount = false; $('#gNoDiscount').hidden = true;
      applyPromo($('#gPromo').value.trim());
    };
    $('#gNoDiscount').onclick = () => {
      withoutDiscount = true; appliedPromo = null;
      $('#gNoDiscount').hidden = $('#gPromoMsg').hidden = $('#gErr').hidden = true;
      $('#gPromo').value = '';
      update();
    };
    const accErr = $('#gAccErr'), accInput = $('#gAccount');
    const extraEls = $$('#view-game [data-extra]');
    const accFail = (text, el = accInput) => {
      accErr.textContent = text; accErr.hidden = false;
      el.classList.add('invalid');
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus({ preventScroll: true });
      return null;
    };
    for (const el of [accInput, ...extraEls]) {
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { accErr.hidden = true; el.classList.remove('invalid'); });
    }
    const submitGame = () => checkout(() => {
      if (custom) { const bad = amtCheck(); if (bad) return amtFail(bad); }
      let account = accInput.value.trim();
      // Вошли с почтой (Google, email) — подставляем её, если поле пустое.
      if (!account && isEmailField && user?.email) { account = user.email; accInput.value = account; }
      if (account.length < 2) return accFail(`Заполните поле «${g.field.label}».`);
      if (isEmailField && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account)) return accFail('Проверьте email — похоже, в нём ошибка.');
      if (g.field.format === 'tg') {
        const u = account.replace(/^https?:\/\/(www\.)?(t|telegram)\.me\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0];
        if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u)) return accFail('Укажите username в Telegram: латиница, цифры и _, например @username.');
        account = '@' + u;
      }
      if (g.field.format === 'steam' && !/^[A-Za-z0-9_]{3,64}$/.test(account)) {
        return accFail('Логин Steam пишется латиницей, цифрами и _. Нужен логин для входа, а не ник в профиле.');
      }
      const extra = {};
      for (const f of PO.extraFor(g, pkg)) {
        const el = extraEls.find(x => x.dataset.extra === f.key);
        const v = el.value.trim();
        if (!v) return accFail(f.options ? `Выберите «${f.label}».` : `Заполните поле «${f.label}».`, el);
        if (f.pattern && !new RegExp(f.pattern).test(v)) return accFail(`Проверьте поле «${f.label}».`, el);
        extra[f.key] = v;
      }
      return {
        gameId: g.id,
        packageId: pkg && pkg.id,
        expectedPrice: custom ? undefined : pkg.price,
        expectedTotal: shownTotal,
        bonus: shownBonus || undefined,
        withoutDiscount,
        amount: custom ? amountVal() : undefined,
        region: custom ? region.cur : undefined,
        payMethod: payPick || undefined,
        account,
        extra: g.extra?.length ? extra : undefined,
        promoCode: appliedPromo ? appliedPromo.code : undefined,
        refDisc: shownRefDisc || undefined,
        reqKey,
      };
    }, $('#gErr'), () => {
      reqKey = newReqKey();
      // Код приглашения своё сделал: покупатель привязан, скидка учтена в этом заказе (или ждёт другой игры) —
      // дальше «Ваш заказ» показывает её сам, по приглашению. Иначе старая скидка висела бы в форме.
      if (appliedPromo?.kind === 'ref') { appliedPromo = null; $('#gPromo').value = ''; $('#gPromoMsg').hidden = true; }
    }, ex => {
      if (ex.code === 'BONUS_CHANGED') { winterUI?.refresh(); return; }
      if (ex.code === 'DISCOUNT_UNAVAILABLE') { $('#gNoDiscount').hidden = false; return; }
      if (ex.code === 'PRICE_CHANGED' && (custom || pkg)) {
        // Сохраняем заполненные поля. Повторно заказ не отправляем:
        // покупатель должен увидеть новый итог и сам нажать кнопку.
        const selected = pkg;
        Promise.all([API.catalog(), API.config()]).then(([catalog, cfg]) => {
          if (!document.body.contains(accInput)) return;
          const next = catalog.games.find(x => x.id === g.id);
          if (Array.isArray(cfg.payFees)) payFees = cfg.payFees.filter(p => PAY_TEXT[p.method]);
          if (custom) {
            // Пока страница была открыта, сменился курс.
            const fresh = next?.custom ? PO.steamRegions(next) : [], same = fresh.find(r => r.cur === region.cur);
            if (!same) return;
            g.custom = next.custom;
            regions.splice(0, regions.length, ...fresh);
            region = same;
            PO.prepare(games);
            update();
            $('#gErr').textContent = 'Курс изменился, и мы обновили сумму. Проверьте её и подтвердите заказ ещё раз.';
            return;
          }
          const current = next?.packages.find(x => x.id === selected.id);
          if (!current) { selected.soldOut = true; update(); return; }
          Object.assign(selected, { price: current.price, soldOut: !!current.soldOut });
          PO.prepare(games);
          const card = $$('#view-game .packs [data-id]').find(el => el.dataset.id === selected.id);
          if (card) {
            card.querySelector('.po-pr').textContent = selected.soldOut ? 'Нет в наличии' : rub(selected.price);
            card.classList.toggle('out', selected.soldOut);
          }
          update();
        }).catch(() => toast('Обновите страницу для проверки цены.'));
        return;
      }
      // Сервер не принял код приглашения (скидку уже учли в другом заказе и т. п.) — проверяем код заново:
      // под полем появится причина, а сумма в «Ваш заказ» станет верной. Обрыв связи код не сбрасывает.
      if (appliedPromo?.kind === 'ref' && ex.status >= 400 && ex.status < 500) applyPromo(appliedPromo.code).then(() => {
        // Причина уже под полем промокода — под кнопкой её не повторяем.
        if (!appliedPromo && $('#gPromoMsg').textContent === ex.message) $('#gErr').hidden = true;
      });
    });
    const buy = async () => {
      // Окно оплаты уже открыто: второе нажатие Enter в поле под ним создало бы второй такой же заказ.
      if (busy || !$('#payModal').hidden || (!custom && (!pkg || pkg.soldOut))) return;
      ymStep('pay');
      if (payPick === 'BALANCE' && lastShort > 0) {
        // Не хватает на балансе: пополняем на недостающую сумму (вернёмся к этому товару — см. gameCtx).
        return showBalance({ amount: topupFor(lastShort) });
      }
      // Страница только что ожила, и «Перейти к оплате» сменилось на «Оплатить с баланса»: нажимали ещё прежнюю кнопку.
      if (payPick === 'BALANCE' && readyAt && performance.now() - readyAt < 700) return;
      // Гость нажал «Перейти к оплате»: после входа не переключаем молча на баланс — оплата пойдёт так, как он выбрал.
      if (!user) payChosen = true;
      busy = true; $('#gBuy').disabled = true;
      try { await submitGame(); } finally { busy = false; if (document.body.contains(accInput)) update(); }
    };
    $('#gPay').addEventListener('click', e => {
      const b = e.target.closest('[data-pm]'); if (!b) return;
      payPick = b.dataset.pm; payChosen = true; update();
    });
    // Одна колонка: «Ваш заказ» ниже лотов — снизу панель с товаром и ценой, пока панель заказа впереди. На первом экране её нет,
    // чтобы не закрывать цены: появляется, когда покупатель выбрал товар или начал листать (ушли крошки).
    const summary = $('#view-game .summary'), mBuy = $('#mBuy');
    let ahead = false, wanted = !!wantPkg;
    const syncBar = () => mBuy.classList.toggle('off', !(ahead && wanted));
    const showBar = () => { wanted = true; syncBar(); };
    mBuyObs?.disconnect(); sumObs?.disconnect();
    if ('IntersectionObserver' in window) {
      mBuyObs = new IntersectionObserver(list => {
        for (const en of list) {
          if (en.target === summary) ahead = !en.isIntersecting && en.boundingClientRect.top > 0;
          else if (!en.isIntersecting) wanted = true;
        }
        syncBar();
      });
      mBuyObs.observe(summary); mBuyObs.observe($('#view-game .crumbs'));
    }
    // Две колонки: «Ваш заказ» выше экрана прилипает так, чтобы кнопка оплаты оставалась на виду (.summary в styles.css).
    if (window.ResizeObserver) { sumObs = new ResizeObserver(() => summary.style.setProperty('--sum-h', summary.offsetHeight + 'px')); sumObs.observe(summary); }
    $('#mWatch').onclick = () => {
      const action = $('#watchLot .stock-action');
      if (action && !action.classList.contains('watch-on')) action.click();
      summary.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    $('#mBuyGo').onclick = () => {
      const target = accInput && !accInput.value.trim() ? accInput : $('#gBuy');
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (target === accInput) setTimeout(() => accInput.focus({ preventScroll: true }), 450);
    };
    const form = () => ({ g: g.id, p: pkg ? pkg.id : null, a: accInput.value, x: Object.fromEntries(extraEls.map(el => [el.dataset.extra, el.value])), v: custom ? $('#gAmount').value : null });
    gameCtx = {
      back: () => '#/game/' + g.id + (!custom && pkg ? '?p=' + pkg.id : ''),
      save: buying => setDraft({ ...form(), promo: appliedPromo?.code || null, ...(buying ? { buyAt: Date.now(), pay: payPick } : {}) }),
      holds: d => Object.entries(form()).every(([k, v]) => JSON.stringify(v) === JSON.stringify(d[k])),
    };
    onPayFees = () => { if (document.body.contains(accInput)) update(); };
    winterPrice = onPayFees;
    $('#gBonus').onchange = update;
    onBalance = onPayFees;
    onRefOffer = onPayFees;
    if (custom) {
      const setRegion = cur => {
        region = regions.find(r => r.cur === cur) || region;
        $$('#gRegion [data-cur]').forEach(x => x.classList.toggle('on', x.dataset.cur === region.cur));
        renderRegion();
      };
      // Регион с прошлого раза. Если сумму уже начали вводить под знаком «₽», оставляем рубли.
      setRegion(first && amountVal() ? region.cur : store.get('vaigame-steam-region', region.cur));
      $('#gRegion')?.addEventListener('click', e => {
        const b = e.target.closest('[data-cur]'); if (!b) return;
        setRegion(b.dataset.cur); store.set('vaigame-steam-region', region.cur); update();
      });
      $('#gAmount').addEventListener('input', () => { PO.groupDigits($('#gAmount')); amtHint(); update(); showBar(); });
      $('#gAmount').addEventListener('blur', () => { const bad = amountVal() && amtCheck(); if (bad) amtFail(bad, true); });
      $('#gAmount').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); buy(); } });
    } else {
      $('#view-game .packs').addEventListener('click', e => {
        const b = e.target.closest('[data-id]'); if (!b) return;
        pkg = g.packages.find(p => p.id === b.dataset.id);
        $('#gMissing').hidden = true;
        showBar(); ymStep('lot');
        if (LAND === g.id && !location.hash) history.replaceState(null, '', packageUrl(location.pathname, pkg.id));
        else if (location.hash.startsWith('#/game/')) history.replaceState(null, '', PO.gameUrl(g, pkg.id));
        withoutDiscount = false; $('#gNoDiscount').hidden = $('#gErr').hidden = true;
        $$('#view-game .packs [data-id]').forEach(x => {
          x.classList.toggle('on', x === b);
          x.setAttribute('aria-pressed', String(x === b));
        });
        update();
      });
    }
    for (const el of [accInput, ...extraEls.filter(x => x.tagName === 'INPUT')]) {
      el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); buy(); } });
    }
    // Вернулись после пополнения баланса или входа через соцсеть — подставляем то, что покупатель уже ввёл.
    try {
      const d = draft();
      if (d && d.g === g.id) {
        sessionStorage.removeItem(DRAFT);
        // Введённое за время загрузки не затираем. Если оно отличается от прежнего, заказ сами не создаём.
        let same = true;
        const put = (el, was) => {
          if (early.has(el)) same &&= early.get(el) === String(was ?? '').trim();
          else if (was) el.value = was;
        };
        put(accInput, d.a);
        for (const el of extraEls) put(el, d.x?.[el.dataset.extra]);
        if (custom) put($('#gAmount'), d.v);
        if (d.promo) { openPromo(); $('#gPromo').value = d.promo; }
        const promo = d.promo && applyPromo(d.promo);
        // Нажал «Перейти к оплате» и вошёл через соцсеть или Telegram: заказ создаём сразу, тем же способом оплаты.
        // Сначала ждём комиссию и скидки, чтобы сумма в заказе совпала с той, что на экране.
        if (same && Date.now() - d.buyAt < 15 * 60e3) Promise.all([promo, configReady, refReady]).then(() => {
          if (!accInput.isConnected) return;
          payChosen = true; payPick = d.pay;
          update();
          if (user) buy();
        });
      }
    } catch (e) {}
    update();
    $('#gBuy').onclick = buy;
    if (cart) $('#gCart').onclick = $('#mCart').onclick = () => {
      if (busy || (!custom && (!pkg || pkg.soldOut))) return;
      if (custom && amtCheck()) return amtFail(amtCheck());
      cart.add({
        gameId:g.id, packageId:pkg?.id, account:accInput.value.trim(),
        extra:Object.fromEntries(extraEls.map(el=>[el.dataset.extra,el.value.trim()])),
        ...(custom ? { amount:amountVal(),region:region.cur } : {}),
        title:custom ? money(amountVal(),region) : pkg.title, price:baseTotal(),
      },appliedPromo?.code, payChosen ? payPick : null);
    };
    // Данные, введённые в виджете на главной.
    PO.fill(g);
    if (wantPkg && pkg) {
      const selected = $('#view-game .packs .on');
      requestAnimationFrame(() => {
        if ((first && scrollY) || !selected?.isConnected || !selected.offsetHeight) return; // уже листает — не дёргаем
        const rect = selected.getBoundingClientRect();
        const bottom = Math.min(innerHeight, ...[mBuy, $('#cookie')].filter(el => el.offsetHeight).map(el => el.getBoundingClientRect().top));
        if (rect.top < 0 || rect.bottom > bottom) selected.scrollIntoView({ block: 'center', behavior: 'instant' });
      });
    }
  }

  // ───────── Устройства: где выполнен вход ─────────
  const VIA = { password: 'по паролю', google: 'через Google', discord: 'через Discord', steam: 'через Steam', telegram: 'через Telegram' };
  async function renderDevices() {
    const box = $('#accDevices'), all = $('#accEndOthers');
    if (!box) return;
    let list;
    try { ({ sessions: list } = await API.sessions()); } catch (e) { box.innerHTML = `<p class="note">${esc(e.message)}</p>`; return; }
    if (!document.body.contains(box)) return;
    box.innerHTML = list.map(d => `<div class="login-row${d.current ? ' on' : ''}">
        <span class="lg-ic"><svg class="i"><use href="#i-user"/></svg></span>
        <div><b>${esc(d.device)}</b><small>${d.current ? 'Это устройство' : [d.seenAt ? 'последняя активность ' + fmtDate(d.seenAt) : '', d.ip ? 'IP ' + d.ip : ''].filter(Boolean).map(esc).join(' · ')}${d.via ? ` · вход ${esc(VIA[d.via] || d.via)}` : ''}</small></div>
        ${d.current ? '' : `<button type="button" class="btn-line" data-end-sess="${esc(d.id)}">Завершить сеанс</button>`}
      </div>`).join('');
    all.hidden = !list.some(d => !d.current);
    box.onclick = async e => {
      const b = e.target.closest('[data-end-sess]'); if (!b) return;
      b.disabled = true;
      try { await API.endSession(b.dataset.endSess); toast('Сеанс завершён'); } catch (ex) { toast(ex.message); }
      renderDevices();
    };
    all.onclick = async () => {
      if (!confirm('Завершить сеансы на других устройствах? На этом устройстве вход сохранится.')) return;
      try { const r = await API.endOtherSessions(); toast(r.ended ? 'Сеансы на других устройствах завершены' : 'Других сеансов не было'); } catch (ex) { toast(ex.message); }
      renderDevices();
    };
  }

  // ───────── Мои покупки ─────────
  const ST = { pending: 'Ждёт оплаты', paid: 'Выдача товара', processing: 'Выдача товара', done: 'Выполнен', canceled: 'Отменён', refunded: 'Возврат' };
  // Заказы, с которыми покупатель вернулся со страницы оплаты: пока банк подтверждает платёж, это «Обработка платежа», а не «Ждёт оплаты».
  const PAYING_KEY = 'vaigame-paying', PAYING_TTL = 30 * 60e3;
  const payingMap = () => {
    const m = store.get(PAYING_KEY, {}) || {}, now = Date.now();
    for (const k of Object.keys(m)) if (!(now - m[k] < PAYING_TTL)) delete m[k];
    return m;
  };
  const markPaying = (id, on) => {
    const m = payingMap();
    if (on) m[id] = m[id] || Date.now(); else delete m[id];
    store.set(PAYING_KEY, m);
  };
  const payingSince = o => o.status === 'pending' ? payingMap()[o.id] || 0 : 0;
  const minutesSince = s => s ? (Date.now() - orderDate(s).getTime()) / 60e3 : 0;
  const inWork = o => !!payingSince(o) || o.status === 'paid' || o.status === 'processing';

  // Активация на сайте: ход покупателя — «Ждёт активации» (без крутилки), пока покупаем код — всё ещё «Обработка платежа».
  const actTurn = o => actOpen(o) && ACT_TURN.includes(o.act.state) && !actLive(o.act);
  function stHtml(o) {
    if (o.adjustment?.state === 'offered') return '<span class="st act">Нужен ваш ответ</span>';
    if (['refund','refunding'].includes(o.adjustment?.state)) return '<span class="st act">Запрошен возврат</span>';
    const paying = !!payingSince(o) || (actOpen(o) && o.act.state === 'prep');
    if (actTurn(o)) return `<span class="st act">${o.act.kind === 'login' ? 'Нужны почта и пароль' : 'Ждёт активации'}</span>`;
    const label = paying ? (o.winterPrize ? 'Готовим приз' : 'Обработка платежа') : actOpen(o) && o.act.kind !== 'login' ? (o.act.state === 'failed' ? 'Разбираемся' : 'Активация') : o.unpaid ? 'Не оплачен' : ST[o.status] || o.status;
    return `<span class="st ${paying ? 'paying' : o.unpaid ? 'unpaid' : o.status}">${inWork(o) ? '<span class="spinner"></span>' : ''}${label}</span>`;
  }
  // Ход заказа с активацией на сайте: обработка платежа (на деле покупаем код) → активация (вход и подключение) → готово.
  function actTrackHtml(o) {
    const a = o.act, since = payingSince(o), prep = since || a.state === 'prep', acc = actAcc(a), who = actWhoText(a), login = a.kind === 'login';
    const steps = [o.winterPrize ? 'Выдача приза' : 'Обработка платежа', login ? 'Пополнение' : 'Активация', 'Готово'], step = prep ? 0 : 1;
    const note = o.winterPrize && prep ? `Готовим приз. Здесь появится кнопка активации через ${acc}.` : since
      ? (Date.now() - since > 10 * 60e3
        ? `Банк подтверждает платёж дольше обычного. Если деньги уже списались — заказ не потеряется, статус обновится сам. Вопрос можно задать в поддержке, номер заказа ${esc(o.id)}.`
        : 'Банк подтверждает платёж — обычно это занимает до пары минут. Страница обновится сама.')
      : a.state === 'prep' ? (minutesSince(o.statusAt) > 15
        ? 'Обработка платежа занимает больше обычного — мы уже разбираемся. Если есть вопросы, напишите в поддержку.'
        : `Обрабатываем платёж — обычно это до минуты. Потом здесь появится вход в ${acc}.`)
      : login ? (a.state !== 'wait' ? `Данные получили, пополняем <b class="ym-hide-content">${esc(o.account)}</b>. После пополнения заказ станет «Выполнен».`
        : a.error ? esc(a.error) : `Осталось ввести почту и пароль от аккаунта ${esc(acc)} — после этого пополним.`)
      : a.state === 'queued' ? `${a.kind === 'fortnite' ? 'Зачисляем' : 'Подключаем'} на аккаунт <b>${esc(who || acc)}</b> — обычно несколько минут.`
      : a.state === 'review' ? 'Проверяем, что всё подключилось, — иногда это занимает до получаса.'
      : a.state === 'failed' ? `Активация не прошла — мы уже разбираемся. Если есть вопросы, напишите в поддержку, номер заказа ${esc(o.id)}.`
      : a.busy || (a.state === 'confirm' && a.sent && !a.error) ? 'Выполняем шаг активации…'
      : a.state === 'relogin' ? 'Epic Games попросил войти ещё раз — покупка не потеряется.'
      : `Осталось войти в ваш аккаунт ${acc} — подключим сразу.`;
    return `<div class="track"><ol>${steps.map((t, i) => `<li class="${i < step ? 'ok' : i === step ? 'now' : ''}">${
      i < step ? '<svg class="i"><use href="#i-check"/></svg>' : i === step && !actTurn(o) ? '<span class="spinner"></span>' : `<i>${i + 1}</i>`}<span>${t}</span></li>`).join('')}</ol>
      <p class="tr-note">${note}</p>${!prep && ['paid', 'processing'].includes(o.status) && a.state !== 'failed' && (!login || actTurn(o)) ? `<button class="cta act-go" type="button" data-act="${esc(o.id)}">${login ? 'Ввести почту и пароль' : actTurn(o) ? 'Активировать' : 'Открыть активацию'}</button>` : ''}</div>`;
  }
  // Ход заказа: обработка платежа → выдача (пополнение или код) → готово.
  function trackHtml(o) {
    if (!inWork(o)) return '';
    if (o.act) return actTrackHtml(o);
    const g = byId[o.gameId], code = !!g?.recordWarning, since = payingSince(o), step = since ? 0 : 1;
    const steps = o.winterPrize ? ['Приз выбран', 'Выдача приза', 'Готово'] : ['Обработка платежа', code ? 'Выдача кода' : 'Пополнение аккаунта', 'Готово'];
    const note = o.winterPrize ? 'Готовим награду. Статус обновится автоматически.' : since
      ? (Date.now() - since > 10 * 60e3
        ? `Банк подтверждает платёж дольше обычного. Если деньги уже списались — заказ не потеряется, статус обновится сам. Вопрос можно задать в поддержке, номер заказа ${esc(o.id)}.`
        : 'Банк подтверждает платёж — обычно это занимает до пары минут. Страница обновится сама.')
      : minutesSince(o.statusAt) > 15
        ? 'Выдача занимает больше обычного — мы уже разбираемся. Если есть вопросы, напишите в поддержку.'
        : code ? 'Оплата получена. Готовим код — он появится здесь, обычно в течение пары минут.'
        : `Оплата получена. Пополняем <b class="ym-hide-content">${esc(o.account)}</b> — обычно это пара минут.`;
    return `<div class="track"><ol>${steps.map((t, i) => `<li class="${i < step ? 'ok' : i === step ? 'now' : ''}">${
      i < step ? '<svg class="i"><use href="#i-check"/></svg>' : i === step ? '<span class="spinner"></span>' : `<i>${i + 1}</i>`}<span>${t}</span></li>`).join('')}</ol>
      <p class="tr-note">${note}</p></div>`;
  }
  function adjustmentDetails(o) {
    const short = Math.max(0, o.adjustment.amount - (user?.balance || 0));
    const sbp = payFees.find(m => m.method === 'SBP');
    const fee = Math.ceil(short * (sbp?.fee || 0) / 100);
    return { short, fee, sbp: !!sbp || !payMethods, total: short + fee };
  }
  function adjustmentHtml(o) {
    const a = o.adjustment;
    if (a?.state === 'paid' || a?.state === 'returned') return `<div class="track"><p>${a.state === 'paid' ? 'Доплата с баланса' : 'Доплата возвращена на баланс'} · ${rub(a.amount)}</p></div>` + trackHtml(o);
    if (a?.state === 'refund' || a?.state === 'refunding') return `<div class="track"><b>Запрос на возврат ${rub(o.amount)} получен</b>
      <p class="tr-note">Выдачу остановили. Когда возврат подтвердится, здесь изменится статус заказа.</p></div>`;
    if (a?.state !== 'offered') return trackHtml(o);
    const { short, fee, total, sbp } = adjustmentDetails(o);
    const button = (action, text) => `<button type="button" class="btn-line" data-choice="${action}" data-order="${esc(o.id)}" data-version="${esc(a.version)}">${text}</button>`;
    return `<div class="track order-choice">
      <b>Товар подорожал после оплаты</b>
      <p class="tr-note">Вы уже заплатили ${rub(o.amount)}. Товар ещё не выдан. Можно доплатить ${rub(a.amount)} с баланса или запросить полный возврат. Без вашего согласия ничего не спишем.</p>
      ${short && sbp ? `<p class="tr-note">На балансе не хватает ${rub(short)}. Пополнение по СБП с комиссией ${rub(fee)} обойдётся в ${rub(total)}. После пополнения подтвердите доплату отдельно. Неиспользованные средства останутся на балансе.</p>`
        : short ? '<p class="tr-note">Для доплаты пополните баланс магазина.</p>' : ''}
      <div class="choice-buttons">
        ${short ? sbp ? button('topup', 'Пополнить через СБП · ' + rub(total)) : '' : button('accept', 'Доплатить с баланса ' + rub(a.amount))}
        ${button('refund', 'Запросить возврат ' + rub(o.amount))}
      </div></div>`;
  }
  async function answerAdjustment(o, btn) {
    const a = o?.adjustment;
    if (!a || btn.dataset.version !== a.version || a.state !== 'offered') return renderAccount();
    const action = btn.dataset.choice;
    const { short, total } = adjustmentDetails(o);
    if (action === 'accept' && !confirm(`Списать ${rub(a.amount)} с баланса за заказ ${o.id}? Всего за заказ с учётом доплаты — ${rub(o.amount + a.amount)}.`)) return;
    if (action === 'refund' && !confirm(`Остановить выдачу и запросить возврат ${rub(o.amount)} за заказ ${o.id}?`)) return;
    for (const b of btn.parentElement.querySelectorAll('button')) b.disabled = true;
    clearTimeout(accPoll);
    try {
      if (action === 'topup') {
        const r = await API.topup({ amount: short, expectedTotal: total, payMethod: 'SBP', returnTo: '#/account', adjustmentId: o.id, version: a.version });
        if (r.confirmationUrl) { location.href = r.confirmationUrl; return; }
        setBalance(r.balance); toast('Баланс пополнен. Подтвердите доплату в заказе.');
      } else {
        const r = await API.adjustment(o.id, { action, amount: a.amount, version: a.version });
        if (r.balance != null) setBalance(r.balance);
        toast(r.requested ? 'Запрос на возврат принят' : r.changed ? 'Доплата уменьшилась. Проверьте сумму.' : r.paid ? 'Доплата принята' : 'Цена вернулась. Доплата не понадобилась.');
      }
    } catch (e) { toast(e.message); }
    if (!$('#view-account').hidden) renderAccount();
  }
  function orderHtml(o) {
    const g = byId[o.gameId];
    return `<div class="order" data-oid="${esc(o.id)}"${o.winterPrize ? ` data-prize-order="${esc(o.id)}"` : ''}>
            <img src="${g ? icon(g) : 'assets/icon.svg'}" alt="" width="52" height="52">
            <div><b>${esc(o.title)}</b><small>${esc(o.id)} · <span class="ym-hide-content">${esc(o.account)}</span> · ${fmtDate(o.createdAt)}</small>
              ${o.bonus ? `<small>${['refunded','canceled'].includes(o.status)?'Возвращено':o.status==='pending'?'В резерве':'Списано'} бонусами ${rub(o.bonus)}</small>` : ''}
              ${o.winterPrize ? `<small><a href="/new-year#nyHistory">Приз №${o.winterPrize}</a></small>` : ''}</div>
            <span class="sumo">${rub(o.amount + (o.adjustment?.state === 'paid' ? o.adjustment.amount : 0))}</span>
            ${stHtml(o)}
            ${adjustmentHtml(o)}
            ${o.hasCode && !['canceled', 'refunded'].includes(o.status) ? (o.code
              ? `<div class="code-box"><span>Ваш код</span><code class="ym-hide-content">${esc(o.code)}</code><button class="btn-line" data-copy="${esc(o.id)}" type="button">Копировать</button><small>Открыт ${fmtDate(o.codeRevealedAt)}</small></div>`
              : `<div class="code-box locked"><span>Код готов</span><button class="cta" data-reveal="${esc(o.id)}" type="button">Получить код</button><small>${o.winterPrize ? 'Код приза сохранится в этом заказе.' : 'Пока код не открыт, деньги можно вернуть через поддержку.'}</small></div>`) : ''}
            ${o.review ? `<div class="my-rv">${starsHtml(o.review.rating)}${o.review.anonymous && !o.review.hidden ? '<em>анонимно</em>' : ''}<span>${o.review.hidden ? 'Ваш отзыв скрыт модератором' : o.review.text ? esc(o.review.text.length > 90 ? o.review.text.slice(0, 90) + '…' : o.review.text) : 'Ваша оценка'}</span><button type="button" data-review="${esc(o.id)}">Изменить</button></div>${o.review.reply && !o.review.hidden ? rvReplyHtml(o.review.reply, 'my-rv-reply') : ''}` : ''}
            ${askHtml(o)}
            <div class="act">
              ${o.status==='pending' && !o.cartId && o.bonus ? `<button type="button" class="btn-line" data-freebonus="${esc(o.id)}">Отменить и вернуть бонусы</button>` : ''}
              ${o.status === 'pending' && !o.cartId && !payingSince(o) ? `<button class="btn-line" data-pay="${esc(o.id)}" type="button">Оплатить</button>` : ''}
              ${o.unpaid && g ? `<a class="btn-line" href="${esc(PO.gameUrl(g, o.packageId))}">Заказать снова</a>` : ''}
              <a class="btn-line" href="#support" data-chat-link data-chat-order="${esc(o.id)}">Поддержка</a>
            </div>
          </div>`;
  }
  function claimHtml(a) {
    const game = byId[a.gameId];
    const source = a.points ? ' · За ' + a.points.toLocaleString('ru-RU') + ' баллов' : '';
    const status = { review:'На проверке', hold:'Нужны уточнения', issued:'Зачислено',
      returned:a.giftId ? 'Выбор отменён' : 'Баллы возвращены' };
    const next = {
      activation:'После одобрения здесь появится кнопка «Активировать».',
      code:a.quantity > 1 ? 'После одобрения здесь появятся два заказа с кодами.' : 'После одобрения здесь можно будет получить код.',
      bonus:'После одобрения бонусы появятся в профиле.',
      topup:'После одобрения начнём выдачу. Следить за ней можно будет здесь.',
    };
    const hint = a.state === 'review' ? next[a.delivery]
      : a.state === 'hold' ? `${esc(a.note)} <a href="#support" data-chat-link>Связаться с поддержкой</a>`
      : a.state === 'returned' ? `${esc(a.note)} <a href="/new-year#nyHistory">Перейти к наградам</a>`
      : 'Начисление учтено в бонусном балансе.';
    return `<div class="order prize-claim" data-claim-id="${a.id}">
      ${game ? `<img src="${esc(icon(game))}" alt="" width="52" height="52">` : '<span class="claim-icon"><svg class="i" aria-hidden="true"><use href="#i-gift"/></svg></span>'}
      <div class="claim-info">
        <b>${esc(a.title)}</b>
        <small><a href="/new-year#nyHistory">Новогодний приз №${a.id}</a>${source} · ${fmtDate(a.createdAt)}</small>
      </div>
      <span class="st ${pendingClaim(a) ? 'processing' : a.state === 'issued' ? 'done' : ''}">${status[a.state]}</span>
      <div class="claim-hint">${hint}</div>
    </div>`;
  }
  function ordersHtml(orders, claims) {
    if (!orders.length && !claims.length) return `<div class="blank">Заказов пока нет.<br><a class="cta" href="#/">Выбрать игру</a></div>`;
    const groups = new Map();
    for (const o of orders) {
      const key=o.cartId || o.id;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(o);
    }
    // Заявки на проверке идут первыми. Завершённые показываем по дате, не разбивая корзины.
    const rows = [...groups.values()].map(group => ({group, createdAt:group[0].createdAt}));
    if (claims.length) {
      for (const claim of claims) rows.push({claim, createdAt:claim.createdAt, pending:pendingClaim(claim)});
      rows.sort((a,b) => Number(!!b.pending) - Number(!!a.pending) || orderDate(b.createdAt) - orderDate(a.createdAt));
    }
    return rows.map(({group,claim})=>{
      if (claim) return claimHtml(claim);
      const o=group[0];
      if (!o.cartId) return orderHtml(o);
      const waiting=group.every(l=>l.status==='pending') && !group.some(payingSince);
      return `<section class="cart-orders">
        <div class="cart-order">
          <div><b>Корзина · ${o.cartCount} шт.</b><small>${esc(o.cartId)}</small></div>
          <strong>${rub(o.cartTotal)}</strong>
          ${waiting ? `<button type="button" class="btn-line" data-pay="${esc(o.id)}">Оплатить корзину</button>` : ''}
        </div>
        ${group.map(orderHtml).join('')}
      </section>`;
    }).join('');
  }
  let accPoll;
  let autoAct = null; // заказ с активацией на сайте, с оплаты которого вернулся покупатель: окно активации откроем само
  let openAct = null;
  async function renderAccount() {
    const v = $('#view-account');
    clearTimeout(accPoll);
    if (!user) {
      v.innerHTML = `<div class="blank" style="margin-top:32px"><h2 class="h2">Мои покупки</h2><p style="margin-top:8px">Войдите, чтобы видеть свои заказы.</p><button class="cta" id="accLogin" type="button">Войти</button></div>`;
      $('#accLogin').onclick = () => openAuth();
      return;
    }
    // Обработка возврата с платёжной страницы (?paid=VG-... или ?pay_failed=VG-...).
    const qs = new URLSearchParams(location.hash.split('?')[1] || '');
    const paidId = qs.get('paid'), failedId = qs.get('pay_failed');
    const linked = qs.get('linked'), linkErr = qs.get('link_error');
    if (linked || linkErr) {
      history.replaceState(null, '', location.pathname + location.search + '#/account');
      toast(linkErr || `${PROVIDER_NAMES[linked] || linked} привязан — теперь можно входить и через него.`);
      try { user = (await API.me()).user; renderUser(); } catch (e) {}
    }
    if (paidId || failedId) {
      history.replaceState(null, '', location.pathname + location.search + '#/account');
      if (paidId) {
        markPaying(paidId, true);
        autoAct = paidId;
        try {
          const r = await API.syncOrder(paidId);
          if (r.order && r.order.status !== 'pending') markPaying(paidId, false);
          ymPurchase(r.order);
          if (actOpen(r.order)) { openAct = r.order; autoAct = null; }
          const st = r.order?.status;
          if (!openAct) toast(st === 'pending' ? `Платёж по заказу ${paidId} обрабатывается — статус обновится сам`
            : r.order?.unpaid ? `Заказ ${paidId} не оплачен и закрыт. Если деньги списались, напишите в поддержку — вернём.`
            : st === 'canceled' ? `Заказ ${paidId} отменён. Если деньги списались, напишите в поддержку — вернём.`
            : st === 'refunded' ? `По заказу ${paidId} оформлен возврат.`
            : `Оплата по заказу ${paidId} получена!`);
        } catch (e) { toast(`Платёж по заказу ${paidId} обрабатывается — статус обновится сам`); }
      } else if (failedId) {
        markPaying(failedId, false);
        toast(`Оплата по заказу ${failedId} не завершена. Можно попробовать снова.`);
      }
    }
    let orders = [], claims = [], profile = null, provs = {}, bal = null, ref = null;
    const [ro, rp, rv, rb, rr] = await Promise.allSettled([API.orders(), API.profile(), API.providers(), API.balance(), API.ref()]);
    // Пока грузили, сеанс оказался завершён (401): страницу уже перерисовал обработчик выхода.
    if (!user) return;
    if (ro.status === 'fulfilled') {
      orders = ro.value.orders;
      claims = ro.value.winterClaims || [];
    } else toast(ro.reason.message);
    const paidCart = paidId && orders.find(o=>o.id===paidId)?.cartId;
    if (paidCart) ymPurchase(orders.find(o=>o.cartId===paidCart && o.amount>0),orders);
    if (rp.status === 'fulfilled') profile = rp.value;
    if (rv.status === 'fulfilled') provs = rv.value;
    if (rb.status === 'fulfilled') { bal = rb.value; setBalance(bal.balance); }
    if (rr.status === 'fulfilled' && (rr.value.on || rr.value.balance || rr.value.hold)) ref = rr.value;
    refreshOrdersDot(orders, claims);
    const linkedMap = Object.fromEntries((profile?.identities || []).map(i => [i.provider, i]));
    const methodsCount = (profile?.identities || []).length + (profile?.hasPassword ? 1 : 0);
    const PROV_ORDER = ['telegram', 'google', 'discord', 'steam'].filter(p => provs[p] || linkedMap[p]);
    const day = s => fmtDate(s).replace(/,.*$/, '');
    let shown = ordersHtml(orders, claims);
    v.innerHTML = `
      <div class="acc-head">
        <div class="acc-who">
          <label class="ava ava-edit" title="Сменить фото">${avaHtml(user)}<input type="file" id="avaFile" accept="image/png,image/jpeg,image/webp" hidden><span class="ava-cam"><svg class="i"><use href="#i-camera"/></svg></span></label>
          <div class="ym-hide-content"><h1 id="accName">${esc(user.name)}</h1><p>${esc(user.email || 'Аккаунт Vaigame')}</p>
            <div class="acc-links"><button type="button" id="avaPick">${user.avatar ? 'Сменить фото' : 'Загрузить фото'}</button>${user.avatar ? '<button type="button" id="avaDel">Удалить фото</button>' : ''}<button type="button" id="nameEdit">Изменить имя</button></div>
          </div>
        </div>
        <button class="btn-line" id="logout" type="button"><svg class="i" style="vertical-align:-4px;margin-right:6px"><use href="#i-logout"/></svg>Выйти</button>
      </div>
      <div id="accRewards" hidden></div>
      <div id="accBonus">${bonusHtml()}</div>
      ${bal ? `<section class="acc-bal">
        <div class="acc-bal-top">
          <div><span>Баланс</span><b>${rub(bal.balance)}</b></div>
          <div class="acc-bal-act">${topupLimits ? '<button class="cta" id="accTopup" type="button"><svg class="i"><use href="#i-plus"/></svg>Пополнить</button>' : ''}<button class="btn-line" id="accBalAll" type="button">История</button></div>
        </div>
        ${bal.history.length ? `<ul class="bal-hist">${bal.history.slice(0, 3).map(txHtml).join('')}</ul>` : '<p>Операций пока нет.</p>'}
      </section>` : ''}
      ${ref ? `<a class="acc-ref" href="#/invite">
        <span class="acc-ref-ic"><svg class="i"><use href="#i-gift"/></svg></span>
        <div><b>Пригласи друга</b><small>${ref.stats.friends
          ? `${ref.stats.friends} ${plural(ref.stats.friends, 'друг', 'друга', 'друзей')} · заработано ${rub(ref.earned)}${ref.hold ? `, ${rub(ref.hold)} в ожидании` : ''}`
          : `Друзьям — скидка ${fmtPct(ref.friendPct)}, вам — ${fmtPct(ref.pct)} с их покупок`}</small></div>
        <span class="acc-ref-go">${ref.balance ? `<b>${signedRub(ref.balance)}</b>` : ''}<svg class="i"><use href="#i-arrow"/></svg></span>
      </a>` : ''}
      ${profile ? `<section class="sec" style="margin-top:36px">
        <h2 class="h2">Способы входа</h2>
        <p class="sec-sub">Привяжите несколько — тогда войдёте в этот же профиль любым из них.</p>
        <div class="logins">
          ${PROV_ORDER.map(p => {
            const l = linkedMap[p];
            return `<div class="login-row${l ? ' on' : ''}">
              <span class="lg-ic lg-${p}"><svg><use href="#b-${p}"/></svg></span>
              <div><b>${PROVIDER_NAMES[p]}</b><small>${l ? `Привязан ${day(l.linkedAt)}` : 'Не привязан'}</small></div>
              ${l
                ? `<button type="button" class="btn-line" data-unlink="${p}"${methodsCount <= 1 ? ' disabled title="Это единственный способ входа"' : ''}>Отвязать</button>`
                : provs[p] ? `<button type="button" class="cta" data-link="${p}">Привязать</button>` : ''}
            </div>`;
          }).join('')}
          <div class="login-row${profile.hasPassword ? ' on' : ''}">
            <span class="lg-ic lg-mail"><svg class="i"><use href="#i-mail"/></svg></span>
            <div><b>Почта и пароль</b><small class="ym-hide-content">${profile.hasPassword ? esc(user.email) : user.email ? `${esc(user.email)} · пароль не задан` : 'Не задано'}</small></div>
          </div>
        </div>
      </section>` : ''}
      <section class="sec" style="margin-top:36px">
        <h2 class="h2">Мои покупки</h2>
        <div class="orders" id="accOrders">${shown}</div>
      </section>
      ${demo ? '' : `<section class="sec" style="margin-top:36px">
        <h2 class="h2">Мои подписки</h2>
        <div id="watchProfile" class="ym-hide-content">Загружаем…</div>
      </section>`}
      <section class="sec" style="margin-top:36px">
        <h2 class="h2">Устройства</h2>
        <p class="sec-sub">Не узнаёте устройство? Завершите его сеанс.</p>
        <div class="logins" id="accDevices"><p class="note">Загружаем…</p></div>
        <button class="btn-line" id="accEndOthers" type="button" hidden style="margin-top:14px">Завершить другие сеансы</button>
      </section>`;
    if (!demo) StockWatch.profile($('#watchProfile'), toast);
    // Фото: обрезаем по центру в квадрат 256×256 прямо в браузере и отправляем WebP (или JPEG).
    const pickAva = () => $('#avaFile').click();
    $('#avaPick').onclick = pickAva;
    $('#avaFile').onchange = async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      if (f.size > 15 * 1024 * 1024) return toast('Файл больше 15 МБ — выберите поменьше.');
      try {
        const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
        const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Не получилось открыть картинку.')); i.src = src; });
        const side = Math.min(img.naturalWidth, img.naturalHeight), S = 256;
        const c = document.createElement('canvas'); c.width = c.height = S;
        const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
        let data = c.toDataURL('image/webp', 0.86);
        if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', 0.88);
        user = (await API.setAvatar(data)).user;
        renderUser(); renderAccount(); toast('Фото обновлено');
      } catch (ex) { toast(ex.message || 'Не удалось загрузить фото'); }
    };
    if ($('#avaDel')) $('#avaDel').onclick = async () => {
      try { user = (await API.setAvatar(null)).user; renderUser(); renderAccount(); toast('Фото удалено'); } catch (ex) { toast(ex.message); }
    };
    $('#nameEdit').onclick = showNameEdit;
    v.querySelectorAll('[data-link]').forEach(b => (b.onclick = () => {
      if (b.dataset.link === 'telegram' && tgLogin) return tgLogin.open(true);
      b.disabled = true; API.linkStart(b.dataset.link);
    }));
    v.querySelectorAll('[data-unlink]').forEach(b => (b.onclick = async () => {
      const p = b.dataset.unlink;
      if (!confirm(`Отвязать ${PROVIDER_NAMES[p]}? Входить через него в этот профиль больше не получится.`)) return;
      try { await API.unlink(p); toast(`${PROVIDER_NAMES[p]} отвязан`); renderAccount(); } catch (ex) { toast(ex.message); }
    }));
    if ($('#accTopup')) $('#accTopup').onclick = () => showBalance({ returnTo: '#/account' });
    if ($('#accBalAll')) $('#accBalAll').onclick = () => showBalance({ returnTo: '#/account' });
    $('#logout').onclick = async () => { await API.logout().catch(() => {}); user = null; tgLogin?.close(); renderUser(); refreshOrdersDot(); loadHomeReviews(); toast('Вы вышли из аккаунта'); location.hash = '#/'; };
    renderDevices();
    const list = $('#accOrders');
    // Переход из «Моих наград» не подтверждает платёж и не раскрывает код.
    const claimId = qs.get('claim');
    if (claimId && !v.hidden && location.hash === '#/account?claim=' + encodeURIComponent(claimId)) {
      // Заявку могли одобрить между нажатием на ссылку и загрузкой профиля.
      const issued = orders.find(o => o.winterPrize && String(o.winterPrize) === claimId);
      const card = issued ? list.querySelector(`[data-prize-order="${CSS.escape(issued.id)}"]`)
        : list.querySelector(`[data-claim-id="${CSS.escape(claimId)}"]`);
      history.replaceState(null, '', location.pathname + location.search + '#/account');
      card?.scrollIntoView({block:'center',behavior:'instant'});
    }
    const prizeId = qs.get('prize');
    if (prizeId && !paidId && !failedId && !v.hidden && location.hash === '#/account?prize=' + encodeURIComponent(prizeId)) {
      const prize = orders.find(o => o.winterPrize && o.id === prizeId);
      if (prize) {
        history.replaceState(null, '', location.pathname + location.search + '#/account');
        list.querySelector(`[data-prize-order="${CSS.escape(prize.id)}"]`)?.scrollIntoView({block:'center',behavior:'instant'});
        if (actOpen(prize)) showAct(prize);
      }
    }
    const receipt = $('#accRewards');
    // После оплаты страница открыта на заказе, а не сверху: уведомление о наградах стоит сразу под ним.
    const seatReceipt = () => {
      const card = paidId && list.querySelector(`[data-oid="${CSS.escape(paidId)}"]`);
      if (card) (card.closest('.cart-orders') || card).after(receipt);
    };
    seatReceipt();
    const receiptIds = paidCart ? orders.filter(o=>o.cartId===paidCart).map(o=>o.id) : paidId ? [paidId] : [];
    winterUI?.receipt(receipt,receiptIds);
    // Вернулись с оплаты заказа с активацией: сразу окно активации.
    if (openAct) { const oa = orders.find(x => x.id === openAct.id) || openAct; openAct = null; if (actOpen(oa)) showAct(oa); }
    list.addEventListener('click', e => {
      const choice = e.target.closest('[data-choice]');
      if (choice) return answerAdjustment(orders.find(o => o.id === choice.dataset.order), choice);
      const free = e.target.closest('[data-freebonus]');
      if (free) {
        const id = free.dataset.freebonus;
        if (!confirm(`Отменить неоплаченный заказ ${id} и вернуть бонусы? Срок бонусов сохранится. Действующий счёт сначала должен истечь.`)) return;
        free.disabled = true;
        API.releaseBonus(id).then(() => { winterUI?.refresh(); renderAccount(); toast('Бонусы возвращены'); })
          .catch(ex => { free.disabled=false; toast(ex.message); });
        return;
      }
      const b = e.target.closest('[data-pay],[data-reveal],[data-review],[data-copy],[data-act]');
      if (!b) return;
      const find = id => orders.find(o => o.id === id);
      if (b.dataset.act) showAct(find(b.dataset.act));
      else if (b.dataset.pay) showPay(find(b.dataset.pay),orders);
      else if (b.dataset.reveal) showReveal(find(b.dataset.reveal));
      else if (b.dataset.review) showReviewForm(find(b.dataset.review));
      else if (b.dataset.copy) {
        codeOut = b.dataset.copy;
        navigator.clipboard?.writeText(find(b.dataset.copy).code).then(() => toast('Код скопирован'), () => toast('Не удалось скопировать — выделите код вручную'));
      }
    });
    // Обновляем только список заказов: пока платёж обрабатывается — опрашиваем платёжку часто, пока идёт выдача — каждые 5 с.
    const next = () => {
      const paying = orders.filter(o => payingSince(o));
      // Активация ждёт покупателя — опрашивать часто незачем: ход за ним.
      const delay = paying.some(o => Date.now() - payingSince(o) < 2 * 60e3) ? 3000
        : orders.some(o => (o.status === 'paid' || o.status === 'processing') && !actTurn(o)) ? 5000
        : paying.length || claims.some(pendingClaim) ? 10000
        : orders.some(o => actTurn(o)) ? 15000
        : orders.some(o => o.status === 'pending' && minutesSince(o.createdAt) < 180) ? 15000 : 0;
      if (delay) accPoll = setTimeout(tick, delay);
    };
    const tick = async () => {
      if (!location.hash.startsWith('#/account') || !document.body.contains(list)) return;
      if ($('#payModal').hidden) {
        try {
          const paying = orders.filter(o => payingSince(o));
          if (paying.length) await Promise.allSettled(paying.map(o => API.syncOrder(o.id)));
          const { orders:fresh, winterClaims:updatedClaims = [] } = await API.orders();
          if (!list.isConnected || !location.hash.startsWith('#/account')) return;
          const was = new Map(orders.map(o => [o.id, o.status]));
          const wasAct = new Map(orders.map(o => [o.id, o.act?.state]));
          for (const o of fresh) {
            const before = was.get(o.id);
            if (o.status !== 'pending') markPaying(o.id, false);
            if (before === 'pending') ymPurchase(o,fresh);
            // Активация на сайте: покупателю, вернувшемуся с оплаты, как только платёж прошёл, открываем окно активации
            // (там «обработка платежа», пока покупаем код, потом — вход в аккаунт). Остальным — подсказка, что можно активировать.
            if (actOpen(o) && autoAct === o.id) { autoAct = null; showAct(o); continue; }
            const viaLogin = o.act?.kind === 'login';
            if (viaLogin && actTurn(o) && (before === 'pending' || wasAct.get(o.id) === 'queued')) {
              toast(before === 'pending' ? `Заказ ${o.id} оплачен: осталось ввести почту и пароль` : `Заказ ${o.id}: проверьте почту и пароль`);
              continue;
            }
            if (!viaLogin && actOpen(o) && o.act.state !== 'prep' && (wasAct.get(o.id) === 'prep' || before === 'pending')) { toast(`Заказ ${o.id}: можно активировать`); continue; }
            if (!before || before === o.status) continue;
            if (before === 'pending' && (o.status === 'paid' || o.status === 'processing')) toast(o.act ? `Оплата по заказу ${o.id} получена` : `Оплата по заказу ${o.id} получена — начинаем выдачу`);
            else if (o.status === 'done') toast(o.act && !viaLogin ? `Заказ ${o.id} выполнен — всё подключено!` : byId[o.gameId]?.recordWarning ? `Заказ ${o.id}: код готов!` : `Заказ ${o.id} выполнен!`);
          }
          const claimsChanged = JSON.stringify(claims) !== JSON.stringify(updatedClaims);
          orders = fresh;
          claims = updatedClaims;
          if (claimsChanged || fresh.some(o => o.status !== was.get(o.id) && (o.status === 'done' || was.get(o.id) === 'done'))) winterUI?.refresh();
          const html = ordersHtml(orders, claims);
          if (html !== shown) { list.innerHTML = html; shown = html; seatReceipt(); }
          const got = orders.find(o => o.status === 'done' && was.has(o.id) && was.get(o.id) !== 'done');
          if (got) nudgeAsk(got.id);
          refreshOrdersDot(orders, claims);
        } catch (e) {}
      }
      next();
    };
    next();
    // С оплаты и из окна «Готово!» открываем сам заказ, а не верх профиля: там ход выдачи, код и просьба об отзыве.
    const orderId = paidId || qs.get('order');
    if (orderId && !v.hidden && location.hash.startsWith('#/account')) {
      if (!paidId) history.replaceState(null, '', location.pathname + location.search + '#/account');
      list.querySelector(`[data-oid="${CSS.escape(orderId)}"]`)?.scrollIntoView({ block: 'center', behavior: 'instant' });
      nudgeAsk(orderId);
    }
  }

  // ───────── Отзывы ─────────
  const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c; };
  const starsHtml = n => `<span class="stars" aria-label="Оценка ${n} из 5">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`;
  const fmtDay = s => s ? new Date(s.replace(' ', 'T') + (/Z|\+/.test(s) ? '' : 'Z')).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const reviewsById = new Map();
  const rvReplyHtml = (reply, cls = 'rv-reply') => !reply?.text ? '' : `
    <div class="${cls}">
      <div class="rv-reply-head">
        <img src="assets/icon.svg" alt="" width="20" height="20">
        <b>Vaigame</b><span class="rv-mod-badge">Модератор</span>
        ${reply.at ? `<small>${fmtDay(reply.at)}</small>` : ''}
      </div>
      <p class="rv-reply-text">${esc(reply.text)}</p>
    </div>`;
  const rvCard = (r, { showGame = true } = {}) => {
    reviewsById.set(String(r.id), r);
    const g = byId[r.gameId];
    const item = r.title ? r.title.replace(/^[^:]+:\s*/, '') : '';
    return `<article class="rv">
      <div class="rv-top">${starsHtml(r.rating)}<small>${fmtDay(r.createdAt)}</small></div>
      ${r.text ? `<p>${esc(r.text)}</p>` : '<p class="rv-empty">Оценка без комментария</p>'}
      <div class="who"><span class="ava${r.anonymous ? ' ava-anon' : ''}">${r.anonymous ? '<svg class="i"><use href="#i-user"/></svg>' : avaHtml({ name: r.userName, avatar: r.avatar })}</span><div><b>${esc(r.userName)}</b>
        <small>${showGame && g ? `<a ${PO.gameLink(g)}>${esc(g.name)}</a>${item ? ' · ' : ''}` : ''}${esc(item)}</small></div></div>
      ${rvReplyHtml(r.reply)}
      ${user?.isAdmin ? `<div class="rv-mod-act"><button type="button" class="rv-mod-btn" data-mod-reply="${esc(r.id)}">${r.reply ? 'Изменить ответ модератора' : 'Ответить от Vaigame'}</button></div>` : ''}
    </article>`;
  };
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-mod-reply]');
    if (!btn || !user?.isAdmin) return;
    const r = reviewsById.get(String(btn.dataset.modReply));
    if (r) showModReplyForm(r);
  });
  function showModReplyForm(r) {
    const g = byId[r.gameId];
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <h2>Ответ модератора Vaigame</h2>
      <p class="sub-t">${'★'.repeat(r.rating)} · ${esc(r.userName)}${g ? ' · ' + esc(g.name) : ''}</p>
      <blockquote class="rv-quote${r.text ? '' : ' is-empty'}">${r.text ? esc(r.text) : 'Оценка без комментария'}</blockquote>
      <div class="rv-mod-as"><img src="assets/icon.svg" alt="" width="20" height="20"><span>Опубликуется от имени <b>Vaigame</b> <span class="rv-mod-badge">Модератор</span></span></div>
      <label class="field rv-field"><span class="rv-field-head"><span>Текст ответа</span><small id="modReplyCnt">${(r.reply?.text || '').length} / 1000</small></span><textarea id="modReplyText" maxlength="1000" rows="4" placeholder="Поблагодарите за отзыв или помогите решить вопрос...">${esc(r.reply?.text || '')}</textarea></label>
      <p class="note">Ответ появится под отзывом на сайте и в «Моих покупках» у покупателя.</p>
      <p class="err" id="modReplyErr" hidden></p>
      <div class="rv-mod-btns">
        ${r.reply ? '<button class="btn-line rv-mod-del" id="modReplyDel" type="button">Удалить ответ</button>' : ''}
        <button class="cta" id="modReplySave" type="button">${r.reply ? 'Сохранить ответ' : 'Опубликовать ответ'}</button>
      </div>`;
    $('#payModal').hidden = false;
    const ta = $('#modReplyText'), err = $('#modReplyErr');
    ta.oninput = () => { $('#modReplyCnt').textContent = `${ta.value.length} / 1000`; err.hidden = true; };
    setTimeout(() => ta.focus(), 30);
    $('#modReplySave').onclick = async () => {
      const text = ta.value.trim();
      if (!text) { err.textContent = 'Напишите текст ответа.'; err.hidden = false; return; }
      const btn = $('#modReplySave'); btn.disabled = true;
      try {
        await API.admin.updateReview(r.id, { reply: text });
        $('#payModal').hidden = true;
        toast(r.reply ? 'Ответ модератора обновлён' : 'Ответ модератора опубликован');
        refreshReviews();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
    };
    if ($('#modReplyDel')) $('#modReplyDel').onclick = async () => {
      if (!confirm('Удалить ответ модератора с этого отзыва?')) return;
      const btn = $('#modReplyDel'); btn.disabled = true;
      try {
        await API.admin.updateReview(r.id, { reply: '' });
        $('#payModal').hidden = true;
        toast('Ответ модератора удалён');
        refreshReviews();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
    };
  }
  // Отзыв или ответ изменился — обновляем то, что сейчас на экране.
  function refreshReviews() {
    loadHomeReviews();
    if (!$('#view-reviews').hidden) renderReviews();
    if (!$('#view-game').hidden) {
      const gm = curHash().match(/^#\/game\/([\w-]+)/);
      if (gm && byId[gm[1]]) loadGameReviews(byId[gm[1]]);
    }
    if (!$('#view-account').hidden) renderAccount();
  }
  const rvTagText = r => `${r.avg.toFixed(1).replace('.', ',')} ★ · ${r.total} ${plural(r.total, 'отзыв', 'отзыва', 'отзывов')}`;
  const rvEmpty = (what = '') => `<div class="rv rv-cta"><b>Пока нет отзывов${what}</b><p>Оставить отзыв можно в «Моих покупках», когда заказ выполнен. Ваш может стать первым!</p><a class="btn-line" href="#/account">Мои покупки</a></div>`;

  // Пока отзывов нет, блоков на главной и на страницах игр тоже нет: «Пока нет отзывов» только отпугивает нового покупателя.
  // Раздел «Отзывы» в меню остаётся, первый же отзыв вернёт блоки сам.
  async function loadHomeReviews() {
    const sec = $('#reviews'); if (!sec || LAND) return;
    let r;
    try { r = await API.reviews({ limit: 6 }); } catch (e) { return; }
    sec.hidden = !r.total;
    if (!r.total) return;
    $('#rvTag').hidden = false; $('#rvTag').textContent = rvTagText(r);
    $('#homeReviews').innerHTML = r.reviews.map(x => rvCard(x)).join('');
  }

  async function loadGameReviews(g) {
    const box = $('#gReviews'); if (!box) return;
    let r;
    try { r = await API.reviews({ game: g.id, limit: 6 }); } catch (e) { return; }
    if (!box.isConnected) return;
    box.hidden = !r.total;
    if (r.total) box.innerHTML = `
      <div class="sec-head"><h2 class="h2">Отзывы о ${esc(g.name)}${r.total ? `<span class="tag">${rvTagText(r)}</span>` : ''}</h2>${r.total > r.reviews.length ? `<a class="more" href="#/reviews?game=${esc(g.id)}">Все отзывы →</a>` : ''}</div>
      <div class="reviews">${r.reviews.map(x => rvCard(x, { showGame: false })).join('')}</div>`;
  }

  async function renderReviews() {
    const v = $('#view-reviews');
    const qs = new URLSearchParams(location.hash.split('?')[1] || '');
    const game = byId[qs.get('game')] ? qs.get('game') : '';
    const cat = !game && catalog.categories.some(c => c.id === qs.get('cat')) ? qs.get('cat') : '';
    const filter = game ? { game } : cat ? { cat } : {};
    const cats = catalog.categories.filter(c => games.some(g => g.cat === c.id && !g.partner));
    v.innerHTML = `
      <div class="rv-page">
        <h1 class="page-h1">Отзывы${game ? ` о ${esc(byId[game].name)}` : ''}</h1>
        <div class="rv-sum" id="rvSum"></div>
        <div class="chips rv-chips">
          <a class="chip${!game && !cat ? ' on' : ''}" href="#/reviews">Все</a>
          ${cats.map(c => `<a class="chip${cat === c.id ? ' on' : ''}" href="#/reviews?cat=${esc(c.id)}">${esc(c.name)}</a>`).join('')}
          ${game ? `<a class="chip on" href="#/reviews">${esc(byId[game].name)} ✕</a>` : ''}
        </div>
        <div class="reviews rv-list" id="rvList"></div>
        <button class="btn-line rv-more" id="rvMore" type="button" hidden>Показать ещё</button>
      </div>`;
    let offset = 0;
    const more = async first => {
      const btn = $('#rvMore'); btn.disabled = true;
      let r;
      try { r = await API.reviews({ ...filter, limit: 12, offset }); } catch (e) { toast(e.message); btn.disabled = false; return; }
      if (!$('#rvList')) return;
      if (first) {
        $('#rvSum').innerHTML = r.total ? `
          <div class="rv-avg"><b>${r.avg.toFixed(1).replace('.', ',')}</b>${starsHtml(Math.round(r.avg))}<small>${r.total} ${plural(r.total, 'отзыв', 'отзыва', 'отзывов')}</small></div>
          <div class="rv-bars">${[5, 4, 3, 2, 1].map(n => `<div class="rv-bar"><span>${n} ★</span><i><b style="width:${Math.round(r.dist[n] / r.total * 100)}%"></b></i><span>${r.dist[n]}</span></div>`).join('')}</div>` : '';
        $('#rvList').innerHTML = r.reviews.length ? '' : rvEmpty(game ? ` о ${esc(byId[game].name)}` : cat ? ' в этой категории' : '');
      }
      $('#rvList').insertAdjacentHTML('beforeend', r.reviews.map(x => rvCard(x)).join(''));
      offset += r.reviews.length;
      btn.hidden = offset >= r.total; btn.disabled = false;
    };
    $('#rvMore').onclick = () => more(false);
    more(true);
  }

  // Отзыв к выполненному заказу: звёзды + необязательный комментарий.
  function showReviewForm(order, picked) {
    let rating = picked || order.review?.rating || 0;
    const HINT = ['', 'Плохо', 'Так себе', 'Нормально', 'Хорошо', 'Отлично'];
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <h2>${order.review ? 'Изменить отзыв' : 'Оставить отзыв'}</h2>
      <p class="sub-t">${esc(order.title)} · заказ <b>${esc(order.id)}</b></p>
      <div class="star-pick" id="starPick" role="radiogroup" aria-label="Оценка">${[1, 2, 3, 4, 5].map(i => `<button type="button" data-r="${i}" role="radio" aria-label="${i} из 5">★</button>`).join('')}<span id="starHint"></span></div>
      <label class="field rv-field"><span>Комментарий — необязательно</span><textarea id="rvText" maxlength="1000" rows="4" placeholder="Как всё прошло? Быстро ли пришло?">${esc(order.review?.text || '')}</textarea></label>
      <label class="rv-anon"><input type="checkbox" id="rvAnon"${order.review?.anonymous ? ' checked' : ''}><span>Оставить анонимно</span></label>
      <p class="note" id="rvNote"></p>
      <p class="err" id="rvErr" hidden></p>
      <button class="cta" id="rvSend" type="button" style="width:100%;margin-top:14px">Опубликовать</button>
      ${codeWaits(order) && $('#view-account').hidden ? `<a class="btn-line" href="#/account?order=${encodeURIComponent(order.id)}" data-close style="display:block;text-align:center;margin-top:10px">Сначала получить код</a>` : ''}`;
    const paint = n => {
      $$('#starPick [data-r]').forEach(b => { b.classList.toggle('on', +b.dataset.r <= n); b.setAttribute('aria-checked', +b.dataset.r === rating); });
      $('#starHint').textContent = HINT[n] || 'Поставьте оценку';
    };
    $$('#starPick [data-r]').forEach(b => {
      b.onmouseenter = () => paint(+b.dataset.r);
      b.onclick = () => { rating = +b.dataset.r; paint(rating); $('#rvErr').hidden = true; };
    });
    $('#starPick').onmouseleave = () => paint(rating);
    paint(rating);
    // Подпись под формой говорит, как отзыв подпишут: именем из профиля или «Анонимный покупатель».
    const anonNote = () => {
      $('#rvNote').textContent = 'Отзыв увидят все: на странице игры и в общем списке. ' + ($('#rvAnon').checked
        ? 'Вместо имени и фото будет «Анонимный покупатель». Поддержка видит, к какому заказу отзыв.'
        : 'Имя и фото — из вашего профиля.');
    };
    $('#rvAnon').onchange = anonNote;
    anonNote();
    $('#payModal').hidden = false;
    if (picked) $(`#starPick [data-r="${picked}"]`).focus({ preventScroll: true });
    $('#rvSend').onclick = async () => {
      if (!rating) { $('#rvErr').textContent = 'Поставьте оценку от 1 до 5 звёзд.'; $('#rvErr').hidden = false; return; }
      const btn = $('#rvSend'); btn.disabled = true;
      try {
        await API.reviewOrder(order.id, rating, $('#rvText').value, $('#rvAnon').checked);
        toast('Спасибо за отзыв!');
        refreshReviews();
        if ($('#payModal').hidden || !btn.isConnected) return; // пока отправляли, форму закрыли: остаёмся там, где покупатель
        $('#payModal').hidden = true;
        // Оценили в окне «Готово!», а код ещё не забрали: сразу открываем заказ с кодом.
        if (codeWaits(order) && $('#view-account').hidden) location.hash = '#/account?order=' + encodeURIComponent(order.id);
      } catch (ex) { $('#rvErr').textContent = ex.message; $('#rvErr').hidden = false; btn.disabled = false; }
    };
  }

  // ───────── Пригласи друга ─────────
  const REF_TX = { reward: 'Покупка друга', reversal: 'Заказ друга вернули', transfer: 'Перевод на баланс сайта', withdraw: 'Заявка на вывод',
    withdraw_back: 'Возврат по заявке', admin: 'Корректировка' };
  const WD_ST = { pending: 'На проверке', processing: 'Выплачиваем', paid: 'Выплачено', rejected: 'Отклонено', canceled: 'Отменено' };
  const signedRub = n => (n < 0 ? '−' : '') + rub(Math.abs(n));
  const dayMonth = s => s ? new Date(s.replace(' ', 'T') + (/Z|\+/.test(s) ? '' : 'Z')).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '';
  const daysText = n => `${n} ${plural(n, 'день', 'дня', 'дней')}`;
  const afterDone = n => n ? `через ${daysText(n)} после выполнения заказа` : 'сразу после выполнения заказа';
  // Условия: у вошедшего — его личные (у блогера процент и скидка друзьям могут быть свои), у гостя — общие.
  const refTermsOf = d => d ? { pct: d.pct, discPct: d.friendPct, discMax: d.friendMax, holdDays: d.holdDays, off: d.gamesOff }
    : { pct: refTerms.pct, discPct: refTerms.discPct, discMax: refTerms.discMax, holdDays: refTerms.holdDays, off: refTerms.gamesOffNames || [] };
  function invHeroHtml(t, d) {
    return `<section class="inv-hero">
        <h1>${fmtPct(t.pct)} с&nbsp;покупок друзей</h1>
        <p>Отправьте другу ссылку. Он получит скидку ${fmtPct(t.discPct)} на первую покупку (до ${rub(t.discMax)}). Вы будете получать вознаграждение за каждую его покупку без ограничения по времени.</p>
        ${!d ? '<button class="cta" id="invLogin" type="button">Войти и получить ссылку <svg class="i"><use href="#i-arrow"/></svg></button>'
          : d.on ? `<div class="inv-link">
            <label for="invLink">Ваша ссылка</label>
            <div class="inv-copy"><input id="invLink" readonly value="${esc(d.shortLink)}"><button class="cta" type="button" data-copy-ref="link">Копировать</button></div>
            <div class="inv-share">
              <span>Код: <b>${esc(d.code)}</b> <button type="button" data-copy-ref="code">скопировать</button></span>
              <a href="https://t.me/share/url?url=${encodeURIComponent(d.shortLink)}&text=${encodeURIComponent(`Донат в игры на Vaigame: по моей ссылке скидка ${fmtPct(t.discPct)} на первую покупку`)}" target="_blank" rel="noopener"><svg><use href="#b-telegram"/></svg>Telegram</a>
              <a href="https://vk.com/share.php?url=${encodeURIComponent(d.shortLink)}" target="_blank" rel="noopener">ВКонтакте</a>
              ${navigator.share ? '<button type="button" id="invShare">Ещё…</button>' : ''}
            </div>
          </div>`
          : `<p class="inv-off">${refTerms ? 'Программа для вашего аккаунта отключена. Если это ошибка, напишите в поддержку.' : 'Программа «Пригласи друга» сейчас не действует.'}</p>`}
      </section>`;
  }
  function invStepsHtml(t) {
    return `<section class="sec inv-how">
        <h2 class="h2">Как это работает</h2>
        <ol class="inv-steps">
          <li><i>1</i><b>Поделитесь ссылкой</b><span>Или кодом: друг введёт его в поле «Промокод» при покупке.</span></li>
          <li><i>2</i><b>Друг покупает со скидкой</b><span>${fmtPct(t.discPct)} на первую покупку, но не больше ${rub(t.discMax)}.</span></li>
          <li><i>3</i><b>Вы получаете ${fmtPct(t.pct)}</b><span>С каждой покупки друга. Деньги придут на реферальный баланс ${afterDone(t.holdDays)}.</span></li>
        </ol>
        <ul class="inv-rules">
          <li>Друг — новый покупатель: у него ещё не было оплаченных заказов на Vaigame.</li>
          ${t.off.length ? `<li>На ${esc(t.off.join(', '))} скидка и начисления не действуют.</li>` : ''}
          <li>Промокод и скидка друга не складываются. Если друг оплатил заказ с промокодом, вы всё равно получите свой процент.</li>
          <li>Если заказ друга вернули, начисление за него отменяется.</li>
          <li>Реферальный баланс можно перевести на баланс сайта и оплачивать им заказы.</li>
        </ul>
        <a class="legal-link inv-legal" href="legal.html#referral" target="_blank">Полные правила программы</a>
      </section>`;
  }
  async function renderInvite() {
    const v = $('#view-invite');
    if (!user) {
      if (!refTerms) { v.innerHTML = `<div class="blank" style="margin-top:32px"><h2 class="h2">Пригласи друга</h2><p style="margin-top:8px">Программа сейчас не действует.</p></div>`; return; }
      const t = refTermsOf(null);
      v.innerHTML = invHeroHtml(t, null) + invStepsHtml(t);
      $('#invLogin').onclick = () => openAuth('Войдите, чтобы получить свою ссылку.', () => route());
      return;
    }
    if (!v.querySelector('.inv-hero')) v.innerHTML = '<p class="note" style="margin-top:32px">Загружаем…</p>';
    let d;
    try { d = await API.ref(); } catch (ex) { v.innerHTML = `<div class="blank" style="margin-top:32px">${esc(ex.message)}</div>`; return; }
    if (!user || v.hidden) return;
    const t = refTermsOf(d);
    // Деньги на реферальном балансе — пользователя: при общем выключении программы их можно перевести и вывести,
    // нельзя только если программу выключили лично ему (frozen).
    const openWd = d.blogger && d.withdrawals.some(w => w.status === 'pending' || w.status === 'processing');
    const canWithdraw = d.blogger && !d.frozen && !openWd && d.balance >= d.minWithdraw;
    v.innerHTML = `
      ${invHeroHtml(t, d)}
      ${d.invitedBy ? `<p class="inv-from">Вы пришли по приглашению (код ${esc(d.invitedBy.code)}).${d.invitedBy.discountLeft ? ` Скидка ${fmtPct(refOffer?.pct ?? t.discPct)} на первую покупку ждёт вас — применится сама при оформлении.` : ''}</p>` : ''}
      <div class="inv-grid">
        <section class="inv-bal">
          <span>Реферальный баланс</span>
          <b class="${d.balance < 0 ? 'neg' : ''}">${signedRub(d.balance)}</b>
          ${d.hold ? `<p>Ещё ${rub(d.hold)} придут позже — ${d.holdDays ? afterDone(d.holdDays) : 'даты ниже'}.</p>` : ''}
          ${d.balance < 0 ? '<p>Минус появился из-за возврата заказа друга — его покроют следующие начисления.</p>' : ''}
          <div class="inv-act">
            <button class="cta" id="invTransfer" type="button"${!d.frozen && d.balance > 0 ? '' : ' disabled'}>На баланс сайта</button>
            ${d.blogger ? `<button class="btn-line" id="invWithdraw" type="button"${canWithdraw ? '' : ' disabled'}>Вывести</button>` : ''}
          </div>
          <small>${[`Всего заработано ${rub(d.earned)}`, d.blogger && d.paidOut ? `выплачено ${rub(d.paidOut)}` : '',
            openWd ? 'новый вывод — после того, как обработают заявку' : d.blogger && !d.frozen && d.balance < d.minWithdraw ? `вывод — от ${rub(d.minWithdraw)}` : ''].filter(Boolean).join(' · ')}</small>
        </section>
        <section class="inv-stats">
          <div><b>${d.stats.clicks.toLocaleString('ru-RU')}</b><span>${plural(d.stats.clicks, 'переход', 'перехода', 'переходов')} по ссылке</span></div>
          <div><b>${d.stats.friends.toLocaleString('ru-RU')}</b><span>${plural(d.stats.friends, 'друг пришёл', 'друга пришли', 'друзей пришли')}</span></div>
          <div><b>${d.stats.buyers.toLocaleString('ru-RU')}</b><span>${plural(d.stats.buyers, 'друг купил', 'друга купили', 'друзей купили')}</span></div>
          <div><b>${rub(d.earned)}</b><span>заработано</span></div>
        </section>
      </div>
      ${d.holdList.length ? `<section class="sec inv-sec">
        <h2 class="h2">Скоро зачислим</h2>
        <ul class="bal-hist inv-list">${d.holdList.map(h => `<li><div><b>${esc(h.friend)}</b><small>зачислим ${dayMonth(h.availableAt)}</small></div><em>+${rub(h.amount)}</em></li>`).join('')}</ul>
      </section>` : ''}
      ${d.blogger && d.withdrawals.length ? `<section class="sec inv-sec">
        <h2 class="h2">Заявки на вывод</h2>
        <div class="inv-wd">${d.withdrawals.map(w => `<div class="inv-wd-row">
          <div><b>${rub(w.amount)} · ${esc(w.method)}</b><small>${esc(w.id)} · ${fmtDate(w.createdAt)} · ${esc(w.details)}</small>${w.note ? `<small class="wd-note">${w.status === 'rejected' ? 'Причина' : 'Комментарий'}: ${esc(w.note)}</small>` : ''}</div>
          <span class="st wd-${w.status}">${WD_ST[w.status] || w.status}</span>
          ${w.status === 'pending' ? `<button type="button" class="btn-line" data-wd-cancel="${esc(w.id)}">Отменить</button>` : ''}
        </div>`).join('')}</div>
      </section>` : ''}
      <section class="sec inv-sec">
        <h2 class="h2">Друзья</h2>
        ${d.friends.length ? `<div class="inv-friends">${d.friends.map(f => `<div><b>${esc(f.name)}</b><small>с ${dayMonth(f.joinedAt)}</small><span>${f.buys ? `${f.buys} ${plural(f.buys, 'покупка', 'покупки', 'покупок')} · +${rub(f.earned)}` : 'покупок пока нет'}</span></div>`).join('')}</div>`
          : '<p class="sec-sub">Пока никого. Друг появится здесь, когда зарегистрируется по вашей ссылке или введёт ваш код при покупке.</p>'}
      </section>
      ${d.history.length ? `<section class="sec inv-sec">
        <h2 class="h2">История</h2>
        <ul class="bal-hist inv-list">${d.history.map(h => `<li><div><b>${esc(REF_TX[h.kind] || 'Операция')}${h.friend ? ` <span>${esc(h.friend)}</span>` : ''}${h.ref ? ` <span>${esc(h.ref)}</span>` : ''}</b><small>${esc([h.kind === 'admin' || h.kind === 'withdraw_back' ? h.note : '', fmtDate(h.at)].filter(Boolean).join(' · '))}</small></div><em class="${h.amount > 0 ? 'in' : 'out'}">${h.amount > 0 ? '+' : '−'}${rub(Math.abs(h.amount))}</em></li>`).join('')}</ul>
      </section>` : ''}
      ${invStepsHtml(t)}`;
    v.querySelectorAll('[data-copy-ref]').forEach(b => (b.onclick = () => {
      const link = b.dataset.copyRef === 'link';
      navigator.clipboard?.writeText(link ? d.shortLink : d.code).then(() => toast(link ? 'Ссылка скопирована' : 'Код скопирован'), () => toast('Не удалось скопировать — выделите вручную'));
    }));
    if ($('#invLink')) $('#invLink').onfocus = e => e.target.select();
    if ($('#invShare')) $('#invShare').onclick = () => navigator.share({ url: d.shortLink, text: `Донат в игры на Vaigame: по моей ссылке скидка ${fmtPct(t.discPct)} на первую покупку` }).catch(() => {});
    $('#invTransfer').onclick = () => showRefTransfer(d);
    if ($('#invWithdraw')) $('#invWithdraw').onclick = () => showRefWithdraw(d);
    v.querySelectorAll('[data-wd-cancel]').forEach(b => (b.onclick = async () => {
      if (!confirm('Отменить заявку? Сумма вернётся на реферальный баланс.')) return;
      b.disabled = true;
      try { await API.refCancelWithdrawal(b.dataset.wdCancel); toast('Заявка отменена, сумма вернулась на реферальный баланс'); } catch (ex) { toast(ex.message); }
      renderInvite();
    }));
  }
  // Перевод на баланс сайта: только в эту сторону. Ключ повтора не даст перевести дважды при двойном нажатии.
  function showRefTransfer(d) {
    const key = newReqKey();
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <h2>На баланс сайта</h2>
      <p class="sub-t">Балансом сайта можно оплачивать заказы без комиссии. Перевод в одну сторону: вернуть деньги на реферальный баланс не получится.</p>
      <label class="field"><span>Сумма, до ${rub(d.balance)}</span><input id="rtAmount" inputmode="numeric" autocomplete="off" value="${d.balance}"></label>
      <p class="err" id="rtErr" hidden></p>
      <button class="cta" id="rtGo" type="button"></button>`;
    $('#payModal').hidden = false;
    const val = () => parseInt($('#rtAmount').value.replace(/\D/g, ''), 10) || 0;
    const sync = () => { const a = val(); $('#rtGo').textContent = `Перевести ${rub(a)}`; $('#rtGo').disabled = !(a >= 1 && a <= d.balance); $('#rtErr').hidden = true; };
    $('#rtAmount').addEventListener('input', sync);
    $('#rtAmount').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('#rtGo').disabled) $('#rtGo').click(); });
    $('#rtGo').onclick = async () => {
      const btn = $('#rtGo'); btn.disabled = true;
      try {
        const r = await API.refTransfer({ amount: val(), reqKey: key });
        setBalance(r.balance);
        $('#payModal').hidden = true;
        toast(`Готово: ${rub(val())} на балансе сайта`);
        renderInvite();
      } catch (ex) { $('#rtErr').textContent = ex.message; $('#rtErr').hidden = false; btn.disabled = false; }
    };
    sync();
    setTimeout(() => $('#rtAmount').select(), 30);
  }
  // Заявка блогера на вывод: сумма сразу уходит с реферального баланса, выплачивает администратор вручную.
  function showRefWithdraw(d) {
    const key = newReqKey();
    let method = d.methods[0]?.id || '';
    const hintOf = id => d.methods.find(m => m.id === id)?.hint || 'Реквизиты для перевода';
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <h2>Вывод денег</h2>
      <p class="sub-t">Доступно ${rub(d.balance)}. Вывод — от ${rub(d.minWithdraw)} (это $${d.minUsd} по текущему курсу).</p>
      <label class="field"><span>Сумма</span><input id="rwAmount" inputmode="numeric" autocomplete="off" value="${d.balance}"></label>
      ${d.methods.length > 1 ? `<div class="bal-pay" id="rwMethod">${d.methods.map(m => `<button type="button" data-m="${esc(m.id)}"${m.id === method ? ' class="on"' : ''}>${esc(m.name)}</button>`).join('')}</div>` : ''}
      <label class="field"><span id="rwDetLbl">${esc(d.methods.length === 1 ? `${d.methods[0].name}: ${hintOf(method).toLowerCase()}` : hintOf(method))}</span><input id="rwDetails" autocomplete="off" maxlength="300"></label>
      <p class="note">Сумма сразу спишется с реферального баланса, деньги переводим вручную. Пока заявку не взяли в работу, её можно отменить. Если отклоним — сумма вернётся на баланс.</p>
      <p class="err" id="rwErr" hidden></p>
      <button class="cta" id="rwGo" type="button">Отправить заявку</button>`;
    $('#payModal').hidden = false;
    if ($('#rwMethod')) $('#rwMethod').onclick = e => {
      const b = e.target.closest('[data-m]'); if (!b) return;
      method = b.dataset.m;
      $$('#rwMethod button').forEach(x => x.classList.toggle('on', x === b));
      $('#rwDetLbl').textContent = hintOf(method);
    };
    $('#rwGo').onclick = async () => {
      const amount = parseInt($('#rwAmount').value.replace(/\D/g, ''), 10) || 0, err = $('#rwErr');
      err.hidden = true;
      if (amount < d.minWithdraw) { err.textContent = `Вывод — от ${rub(d.minWithdraw)}.`; err.hidden = false; return; }
      if (amount > d.balance) { err.textContent = `Доступно ${rub(d.balance)}.`; err.hidden = false; return; }
      if ($('#rwDetails').value.trim().length < 5) { err.textContent = 'Укажите реквизиты для перевода.'; err.hidden = false; $('#rwDetails').focus(); return; }
      const btn = $('#rwGo'); btn.disabled = true;
      try {
        await API.refWithdraw({ amount, method, details: $('#rwDetails').value, reqKey: key });
        $('#payModal').hidden = true;
        toast('Заявка на вывод отправлена');
        renderInvite();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
    };
    setTimeout(() => $('#rwDetails').focus(), 30);
  }

  // ───────── Роутинг ─────────
  function packageUrl(path, pkg) {
    const url = new URL(location.href);
    url.pathname = path;
    url.hash = '';
    if (pkg) url.searchParams.set('p', pkg);
    else url.searchParams.delete('p');
    return url;
  }
  let keep = !!LAND; // первый показ страницы игры, которую нарисовал сервер: её уже могли листать, наверх не прыгаем
  function route() {
    // Старые закладки, возвраты из авторизации и с оплаты баланса используют #/game/<id>.
    // Сохраняем метки визита. Результат оплаты обрабатывает один раз уже страница игры.
    const old = location.hash.match(/^#\/game\/([\w-]+)(?:\?(.*))?$/);
    const path = old && PO.gamePath(old[1]);
    if (old && !path && !demo && !byId[old[1]] && !LAND && !NY) {
      const hash = location.hash;
      API.stockTarget(old[1], '').then(({ item }) => {
        if (item && location.hash === hash) location.replace(packageUrl(item.path, new URLSearchParams(old[2]).get('p')));
      }).catch(() => {});
    }
    if (path) {
      const qs = new URLSearchParams(old[2]);
      const url = packageUrl(path, qs.get('p'));
      if (LAND !== old[1]) {
        if (qs.has('topup') || qs.has('topup_failed')) url.hash = location.hash;
        location.replace(url);
        return;
      }
      takeTopupReturn();
      history.replaceState(null, '', url);
    } else takeTopupReturn();
    const h = curHash();
    // Старые ссылки и программные переходы из заданий и профиля.
    if ((NY || LAND) && h === '#/') { location.replace('/'); return; }
    // Корзина и личный кабинет принадлежат главной странице. Не меняем путь документа
    // игры через replaceState: после возврата по истории у экрана оказался бы чужой адрес.
    if (LAND && location.hash) { location.replace('/' + location.hash); return; }
    if (h.startsWith('#/login-admin')) {
      if (user) { location.replace('admin.html'); return; }
      openAuth('Войдите заново, и сразу откроется админка.', () => location.replace('admin.html'));
    }
    const m = h.match(/^#\/game\/([\w-]+)/);
    if (h === '#/winter' && !NY && window.createWinterUI) { location.replace('/new-year'); return; }
    const showWinter = NY && (h === '#/winter' || (!h.startsWith('#/') && NY.contains(document.getElementById(h.slice(1)))));
    const view = showWinter ? 'winter' : h === '#/cart' && cart ? 'cart' : m && ((WAITING && m[1] === LAND) || (byId[m[1]] && !byId[m[1]].partner)) ? 'game' : h.startsWith('#/account') ? 'account' : h.startsWith('#/reviews') ? 'reviews' : h.startsWith('#/invite') ? 'invite' : 'home';
    if (NY) NY.hidden = !showWinter;
    $('#view-home').hidden = view !== 'home';
    $('#view-game').hidden = view !== 'game';
    $('#view-cart').hidden = view !== 'cart';
    cart?.route(view);
    $('#view-account').hidden = view !== 'account';
    $('#view-reviews').hidden = view !== 'reviews';
    $('#view-invite').hidden = view !== 'invite';
    showDue();
    if (view === 'reviews') renderReviews();
    if (view === 'invite') renderInvite();
    setMenu(false);
    $$('#nav a[data-nav]').forEach(a => {
      a.classList.toggle('active', a.dataset.nav === view);
      if (a.dataset.nav === view) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (view !== 'account') clearTimeout(accPoll);
    if (view === 'game' && WAITING) StockWatch.waiting(LAND, user, toast);
    else if (view === 'game') renderGame(byId[m[1]]);
    if (view === 'account') renderAccount();
    if (!keep) {
      closeSearch();
      if (view !== 'home' || h === '#/') window.scrollTo(0, 0);
    }
    keep = false;
    if (view === 'home' && (h === '#games' || h === '#faq')) {
      if (h === '#games') PO.showAll(true);
      document.getElementById(h.slice(1))?.scrollIntoView();
    }
    // Страница, которую отдал сервер (главная или страница игры), — с её заголовком для поиска и блоком «как купить».
    winterUI?.route(view, h);
    const own = view === 'winter' || (view === 'game' && !location.hash && m[1] === LAND) || (view === 'home' && !LAND && !NY);
    const seo = $('#seo');
    if (seo) seo.hidden = !(seo.dataset.for === 'game:' + LAND && view === 'game' && m[1] === LAND);
    document.title = own ? BOOT_TITLE : view === 'cart' ? 'Корзина — Vaigame' : view === 'game' ? `${byId[m[1]].name}: ${byId[m[1]].cur} — купить в Vaigame` : view === 'account' ? 'Мои покупки — Vaigame' : view === 'reviews' ? 'Отзывы покупателей — Vaigame' : view === 'invite' ? 'Пригласи друга — Vaigame' : 'Vaigame — донат в игры: робуксы, UC, пополнение Steam';
  }
  // Смена имени в профиле — своё окно вместо системного prompt().
  function showNameEdit() {
    $('#payBody').innerHTML = `
      <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>
      <h2>Как вас называть?</h2>
      <p class="sub-t">Имя или ник видно в профиле и в ваших отзывах. Отзыв можно оставить и анонимно.</p>
      <form id="nameForm" novalidate>
        <label class="field"><span>Имя или ник</span><input id="nameInput" maxlength="40" autocomplete="nickname" spellcheck="false" value="${esc(user.name || '')}"></label>
        <p class="err" id="nameErr" hidden></p>
        <div class="dlg-btns"><button type="button" class="btn-line" data-close>Отмена</button><button class="cta" type="submit" id="nameSave">Сохранить</button></div>
      </form>`;
    $('#payModal').hidden = false;
    const inp = $('#nameInput'), err = $('#nameErr');
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
    inp.oninput = () => { err.hidden = true; };
    $('#nameForm').onsubmit = async e => {
      e.preventDefault();
      const name = inp.value.replace(/\s+/g, ' ').trim();
      if (name === user.name) { $('#payModal').hidden = true; return; }
      if (name.length < 2) { err.textContent = 'Имя — от 2 символов.'; err.hidden = false; inp.focus(); return; }
      const btn = $('#nameSave'); btn.disabled = true;
      try {
        user = (await API.setName(name)).user;
        $('#payModal').hidden = true;
        renderUser(); renderAccount(); toast('Имя изменено');
      } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
    };
  }
  // Переход на другую страницу закрывает окно оплаты, баланса или «Оплачено!» (и его опрос заказов).
  window.addEventListener('hashchange', () => { $('#payModal').hidden = true; route(); });
  // Сеанс завершили (выход на другом устройстве, админ, истёк срок): показываем гостя и останавливаем опросы.
  window.addEventListener('vaigame:signedout', () => {
    if (!user) return;
    user = null; clearTimeout(accPoll);
    $('#payModal').hidden = true;
    tgLogin?.close();
    renderUser(); refreshOrdersDot();
    toast('Сеанс завершён. Войдите снова.');
    if (location.hash.startsWith('#/account') || location.hash.startsWith('#/invite')) route();
  });

  const me = await meReady;
  user = me.user || null;
  await configReady;
  renderUser();
  setDue(me.due);
  refreshOrdersDot();
  const form = draft();
  if (!(await handleAuthReturn())) { route(); flushPendingGameRequest(); telegramReturn(form); }
  backFromBank(performance.getEntriesByType('navigation')[0]?.type === 'back_forward');
  loadHomeReviews();
  window.VGEarlyTap?.(!user);
  if (document.activeElement === q) search(); // начал искать раньше, чем загрузились скрипты
})();
