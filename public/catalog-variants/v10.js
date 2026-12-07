/* Вариант 10 — как у LootBar: крупные обложки игр с числом покупок (два ряда и «Все»); внутри — сетка паков и итог справа. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const COVERS = 14, PACKS = 12;
  const st = { type: 'all', sel: {} };
  const TYPES = [
    ['currency', 'Пополнение игр', 'coin'],
    ['wallets', 'Кошельки и карты', 'card'],
    ['subs', 'Подписки', 'crown'],
    ['auto', 'Моментальная выдача', 'bolt'],
  ];
  const typeFilter = t => (t === 'all' ? () => true : t === 'auto' ? g => g.delivery.auto : g => g.group === t);

  function home() {
    const list = V.games.filter(typeFilter(st.type)), shown = list.slice(0, COVERS);
    return `<section class="lb">
      <div class="lb-types">${TYPES.map(([k, t, ic]) => `<button type="button" class="lb-ty${st.type === k ? ' on' : ''}" data-act="type" data-arg="${k}"><span>${i(ic)}</span><b>${t}</b><small>${V.games.filter(typeFilter(k)).length}</small></button>`).join('')}
        <button type="button" class="lb-ty" data-act="all"><span>${i('grid')}</span><b>Все игры</b><small>${V.games.length}</small></button></div>
      <div class="lb-h">
        <h2 class="h2">${st.type === 'all' ? 'Популярные пополнения' : esc(TYPES.find(t => t[0] === st.type)[1])}</h2>
        ${st.type !== 'all' ? `<button type="button" class="lb-x" data-act="type" data-arg="all">${i('x')}Сбросить</button>` : ''}
        <button type="button" class="lb-allb" data-act="all">Все (${list.length}) ${i('right')}</button>
      </div>
      <div class="lb-grid">${shown.map((g, k) => `<a class="lb-c" href="#/g/${g.id}">
          <span class="lb-cv" style="--c:${V.color(g)}"><img src="${V.icon(g)}" alt="" loading="lazy">${g.rank < 3 ? '<em>ХИТ</em>' : ''}<i>от ${V.rub(g.minPrice)}</i></span>
          <b>${esc(g.name)}</b>
          <small>${i(g.delivery.auto ? 'bolt' : 'clock')}${esc(g.delivery.eta)} · ${V.short(g.sold)} куплено</small>
        </a>`).join('')}</div>
      ${V.more(shown.length, list.length)}
    </section>`;
  }

  function game(g, sub) {
    const list = V.productsOf(g, sub), shown = list.slice(0, PACKS);
    const sel = shown.find(p => p.id === st.sel[g.id]) || shown[0];
    return `<section class="lb-g">
      <div class="lb-gh" style="--c:${V.color(g)}">
        <img src="${V.icon(g)}" alt="">
        <div>
          <h1 class="h1">${esc(g.name)}</h1>
          <div class="lb-pills"><span>${i('bolt')}Быстро</span><span>${i('shield')}Безопасно</span><span>${i('help')}Поддержка 24/7</span></div>
        </div>
        <div class="lb-gr"><b>${V.short(g.sold)}</b><span>куплено за месяц</span></div>
      </div>
      <div class="lb-gb">
        <div class="lb-gm">
          ${g.subs.length > 1 ? `<div class="lb-tabs"><a class="${sub ? '' : 'on'}" href="#/g/${g.id}">Все</a>${g.subs.map(s => `<a class="${sub === s.id ? 'on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}
          <div class="lb-packs">${shown.map(p => `<button type="button" class="lb-p${p.id === sel.id ? ' on' : ''}" data-act="sel" data-arg="${p.id}">
              ${p.hit ? '<em>ХИТ</em>' : p.value ? '<em class="v">ВЫГОДНО</em>' : ''}
              <span class="lb-pi"><img src="${V.icon(g)}" alt=""><b>${esc(p.big || '★')}</b></span>
              <span class="lb-pt">${esc(p.big ? p.unit : p.title.replace(/\s*\(.*\)/, ''))}</span>
              <strong>${V.rub(p.price)}</strong>
              <small>${V.fmt(p.sold)} куплено</small>
            </button>`).join('')}</div>
          ${list.length > PACKS ? `<div class="more">Показаны ${PACKS} из ${list.length} — остальные во вкладках или <button type="button" data-focus-search>${i('search')}через поиск</button></div>` : ''}
        </div>
        <aside class="lb-sum">
          <div class="lb-sh">Ваш заказ</div>
          <div class="lb-si"><img src="${V.icon(g)}" alt=""><div><b>${esc(sel.title)}</b><span>${esc(g.name)}</span></div></div>
          <label class="fld"><span>${esc(g.field.label)}</span>${V.field(g)}</label>
          <div class="lb-rows"><div><span>Цена</span><b>${V.rub(sel.price)}</b></div><div><span>Выдача</span><b>${esc(g.delivery.eta)}</b></div></div>
          <div class="lb-tot"><span>Итого</span><strong>${V.rub(sel.price)}</strong></div>
          <button type="button" class="btn pri wide" data-buy="${g.id}|${sel.id}">Купить сейчас</button>
          <p class="lb-g-note">${i('shield')}Гарантия: не пришло — вернём деньги</p>
        </aside>
      </div>
    </section>`;
  }

  V.mount({
    home, game,
    actions: {
      type: k => { st.type = st.type === k ? 'all' : k; },
      all: () => { V.sheetGames('Все игры и сервисы — по популярности', V.games.filter(typeFilter(st.type))); return false; },
      sel: id => { st.sel[V.game.id] = id; },
    },
  });
})();
