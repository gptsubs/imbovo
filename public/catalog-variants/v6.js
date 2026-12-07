/* Вариант 6 — как у RuStore Киоска: поиск и «Популярно» сверху, дальше полки по разделам — по несколько позиций и «Ещё». */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const st = { sel: {} };

  const tile = g => `<a class="rs-t" href="#/g/${g.id}"><img src="${V.icon(g)}" alt="" loading="lazy"><b>${esc(g.name)}</b><span>от ${V.rub(g.minPrice)}</span></a>`;
  function shelf(title, group, n, cls) {
    const all = V.games.filter(g => g.group === group);
    return `<div class="rs-sh${cls ? ' ' + cls : ''}">
      <div class="rs-shh"><h2 class="h2">${esc(title)}</h2>${all.length > n ? `<button type="button" class="rs-more" data-act="more" data-arg="${group}">Ещё ${all.length - n} ${i('right')}</button>` : `<span class="rs-cnt">${all.length}</span>`}</div>
      <div class="rs-row" style="--n:${n}">${all.slice(0, n).map(tile).join('')}</div>
    </div>`;
  }

  function home() {
    const pop = V.games.slice(0, 3), quick = V.games.slice(0, 6), stack = V.games.slice(0, 5);
    return `<section class="rs">
      <div class="rs-hero">
        <div class="rs-hx">
          <h1 class="h1">Пополнения, карты и подписки</h1>
          <p>Выдача за пару минут. Сначала — то, что берут чаще всего.</p>
          <div class="rs-sb">${i('search')}<input data-search placeholder="Игра, сервис или товар" autocomplete="off" aria-label="Поиск"></div>
          <div class="rs-q">${quick.map(g => `<a href="#/g/${g.id}"><img src="${V.icon(g)}" alt="">${esc(g.name)}</a>`).join('')}</div>
        </div>
        <div class="rs-stack" aria-hidden="true">${stack.map((g, k) => `<img src="${V.icon(g)}" alt="" style="--k:${k}">`).join('')}</div>
      </div>
      <div class="rs-shh"><h2 class="h2">Популярно</h2></div>
      <div class="rs-pop">${pop.map((g, k) => `<a class="rs-p" href="#/g/${g.id}" style="--c:${V.color(g)}">
          <img src="${V.icon(g)}" alt="">
          <div><em>№${k + 1} по покупкам</em><b>${esc(g.name)}</b><span>${esc(g.groupName)} · ${V.buys(g.sold)} за месяц</span></div>
          <strong>от ${V.rub(g.minPrice)}</strong>
        </a>`).join('')}</div>
      ${shelf('Игровая валюта', 'currency', 7)}
      <div class="rs-two">
        ${shelf('Кошельки и карты', 'wallets', 4)}
        ${shelf('Подписки', 'subs', 3)}
      </div>
    </section>`;
  }

  function game(g, sub) {
    const list = V.productsOf(g, sub), shown = list.slice(0, 8);
    const sel = shown.find(p => p.id === st.sel[g.id]) || shown[0];
    const similar = V.games.filter(x => x.group === g.group && x.id !== g.id).slice(0, 6);
    return `<section class="rs-g">
      <div class="rs-gh">
        <img src="${V.icon(g)}" alt="">
        <div class="rs-ghx">
          <h1 class="h1">${esc(g.name)}</h1>
          <p class="lead">${esc(g.groupName)} · ${esc(g.cur)}</p>
          <div class="rs-stats">
            <div><b>${V.short(g.sold)}</b><span>покупок за месяц</span></div>
            <div><b>${esc(g.delivery.eta)}</b><span>${g.delivery.auto ? 'автовыдача' : 'выдача оператором'}</span></div>
            <div><b>от ${V.rub(g.minPrice)}</b><span>${g.products.length} ${V.plural(g.products.length, ['вариант', 'варианта', 'вариантов'])}</span></div>
          </div>
        </div>
      </div>
      ${g.subs.length > 1 ? `<div class="rs-tabs"><a class="chip${sub ? '' : ' on'}" href="#/g/${g.id}">Все</a>${g.subs.map(s => `<a class="chip${sub === s.id ? ' on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}
      <div class="rs-gb">
        <div class="rs-noms">${shown.map(p => `<button type="button" class="rs-n${p.id === sel.id ? ' on' : ''}" data-act="sel" data-arg="${p.id}">
            ${p.hit ? '<em>чаще всего</em>' : ''}<b>${esc(p.title.replace(/\s*\(.*\)/, ''))}</b><span>${esc(p.note || p.subName)}</span><strong>${V.rub(p.price)}</strong>
          </button>`).join('')}</div>
        <aside class="rs-buy">
          <b>${esc(sel.title)}</b>
          <label class="fld"><span>${esc(g.field.label)}</span>${V.field(g)}</label>
          <div class="rs-tot"><span>К оплате</span><strong>${V.rub(sel.price)}</strong></div>
          <button type="button" class="btn pri wide" data-buy="${g.id}|${sel.id}">Купить</button>
          <p>${V.dl(g)}</p>
        </aside>
      </div>
      ${list.length > shown.length ? `<div class="more">Показаны ${shown.length} из ${list.length} — остальные во вкладках или <button type="button" data-focus-search>${i('search')}через поиск</button></div>` : ''}
      ${similar.length ? `<div class="rs-sh"><div class="rs-shh"><h2 class="h2">Похожие</h2></div><div class="rs-row" style="--n:6">${similar.map(tile).join('')}</div></div>` : ''}
    </section>`;
  }

  V.mount({
    home, game,
    actions: {
      more: grp => { V.sheetGames(V.GROUPS.find(x => x.id === grp).name + ' — по популярности', V.games.filter(g => g.group === grp)); return false; },
      sel: id => { st.sel[V.game.id] = id; },
    },
  });
})();
