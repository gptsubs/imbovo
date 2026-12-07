/* Вариант 8 — как у Eneba: ряды конкретных товаров-бестселлеров с ценой и «Смотреть все»; внутри — варианты списком и блок покупки. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const N = 6, OPTIONS = 8;
  const st = { sel: {} };

  const RAILS = [
    { id: 'topups', title: 'Хиты пополнений', sub: 'Самый покупаемый товар в каждой игре', pick: n => V.games.filter(g => g.group === 'currency').slice(0, n).map(g => g.products[0]) },
    { id: 'cards', title: 'Бестселлеры: карты и подписки', sub: 'Коды приходят сразу после оплаты', pick: n => V.topProducts(n, p => p.g.group !== 'currency', 2) },
  ];

  const card = p => `<div class="en-c" data-buy="${p.gid}|${p.id}" role="button" tabindex="0">
      ${V.art(p)}
      <div class="en-ci">
        <span class="en-pl">${esc(p.g.name)}</span>
        <b>${esc(p.title)}</b>
        <div class="en-cp"><strong>${V.rub(p.price)}</strong></div>
        <small>${V.buys(p.sold)} за месяц</small>
      </div>
      <span class="en-cart" title="Купить">${i('cart')}</span>
    </div>`;

  function home() {
    const nav = V.games.slice(0, 11);
    return `<section class="en">
      <nav class="en-nav">${nav.map(g => `<a href="#/g/${g.id}"><img src="${V.icon(g)}" alt=""><span>${esc(g.name)}</span></a>`).join('')}
        <button type="button" data-act="allgames"><span class="en-all">${i('grid')}</span><span>Все ${V.games.length}</span></button></nav>
      ${RAILS.map(r => `<div class="en-rail">
        <div class="en-rh"><div><h2 class="h2">${esc(r.title)}</h2><p class="lead">${esc(r.sub)}</p></div><button type="button" class="en-see" data-act="see" data-arg="${r.id}">Смотреть все ${i('arrow')}</button></div>
        <div class="en-cards">${r.pick(N).map(card).join('')}</div>
      </div>`).join('')}
    </section>`;
  }

  function game(g, sub) {
    const list = V.productsOf(g, sub), shown = list.slice(0, OPTIONS);
    const sel = shown.find(p => p.id === st.sel[g.id]) || shown[0];
    const with_ = V.topProducts(4, p => p.gid !== g.id && p.g.group === g.group, 1);
    return `<section class="en-g">
      <div class="en-gl">${V.art(sel, 'en-big')}</div>
      <div class="en-gm">
        <a class="en-back" href="#/">${i('left')}Каталог</a>
        <h1 class="h1">${esc(g.name)}</h1>
        <p class="lead">${esc(g.desc)}</p>
        ${g.subs.length > 1 ? `<div class="en-tabs"><a class="${sub ? '' : 'on'}" href="#/g/${g.id}">Все</a>${g.subs.map(s => `<a class="${sub === s.id ? 'on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}
        <div class="en-opts" role="radiogroup">${shown.map(p => `<button type="button" role="radio" aria-checked="${p.id === sel.id}" class="en-o${p.id === sel.id ? ' on' : ''}" data-act="sel" data-arg="${p.id}">
            <i></i><span class="en-ot"><b>${esc(p.title)}</b>${V.badges(p)}</span><small>${V.fmt(p.sold)} купили</small><strong>${V.rub(p.price)}</strong>
          </button>`).join('')}</div>
        ${list.length > OPTIONS ? `<p class="en-mini">Ещё ${list.length - OPTIONS} — во вкладках выше или <button type="button" class="lnk" data-focus-search>в поиске</button></p>` : ''}
      </div>
      <aside class="en-buy">
        <span class="en-bt">${esc(sel.title)}</span>
        <strong>${V.rub(sel.price)}</strong>
        <button type="button" class="btn pri wide" data-buy="${g.id}|${sel.id}">Купить сейчас</button>
        <button type="button" class="btn wide" data-buy="${g.id}|${sel.id}">${i('cart')}В корзину</button>
        <ul>
          <li>${i(g.delivery.auto ? 'bolt' : 'clock')}${esc(g.delivery.how)} · ${esc(g.delivery.eta)}</li>
          <li>${i('shield')}Не пришло — вернём деньги</li>
          <li>${i('help')}Поддержка 24/7 в Telegram</li>
        </ul>
      </aside>
      ${with_.length ? `<div class="en-with"><div class="en-wh">Покупают вместе</div>${with_.map(p => `<div class="en-w" data-buy="${p.gid}|${p.id}" role="button" tabindex="0"><img src="${V.icon(p.g)}" alt=""><div><b>${esc(p.title)}</b><span>${esc(p.g.name)}</span></div><strong>${V.rub(p.price)}</strong></div>`).join('')}</div>` : ''}
    </section>`;
  }

  V.mount({
    home, game,
    actions: {
      sel: id => { st.sel[V.game.id] = id; },
      allgames: () => { V.sheetGames('Все игры и сервисы — по популярности', V.games); return false; },
      see: id => {
        const r = RAILS.find(x => x.id === id);
        const list = id === 'topups' ? V.topProducts(15, p => p.g.group === 'currency', 2) : r.pick(15);
        V.sheet(r.title, `<div class="en-sheet">${list.map(card).join('')}</div><p class="m-note">Здесь 15 самых покупаемых. Остальное — через поиск сверху.</p>`);
        return false;
      },
    },
  });
})();
