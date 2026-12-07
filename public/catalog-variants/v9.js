/* Вариант 9 — как у Zaka-Zaka: вкладки-топы ровно по 10 строк и справа живая лента последних покупок. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const ROWS = 10, FEED = 6;
  const TABS = [
    ['pop', 'Популярные', () => V.topProducts(ROWS, null, 2)],
    ['currency', 'Игровая валюта', () => V.topProducts(ROWS, p => p.g.group === 'currency', 2)],
    ['wallets', 'Кошельки и карты', () => V.topProducts(ROWS, p => p.g.group === 'wallets', 3)],
    ['subs', 'Подписки', () => V.topProducts(ROWS, p => p.g.group === 'subs', 5)],
    ['cheap', 'До 300 ₽', () => V.topProducts(ROWS, p => p.price <= 300, 2)],
  ];
  const st = { tab: 'pop' };
  let feed = [], timer = 0;

  const row = (p, k) => `<div class="zz-r" data-buy="${p.gid}|${p.id}">
      <span class="zz-n">${k + 1}</span>
      <img src="${V.icon(p.g)}" alt="" loading="lazy">
      <span class="zz-t"><b>${esc(p.title)}</b><small>${esc(p.g.name)} · ${esc(p.subName)}</small></span>
      <span class="zz-b">${V.badges(p)}</span>
      <span class="zz-s">${V.buys(p.sold)}</span>
      <span class="zz-p">${V.rub(p.price)}</span>
      <span class="btn sm pri">Купить</span>
    </div>`;

  /* Лента: условные покупки, выбираются с весом по продажам. На боевом сайте сюда пойдут настоящие заказы. */
  const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 10 ? 'только что' : s < 60 ? `${s} сек назад` : `${Math.round(s / 60)} мин назад`; };
  const filt = () => (V.game ? p => p.gid === V.game.id : null);
  function seed() { const now = Date.now(); feed = [6, 38, 95, 170, 290, 460].map(s => ({ p: V.pickWeighted(filt()), t: now - s * 1000, fresh: false })); }
  const feedHtml = () => feed.map(f => `<div class="zz-f${f.fresh ? ' in' : ''}" data-buy="${f.p.gid}|${f.p.id}"><img src="${V.icon(f.p.g)}" alt=""><div><b>${esc(f.p.title)}</b><span>${esc(f.p.g.name)}</span></div><em>${ago(f.t)}</em></div>`).join('');
  function tick() {
    if (document.hidden) return;
    const el = document.getElementById('zz-feed');
    if (!el) return;
    feed.forEach(f => (f.fresh = false));
    feed.unshift({ p: V.pickWeighted(filt()), t: Date.now(), fresh: true });
    feed = feed.slice(0, FEED);
    el.innerHTML = feedHtml();
  }
  const feedBox = title => `<div class="zz-box"><div class="zz-bh"><span class="zz-dot"></span>${esc(title)}<small>демо-данные</small></div><div id="zz-feed">${feedHtml()}</div></div>`;

  function deals(exclude) {
    const unit = p => p.price / p.amount;
    const out = [];
    V.games.forEach(g => g.products.filter(p => p.value && p.gid !== exclude).forEach(p => {
      const same = g.products.filter(x => x.sub === p.sub && x.amount && !x.pass);
      const small = same.reduce((a, x) => (x.amount < a.amount ? x : a), same[0]);
      out.push({ p, save: Math.round((1 - unit(p) / unit(small)) * 100) });
    }));
    return out.sort((a, b) => b.save - a.save).slice(0, 3);
  }

  function home() {
    const tab = TABS.find(t => t[0] === st.tab) || TABS[0];
    return `<section class="zz">
      <div class="zz-main">
        <div class="zz-tabs" role="tablist">${TABS.map(([k, t]) => `<button type="button" role="tab" class="${st.tab === k ? 'on' : ''}" data-act="tab" data-arg="${k}">${t}</button>`).join('')}</div>
        <div class="zz-list">${tab[2]().map(row).join('')}</div>
        <div class="more">Это топ-10 по покупкам. Всего товаров — ${V.products.length}, остальные <button type="button" data-focus-search>${i('search')}через поиск</button></div>
      </div>
      <aside class="zz-side">
        ${feedBox('Последние покупки')}
        <div class="zz-box"><div class="zz-bh">${i('tag')}Выгодные предложения</div>
          ${deals().map(d => `<div class="zz-f" data-buy="${d.p.gid}|${d.p.id}"><img src="${V.icon(d.p.g)}" alt=""><div><b>${esc(d.p.title)}</b><span>${esc(d.p.g.name)} · ${V.rub(d.p.price)}</span></div><em class="zz-save">−${d.save}%</em></div>`).join('')}
        </div>
      </aside>
    </section>`;
  }

  function game(g, sub) {
    const list = V.productsOf(g, sub), shown = list.slice(0, ROWS);
    const along = V.topProducts(3, p => p.gid !== g.id && p.g.group === g.group, 1);
    return `<section class="zz">
      <div class="zz-main">
        <div class="zz-gh"><img src="${V.icon(g)}" alt=""><div><h1 class="h2">${esc(g.name)}</h1><p class="lead">${esc(g.desc)}</p></div></div>
        <div class="zz-tabs" role="tablist"><a class="${sub ? '' : 'on'}" href="#/g/${g.id}">Все <small>${g.products.length}</small></a>${g.subs.length > 1 ? g.subs.map(s => `<a class="${sub === s.id ? 'on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)} <small>${s.count}</small></a>`).join('') : ''}</div>
        <div class="zz-list">${shown.map(row).join('')}</div>
        ${list.length > ROWS ? `<div class="more">Показаны ${ROWS} из ${list.length}. Остальное — во вкладках или <button type="button" data-focus-search>${i('search')}через поиск</button></div>` : ''}
      </div>
      <aside class="zz-side">
        ${feedBox('Сейчас покупают')}
        ${along.length ? `<div class="zz-box"><div class="zz-bh">${i('sparkle')}С этим берут</div>${along.map(p => `<div class="zz-f" data-buy="${p.gid}|${p.id}"><img src="${V.icon(p.g)}" alt=""><div><b>${esc(p.title)}</b><span>${esc(p.g.name)}</span></div><em>${V.rub(p.price)}</em></div>`).join('')}</div>` : ''}
      </aside>
    </section>`;
  }

  V.mount({
    home, game,
    onRoute() { seed(); },
    after() { if (!timer) timer = setInterval(tick, 3500); },
    actions: { tab: k => { st.tab = k; } },
  });
})();
