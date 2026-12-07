/* Вариант 2 — как у Playerok: ряд иконок популярных игр, быстрый виджет пополнения и крупные карточки товаров. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const ICONS = 12, CARDS = 8, GAME_CARDS = 12;
  const QUICK = ['steam', 'playstation', 'roblox', 'pubg', 'telegram-premium'];
  const st = { feed: 'all', q: 'steam', reg: 'RUB', amount: 1000, pack: {}, err: '' };

  const card = p => `<div class="po-c" data-buy="${p.gid}|${p.id}" role="button" tabindex="0">
      ${V.art(p, '', true)}
      <div class="po-ci"><b>${esc(p.title)}</b><span>${esc(p.g.name)}</span></div>
      <div class="po-cm"><strong>${V.rub(p.price)}</strong><small>${V.buys(p.sold)}</small></div>
    </div>`;

  function quick() {
    const g = V.byId[st.q] || V.games[0];
    let form;
    if (g.id === 'steam') {
      const L = V.steamLimits(g, st.reg), r = V.steamRegions(g).find(x => x.cur === L.cur);
      form = `<label class="fld"><span>${esc(g.field.label)}</span>${V.field(g, 'po-in')}</label>
        <div class="po-seg">${V.steamRegions(g).map(x => `<button type="button" class="${x.cur === L.cur ? 'on' : ''}" data-act="reg" data-arg="${x.cur}">${esc(x.label)} ${esc(x.sign)}</button>`).join('')}</div>
        <label class="fld"><span>Сумма пополнения, ${esc(L.sign)}</span><input class="po-in" id="po-amt" inputmode="numeric" value="${st.amount}" data-inp="amt"></label>
        <div class="po-seg po-qa">${(r.quick || []).map(a => `<button type="button" data-act="amt" data-arg="${a}" class="${+st.amount === a ? 'on' : ''}">${V.money(a, r.sign)}</button>`).join('')}</div>`;
    } else {
      const ps = g.products, cur = st.pack[g.id] || ps[0].id;
      form = `<label class="fld"><span>${esc(g.field.label)}</span>${V.field(g, 'po-in')}</label>
        <label class="fld"><span>Что купить</span><select class="po-in" data-chg="pack">${ps.map(p => `<option value="${p.id}"${p.id === cur ? ' selected' : ''}>${esc(p.title)} — ${V.rub(p.price)}</option>`).join('')}</select></label>
        <p class="po-note">${i('bolt')}${esc(g.delivery.how)} · ${esc(g.delivery.eta)}</p>`;
    }
    return `<div class="po-quick">
      <div class="po-qt" role="tablist">${QUICK.map(id => V.byId[id]).filter(Boolean).map(x => `<button type="button" role="tab" class="${x.id === g.id ? 'on' : ''}" data-act="q" data-arg="${x.id}" title="${esc(x.name)}"><img src="${V.icon(x)}" alt=""></button>`).join('')}</div>
      <div class="po-qf">
        <div><h3>${g.id === 'steam' ? 'Пополнить Steam' : esc(g.name)}</h3><p class="po-sub">${g.id === 'steam' ? 'Без комиссии за пересчёт, по логину' : esc(g.groupName)}</p></div>
        ${form}
        <div class="po-tot"><span>К оплате</span><b id="po-price">${price(g)}</b></div>
        <p class="po-err" id="po-err">${esc(st.err)}</p>
        <button type="button" class="btn pri wide" data-act="buy">Купить</button>
      </div>
    </div>`;
  }
  function price(g) {
    if (g.id === 'steam') return V.rub(V.steamPrice(g, st.amount, st.reg));
    const p = g.products.find(x => x.id === (st.pack[g.id] || g.products[0].id));
    return V.rub(p.price);
  }

  function feedList() {
    const f = st.feed === 'all' ? null : p => p.g.group === st.feed;
    return V.topProducts(CARDS, f, st.feed === 'all' ? 1 : 2);
  }

  function home() {
    const top = V.games.slice(0, ICONS);
    return `<section class="po">
      <div class="po-games">
        ${top.map(g => `<a class="po-g" href="#/g/${g.id}"><img src="${V.icon(g)}" alt=""><span>${esc(g.name)}</span></a>`).join('')}
        <button type="button" class="po-g" data-act="all"><span class="po-plus">+${V.games.length - ICONS}</span><span>Все игры</span></button>
      </div>
      <div class="po-row">
        ${quick()}
        <div class="po-feed">
          <div class="po-fh">
            <h2 class="h2">Чаще всего покупают</h2>
            ${[{ id: 'all', short: 'Все' }, ...V.GROUPS].map(x => `<button type="button" class="chip${st.feed === x.id ? ' on' : ''}" data-act="feed" data-arg="${x.id}">${esc(x.short)}</button>`).join('')}
          </div>
          <div class="po-cards">${feedList().map(card).join('')}</div>
        </div>
      </div>
      <div class="more">Здесь только самое покупаемое. Остальные ${V.products.length - CARDS} товаров — <button type="button" data-focus-search>${i('search')}через поиск</button></div>
    </section>`;
  }

  function game(g, sub) {
    const list = V.productsOf(g, sub), shown = list.slice(0, GAME_CARDS);
    return `<section class="po">
      <div class="po-gh">
        <img src="${V.icon(g)}" alt="">
        <div><h1 class="h1">${esc(g.name)}</h1><p class="lead">${V.buys(g.sold)} за месяц · ${V.dl(g)}</p></div>
        <a class="btn" href="#/">${i('left')}Все игры</a>
      </div>
      <div class="po-tabs">
        <a class="chip${sub ? '' : ' on'}" href="#/g/${g.id}">Все товары <small>${g.products.length}</small></a>
        ${g.subs.length > 1 ? g.subs.map(s => `<a class="chip${sub === s.id ? ' on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)} <small>${s.count}</small></a>`).join('') : ''}
      </div>
      <div class="po-cards po-gc">${shown.map(card).join('')}</div>
      ${list.length > GAME_CARDS ? `<div class="more">Показаны ${GAME_CARDS} самых покупаемых из ${list.length}. Остальное — во вкладках выше или <button type="button" data-focus-search>${i('search')}через поиск</button></div>` : ''}
    </section>`;
  }

  V.mount({
    home, game,
    actions: {
      all: () => { V.sheetGames('Все игры и сервисы — по популярности', V.games); return false; },
      feed: x => { st.feed = x; },
      q: id => { st.q = id; st.err = ''; },
      reg: cur => { st.reg = cur; const r = V.steamRegions(V.byId.steam).find(x => x.cur === cur); st.amount = (r.quick || [1000])[1] || r.quick[0]; st.err = ''; },
      amt: a => { st.amount = +a; st.err = ''; },
      pack: (id) => { st.pack[st.q] = id; },
      buy: () => {
        if (st.q === 'steam') { st.err = V.buySteam(st.amount, st.reg); return !!st.err; }
        const g = V.byId[st.q];
        V.buy(g.id, st.pack[g.id] || g.products[0].id);
        return false;
      },
    },
    inputs: {
      amt: v => {
        st.amount = +String(v).replace(/\D/g, '') || 0; st.err = '';
        const el = document.getElementById('po-price'); if (el) el.textContent = V.rub(V.steamPrice(V.byId.steam, st.amount, st.reg));
        const er = document.getElementById('po-err'); if (er) er.textContent = '';
        document.querySelectorAll('.po-qa button').forEach(b => b.classList.toggle('on', +b.dataset.arg === st.amount));
      },
    },
  });
})();
