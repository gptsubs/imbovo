/* Вариант 4 — как у Kupikod: на главной «моментальная покупка» в одном блоке; в игре — список игр, паки и корзина в три колонки. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const TABS = [['hits', 'Хиты'], ['currency', 'Игровая валюта'], ['wallets', 'Кошельки и карты'], ['subs', 'Подписки']];
  const LIST = 12, PACKS_HOME = 8, PACKS = 9;
  const st = { tab: 'hits', g: null, sel: {}, reg: 'RUB', amount: 1000, pay: 'sbp', err: '', lq: '' };

  const tabGames = () => (st.tab === 'hits' ? V.games : V.games.filter(g => g.group === st.tab)).slice(0, 8);
  const selOf = g => g.products.find(p => p.id === st.sel[g.id]) || g.products[0];
  const total = g => (g.id === 'steam' ? V.steamPrice(g, st.amount, st.reg) : selOf(g).price);

  function steamForm(g) {
    const L = V.steamLimits(g, st.reg), r = V.steamRegions(g).find(x => x.cur === L.cur);
    return `<div class="kk-seg">${V.steamRegions(g).map(x => `<button type="button" class="${x.cur === L.cur ? 'on' : ''}" data-act="reg" data-arg="${x.cur}">${esc(x.label)} · ${esc(x.sign)}</button>`).join('')}</div>
      <label class="fld"><span>Сумма, ${esc(L.sign)} · от ${V.money(L.min, L.sign)} до ${V.money(L.max, L.sign)}</span><input class="inp" inputmode="numeric" value="${st.amount}" data-inp="amt"></label>
      <div class="kk-qa">${(r.quick || []).map(a => `<button type="button" class="${+st.amount === a ? 'on' : ''}" data-act="amt" data-arg="${a}">${V.money(a, r.sign)}</button>`).join('')}</div>`;
  }
  const packs = (g, list) => `<div class="kk-packs">${list.map(p => `<button type="button" class="kk-pk${selOf(g).id === p.id ? ' on' : ''}" data-act="sel" data-arg="${p.id}">
      ${p.hit ? `<em>${i('fire')}хит</em>` : p.value ? '<em class="v">выгодно</em>' : ''}
      <b>${esc(p.title.replace(/\s*\(.*\)/, ''))}</b><span>${esc(p.note || p.subName)}</span><strong>${V.rub(p.price)}</strong>
    </button>`).join('')}</div>`;

  function pay(g) {
    const p = g.id === 'steam' ? null : selOf(g);
    return `<div class="kk-pay">
      <div class="kk-ph">Оплата</div>
      <div class="kk-seg kk-pm">${[['sbp', 'СБП'], ['card', 'Карта'], ['crypto', 'Крипта']].map(([k, t]) => `<button type="button" class="${st.pay === k ? 'on' : ''}" data-act="pay" data-arg="${k}">${t}</button>`).join('')}</div>
      <input class="inp kk-promo" data-keep="promo" placeholder="Промокод" autocomplete="off">
      <div class="kk-rows">
        <div><span>Товар</span><b>${p ? esc(p.title) : 'Пополнение Steam'}</b></div>
        <div><span>Выдача</span><b>${esc(g.delivery.eta)}</b></div>
      </div>
      <div class="kk-tot"><span>Итого</span><b id="kk-total">${V.rub(total(g))}</b></div>
      <p class="kk-err" id="kk-err">${esc(st.err)}</p>
      <button type="button" class="btn pri wide" data-act="buy">Купить</button>
      <p class="kk-fine">Комиссия способа оплаты — на странице оплаты</p>
    </div>`;
  }

  function home() {
    const games = tabGames();
    if (!st.g || !games.some(g => g.id === st.g)) st.g = games[0].id;
    const g = V.byId[st.g];
    const rest = V.games.filter(x => !games.includes(x)).slice(0, 8);
    return `<section class="kk">
      <div class="kk-box">
        <div class="kk-bh">
          <h1 class="h2">${i('bolt')}Моментальная покупка</h1>
          <div class="kk-tabs">${TABS.map(([k, t]) => `<button type="button" class="${st.tab === k ? 'on' : ''}" data-act="tab" data-arg="${k}">${t}</button>`).join('')}</div>
        </div>
        <div class="kk-icons">${games.map(x => `<button type="button" class="kk-ic${x.id === g.id ? ' on' : ''}" data-act="g" data-arg="${x.id}"><img src="${V.icon(x)}" alt=""><span>${esc(x.name)}</span></button>`).join('')}</div>
        <div class="kk-body">
          <div class="kk-form">
            <div class="kk-fg"><img src="${V.icon(g)}" alt=""><div><b>${esc(g.name)}</b>${V.dl(g)}</div><a class="lnk" href="#/g/${g.id}">Все товары ${i('arrow')}</a></div>
            <label class="fld"><span>${esc(g.field.label)}</span>${V.field(g)}</label>
            ${g.id === 'steam' ? steamForm(g) : packs(g, g.products.slice(0, PACKS_HOME))}
          </div>
          ${pay(g)}
        </div>
      </div>
      <div class="kk-next"><span>Ещё игры</span>${rest.map(x => `<a class="chip" href="#/g/${x.id}"><img src="${V.icon(x)}" alt="">${esc(x.name)}</a>`).join('')}<button type="button" class="chip" data-focus-search>${i('search')}Остальные — в поиске</button></div>
    </section>`;
  }

  function listItems() {
    const q = st.lq.trim();
    const list = q ? V.search(q, { g: LIST, p: 0 }).games : V.games.slice(0, LIST);
    return list.map(x => `<a class="kk-li${V.game && x.id === V.game.id ? ' on' : ''}" href="#/g/${x.id}"><img src="${V.icon(x)}" alt=""><span>${esc(x.name)}</span><small>от ${V.rub(x.minPrice)}</small></a>`).join('') ||
      '<p class="kk-none">Не нашли такую игру</p>';
  }

  function game(g, sub) {
    const list = V.productsOf(g, sub);
    return `<section class="kk-g">
      <aside class="kk-list">
        <div class="kk-lsb">${i('search')}<input data-inp="lq" value="${esc(st.lq)}" placeholder="Найти игру" autocomplete="off" aria-label="Найти игру в списке"></div>
        <div class="kk-lh">${st.lq ? 'Найдено' : 'Популярные'}</div>
        <div id="kk-items">${listItems()}</div>
        ${st.lq ? '' : `<p class="kk-lf">ещё ${V.games.length - LIST} — через поиск выше</p>`}
      </aside>
      <div class="kk-c">
        <div class="kk-ban" style="--c:${V.color(g)}"><img src="${V.icon(g)}" alt=""><div><h1 class="h2">${esc(g.name)}</h1><p>${esc(g.desc)}</p></div></div>
        ${g.subs.length > 1 && g.id !== 'steam' ? `<div class="kk-tabs kk-st"><a class="${sub ? '' : 'on'}" href="#/g/${g.id}">Все</a>${g.subs.map(s => `<a class="${sub === s.id ? 'on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}
        <label class="fld"><span>${esc(g.field.label)}</span>${V.field(g)}</label>
        ${g.id === 'steam' ? steamForm(g) : packs(g, list.slice(0, PACKS))}
        ${g.id !== 'steam' && list.length > PACKS ? `<div class="more">Показаны ${PACKS} самых покупаемых из ${list.length} — остальные во вкладках выше</div>` : ''}
      </div>
      <aside class="kk-cart">${pay(g)}</aside>
    </section>`;
  }

  V.mount({
    home, game,
    onRoute(g, sub) {
      st.err = '';
      if (g && g.id === 'steam') {
        st.reg = sub ? sub.toUpperCase() : 'RUB';
        const r = V.steamRegions(g).find(x => x.cur === st.reg) || V.steamRegions(g)[0];
        st.amount = (r.quick || [1000])[1] || r.quick[0];
      }
    },
    actions: {
      tab: k => { st.tab = k; st.g = null; st.err = ''; },
      g: id => { st.g = id; st.err = ''; },
      sel: id => { st.sel[(V.game || V.byId[st.g]).id] = id; },
      reg: cur => { st.reg = cur; const r = V.steamRegions(V.byId.steam).find(x => x.cur === cur); st.amount = (r.quick || [1000])[1] || r.quick[0]; st.err = ''; },
      amt: a => { st.amount = +a; st.err = ''; },
      pay: k => { st.pay = k; },
      buy: () => {
        const g = V.game || V.byId[st.g];
        if (g.id === 'steam') { st.err = V.buySteam(st.amount, st.reg); return !!st.err; }
        V.buy(g.id, selOf(g).id);
        return false;
      },
    },
    inputs: {
      amt: v => {
        st.amount = +String(v).replace(/\D/g, '') || 0; st.err = '';
        const el = document.getElementById('kk-total'); if (el) el.textContent = V.rub(V.steamPrice(V.byId.steam, st.amount, st.reg));
        const er = document.getElementById('kk-err'); if (er) er.textContent = '';
        document.querySelectorAll('.kk-qa button').forEach(b => b.classList.toggle('on', +b.dataset.arg === st.amount));
      },
      lq: v => { st.lq = v; const el = document.getElementById('kk-items'); if (el) el.innerHTML = listItems(); },
    },
  });
})();
