/* Вариант 7 — как у Codashop: на главной «В тренде» крупно и сетки поменьше; в игре — покупка по шагам 1-2-3. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;
  const TREND = 6, SMALL = 16, CARDS = 6;
  const METHODS = [['sbp', 'СБП', 'Без комиссии банка'], ['card', 'Карта РФ', 'Visa, MasterCard, МИР'], ['sber', 'SberPay', 'В приложении Сбера'], ['crypto', 'Криптовалюта', 'USDT, TON']];
  const st = { sel: {}, pay: 'sbp', reg: 'RUB', amount: 1000, err: '' };

  const small = g => `<a class="cs-s" href="#/g/${g.id}"><span class="cs-sc" style="--c:${V.color(g)}"><img src="${V.icon(g)}" alt="" loading="lazy"></span><b>${esc(g.name)}</b></a>`;

  function home() {
    const trend = V.games.slice(0, TREND);
    // Как у Codashop: «прямое пополнение» — валюта на аккаунт по ID; карты, коды и подписки — отдельно.
    const direct = V.games.filter(g => !trend.includes(g) && g.group === 'currency' && g.kind !== 'code').slice(0, SMALL);
    const cards = V.games.filter(g => !trend.includes(g) && (g.group !== 'currency' || g.kind === 'code')).slice(0, CARDS);
    return `<section class="cs">
      <div class="cs-h"><h2 class="h2">${i('fire')}В тренде</h2><span class="lead">по покупкам за месяц</span></div>
      <div class="cs-trend">${trend.map((g, k) => `<a class="cs-tr" href="#/g/${g.id}">
          <span class="cs-tc" style="--c:${V.color(g)}"><img src="${V.icon(g)}" alt="">${k < 3 ? `<em>${i('fire')}Хит</em>` : ''}</span>
          <b>${esc(g.name)}</b><small>${esc(g.cur)}</small>
        </a>`).join('')}</div>
      <div class="cs-cols">
        <div><div class="cs-h"><h2 class="h2">Прямое пополнение</h2><span class="lead">по ID игрока</span></div><div class="cs-grid">${direct.map(small).join('')}</div></div>
        <div><div class="cs-h"><h2 class="h2">Карты и подписки</h2></div><div class="cs-grid cs-g3">${cards.map(small).join('')}</div></div>
      </div>
      ${V.more(TREND + direct.length + cards.length, V.games.length)}
    </section>`;
  }

  const selOf = (g, list) => list.find(p => p.id === st.sel[g.id]) || list[0];
  const tileP = (g, p, big, on) => `<button type="button" class="cs-p${big ? ' big' : ''}${on ? ' on' : ''}" data-act="sel" data-arg="${p.id}">
      ${big ? `<span class="cs-pi" style="--c:${V.color(g)}"><img src="${V.icon(g)}" alt=""></span>` : ''}
      <span class="cs-pt"><b>${esc(p.title.replace(/\s*\(.*\)/, ''))}</b><span>${esc(p.note || p.subName)}</span></span>
      <strong>${V.rub(p.price)}</strong>${big ? `<em>${i('fire')}${V.buys(p.sold)}</em>` : ''}
    </button>`;

  function extras(g) {
    return (g.extra || []).map(x => x.options
      ? `<label class="fld"><span>${esc(x.label)}</span><select class="inp" data-keep="x-${g.id}-${x.key}">${x.options.map(o => `<option value="${esc(o[0])}">${esc(o[1])}</option>`).join('')}</select></label>`
      : `<label class="fld"><span>${esc(x.label)}</span><input class="inp" data-keep="x-${g.id}-${x.key}" placeholder="${esc(x.placeholder || '')}" autocomplete="off"></label>`).join('');
  }

  function game(g, sub) {
    const list = V.productsOf(g, sub);
    const steam = g.id === 'steam';
    const sel = steam ? null : selOf(g, list);
    const total = steam ? V.steamPrice(g, st.amount, st.reg) : sel.price;
    const perHour = Math.max(1, Math.round(g.sold / 720));
    let step2;
    if (steam) {
      const L = V.steamLimits(g, st.reg), r = V.steamRegions(g).find(x => x.cur === L.cur);
      step2 = `<div class="cs-tabs">${V.steamRegions(g).map(x => `<button type="button" class="${x.cur === L.cur ? 'on' : ''}" data-act="reg" data-arg="${x.cur}">${esc(x.label)} · ${esc(x.sign)}</button>`).join('')}</div>
        <div class="cs-lbl">Хиты продаж для вас</div>
        <div class="cs-amts">${(r.quick || []).map(a => `<button type="button" class="cs-p${+st.amount === a ? ' on' : ''}" data-act="amt" data-arg="${a}"><span class="cs-pt"><b>${V.money(a, r.sign)}</b><span>на баланс</span></span><strong>${V.rub(V.steamPrice(g, a, r.cur))}</strong></button>`).join('')}</div>
        <label class="fld"><span>Или своя сумма, ${esc(L.sign)}: от ${V.money(L.min, L.sign)} до ${V.money(L.max, L.sign)}</span><input class="inp" inputmode="numeric" value="${st.amount}" data-inp="amt"></label>`;
    } else {
      const hits = list.slice(0, 2), rest = list.slice(2, 10);
      step2 = `${g.subs.length > 1 ? `<div class="cs-tabs"><a class="${sub ? '' : 'on'}" href="#/g/${g.id}">Все</a>${g.subs.map(s => `<a class="${sub === s.id ? 'on' : ''}" href="#/g/${g.id}/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}
        <div class="cs-lbl">Хиты продаж для вас</div>
        <div class="cs-hits">${hits.map(p => tileP(g, p, true, p.id === sel.id)).join('')}</div>
        ${rest.length ? `<div class="cs-lbl">Все варианты</div><div class="cs-all">${rest.map(p => tileP(g, p, false, p.id === sel.id)).join('')}</div>` : ''}
        ${list.length > 10 ? `<p class="cs-mini">Ещё ${list.length - 10} — во вкладках выше или в поиске</p>` : ''}`;
    }
    return `<section class="cs-gp">
      <aside class="cs-info">
        <span class="cs-cov" style="--c:${V.color(g)}"><img src="${V.icon(g)}" alt=""></span>
        <h1 class="h2">${esc(g.name)}</h1>
        <div class="cs-pills">${g.rank < TREND ? `<span class="cs-hot">${i('fire')}В тренде</span>` : ''}<span>${esc(g.groupName)}</span></div>
        <p class="cs-hour"><b>${V.fmt(perHour)}</b> ${V.plural(perHour, ['покупка', 'покупки', 'покупок'])} за последний час</p>
        <p class="lead">${esc(g.desc)}</p>
        <ol class="cs-how"><li>Укажите ${esc(g.field.label.toLowerCase())}</li><li>Выберите номинал и оплатите</li><li>${esc(g.delivery.how)} — ${esc(g.delivery.eta)}</li></ol>
      </aside>
      <div class="cs-steps">
        <div class="cs-step"><div class="cs-sh"><span>1</span><h3>${steam ? 'Введите логин Steam' : 'Введите данные аккаунта'}</h3></div>
          <div class="cs-f"><label class="fld"><span>${esc(g.field.label)}</span>${V.field(g)}</label>${extras(g)}</div>
        </div>
        <div class="cs-step"><div class="cs-sh"><span>2</span><h3>${steam ? 'Выберите сумму' : 'Выберите номинал'}</h3></div>${step2}</div>
        <div class="cs-step"><div class="cs-sh"><span>3</span><h3>Выберите способ оплаты</h3></div>
          <div class="cs-pay">${METHODS.map(([k, t, d]) => `<button type="button" class="${st.pay === k ? 'on' : ''}" data-act="pay" data-arg="${k}"><b>${t}</b><span>${d}</span></button>`).join('')}</div>
          <div class="cs-buy"><p class="cs-err" id="cs-err">${esc(st.err)}</p><span class="cs-fine">Комиссия способа оплаты — на странице оплаты</span><button type="button" class="btn pri" data-act="buy">Купить сейчас · <span class="cs-sum">${V.rub(total)}</span></button></div>
        </div>
      </div>
    </section>`;
  }

  V.mount({
    home, game,
    onRoute(g) { st.err = ''; if (g && g.id === 'steam') { st.reg = 'RUB'; st.amount = 1000; } },
    actions: {
      sel: id => { st.sel[V.game.id] = id; },
      pay: k => { st.pay = k; },
      reg: cur => { st.reg = cur; const r = V.steamRegions(V.byId.steam).find(x => x.cur === cur); st.amount = (r.quick || [1000])[1] || r.quick[0]; st.err = ''; },
      amt: a => { st.amount = +a; st.err = ''; },
      buy: () => {
        const g = V.game;
        if (g.id === 'steam') { st.err = V.buySteam(st.amount, st.reg); return !!st.err; }
        V.buy(g.id, selOf(g, V.productsOf(g, V.sub)).id);
        return false;
      },
    },
    inputs: {
      amt: v => {
        st.amount = +String(v).replace(/\D/g, '') || 0; st.err = '';
        document.querySelectorAll('.cs-sum').forEach(el => (el.textContent = V.rub(V.steamPrice(V.byId.steam, st.amount, st.reg))));
        document.querySelectorAll('.cs-amts .cs-p').forEach(b => b.classList.toggle('on', +b.dataset.arg === st.amount));
        const er = document.getElementById('cs-err'); if (er) er.textContent = '';
      },
    },
  });
})();
