/* Вариант 5 — как у DTF Маркет: сверху виджет пополнения (Steam / PlayStation / App Store), ниже плитки с метками «Хит продаж», «Выгодно», «Низкая цена». */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const WIDGET = ['steam', 'playstation', 'app-store'];
  const TILES = 12;
  const st = { w: 'steam', reg: 'RUB', amount: 1000, sel: {}, err: '' };

  // Экономия крупного пака против самого маленького (цена за единицу), в процентах.
  function saving(g) {
    const ps = g.products.filter(p => p.amount && !p.pass && p.sub === (g.subs[0] && g.subs[0].id));
    if (ps.length < 3) return 0;
    const unit = p => p.price / p.amount;
    const small = ps.reduce((a, p) => (p.amount < a.amount ? p : a));
    const best = ps.reduce((a, p) => (unit(p) < unit(a) ? p : a));
    return Math.round((1 - unit(best) / unit(small)) * 100);
  }
  function badge(g, k) {
    if (k < 3) return `<span class="bdg b-hit">${i('fire')}Хит продаж</span>`;
    if (g.minPrice < 100) return '<span class="bdg b-low">Низкая цена</span>';
    const s = saving(g);
    if (s >= 10) return `<span class="bdg b-val">Выгодно −${s}%</span>`;
    return '';
  }

  const selOf = g => g.products.find(p => p.id === st.sel[g.id]) || g.products[0];
  const price = g => (g.id === 'steam' ? V.steamPrice(g, st.amount, st.reg) : selOf(g).price);
  const counter = g => `<span class="dt-cnt">${i('check')}${V.fmt(g.sold * 12)} успешных ${g.id === 'steam' ? 'пополнений' : 'покупок'}</span>`;

  function form(g, big) {
    if (g.id === 'steam') {
      const L = V.steamLimits(g, st.reg), r = V.steamRegions(g).find(x => x.cur === L.cur);
      return `<div class="dt-f${big ? ' big' : ''}">
        <label class="fld dt-login"><span>${esc(g.field.label)}</span>${V.field(g)}</label>
        <label class="fld dt-reg"><span>Регион аккаунта</span><select class="inp" data-chg="reg">${V.steamRegions(g).map(x => `<option value="${x.cur}"${x.cur === L.cur ? ' selected' : ''}>${esc(x.label)} · ${esc(x.sign)}</option>`).join('')}</select></label>
        <label class="fld dt-amt"><span>Сумма, ${esc(L.sign)}</span><input class="inp" inputmode="numeric" value="${st.amount}" data-inp="amt"></label>
        <button type="button" class="btn pri dt-go" data-act="buy">Пополнить · <span class="dt-price">${V.rub(price(g))}</span></button>
        <div class="dt-qa">${(r.quick || []).map(a => `<button type="button" class="${+st.amount === a ? 'on' : ''}" data-act="amt" data-arg="${a}">+${V.money(a, r.sign)}</button>`).join('')}</div>
      </div>`;
    }
    const list = V.productsOf(g, big ? V.sub : null).slice(0, big ? 9 : 6);
    return `<div class="dt-f dt-nom${big ? ' big' : ''}">
      <div class="dt-chips">${list.map(p => `<button type="button" class="dt-n${selOf(g).id === p.id ? ' on' : ''}" data-act="sel" data-arg="${p.id}"><b>${esc(p.big || p.title.replace(/\s*\(.*\)/, ''))}</b><span>${esc(p.big ? p.unit : p.note || p.subName)}</span><em>${V.rub(p.price)}</em></button>`).join('')}</div>
      <label class="fld dt-login"><span>${esc(g.field.label)}</span>${V.field(g)}</label>
      <button type="button" class="btn pri dt-go" data-act="buy">Купить · <span class="dt-price">${V.rub(price(g))}</span></button>
    </div>`;
  }

  function home() {
    const w = V.byId[st.w];
    const tiles = V.games.filter(g => !WIDGET.includes(g.id)).slice(0, TILES);
    return `<section class="dt">
      <div class="dt-w">
        <div class="dt-wh">
          <div class="dt-wt" role="tablist">${WIDGET.map(id => V.byId[id]).filter(Boolean).map(g => `<button type="button" role="tab" class="${g.id === w.id ? 'on' : ''}" data-act="w" data-arg="${g.id}"><img src="${V.icon(g)}" alt="">${g.id === 'steam' ? 'Пополнение Steam' : esc(g.name)}</button>`).join('')}</div>
          ${counter(w)}
        </div>
        ${form(w)}
        <p class="dt-err" id="dt-err">${esc(st.err)}</p>
      </div>
      <div class="dt-h">
        <h2 class="h2">Популярные товары</h2>
        <div class="dt-sb">${i('search')}<input data-search placeholder="Товар" aria-label="Поиск товара" autocomplete="off"></div>
      </div>
      <div class="dt-grid">${tiles.map((g, k) => { const bn = V.banner(g); return `<a class="dt-t" href="#/g/${g.id}">
          <span class="dt-cv${bn ? ' ban' : ''}" style="--c:${V.color(g)}">${bn
            ? `<img class="dt-bg" src="${bn}" alt="" loading="lazy"><img class="dt-ic" src="${V.icon(g)}" alt="" loading="lazy">`
            : `<img src="${V.icon(g)}" alt="" loading="lazy">`}${badge(g, k)}</span>
          <b>${esc(g.name)}</b><small>от ${V.rub(g.minPrice)}</small>
        </a>`; }).join('')}</div>
      ${V.more(tiles.length + WIDGET.length, V.games.length)}
    </section>`;
  }

  function game(g, sub) {
    const hits = V.topProducts(6, p => p.gid !== g.id, 1);
    return `<section class="dt-g">
      <div class="dt-card">
        <div class="dt-ch"><img src="${V.icon(g)}" alt=""><div><h1 class="h1">${esc(g.name)}</h1><p class="lead">${esc(g.desc)}</p></div></div>
        ${g.subs.length > 1 && g.id !== 'steam' ? `<div class="dt-tabs"><a class="chip${sub ? '' : ' on'}" href="#/g/${g.id}">Все</a>${g.subs.map(s => `<a class="chip${sub === s.id ? ' on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}
        ${form(g, true)}
        <p class="dt-err" id="dt-err">${esc(st.err)}</p>
        <div class="dt-foot">${counter(g)}${V.dl(g)}<span class="dt-safe">${i('shield')}Возврат, если не пришло</span></div>
      </div>
      <aside class="dt-hits">
        <div class="dt-hh">${i('fire')}Хиты продаж</div>
        ${hits.map(p => `<div class="dt-hi" data-buy="${p.gid}|${p.id}" role="button" tabindex="0"><img src="${V.icon(p.g)}" alt=""><div><b>${esc(p.title)}</b><span>${esc(p.g.name)}</span></div><em>${V.rub(p.price)}</em></div>`).join('')}
        <a class="dt-all" href="#/">${i('grid')}Все товары</a>
      </aside>
    </section>`;
  }

  V.mount({
    home, game,
    onRoute(g) { st.err = ''; if (g) st.w = WIDGET.includes(g.id) ? g.id : st.w; },
    actions: {
      w: id => { st.w = id; st.err = ''; },
      reg: cur => { st.reg = cur; const r = V.steamRegions(V.byId.steam).find(x => x.cur === cur); st.amount = (r.quick || [1000])[1] || r.quick[0]; st.err = ''; },
      amt: a => { st.amount = +a; st.err = ''; },
      sel: id => { st.sel[(V.game || V.byId[st.w]).id] = id; },
      buy: () => {
        const g = V.game || V.byId[st.w];
        if (g.id === 'steam') { st.err = V.buySteam(st.amount, st.reg); return !!st.err; }
        V.buy(g.id, selOf(g).id);
        return false;
      },
    },
    inputs: {
      amt: v => {
        st.amount = +String(v).replace(/\D/g, '') || 0; st.err = '';
        document.querySelectorAll('.dt-price').forEach(el => (el.textContent = V.rub(V.steamPrice(V.byId.steam, st.amount, st.reg))));
        const er = document.getElementById('dt-err'); if (er) er.textContent = '';
        document.querySelectorAll('.dt-qa button').forEach(b => b.classList.toggle('on', +b.dataset.arg === st.amount));
      },
    },
  });
})();
