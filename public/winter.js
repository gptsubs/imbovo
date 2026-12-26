'use strict';
// Календарь, состав подарков и начисления приходят с сервера.
// Браузер отвечает за показ условий, выбор и независимую проверку открытия.
window.createWinterUI = function({ byId, toast, login, telegram, wallet, onAward }) {
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const NB = ' ';
  const num = n => Math.round(n).toLocaleString('ru-RU');
  const rub = n => num(n) + NB + '₽';
  const dec = (n, d = 1) => n.toLocaleString('ru-RU', { maximumFractionDigits: d });
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pl = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };
  const ptsW = n => pl(n, 'балл', 'балла', 'баллов');
  const keyW = n => pl(n, 'снежинка', 'снежинки', 'снежинок');
  const keyG = n => (n % 10 === 1 && n % 100 !== 11 ? 'снежинки' : 'снежинок'); // «не хватает 3 снежинок»
  const dayW = n => pl(n, 'день', 'дня', 'дней');
  const use = id => `<svg viewBox="0 0 64 64" aria-hidden="true"><use href="#${id}"/></svg>`;
  const ico = id => `<svg class="i" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const esc = x => String(x).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const IMG = {
    roblox: '/assets/games/roblox.webp', pubg: '/assets/games/pubg.webp', mlbb: '/assets/games/mlbb.webp', ff: '/assets/games/free-fire.webp', genshin: '/assets/games/genshin.webp',
    steam: '/assets/games/steam.webp', tg: '/assets/games/telegram.webp', df: '/assets/games/delta-force.webp', fortnite: '/assets/games/fortnite.webp', mr: '/assets/games/marvel-rivals.webp', mc: '/assets/games/minecraft.webp',
  };
  // Бонусы — золотой квадрат с ₽, в цвет золотой плашки бонусов в шапке
  IMG.bal = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#f0a12b"/></linearGradient></defs><rect width="40" height="40" rx="10" fill="url(#g)"/><circle cx="20" cy="20" r="11.5" fill="none" stroke="#5c3500" stroke-opacity=".35" stroke-width="2"/><path d="M17.5 27.5v-15h4.25a3.75 3.75 0 0 1 0 7.5H14.5M14.5 24h8" fill="none" stroke="#5c3500" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>');
  const gimg = g => `<img class="gi" src="${IMG[g]}" alt="" width="40" height="40">`;
  const KEY_RUB = 100, PTS_PER_KEY = 50;             // за каждые 100 ₽ покупок (кроме Steam): 1 снежинка и 50 баллов
  const CHEST_KEYS = Number($('#giftKeys')?.textContent) || 5; // На странице акции цену подставляет сервер из правил.
  const KEY_PRICE = 250;                             // снежинка в наградах за баллы
  const FIRST_MIN = 300;                             // первая покупка от 300 ₽ — 2 снежинки, после получения награды хватит на подарок
  const CHECK_FROM = 250;                            // призы от 250 ₽ — после проверки
  const RESTORE_MAX = 3;                             // вернуть пропущенный день — не больше 3 раз и только после привязки Telegram
  const CAPT = {
    r50: ['50', 'Robux'], u60: ['60', 'UC'], ml35: ['35', 'алмазов'], ff110: ['110', 'алмазов'], mr100: ['100', 'Lattice'], df60: ['60', 'монет'],
    r100: ['100', 'Robux'], prime: ['PUBG', 'Prime'], c60: ['60', 'кристаллов'], ml55: ['55', 'алмазов'],
    st150: ['150 ₽', 'в Steam'], r200: ['200', 'Robux'], u120: ['120', 'UC'],
    crew: ['Fortnite', 'Crew'], r300: ['300', 'Robux'], ff341: ['341', 'алмаз'], st250: ['250 ₽', 'в Steam'],
    r500: ['500', 'Robux'], welkin: ['Луна', '30 дней'], u325: ['325', 'UC'], st500: ['500 ₽', 'в Steam'],
    mc: ['Ключ', 'Minecraft'], tgp: ['Premium', '3 месяца'], st1000: ['1 000 ₽', 'в Steam'],
  };
  const capt = id => (IT[id].g === 'bal' ? [rub(IT[id].v), 'бонусами'] : CAPT[id] || [IT[id].t, '']);
  const itSub = it => it.gn + (it.sub ? ' · ' + it.sub : '') + (it.slow ? ' · на проверке перед выдачей' : '');
  const prizeName = it => it.g === 'bal' ? `${rub(it.v)} бонусами` : it.delivery==='activation' ? `${it.t} ${it.sub}` : `${it.t} (${itSub(it)})`;
  const BOT = 'Достаточно отправить боту команду /start и подтвердить, что это вы.';
  const TABS = ['cal', 'tasks', 'shop', 'chest'];
  const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MON3 = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

  const dateOf = d => new Date(START.getFullYear(), START.getMonth(), START.getDate() + d - 1);
  const dm = d => { const x = dateOf(d); return x.getDate() + NB + MON[x.getMonth()]; };
  const weekOf = d => Math.ceil(d / 7);
  const CAN = !!(window.crypto && crypto.subtle && window.isSecureContext);
  const TE = new TextEncoder();
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  const rndHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
  const sha = async s => hex(await crypto.subtle.digest('SHA-256', TE.encode(s)));
  const hmac = async (k, m) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', TE.encode(k), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), TE.encode(m)));
  const rollOf = h => parseInt(h.slice(0, 8), 16) % 10000;

  const root = $('#view-winter'), promo = $('#nyPromo'), chip = $('#nyPoints'), dialog = $('#nyDialog');
  // На телефоне счётчик в шапке скрыт. Показываем баланс рядом с календарём
  // из того же ответа, что и в заданиях и магазине наград.
  if (root) {
    const balance = document.createElement('button');
    balance.type = 'button';
    balance.className = 'mybal';
    balance.dataset.pts = '';
    balance.dataset.tabgo = 'shop';
    balance.title = 'Перейти к наградам';
    balance.hidden = true;
    balance.innerHTML = use('ic-pt') + '<b></b>' + ico('arrow');
    $('#tp-cal .card-h').append(balance);
  }
  const stamp = ms => new Date(ms).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const until = ms => stamp(ms-1) + ' МСК';
  const empty = () => ({amount:0});
  let st, IT, SHOP, TIERS, START, DAYS, GIFTS, DEC_LAST, NY_FROM, NY_TO, CAP, MAXV;
  let boundaryTimer;
  let busy = false, tab = 'cal', currentUser, active = false, version = 0, pendingAnchor = '', lastView = '', sig = '';
  let selected = null, previousGift = null;
  const later = (ms, fn) => setTimeout(fn, ms);
  const changes = () => st.changes.map(c => `<li><time>${stamp(c.at)}</time> · ${c.action === 'fund'
    ? 'Остатки с первого по шестой уровень — ' + c.left.join(' / ') + '. Всего в фонде ' + num(c.total.reduce((a,b) => a+b,0))
    : c.action === 'pause' ? 'Пауза' + (c.reason ? ' · ' + esc(c.reason) : '') : 'Акция возобновлена'}</li>`).join('');
  const chances = () => TIERS.map((t,i) => ({...t,cap:st.pool.total[i],left:st.pool.left[i],eff:st.pool.odds[i]}));
  const remaining = () => st.pool.left.reduce((n,x)=>n+x,0);
  const hasStock = () => remaining()>0;
  const available = product => product.id==='key' ? hasStock() : st.pool.left[product.tier]>0;
  function hydrate(data, result = {}) {
    ({items:IT,shop:SHOP,tiers:TIERS,days:DAYS,cap:CAP} = data);
    for (const id of data.delayed || []) IT[id].slow = true;
    MAXV = Math.max(...TIERS.flatMap(t => t.items).map(i => IT[i].v));
    const begin = new Date(data.start+3*3600000);
    START = new Date(begin.getUTCFullYear(),begin.getUTCMonth(),begin.getUTCDate(),12);
    DEC_LAST = Math.round((Date.UTC(2026,11,31)-Date.UTC(begin.getUTCFullYear(),begin.getUTCMonth(),begin.getUTCDate()))/86400000)+1;
    NY_FROM = DEC_LAST; NY_TO = DEC_LAST+2;
    GIFTS = Array.from({length:DAYS}, (_,i) => [DEC_LAST,DEC_LAST+7].includes(i+1) ? {p:30,star:true} : {p:15});
    if (previousGift !== data.pending?.id) {
      selected = null; previousGift = data.pending?.id;
      if (previousGift) tab = 'chest';
    }
    st = { rewardMin:FIRST_MIN, wonV:0,pts:0,keys:0,paid:0,orders:[],games:[],won:[],opened:{},cl:{},wk:{},levels:{},freeDays:[],
      revCl:0,frCl:0,friends:0,reviews:0,rest:0, ...data, joined:data.tg, tg:data.tg || data.ready, pop:result.day,
      mode:data.pending ? 'prize':'ready',tier:data.pending?.tier, roll:data.pending,openChance:data.pending?.chance,
      pick:selected };
  }
  const lockText = () => !st.canClaim ? st.paused ? 'Идёт пауза. Приём новых оплат для акции и обмен приостановлены.' : 'Сейчас обмен закрыт.'
    : st.admin ? 'Администраторам доступен только просмотр акции.'
    : st.frozen ? 'Участие проверяет поддержка.' : st.debt ? 'После возврата нужно восполнить остаток баллов и снежинок.' : '';
  const ended = () => st.now>=st.end;
  const free = d => st.freeDays.includes(d);
  function streak() {
    let d = st.opened[st.day] ? st.day : st.day - 1, n = 0;
    while (d >= 1 && st.opened[d]) { n++; d--; }
    return n;
  }
  function tasks() {
    const o = st.orders, wk = weekOf(st.day), dec_ = o.some(x => x.day <= DEC_LAST), jan = o.some(x => x.day > DEC_LAST);
    const one = (id, ok, late) => (st.cl[id] ? 'done' : ok ? 'can' : late ? 'late' : 'todo');
    return [
      { id: 'tg', ic: 'tg', t: st.tg ? 'Telegram привязан' : 'Привязать Telegram', sub: st.tg ? 'один аккаунт Telegram на участника' : BOT, r: { p: 100 },
        s: st.cl.tg ? 'done' : st.tg ? 'can' : 'todo', go: 'Привязать' },
      { id: 'first', ic: 'bag', t: `Первая покупка от ${rub(FIRST_MIN)}`, sub: 'можно собрать корзину на 300 ₽ и забрать ещё 2 снежинки здесь', r: { k: 2 },
        s: one('first', st.levels.first), go: 'В каталог' },
      { id: 'c500', ic: 'rub', t: `Заказ от ${rub(500)}`, r: { p: 100 }, s: one('c500', st.levels.c500), go: 'В каталог' },
      { id: 'c2500', ic: 'rub', t: `Заказ от ${rub(2500)}`, r: { p: 400 }, s: one('c2500', st.levels.c2500), go: 'В каталог' },
      { id: 'games', ic: 'pad', t: 'Покупки в трёх разных играх', r: { p: 150 }, pr: [Math.min(st.games.length, 3), 3], s: one('games', st.games.length >= 3), go: 'В каталог' },
      { id: 'trees', ic: 'tree', t: 'Покупки в декабре и январе', sub: `декабрь ${dec_ ? '✓' : '—'} · январь ${jan ? '✓' : '—'}`, r: { p: 150 },
        s: one('trees', dec_ && jan, !dec_ && st.day > DEC_LAST), go: 'В каталог' },

      ...Array.from({ length:wk }, (_,i) => wk-i).filter(n => n===wk || st.levels['week'+n]).map(n => ({
        id:'week'+n,ic:'today',t:n===wk ? 'Покупка на этой неделе' : 'Покупка на неделе №'+n,tag:`неделя ${n} из ${Math.ceil(DAYS/7)}`,
        sub:dm(7*n-6)+' – '+dm(Math.min(n*7,DAYS)),r:{p:50},s:st.wk[n] ? 'done' : st.levels['week'+n] ? 'can' : 'todo',go:'В каталог'
      })),
      { id: 'ny', ic: 'star', t: 'Покупка с 31 декабря по 2 января', r: { k: 2 },
        s: one('ny', o.some(x => x.day >= NY_FROM && x.day <= NY_TO), st.day > NY_TO), go: 'В каталог' },
      { id: 'review', ic: 'chat', t: 'Отзыв о покупке', tag: 'до 3 отзывов', sub: 'достаточно поставить оценку — баллы за любую, не только за пятёрку', r: { p: 100 }, pr: [st.revCl, 3], nobar: 1,
        s: st.revCl >= 3 ? 'done' : st.reviews > st.revCl ? 'can' : 'todo', go: 'Написать' },
      { id: 'friend', ic: 'users', t: `Друг впервые купил от ${rub(FIRST_MIN)}`, tag: 'до 5 друзей', sub: 'новый участник со своим Telegram; ссылка — в «Пригласи друга»', r: { k: 2 }, pr: [st.frCl, 5], nobar: 1,
        s: st.frCl >= 5 ? 'done' : st.friends > st.frCl ? 'can' : 'todo', go: 'Пригласить' },
    ];
  }
  const canCount = () => (st.tg ? tasks().filter(t => t.s === 'can').length : 0);
  const restoreWhy = d => (!st.join || d < st.join ? 'до участия в ивенте — такие дни не возвращаются'
    : free(d) ? '' : st.rest >= RESTORE_MAX ? `вернуть можно не больше ${RESTORE_MAX} дней за ивент` : '');
  const restoreLeft = () => RESTORE_MAX - st.rest;
  const toUnlock = () => Math.max(0,st.rewardMin - st.paid);
  const unlockText = () => `До обмена баллов и открытия подарков осталось купить на ${rub(toUnlock())}. Учтено ${rub(st.paid)} из ${rub(st.rewardMin)}.`;
  function chestBlock() {
    if (lockText()) return lockText();
    if (!hasStock()) return 'Подарки закончились. Снежинки остались на счёте.';
    if (!st.tg) return 'Привяжите Telegram, чтобы открывать подарки. ' + BOT;
    if (toUnlock()) return unlockText();
    if (st.joined && !st.fair?.hash) return 'Готовим ключ для следующего открытия…';
    if (st.wonV >= CAP) return `Лимит призов на человека — ${rub(CAP)} за ивент — исчерпан.`;
    return '';
  }
  function sparks(lvl) {
    if (RM) return;
    const box = $('#sparks'), n = 10 + lvl * 8;
    let h = '';
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - .5) * Math.PI * 1.5, d = 70 + Math.random() * (70 + lvl * 28);
      h += `<i style="--x:${Math.round(Math.cos(a) * d)}px;--y:${Math.round(Math.sin(a) * d)}px;--r:${Math.round(Math.random() * 540 - 270)}deg;animation-delay:${Math.round(Math.random() * 120)}ms"></i>`;
    }
    box.innerHTML = h;
    later(1200, () => { box.innerHTML = ''; });
  }
  function setNum(el, v, fmt = num) {
    const from = el._v === undefined ? v : el._v;
    el._v = v;
    if (from === v || RM) { el.textContent = fmt(v); return; }
    const box = el.closest('.pts,.bal,.keys') || el.parentElement;
    box.classList.remove('bump'); void box.offsetWidth; box.classList.add('bump');
    const t0 = performance.now(), e = version;
    const tick = t => {
      if (e !== version || el._v !== v) return;
      const k = Math.min(1, (t - t0) / 500);
      el.textContent = fmt(from + (v - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  const capLeft = () => CAP - st.wonV;
  function pickList(ids) {
    const l = capLeft();
    if (ids.some(i => IT[i].v <= l)) return ids;
    IT.rest = { t: `${num(l)}${NB}₽ бонусами`, sub: 'остаток лимита призов', g: 'bal', gn: 'Бонусный баланс', v: l };
    return [...ids, 'rest'];
  }
  const optHtml = (id, on) => {
    const it = IT[id], off = it.v > capLeft();
    return `<button type="button" class="ch-opt" data-pick="${id}" aria-pressed="${on}"${off ? ' disabled' : ''}>${gimg(it.g)}<span><b>${it.t}</b><small>${off ? 'не помещается в лимит призов' : itSub(it)}</small></span>${it.g === 'bal' ? '' : `<em>${rub(it.v)}</em>`}</button>`;
  };
  function renderCal() {
    let h = '';
    for (let d = 1; d <= DAYS; d++) {
      const g = GIFTS[d - 1], x = dateOf(d), n = x.getDate(), bonus = g.star ? ' double' : '';
      const star = g.star ? '<svg class="bonus-star" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-star"/></svg>' : '';
      if (st.opened[d]) h += `<div class="door open${st.pop === d ? ' pop' : ''}" title="${dm(d)}: +${g.p} ${ptsW(g.p)}"><i>${n}</i>${use('ic-pt')}<b>+${g.p}</b></div>`;
      else if ((d < st.day || (ended() && d === st.day)) && !restoreWhy(d) && free(d)) h += `<button type="button" class="door miss" data-restore="${d}" title="Открыть ${dm(d)} после паузы бесплатно"><b>${n}</b><small>открыть</small><span class="rk">0${use('ic-flk')}</span></button>`;
      else if ((d < st.day || (ended() && d === st.day)) && !restoreWhy(d)) h += `<button type="button" class="door miss" data-restore="${d}" title="${dm(d)}: пропущено — вернуть за 1 снежинку" aria-label="Вернуть ${dm(d)} за 1 снежинку"><b>${n}</b><small>вернуть</small><span class="rk">1${use('ic-flk')}</span></button>`;
      else if (d < st.day || ended()) h += `<div class="door gone" title="${dm(d)}: ${restoreWhy(d)}"><b>${n}</b><small>${!st.join || d < st.join ? 'до участия' : 'пропущено'}</small></div>`;
      else if (d === st.day) h += `<button type="button" class="door today${bonus}" data-door aria-label="Открыть окошко ${dm(d)}">${star}<b>${n}</b><small>сегодня</small></button>`;
      else h += `<div class="door${bonus}" title="${dm(d)}${g.star ? ': двойные баллы' : ''}">${star}<b>${n}</b><small>${MON3[x.getMonth()]}</small></div>`;
    }
    $('#cal').innerHTML = h;
    st.pop = 0;
    const left = restoreLeft();
    $('#legMiss').innerHTML = `<i class="l2"></i>${left ? `пропущено — вернуть за 1 снежинку, ещё ${left}${NB}${dayW(left)} из ${RESTORE_MAX}` : `пропущено — все ${RESTORE_MAX} возврата уже использованы`}`;
    const today = $('#calToday');
    today.hidden = !st.tg && st.active;
    today.innerHTML = today.hidden ? '' : !st.canClaim || ended()
      ? `<p><b>${st.paused ? 'Календарь на паузе' : st.now<st.start ? 'Ивент скоро начнётся' : 'Календарь завершён'}</b><small>${st.canClaim ? 'Доступные награды можно получить по '+until(st.claimEnd) : 'Сроки участия указаны в правилах акции.'}</small></p>`
      : st.opened[st.day]
        ? `<p><b>Окошко за ${dm(st.day)} открыто</b><small>${st.day < DAYS ? 'Следующее откроется завтра.' : 'Это было последнее окошко.'}</small></p><button type="button" class="ny-cta" data-tabgo="shop">К наградам</button>`
        : `<p><b>Сегодня ${dm(st.day)}</b><small>Откройте окошко до полуночи по Москве.</small></p><button type="button" class="ny-cta" data-door>Открыть окошко</button>`;
    renderStreak();
    if (st.admin || !st.canClaim || st.frozen) for (const b of $$('#cal button,#streak button,[data-door]')) b.disabled = true;
  }
  function renderStreak() {
    const current = streak();
    const rewards = st.streakRewards.map(({days,keys}) => {
      const task = 's'+days, received = !!st.cl[task], ready = !!st.levels[task];
      const status = received ? `<span class="sk-got">${ico('check')}Получено</span>`
        : ready ? `<button type="button" class="tbtn go" data-claim="${task}" aria-label="Забрать ${keys} ${keyW(keys)} за ${days} дней подряд">Забрать</button>`
        : st.tg ? `<div class="sk-progress"><progress value="${current}" max="${days}" aria-label="Дней подряд из ${days}"></progress><span>${current} из ${days}</span></div>` : '';
      return `<div class="sk-reward${ready ? ' reached' : ''}">
        <span>${days} дней подряд</span>
        <b>${use('ic-flk')}+${keys} ${keyW(keys)}</b>${status}
      </div>`;
    });
    $('#streak').innerHTML = `<div class="sk-reward sk-points"><span>За каждое окошко</span>
      <b>${use('ic-pt')}+15 баллов</b>
      <small>${use('ic-star')}31 декабря и 7 января — по 30</small>
    </div>${rewards.join('')}`;
  }
  function renderTasks() {
    $('#tlist').innerHTML = tasks().map(t => {
      const prog = t.pr ? `${num(t.pr[0])} из ${num(t.pr[1])}` : '';
      const small = [prog, t.sub].filter(Boolean).join(' · ');
      const btn = st.admin ? '' : t.s === 'can' ? `<button type="button" class="tbtn go" data-claim="${t.id}">Забрать</button>`
        : t.s === 'done' ? `<span class="tbtn done">${ico('check')}Получено</span>`
        : t.s === 'late' ? '<span class="tbtn late">Время прошло</span>'
        : `<button type="button" class="tbtn ghost" data-taskgo="${t.id}">${t.go}</button>`;
      return `<div class="task ${t.s}">
        <div class="ic">${ico(t.ic)}</div>
        <div class="tx"><b>${t.t}</b>${t.tag ? ` <em>${t.tag}</em>` : ''}${small ? `<small>${small}</small>` : ''}${t.pr && !t.nobar && t.s !== 'done' ? `<div class="pgb"><u style="width:${t.pr[0] / t.pr[1] * 100}%"></u></div>` : ''}</div>
        <div class="act"><span class="rw${t.r.k ? ' k' : ''}">+${num(t.r.p || t.r.k)}${use(t.r.p ? 'ic-pt' : 'ic-flk')}</span>${btn}</div>
      </div>`;
    }).join('');
  }
  function pointsLeft(price) {
    const need = price - st.pts;
    const unit = need % 10 === 1 && need % 100 !== 11 ? 'балла' : 'баллов';
    return `<div class="rbtn r-progress">
      <span>Не хватает <strong>${num(need)}&nbsp;${unit}</strong></span>
      <progress value="${st.pts}" max="${price}" aria-label="Накоплено баллов" aria-valuetext="${num(st.pts)} из ${num(price)}"></progress>
    </div>`;
  }
  function renderShop() {
    const lock = lockText() || (!hasStock() ? 'Свободных призов не осталось. Обмен баллов закрыт.' : !st.tg ? 'Привяжите Telegram, чтобы менять баллы на товары. ' + BOT + (toUnlock() ? ' '+unlockText() : '')
      : toUnlock() ? unlockText()
      : st.mode !== 'ready' ? 'Сначала выберите приз в открытом подарке.' : '');
    $('#shopLock').hidden = !lock;
    $('#shopLock').textContent = lock;
    $('#shop').innerHTML = SHOP.map(r => {
      const it = IT[r.id], over = it ? st.wonV + it.v > CAP : st.wonV >= CAP;   // снежинка после лимита не нужна: подарки закрыты
      const out = !available(r);
      const can = !out && !lock && st.pts >= r.price && !over;
      const btn = can ? `<button type="button" class="rbtn go" data-buy="${r.id}" aria-label="Забрать ${esc(it ? it.t : r.t)} за ${num(r.price)} ${ptsW(r.price)}">Забрать</button>`
        : out ? '<span class="rbtn no">Закончились</span>'
        : lock ? ''
        : over ? '<span class="rbtn no">Лимит призов</span>'
        : pointsLeft(r.price);
      return `<div class="rwd${out ? ' sold-out' : ''}" data-reward="${r.id}">
        <div class="pic">${it ? gimg(it.g) : use(r.pic)}</div>
        <b>${it ? it.t : r.t}</b><small>${it ? itSub(it) : r.sub}</small>
        <span class="price">${use('ic-pt')}${num(r.price)}</span>
        ${it ? `<small class="r-stock">Уровень ${r.tier+1} · осталось ${num(st.pool.left[r.tier])} из ${num(st.pool.total[r.tier])}</small>` : ''}
        ${btn}
      </div>`;
    }).join('');
  }
  function renderStage() {
    if (st.mode === 'opening') return;
    const stage = $('#stage'), btn = $('#mainBtn'), title = $('#cpTitle'), sub = $('#cpSub');
    $('#pick').hidden = st.mode !== 'prize';
    $('#giftCost').hidden = st.mode !== 'ready';
    $('#giftBalance').hidden = !st.tg;
    $('#giftBalance').textContent = st.tg ? 'У вас ' + num(st.keys) : '';
    btn.setAttribute('aria-describedby', st.mode === 'ready' ? 'giftCost cpSub' : 'cpSub');
    if (st.mode === 'ready') {
      $('#pick').replaceChildren();
      const lack = CHEST_KEYS - st.keys, block = chestBlock();
      stage.className = `stage ${lack > 0 || block ? 'is-locked' : 'is-idle'} rar-common`;
      title.textContent = 'Новогодний подарок';
      sub.textContent = block || (capLeft() < MAXV ? `До лимита призов осталось ${rub(capLeft())}: приз дороже остатка не выбрать, а если не подойдёт ни один — остаток придёт бонусами.`
        : 'Откройте подарок и выберите товар или бонусы на баланс.');
      btn.disabled = lack > 0 || !!block;
      btn.textContent = block
        ? lockText() || !hasStock() ? 'Открытие недоступно' : !st.tg ? 'Нужен Telegram'
          : toUnlock() ? `После покупок на ${rub(st.rewardMin)}` : capLeft() <= 0 ? 'Лимит исчерпан' : 'Готовим ключ…'
        : lack > 0 ? `Не хватает ${lack}${NB}${keyG(lack)}` : 'Открыть подарок';
      $('#fairLine').innerHTML = `${ico('shield')}<button type="button" class="lnk" data-fair>Как проверить результат открытия</button>`;
      return;
    }
    const t = TIERS.find(x => x.id === st.tier);
    stage.className = `stage is-open is-prize rar-common t${t.lvl}`;
    $('#pzIc').innerHTML = [...new Set(t.items.map(i => IT[i].g))].slice(0, 3).map(gimg).join('');
    $('#pzVal').textContent = t.name;
    $('#pzCap').textContent = `шанс при открытии ${dec(st.openChance)}${NB}%`;
    title.textContent = 'Выберите приз';
    const ids = pickList(t.items), l = capLeft();
    if (ids.includes('rest') && !st.pick) st.pick = 'rest';
    sub.textContent = ids.includes('rest') ? `До лимита призов осталось ${rub(l)}: ни один приз уровня не помещается, поэтому остаток придёт бонусами.`
      : t.items.some(i => IT[i].v > l) ? `До лимита призов осталось ${rub(l)}: призы дороже выбрать нельзя.`
      : 'Товар появится в покупках как заказ за 0 ₽. Бонусы зачислим на бонусный баланс.';
    $('#pick').innerHTML = ids.map(i => optHtml(i, st.pick === i)).join('');
    btn.textContent = st.pick ? 'Забрать: ' + IT[st.pick].t : 'Выберите приз';
    btn.disabled = !st.pick;
    $('#fairLine').innerHTML = st.roll ? `${ico('shield')}<span>Открытие №${st.roll.n}: число ${num(st.roll.roll)} из${NB}10${NB}000${st.roll.capped ? ', уровень уже разобрали' : ''}. <button type="button" class="lnk" data-fair>Проверить</button></span>`
      : `${ico('shield')}<span>${'История открытия доступна ниже.'}</span>`;
    $('#live').textContent = `Выпал уровень «${t.name}». Выберите приз.`;
  }
  let oddsHtml = '';
  function renderKeys() {
    const rem = st.paid % KEY_RUB;
    const keys = st.preview?.keys ?? st.keys;
    setNum($('#keysNum'), keys);
    $('#keysW').textContent = keyW(Math.abs(keys));
    $('#keysNext').textContent = (st.preview?.keys ? 'После привязки Telegram. ' : '') + `Ещё ${rub(KEY_RUB - rem)} до следующей снежинки`;
    $('#keysBar').style.width = rem / KEY_RUB * 100 + '%';
    const odds = `<h3>Что внутри подарка</h3><p class="pool-left">Общий запас с наградами за баллы · осталось ${num(remaining())} из ${num(st.pool.total.reduce((n,x)=>n+x,0))}</p><ul>${chances().map(t => {
      const capTxt = `<em><span class="ot-w">осталось </span>${num(t.left)} из ${num(t.cap)}</em>`;
      const ch = t.eff ? `${dec(t.eff)}${NB}%${t.eff < 20 ? `<small>≈ 1 из ${num(100 / t.eff)}</small>` : ''}` : '—';
      const cells = t.items.map(i => { const [a, b] = capt(i); return `<div class="oi" title="${esc(prizeName(IT[i]))}">${gimg(IT[i].g)}<span><b>${a}</b>${b}</span></div>`; }).join('');
      return `<li class="ot lv${t.lvl}${t.eff ? '' : ' off'}"><div class="ot-h"><b>${t.name}</b>${capTxt}<span class="ot-p">${ch}</span></div><div class="ot-i">${cells}</div></li>`;
    }).join('')}</ul><p>Выберите один приз из выпавшего ряда. Шансы зависят от того, сколько подарков осталось. Перед открытием проверьте условия и свой лимит.</p>`;
    if (odds !== oddsHtml) { oddsHtml = odds; $('#oddsb').innerHTML = odds; }
  }
  // Одно уведомление на всю покупку, в том числе при поэтапной выдаче корзины.
  // На экране оплаты проверяем конкретный заказ, в профиле — все покупки.
  function receipt(el, ids = []) {
    el.dataset.nyPurchase = ids.join(' ');
    el.setAttribute('role','status');
    el.className = 'ny-receipt ym-hide-content';
    refresh();
  }
  let seenOrders, floating, dismissed;
  function removeFloating() {
    floating?.remove();
    floating = null;
  }
  function renderReceipts(data) {
    const ids = data?.purchaseIds;
    const added = seenOrders && ids?.some(id=>!seenOrders.has(id));
    seenOrders = ids && new Set(ids);
    const eligible = currentUser && data?.active && !data.blocked && ids?.length && data.remaining>0;
    const storageKey = 'vaigame-ny-receipt-' + currentUser;
    const revision = eligible && [data.start,ids.length,ids.at(-1)].join('-');
    let closed = eligible && dismissed === revision;
    try { if (eligible && localStorage.getItem(storageKey) === revision) closed = true; } catch {}
    const hide = () => {
      removeFloating();
      for (const box of $$('[data-ny-purchase]')) {
        box.hidden = true;
        box.replaceChildren();
      }
    };
    if (!eligible || closed) return hide();
    const { keys, points } = data.preview || data;
    const open = data.joined || data.ready;
    const title = open ? 'Ваш баланс в новогодней акции' : 'Новогодние награды за покупки';
    const rewards = keys || points
      ? `<span>${use('ic-flk')}${num(keys)} ${keyW(keys)}</span><span>${use('ic-pt')}${num(points)} ${ptsW(points)}</span>`
      : `Ещё ${rub(KEY_RUB-data.paid%KEY_RUB)} до ${open ? 'следующей' : 'первой'} снежинки`;
    const text = open ? 'К акции' : 'Участвовать';
    const html = `<a href="/new-year"><span class="ny-earned"><small>${title}</small><b>${rewards}</b></span><span class="ny-go">${text} ${ico('arrow')}</span></a>
      <button type="button" aria-label="Скрыть уведомление о наградах">${ico('x')}</button>`;
    function show(el) {
      if (el._receipt !== html || !el.firstChild) {
        el.innerHTML = html;
        el._receipt = html;
      }
      el.hidden = false;
      el.querySelector('button').onclick = () => {
        dismissed = revision;
        try { localStorage.setItem(storageKey,revision); } catch {}
        hide();
      };
    }
    let visible = false;
    for (const el of $$('[data-ny-purchase]')) {
      const target = el.dataset.nyPurchase;
      if (target && !target.split(' ').some(id=>seenOrders.has(id))) {
        el.hidden = true;
        el.replaceChildren();
        continue;
      }
      show(el);
      const rect = el.getBoundingClientRect();
      if (rect.height && rect.bottom>0 && rect.top<innerHeight) visible = true;
    }
    // Выдача завершилась после закрытия окна или покупатель прокрутил профиль.
    // Первая загрузка, повторный опрос и возврат сами по себе не вызывают тост.
    if (visible || active || $('.modal:not([hidden])')) return removeFloating();
    if (added) {
      removeFloating();
      const box = document.createElement('div');
      box.className = 'ny-receipt ny-floating ym-hide-content';
      box.setAttribute('role','status');
      document.body.append(box);
      floating = box;
      later(12000,()=>{ if (floating===box) removeFloating(); });
    }
    if (floating) show(floating);
  }
  function summary(data) {
    renderReceipts(data);
    if (!data?.enabled) return;
    window.__setHoliday?.(data);
    clearTimeout(boundaryTimer);
    const next = [data.start,data.end,data.claimEnd,data.wallet?.expires,86400000 * (1+Math.floor((data.now+10800000)/86400000))-10800000]
      .filter(x=>x>data.now).sort((a,b)=>a-b)[0];
    if (next && next-data.now<90000) boundaryTimer = setTimeout(refresh,next-data.now+150);
    const menu = $('[data-nav="winter"]');
    if (menu) menu.hidden = data.now<data.start;
    wallet(data.wallet || empty());
    const joined = !data.blocked && (data.joined || data.tg || data.ready);
    chip.hidden = !joined || (!data.canClaim && !data.wallet?.amount && !data.paused && !data.review);
    const value = data.wallet?.amount || 0;
    chip.querySelector('b').textContent = num(data.points ?? data.pts ?? 0);
    chip.title = 'Новогодние баллы · бонусы ' + rub(value);
    if (menu) menu.setAttribute('aria-label', chip.hidden ? 'Новый год' : 'Новый год. Баллы ' + chip.textContent + '. Бонусы ' + rub(value));
    let balance = $('#nyBonus');
    if (!balance) {
      balance = document.createElement('a');
      balance.id = 'nyBonus'; balance.className = 'ny-bonus ym-hide-content'; balance.href = '/new-year#nyHistory';
      $('#moreNav').prepend(balance);
    }
    balance.hidden = !value;
    balance.textContent = 'Бонусы акции · ' + rub(value);
    balance.title = value ? 'Бонусы · ближайшее списание по сроку ' + until(data.wallet.expires) : '';
    if (promo) {
      const show = data.now >= data.start && data.now < data.end;
      if (promo.hidden === show) {
        promo.hidden = !show; $('#hero').hidden = show;
        $('#hero').dispatchEvent(new Event('vaigame:slider'));
      }
      const remaining = data.remaining ?? data.pool?.left.reduce((n,x)=>n+x,0);
      $('#nyPitch').textContent = data.paused
        ? 'Акция приостановлена. Новые оплаты не участвуют. Ранее открытые подарки и полученные призы сохранены.'
        : remaining===0 ? 'Свободные подарки закончились. Обмен баллов закрыт. Ранее открытые подарки сохранены.'
        : `Получайте снежинку за каждые ${rub(KEY_RUB)} покупок. Для подарка нужны ${CHEST_KEYS} снежинок и покупки на ${rub(data.rewardMin)} в сумме. Уровень случайный, приз выбираете вы.`;
    }
  }

  function gate() {
    const box = $('#tgGate');
    box.hidden = st.blocked || st.tg || !st.active && st.signedIn;
    if (box.hidden) { box.innerHTML = ''; return; }
    const title = st.admin ? 'Просмотр для администратора' : !st.active ? 'Уже участвовали в акции?'
      : st.signedIn ? 'Привяжите Telegram, и ивент откроется' : 'Войдите через Telegram и участвуйте';
    const hint = st.admin ? 'Администраторы не участвуют в акции и не копят баллы. Баллы игроков видны в админке в разделе «Участники».'
      : st.active ? BOT + ' В «Заданиях» вас ждут 100 баллов.' : 'Войдите, чтобы посмотреть свои подарки и бонусы.';
    const other = !st.signedIn && st.active ? '<button type="button" class="lnk" data-login>Войти другим способом</button> · ' : '';
    box.innerHTML = `<div class="gate-ic">${st.admin ? use('ic-pt') : gimg('tg')}</div><div class="gate-tx"><b>${title}</b><small>${hint}</small><small>${other}<a href="#rules">Правила акции</a></small></div>
      ${st.admin ? '<a href="/admin.html#winter" class="ny-cta">В админку</a>'
        : `<button type="button" class="ny-cta" data-join>${st.signedIn ? 'Привязать Telegram' : st.active ? 'Войти через Telegram' : 'Войти'}</button>`}`;
  }
  function history() {
    const box = $('#nyHistory'), expanded = box.querySelector('details')?.open || pendingAnchor === '#nyHistory';
    box.hidden = !st.tg;
    if (!st.tg) { box.innerHTML = ''; return; }
    const label = { review:'На проверке', hold:'Нужны уточнения', issued:'Начислено', returned:'Возвращено' };
    const status = {paid:'ожидает выдачи',processing:'в обработке',done:'выдан',canceled:'отменён',refunded:'возвращён'};
    const won = st.won.map(a => {
      const itemName = a.item === 'key' ? '1 снежинка' : a.item === 'rest' ? rub(a.price)+' бонусами' : prizeName(IT[a.item]);
      const origin = a.origin === 'shop' ? num(a.points)+' баллов' : a.origin === 'gift' ? 'Подарок №'+a.gift_id : 'Календарь';
      const it = IT[a.item];
      const waiting = ['review','hold'].includes(a.state) && a.item!=='key';
      const details = a.orders.map(o => {
        const action = it?.delivery==='activation' && ['paid','processing'].includes(o.status) ? 'Открыть активацию'
          : it?.delivery==='code' && o.status==='done' ? 'Код в «Моих покупках»' : status[o.status] || 'проверяем';
        return `<a href="#/account?prize=${encodeURIComponent(o.id)}">${esc(o.id)} · ${action}</a>`;
      }).join(' · ') || (waiting ? `<a href="#/account?claim=${a.id}">Статус в «Моих покупках»</a>` : '');
      const hint = a.state==='review' && it?.delivery ? '<p>'+deliveryText(it)+'</p>' : '';
      return `<li><div><b>${itemName}</b> · ${a.price ? rub(a.price)+' · ' : ''}${details && a.state==='issued' ? 'Заказ создан' : label[a.state]}</div><small>№${a.id} · ${stamp(a.created)} · ${origin}</small>${hint}${details ? '<div>'+details+'</div>' : ''}${a.note ? '<p>'+esc(a.note)+'</p>' : ''}</li>`;
    });
    const purchases = st.orders.slice().reverse().map(o => `<li><a href="#/account">${esc(o.id)}</a>${o.cartId ? ' · '+esc(o.cartId) : ''} · ${dm(o.day)} · ${rub(o.amt)}</li>`);
    const w = st.wallet;
    box.innerHTML = `${w.amount ? `<p class="ny-bonus-text">Бонусы <b>${rub(w.amount)}</b> · используйте ${w.expiring < w.amount ? rub(w.expiring)+' ' : ''}по ${until(w.expires)}. <a href="#bonuses">Как потратить</a></p>` : ''}
      ${st.pending ? '<button class="lnk" data-tabgo="chest">Открытый подарок ждёт выбора →</button>' : ''}
      <details ${expanded?'open':''}><summary>Мои награды (${won.length}) · учтено покупок на ${rub(st.paid)}</summary>
      <ul>${won.join('') || '<li>Здесь появятся выбранные награды и статус их выдачи.</li>'}</ul>
      ${purchases.length ? '<h3>Учтённые заказы</h3><ul>'+purchases.join('')+'</ul>' : ''}
      <a href="#/account">Мои покупки</a> · <a href="#support" data-chat-link>Связаться с поддержкой</a></details>`;
  }

  function renderFair() {
    const f = st.fair;
    $('#fairLine').hidden = !f;
    if (!f) { $('#fair').hidden = true; $('#fbRes').replaceChildren(); return; }
    $('#fbHash').textContent = f.hash;
    if (document.activeElement !== $('#fbCs')) $('#fbCs').value = f.cs;
    $('#fbN').textContent = f.n;
    $('#fbRev').textContent = f.n ? 'Раскрыть ключ сервера' : 'Сменить пару ключей';
    $('#fbRanges').innerHTML = st.pool.ranges.map((r,i) =>
      `<li>${r.from}–${r.to} · ${TIERS[i].name}${r.tier!==i ? ' → '+(TIERS[r.tier]?.name||'нет подарков') : ''}</li>`).join('');
    const out = $('#fbRes');
    out.hidden = !f.history.length;
    out.innerHTML = f.history.map((p,i) => `<details ${i?'':'open'}><summary>${stamp(p.revealed)} · открытий ${p.rounds.length}</summary>
      <p>Ключ сервера <code>${esc(p.seed)}</code></p><p>Отпечаток <code>${esc(p.hash)}</code></p><p>Ваш ключ <code>${esc(p.cs)}</code></p>
      ${p.rounds.map(r => `<p>Подарок №${r.id}, открытие ${r.nonce} · число ${r.roll} · ${TIERS.find(t=>t.id===r.tier).name}<br>Остатки до открытия · ${r.stock.join(' / ')}</p>`).join('')}
      <button class="fb-btn" data-verify="${i}">Перепроверить в браузере</button></details>`).join('');
  }
  async function verify(btn) {
    const info = st.fair.history[Number(btn.dataset.verify)];
    if (!CAN) { toast('Для проверки откройте сайт через HTTPS.'); return; }
    btn.disabled = true;
    try {
      let ok = await sha(info.seed) === info.hash;
      for (const r of info.rounds) {
        const value = rollOf(await hmac(info.seed,info.cs+':'+r.nonce));
        const base = st.pool.ranges.findIndex(range=>value<=range.to);
        let target = base;
        if (r.stock[base]<=0) {
          target = Math.min(3,base-1);
          while (target>=0 && r.stock[target]<=0) target--;
          if (target<0) target = r.stock.findIndex(n=>n>0);
        }
        ok = ok && value===r.roll && TIERS[target]?.id===r.tier;
      }
      btn.textContent = ok ? 'Отпечаток и все результаты совпадают ✓' : 'Есть расхождение. Напишите в поддержку.';
    } catch { btn.textContent = 'Не удалось рассчитать. Повторить'; }
    finally { btn.disabled = false; }
  }

  function switchTab(name, scroll = false) {
    if (!TABS.includes(name)) return;
    tab = name;
    for (const t of $$('#tabs .tab')) t.setAttribute('aria-selected',t.dataset.tab===tab);
    for (const x of TABS) $('#tp-'+x).hidden = x!==tab;
    if (scroll) $('#tabs').scrollIntoView({block:'start',behavior:RM?'instant':'smooth'});
  }
  function render() {
    $('#nyLoading').hidden = true;
    $('#nyPanels').hidden = st.blocked;
    $('#nyBlocked').hidden = !st.blocked;
    $('.evh').hidden = st.blocked;
    $('#nyUnlock').textContent = !st.tg && !st.preview ? `Обмен и открытие доступны после покупок на ${rub(st.rewardMin)} в сумме.`
      : toUnlock() ? `До обмена и открытия осталось купить на ${rub(toUnlock())}. Учтено ${rub(st.paid)} из ${rub(st.rewardMin)}.`
      : `Учтено покупок на ${rub(st.paid)}. Порог ${rub(st.rewardMin)} достигнут.`;
    const left = DAYS-st.day+1, n = streak(), ok = st.tg && !st.admin && st.canClaim && !st.frozen;
    const pts = st.preview?.points ?? st.pts, keys = st.preview?.keys ?? st.keys;
    const points = `${num(pts)}${NB}${ptsW(Math.abs(pts))}`;
    for (const balance of $$('[data-pts]')) {
      balance.hidden = !st.tg;
      balance.querySelector('b').textContent = st.tg ? points : '';
      if (balance.dataset.tabgo) balance.setAttribute('aria-label', `Ваш баланс — ${points}. Перейти к наградам`);
    }
    $('.evh-stats').hidden = !st.tg && !st.preview;
    $('#stPreview').hidden = !st.preview;
    if (st.preview) $('#stPreview').textContent = keys ? 'После привязки Telegram'
      : `До первой снежинки и ${PTS_PER_KEY} баллов ещё ${rub(KEY_RUB-st.paid)}`;
    $('#stStreak').hidden = !st.tg;
    $('#stKeys').hidden = $('#stPts').hidden = !st.tg && !keys;
    $('#stPts span').textContent = points;
    $('#stKeys span').textContent = `${num(keys)}${NB}${keyW(Math.abs(keys))}`;
    $('#stStreak span').textContent = `${n}${NB}${dayW(n)} подряд`;
    $('#stLeft').textContent = st.active ? ' · ' + (left>1 ? `${pl(left,'остался','осталось','осталось')} ${left}${NB}${dayW(left)}` : 'последний день') : '';
    const notice = $('#nyNotice');
    const info = [
      st.paused && `${st.pauseReason || 'Акция приостановлена.'} Новые оплаты в этот период не участвуют. Можно забрать уже открытый подарок и потратить бонусы.`,
      ended() && !st.paused && (st.canClaim ? 'Обмен ранее начисленных наград доступен по '+until(st.claimEnd) : 'Акция завершена. Статус выдачи смотрите в своих наградах.'),
      !st.paused && st.now<st.start && 'Начало акции '+stamp(st.start)+' МСК.',
      !hasStock() && 'Свободных призов не осталось. Обмен баллов закрыт. Открытые подарки сохранены.',
      st.frozen && 'Проверка участия. '+(st.frozen||'')+' Обратитесь в поддержку по номеру заказа.',
      st.debt && 'После возврата получился отрицательный остаток. Дальнейшие начисления восполнят его.',
    ].filter(Boolean);
    if (st.manualReview && !st.blocked) info.push('Обнаружено совпадение сети или браузера. Вы можете участвовать. Выдачу призов проверит поддержка.');
    notice.textContent = info.join(' '); notice.hidden = st.blocked || !info.length;
    $('#bdCal').hidden = !(ok && (!st.opened[st.day] && !ended() || st.streakRewards.some(r=>st.levels['s'+r.days] && !st.cl['s'+r.days])));
    $('#bdTasks').textContent = ok && canCount() || '';
    $('#bdShop').textContent = ok && !st.debt && !toUnlock() && !st.pending && SHOP.filter(r=>available(r) && st.pts>=r.price && IT[r.id] && IT[r.id].v<=capLeft()).length || '';
    $('#bdKeys').textContent = st.keys ? num(st.keys) : '';
    gate(); history(); renderCal(); renderTasks(); renderShop(); renderStage(); renderKeys(); renderFair();
    for (const b of $$('[data-claim]')) b.disabled = !ok;
    const log = $('#nyFundLog');
    log.innerHTML = `<b>Текущий фонд</b><div class="tw"><table><thead><tr><th>Уровень</th><th>Всего</th><th>Осталось</th><th>Шанс</th></tr></thead><tbody>
      ${chances().map(t=>`<tr><td>${t.name}</td><td>${num(t.cap)}</td><td>${num(t.left)}</td><td>${dec(t.eff)} %</td></tr>`).join('')}</tbody></table></div>
      <b>Изменения фонда и паузы · МСК</b><ul>${changes()}<li>${stamp(st.start)} · стартовый фонд ${st.initial.join(' / ')}. Всего 273 подарка.</li></ul>`;
    switchTab(tab);
  }

  function jump() {
    const target = document.getElementById(pendingAnchor.slice(1));
    if (!target || !root.contains(target)) return;
    if (target.closest('details')) target.closest('details').open = true;
    if (target === $('#nyHistory') && target.querySelector('details')) target.querySelector('details').open = true;
    pendingAnchor = '';
    requestAnimationFrame(() => { if (active) target.scrollIntoView({block:'start',behavior:'instant'}); });
  }
  function apply(data, result = {}, force = false) {
    summary(data);
    if (!data.enabled) { $('#nyLoading').textContent = 'Акция недоступна.'; return; }
    const next = JSON.stringify({...data, now:0});
    $('#nyLoading').hidden = true;
    if (force || next!==sig) {
      hydrate(data,result);
      render();
      sig = next;
    }
    if (pendingAnchor) jump();
  }
  function feedback(text) {
    $('#nyFeedback').textContent = text;
    toast(text);
  }
  async function refresh() {
    if (busy || document.hidden) return;
    const full = active && !dialog.open;
    const request = ++version;
    try {
      const data = await (full ? API.winter() : API.winterSummary());
      if (request !== version || busy) return;
      if (full && active && !dialog.open) apply(data);
      else summary(data);
    } catch (e) {
      if (request!==version || !active) return;
      const loading = $('#nyLoading');
      loading.hidden = false;
      loading.innerHTML = 'Не удалось обновить акцию. <button class="lnk" data-retry>Повторить</button>';
      console.error(e);
    }
  }
  // Вернёт true, если сервер принял действие.
  async function act(action, args = {}, quiet = false) {
    if (busy || !active || st?.blocked) return;
    const key = ++version, opening = action==='open';
    busy = true;
    root.setAttribute('aria-busy','true');
    // При выдаче ждём подтверждения сервера. Если реквизиты не прошли
    // проверку, сохраняем введённые значения и показываем причину в форме.
    const form = dialog.open && (action==='choose' || action==='shop') ? dialog.querySelector('form') : null;
    const submit = form?.querySelector('[type=submit]'), label = submit?.textContent;
    if (submit) {
      submit.disabled = true;
      submit.textContent = 'Отправляем…';
      form.querySelector('[data-close]').disabled = true;
      form.querySelector('[role=alert]').hidden = true;
    } else if (dialog.open) dialog.close();
    const before = {pts:st.pts,keys:st.keys};
    if (opening) $('#stage').className = 'stage is-shake rar-common';
    try {
      const token = rndHex(18), {result, state} = await API.winterAction({action, ...args, token});
      if (key !== version) return;
      if (form) dialog.close();
      if (opening && !RM) {
        await new Promise(resolve => later(530,resolve));
        if (key !== version) return;
      }
      apply(state,result,true);
      if (opening) {
        const tier = TIERS.find(t=>t.id===st.pending?.tier);
        if (tier) sparks(tier.lvl);
        feedback(tier ? 'Подарок открыт. Выберите приз на уровне «'+tier.name+'».' : 'Состояние подарков обновлено.');
      } else if (result.award) {
        const item = result.item;
        const text = result.review ? 'Приз №'+result.award+' на проверке. Следите за статусом в «Моих покупках».'
          : item==='key' ? 'Получена одна снежинка' : item==='rest' || IT[item]?.g==='bal' ? 'На бонусный баланс зачислено '+rub(result.price) : 'Приз оформлен. Статус выдачи — в «Моих покупках».';
        feedback(text);
        if (item!=='key') {
          onAward?.();
          $('#nyHistory details').open = true;
          $('#nyHistory').scrollIntoView({block:'start',behavior:RM?'instant':'smooth'});
        }
      } else if (action==='join') { if (!quiet) feedback('Вы участвуете! Заберите 100 баллов в заданиях.'); }
      else if (action==='reveal') feedback('Создана новая пара ключей. Данные прежних открытий сохранены.');
      else {
        const p = st.pts-before.pts, k = st.keys-before.keys;
        feedback([p ? '+'+num(p)+' '+ptsW(p):'', k ? (k>0?'+':'')+num(k)+' '+keyW(Math.abs(k)):''].filter(Boolean).join(' · ') || 'Готово');
      }
      return true;
    } catch (ex) {
      if (key!==version) return;
      const msg = ex.status ? ex.message : 'Не удалось подтвердить результат. Проверьте текущее состояние и историю наград.';
      if (form && dialog.open && ex.status===400) {
        const error = form.querySelector('[role=alert]');
        error.textContent = msg;
        error.hidden = false;
        error.focus();
        return;
      }
      if (form) dialog.close();
      feedback(msg);
      try {
        const data = await API.winter();
        if (key===version) apply(data,{},true);
      } catch {
        if (key===version) {
          $('#nyLoading').hidden = false;
          $('#nyLoading').innerHTML = 'Связь прервалась. <button class="lnk" data-retry>Обновить</button>';
          $('#nyPanels').hidden = true; sig = '';
        }
      }
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent = label;
        form.querySelector('[data-close]').disabled = false;
      }
      if (key===version) { busy = false; root.removeAttribute('aria-busy'); }
    }
  }

  function confirmBox(title, body, label, onConfirm) {
    if (dialog.open || busy) return;
    dialog.innerHTML = `<form class="ym-hide-content" autocomplete="off"><h2 id="nyDialogTitle">${esc(title)}</h2>${body}
      <p class="err" role="alert" tabindex="-1" hidden></p>
      <div class="ny-action"><button type="button" class="tbtn ghost" data-close>Отмена</button><button type="submit" class="ny-cta">${esc(label)}</button></div></form>`;
    dialog.querySelector('form').onsubmit = e => {
      e.preventDefault();
      onConfirm(new FormData(e.target));
    };
    dialog.showModal();
  }
  // Правила принимают один раз, вместе с первой наградой. Дальше ивент открыт без вопросов.
  function enter(then) {
    if (st.admin) return toast('Администраторы в акции не участвуют.');
    if (st.signedIn && !st.active && !st.joined) return toast('Сейчас вступить в акцию нельзя.');
    if (!st.signedIn && !st.active) return login();
    if (!st.tg) return telegram();
    if (st.joined) return then?.();
    const accept = st.rules;
    confirmBox('Правила ивента',`<p>Спросим только один раз, перед первой наградой.</p>
      <ul class="ny-terms"><li>Участвовать можно с одного аккаунта и одного Telegram.</li>
      <li>Чтобы менять баллы и открывать подарки, нужны выполненные покупки на <b>${rub(st.rewardMin)} в сумме</b>.</li>
      <li>Подарки распределяются случайно. Их число ограничено и может меняться, акцию могут приостановить.</li></ul>
      <p>Нажимая «Принять и продолжить», вы принимаете <a href="/new-year#rules" target="_blank" rel="noopener">правила</a> и подтверждаете, что вам есть 18 лет. Если вам от 14 до 17 лет, нужно письменное согласие родителя или другого законного представителя.</p>`,
      'Принять и продолжить',async () => { if (await act('join',{accept},!!then)) then?.(); });
  }
  function openGift() {
    if (chestBlock() || st.keys<CHEST_KEYS) return;
    const params = {revision:st.revision, odds:st.pool.odds, hash:st.fair.hash, nonce:st.fair.n+1};
    const odds = chances().map(t => `<li><span>${t.name}</span><b>${num(t.left)} из ${num(t.cap)}</b><strong>${dec(t.eff)} %</strong></li>`).join('');
    confirmBox('Открыть подарок?',`<p>Спишем ${CHEST_KEYS} снежинок. Уровень определяется случайно, приз внутри него выбираете сами. До лимита осталось <b>${rub(capLeft())}</b>.</p>
      ${capLeft()<MAXV?'<p>Призы дороже остатка недоступны. Если не подходит ни один, зачислим остаток бонусами.</p>':''}
      <ul class="ny-odds-list"><li><span>Уровень</span><b>Осталось</b><strong>Шанс</strong></li>${odds}</ul>
      <details><summary>Отпечаток ключа · открытие №${params.nonce}</summary><code>${params.hash}</code><p>Ваш ключ <code>${st.fair.cs}</code></p></details>`,
      `Открыть за ${CHEST_KEYS} снежинок`,()=>act('open',params));
  }
  function deliveryText(it) {
    if (it.delivery==='activation') return 'После проверки откройте «Мои покупки», нажмите «Активировать» и подтвердите аккаунт Epic Games, к которому хотите подключить подписку.';
    return it.quantity>1 ? 'В «Моих покупках» появятся два заказа по 100 Robux. Откройте код в каждом заказе.'
      : 'Код появится в профиле в разделе «Мои покупки». Откройте заказ и нажмите «Получить код».';
  }
  function choose(action, item) {
    const it = IT[item], g = it && byId[it.gameId], product = action==='shop' && SHOP.find(x=>x.id===item);
    const gift = st.pending?.id;
    if (item==='key') {
      confirmBox('Получить снежинку?',`<p>Спишем ${num(product.price)} баллов. Доступно ${num(st.pts)}. Для подарка нужны ${CHEST_KEYS} снежинок.</p>`,'Обменять',()=>act('shop',{item}));
      return;
    }
    if (!it || it.v>capLeft()) return;
    if (it.gameId && !g) return feedback('Товар временно недоступен. Выберите другой приз или напишите в поддержку.');
    const needsAccount = g && !it.delivery;
    const extra = g?.extra || [];
    const field = (name, f) => `<label>${esc(f.label)}${f.options
      ? `<select required name="${name}"><option value="">Выберите</option>${f.options.map(([k,label])=>`<option value="${esc(k)}">${esc(label)}</option>`).join('')}</select>`
      : `<input required name="${name}" maxlength="120" type="text" placeholder="${esc(f.placeholder||'')}" autocomplete="off" spellcheck="false">`}</label>`;
    const contact = needsAccount ? `<p>Проверьте регион и данные. Никому не передавайте пароль или коды входа. Если получатель совпадёт с получателем у другого участника, выдачу проверит поддержка.</p>${field('account',g.field)}${extra.map((f,i)=>field('extra'+i,f)).join('')}
      <label class="ny-check"><input type="checkbox" required><span>Данные верны, товар подходит для моего аккаунта.</span></label>` : '';
    confirmBox(product ? 'Обменять баллы?' : 'Подтвердите выбор',`<div class="ny-prize-item">${gimg(it.g)}<span><b>${it.t}</b><small>${itSub(it)}${it.region ? ' · '+it.region : ''}</small></span></div>
      ${product ? `<p>Спишем ${num(product.price)} баллов из ${num(st.pts)} и зарезервируем один приз уровня ${product.tier+1}.</p>` : ''}
      <p>Из лимита призов вычтем <b>${rub(it.v)}</b>. Останется ${rub(capLeft()-it.v)}.</p>
      ${it.slow ? '<p class="ny-warning">Выдача может занять больше времени. Поддержка проверит доступность. Если товар недоступен, вы сможете снова выбрать награду по правилам акции.</p>' : it.delivery!=='activation' && (it.v>=CHECK_FROM || st.manualReview || st.frozen || st.debt) ? '<p>Заявка пройдёт проверку перед выдачей.</p>' : ''}
      ${it.delivery ? '<p class="ny-delivery">'+deliveryText(it)+'</p>' : contact || '<p>Бонусами можно оплатить товары сайта. Они действуют по 31 января 2027 года или не менее 7 полных дней с выдачи. Вывод деньгами недоступен.</p>'}`,
      'Забрать приз', form => {
        const contact = needsAccount ? {account:form.get('account'),extra:Object.fromEntries(extra.map((f,i)=>[f.key,form.get('extra'+i)]))} : undefined;
        act(action,{item,contact,gift:action==='choose' ? gift : undefined});
      });
  }
  root?.addEventListener('click', async e => {
    if (e.target.closest('#chestWrap') && st?.mode==='ready' && !busy) {
      if (!st.tg) enter();
      else if ($('#mainBtn').disabled) toast(chestBlock() || $('#mainBtn').textContent);
      else enter(openGift);
      return;
    }
    const b = e.target.closest('button');
    if (!b || b.disabled || busy) return;
    const d = b.dataset;
    if ('retry' in d) { refresh(); return; }
    if (!st) return;
    if (d.tab || d.tabgo) {
      switchTab(d.tab || d.tabgo, !!d.tabgo);
      if (d.tabgo) $('#tabs [aria-selected="true"]').focus({preventScroll:true});
      return;
    }
    if ('close' in d) { dialog.close(); return; }
    if ('login' in d) return login();
    if ('join' in d || d.taskgo==='tg') return enter();
    if (d.taskgo) {
      if (!st.tg) return enter();
      location.hash = d.taskgo==='friend' ? '#/invite' : d.taskgo==='review' ? '#/account' : '#/';
      return;
    }
    if ('door' in d) return enter(() => act('day',{day:st.day}));
    if (d.restore) {
      const day = +d.restore;
      if (free(day)) return act('day',{day});
      if (st.keys<1) return feedback('Для восстановления нужна одна снежинка.');
      return confirmBox('Вернуть '+dm(day)+'?',`<p>Спишем 1 снежинку и начислим ${GIFTS[day-1].p} баллов. Доступно восстановлений — ${restoreLeft()} из ${RESTORE_MAX}.</p>`,'Вернуть день',()=>act('day',{day}));
    }
    if (d.claim) return enter(() => act('task',{task:d.claim}));
    if (d.buy) return enter(() => choose('shop', d.buy));
    if (d.pick) {
      st.pick = selected = d.pick;
      renderStage();
      return;
    }
    if (b.id==='mainBtn') return st.pending ? choose('choose',st.pick) : enter(openGift);
    if ('fair' in d) {
      $('#fair').hidden = false; $('#fair').scrollIntoView({block:'start',behavior:RM?'instant':'smooth'});
    }
    if ('fairx' in d) $('#fair').hidden = true;
    if ('copy' in d) {
      try { await navigator.clipboard.writeText(st.fair.hash); toast('Отпечаток скопирован'); }
      catch { toast('Выделите отпечаток ключа и скопируйте вручную.'); }
    }
    if ('verify' in d) return verify(b);
    if ('reveal' in d || 'cs' in d) {
      const params = {hash:st.fair.hash,nonce:st.fair.n,client:'cs' in d ? $('#fbCs').value.trim() : ''};
      if ('cs' in d && !/^[a-zA-Z0-9_-]{1,64}$/.test(params.client)) return toast('Введите до 64 латинских букв, цифр, дефис или _.');
      return act('reveal',params);
    }
  });
  document.addEventListener('visibilitychange',() => { if (!document.hidden) refresh(); });
  window.addEventListener('pageshow',e => { if (e.persisted) refresh(); });
  setInterval(()=>{ if (active || currentUser || lastView==='home') refresh(); },45000);
  function user(id) {
    if (id!==currentUser) {
      currentUser = id;
      ++version;
      busy=false; sig=''; st=null; selected=previousGift=null; tab='cal';
      dismissed=null;
      renderReceipts(null);
      chip.hidden=true; chip.querySelector('b').textContent='';
      chip.closest('a').setAttribute('aria-label','Новый год');
      if ($('#nyBonus')) { $('#nyBonus').hidden=true; $('#nyBonus').textContent=''; }
      wallet(empty());
      if (root) {
        dialog.close(); dialog.replaceChildren(); root.removeAttribute('aria-busy');
        $('.evh').hidden=false;
        $('#nyUnlock').textContent='';
        for (const el of $$('#nyBlocked,#nyPanels,#tgGate,#nyHistory,#nyNotice,#fair,.evh-stats')) el.hidden=true;
        for (const el of $$('#stPreview,#stPts span,#stKeys span,#stStreak span,#nyFeedback,#nyHistory,#fbRes,#fbHash')) el.replaceChildren();
        $('#nyLoading').hidden=false;
      }
    }
    if (id || active) refresh();
  }
  function route(view,h) {
    if (lastView !== view) removeFloating();
    lastView = view;
    active = !!root && view==='winter';
    if (!active && dialog?.open) dialog.close();
    if (view==='home' && promo) refresh();
    if (active) {
      pendingAnchor = h!=='#/winter' ? h : '';
      if (pendingAnchor && st) jump();
      refresh();
    }
  }
  return {user, route, refresh, receipt};
};
