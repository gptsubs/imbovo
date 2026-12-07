/* Вариант 3 — как у Plati.market: фильтры слева, обложки по популярности; в игре — «Лучшее предложение» и рейтинг с числом продаж. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const TILES = 10, ROWS = 8;
  const st = { group: 'all', auto: false, letter: '', hsort: 'pop', sort: 'pop' };

  const radio = (on, act, arg, label, n) => `<button type="button" class="pl-r${on ? ' on' : ''}" data-act="${act}" data-arg="${arg}"><i></i>${esc(label)}${n != null ? `<small>${n}</small>` : ''}</button>`;

  function filtered() {
    let list = V.games.filter(g => (st.group === 'all' || g.group === st.group) && (!st.auto || g.delivery.auto) && (!st.letter || V.letter(g) === st.letter));
    if (st.hsort === 'name') list = list.slice().sort((a, b) => a.name.localeCompare(b.name));
    if (st.hsort === 'cheap') list = list.slice().sort((a, b) => a.minPrice - b.minPrice);
    return list;
  }

  function home() {
    const have = [...new Set(V.games.map(V.letter))].sort();
    const list = filtered(), shown = list.slice(0, TILES);
    return `<section class="pl">
      <aside class="pl-f">
        <div class="pl-fh">Раздел</div>
        ${radio(st.group === 'all', 'group', 'all', 'Все', V.games.length)}
        ${V.GROUPS.map(x => radio(st.group === x.id, 'group', x.id, x.name, V.games.filter(g => g.group === x.id).length)).join('')}
        <div class="pl-fh">Выдача</div>
        <button type="button" class="tog${st.auto ? ' on' : ''}" data-act="auto">Моментальная <i></i></button>
        <div class="pl-fh">По алфавиту</div>
        <div class="pl-abc">${have.map(l => `<button type="button" class="${st.letter === l ? 'on' : ''}" data-act="letter" data-arg="${l}">${l}</button>`).join('')}</div>
        ${st.group !== 'all' || st.auto || st.letter ? `<button type="button" class="pl-reset" data-act="reset">${i('x')}Сбросить фильтры</button>` : ''}
      </aside>
      <div class="pl-m">
        <div class="pl-mh">
          <div><h1 class="h1">Игры и сервисы</h1><p class="lead">Найдено категорий: <b>${list.length}</b></p></div>
          <div class="pl-sort"><span>Сортировка:</span>${[['pop', 'Популярные'], ['cheap', 'Дешевле'], ['name', 'По названию']].map(([k, t]) => `<button type="button" class="${st.hsort === k ? 'on' : ''}" data-act="hsort" data-arg="${k}">${t}</button>`).join('')}</div>
        </div>
        ${shown.length ? `<div class="pl-grid">${shown.map((g, k) => `<a class="pl-t" href="#/g/${g.id}">
            <span class="pl-cv" style="--c:${V.color(g)}"><img src="${V.icon(g)}" alt="" loading="lazy">${st.hsort === 'pop' ? `<em>#${g.rank + 1}</em>` : ''}</span>
            <b>${esc(g.name)}</b>
            <small><span>Продано ${V.short(g.sold)}</span><span>от ${V.rub(g.minPrice)}</span></small>
          </a>`).join('')}</div>` : `<div class="empty">Под эти фильтры ничего не подходит.</div>`}
        ${V.more(shown.length, list.length, st.hsort === 'pop' ? 'самых продаваемых' : 'категорий')}
      </div>
    </section>`;
  }

  function best(g) {
    const ps = g.products, used = new Set(), out = [];
    const add = (p, tag, cls, why) => { if (p && !used.has(p.id)) { used.add(p.id); out.push({ p, tag, cls, why }); } };
    add(ps[0], 'Хит продаж', 'b-hit', `${V.fmt(ps[0].sold)} продаж за месяц`);
    const val = ps.find(p => p.value);
    if (val) add(val, 'Выгодно', 'b-val', 'Лучшая цена за единицу');
    const cheap = ps.reduce((a, p) => (p.price < a.price ? p : a), ps[0]);
    add(cheap, 'Дешевле всего', 'b-low', 'Самый доступный вариант');
    if (out.length < 3) add(ps.find(p => !used.has(p.id)), 'Тоже берут', 'b-hit', `${V.fmt((ps.find(p => !used.has(p.id)) || ps[0]).sold)} продаж за месяц`);
    return out.slice(0, 3);
  }

  function game(g, sub) {
    let list = V.productsOf(g, sub).slice();
    if (st.sort === 'cheap') list.sort((a, b) => a.price - b.price);
    if (st.sort === 'dear') list.sort((a, b) => b.price - a.price);
    const shown = list.slice(0, ROWS);
    return `<section class="pl">
      <aside class="pl-f">
        ${g.subs.length > 1 ? `<div class="pl-fh">Раздел</div>
          ${radio(!sub, 'sub', '', 'Все товары', g.products.length)}
          ${g.subs.map(s => radio(sub === s.id, 'sub', s.id, s.name, s.count)).join('')}` : ''}
        <div class="pl-fh">Как получить</div>
        <p class="pl-info">${i(g.delivery.auto ? 'bolt' : 'clock')}<span><b>${esc(g.delivery.how)}</b>${esc(g.delivery.eta === 'сразу' ? 'Сразу после оплаты' : 'Обычно ' + g.delivery.eta)}</span></p>
        <p class="pl-info">${i('shield')}<span><b>Гарантия</b>Не пришло — вернём деньги</span></p>
        <a class="pl-reset" href="#/">${i('left')}Все категории</a>
      </aside>
      <div class="pl-m">
        <nav class="pl-crumbs"><a href="#/">Каталог</a>${i('right')}<span>${esc(g.groupName)}</span>${i('right')}<b>${esc(g.name)}</b></nav>
        <div class="pl-gh">
          <img src="${V.icon(g)}" alt="">
          <div><h1 class="h1">${esc(g.name)}</h1><p class="lead">Продано за месяц: <b>${V.fmt(g.sold)}</b> · ${g.products.length} ${V.plural(g.products.length, ['товар', 'товара', 'товаров'])}</p></div>
        </div>
        ${sub ? '' : `<div class="pl-best">${best(g).map(b => `<div class="pl-b" data-buy="${g.id}|${b.p.id}" role="button" tabindex="0">
            <span class="bdg ${b.cls}">${esc(b.tag)}</span>
            <b>${esc(b.p.title)}</b><small>${esc(b.why)}</small>
            <div><strong>${V.rub(b.p.price)}</strong><span class="btn sm pri">Купить</span></div>
          </div>`).join('')}</div>`}
        <div class="pl-tabs">${[['pop', 'Популярные'], ['cheap', 'Сначала дешевые'], ['dear', 'Сначала дорогие']].map(([k, t]) => `<button type="button" class="${st.sort === k ? 'on' : ''}" data-act="sort" data-arg="${k}">${t}</button>`).join('')}</div>
        <div class="pl-rows">${shown.map((p, k) => `<div class="pl-row" data-buy="${g.id}|${p.id}">
            <span class="pl-n">${st.sort === 'pop' ? k + 1 : ''}</span>
            <span class="pl-d"><b>${esc(p.title)}</b>${V.badges(p)}</span>
            <span class="pl-s">Продано ${V.fmt(p.sold)}</span>
            <span class="pl-p">${V.rub(p.price)}</span>
            <span class="btn sm">Купить</span>
          </div>`).join('')}</div>
        ${list.length > ROWS ? `<div class="more">Показаны ${ROWS} из ${list.length}. Остальное — фильтром слева или <button type="button" data-focus-search>${i('search')}через поиск</button></div>` : ''}
      </div>
    </section>`;
  }

  V.mount({
    home, game,
    onRoute() { st.sort = 'pop'; },
    actions: {
      group: x => { st.group = x; },
      auto: () => { st.auto = !st.auto; },
      letter: l => { st.letter = st.letter === l ? '' : l; },
      reset: () => { st.group = 'all'; st.auto = false; st.letter = ''; },
      hsort: k => { st.hsort = k; },
      sort: k => { st.sort = k; },
      sub: s => { location.hash = '#/g/' + V.game.id + (s ? '/' + s : ''); return false; },
    },
  });
})();
