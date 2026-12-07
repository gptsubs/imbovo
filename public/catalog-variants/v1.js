/* Вариант 1 — как у FunPay: справочник игр с подразделами-ссылками, внутри игры — вкладки и плотная таблица. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const TOP = 15, ROWS = 10;
  const st = { group: 'all', letter: '', auto: false, sort: 'sold', dir: -1 };

  function homeList() {
    return V.games.filter(g => (st.group === 'all' || g.group === st.group) && (!st.letter || V.letter(g) === st.letter) && (!st.auto || g.delivery.auto));
  }

  function home() {
    const have = new Set(V.games.map(V.letter));
    const list = homeList(), shown = list.slice(0, TOP);
    const chips = [{ id: 'all', name: 'Все', n: V.games.length }, ...V.GROUPS.map(x => ({ id: x.id, name: x.name, n: V.games.filter(g => g.group === x.id).length }))];
    return `<section class="fp">
      <div class="fp-head">
        <div><h1 class="h1">Каталог</h1><p class="lead">${V.games.length} игр и сервисов. Сверху — то, что покупают чаще всего.</p></div>
        <div class="fp-sort">${i('trend')}Сортировка: <b>по покупкам</b></div>
      </div>
      <div class="fp-abc" role="toolbar" aria-label="Первая буква">
        <button type="button" class="fp-l fp-all${st.letter ? '' : ' on'}" data-act="letter" data-arg="">Все</button>
        ${['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(l => `<button type="button" class="fp-l${st.letter === l ? ' on' : ''}" data-act="letter" data-arg="${l}"${have.has(l) ? '' : ' disabled'}>${l}</button>`).join('')}
      </div>
      <div class="fp-bar">
        ${chips.map(c => `<button type="button" class="chip${st.group === c.id ? ' on' : ''}" data-act="group" data-arg="${c.id}">${esc(c.name)} <small>${c.n}</small></button>`).join('')}
        <button type="button" class="tog${st.auto ? ' on' : ''}" data-act="auto">Только моментальная выдача <i></i></button>
      </div>
      ${shown.length ? `<div class="fp-dir">${shown.map(g => `<div class="fp-it">
          <img src="${V.icon(g)}" alt="" loading="lazy">
          <a class="fp-nm" href="#/g/${g.id}">${esc(g.name)}</a>
          <span class="fp-n">${V.buys(g.sold)}</span>
          <div class="fp-subs">${g.subs.map(s => `<a href="#/g/${g.id}/${s.id}">${esc(s.name)} <small>${s.count}</small></a>`).join('')}</div>
        </div>`).join('')}</div>` : `<div class="empty">Ничего не нашлось. Сбросьте букву или раздел — или <button type="button" class="lnk" data-focus-search>${i('search')}поищите по названию</button></div>`}
      ${V.more(shown.length, list.length)}
    </section>`;
  }

  function game(g, sub) {
    let list = V.productsOf(g, sub).slice();
    if (st.sort === 'price') list.sort((a, b) => (a.price - b.price) * st.dir);
    else list.sort((a, b) => (a.sold - b.sold) * st.dir);
    const shown = list.slice(0, ROWS);
    const arrow = k => st.sort === k ? (st.dir < 0 ? ' ▼' : ' ▲') : '';
    return `<section class="fp">
      <div class="fp-gh">
        <img src="${V.icon(g)}" alt="">
        <div class="fp-ghx">
          <a class="fp-back" href="#/">${i('left')}Каталог · ${esc(g.groupName)}</a>
          <h1 class="h1">${esc(g.name)}</h1>
          <p class="lead">${esc(g.desc)}</p>
        </div>
        <div class="fp-stat"><b>${V.short(g.sold)}</b><span>покупок за месяц</span></div>
      </div>
      <div class="fp-tabs">
        <a class="chip${sub ? '' : ' on'}" href="#/g/${g.id}">Все <small>${g.products.length}</small></a>
        ${g.subs.length > 1 ? g.subs.map(s => `<a class="chip${sub === s.id ? ' on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)} <small>${s.count}</small></a>`).join('') : ''}
      </div>
      <div class="fp-tbl" role="table">
        <div class="fp-tr fp-th" role="row">
          <span>Описание</span><span class="fp-hd">Выдача</span>
          <button type="button" class="${st.sort === 'sold' ? 'on' : ''}" data-act="sort" data-arg="sold">Купили${arrow('sold')}</button>
          <button type="button" class="${st.sort === 'price' ? 'on' : ''}" data-act="sort" data-arg="price">Цена${arrow('price')}</button>
          <span></span>
        </div>
        ${shown.map(p => `<div class="fp-tr" role="row" data-buy="${g.id}|${p.id}">
          <span class="fp-d"><b>${esc(p.title)}</b><small>${esc(p.subName)}</small>${V.badges(p)}</span>
          <span class="fp-hd">${V.dl(g)}</span>
          <span class="fp-num">${V.fmt(p.sold)}</span>
          <span class="fp-pr">${V.rub(p.price)}</span>
          <span><button type="button" class="btn sm pri">Купить</button></span>
        </div>`).join('')}
      </div>
      ${list.length > ROWS ? `<div class="more">Показаны ${ROWS} из ${list.length}. Остальное — во вкладках выше или <button type="button" data-focus-search>${i('search')}через поиск</button></div>` : ''}
    </section>`;
  }

  V.mount({
    home, game,
    onRoute() { st.sort = 'sold'; st.dir = -1; },
    actions: {
      letter: l => { st.letter = l || ''; },
      group: x => { st.group = x; },
      auto: () => { st.auto = !st.auto; },
      sort: k => { if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = k === 'price' ? 1 : -1; } },
    },
  });
})();
