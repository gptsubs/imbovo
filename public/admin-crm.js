// CRM: показатели и подсказки, на что сделать упор, клиенты и задачи двух админов.
// Период берём у статистики админки — полоса над карточками. Подсказки всегда за последние 30 дней.
window.createCrmUI = function ({ esc, when, toast, rub, num, money, plural, delta, rangeText, gIcon, games, statQuery, me, STATUS, active, open, openProfile }) {
  const $ = s => document.querySelector(s);
  const modal = $('#crmModal'), sheet = $('#crmModalBody');
  const STAGE = { '': 'Не в работе', work: 'В работе', wait: 'Ждём ответа', closed: 'Закрыто', quiet: 'Не беспокоить', skip: 'Не клиент' };
  const KIND = { regular: ['Постоянный', 'ok'], once: ['Одна покупка', 'ok'], unpaid: ['Без оплаты', 'adm-p'], open: ['Заказ не завершён', ''], none: ['Без заказов', ''], skip: ['Не клиент', ''] };
  const OUT = { skip: 'Не клиент', ban: 'Заблокирован', bot: 'Похоже на бота' };
  const SEG = { all: 'Все', due: 'Пора связаться', unpaid: 'Не оплатили', once: 'Одна покупка', regular: 'Постоянные', idle: 'Давно без покупок', noreview: 'Без отзыва', none: 'Без заказов', skip: 'Не клиенты' };
  const SORT = { recent: 'Сначала свежие', spent: 'Больше потратили', lost: 'Дороже брошенный заказ', next: 'Ближе срок связи' };
  const LIM = 8;
  const tz = () => -new Date().getTimezoneOffset();
  const day = (shift = 0) => { const d = new Date(); d.setDate(d.getDate() + shift); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const dm = s => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}` : '';
  const share = (a, b) => { const p = b > 0 ? a / b * 100 : 0; return (p > 0 && p < 10 ? Math.round(p * 10) / 10 : Math.round(p)).toLocaleString('ru-RU') + '%'; };
  const people = n => `${num(n)} ${plural(n, 'человек', 'человека', 'человек')}`;
  const times = n => `${num(n)} ${plural(n, 'покупка', 'покупки', 'покупок')}`;
  const lasting = ms => { const m = Math.max(1, Math.round(ms / 60e3)); return m < 60 ? `${m} мин` : m < 48 * 60 ? `${Math.round(m / 60)} ч` : `${Math.round(m / 1440)} дн`; };
  const newKey = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  const btn = (attrs, label, cls = '') => `<button type="button" class="adm-btn adm-btn-sm ${cls}" ${attrs}>${label}</button>`;
  const options = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${String(cur ?? '') === k ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const owners = (admins, cur) => `<option value="">Не назначен</option>${admins.map(a => `<option value="${a.id}"${a.id === cur ? ' selected' : ''}>${esc(a.name)}${a.id === me.id ? ' (я)' : ''}</option>`).join('')}`;
  const nameOf = (admins, id) => admins.find(a => a.id === id)?.name || '';
  // Дату набирают по цифрам, и браузер сообщает о каждой: сохраняем, когда закончили.
  function onDate(el, save) {
    let t, was = el.value;
    const done = () => { clearTimeout(t); if (el.value === was || !el.validity.valid || (el.value && el.value < '2020')) return; was = el.value; save(el.value || null); };
    el.onchange = () => { clearTimeout(t); t = setTimeout(done, 900); };
    el.onblur = done;
  }

  let view = 'over', seq = 0, all = {}, over = null;
  let list = { segment: 'all', sort: '', q: '', rows: [], total: 0 };
  let mine = false;
  const drafts = new Map(); // черновик сообщения или заметки — пока страница открыта

  const body = () => $('#crmBody');
  const fresh = (n, v) => n === seq && active() && view === v && !!body();
  function render(box) {
    if (!box.querySelector('.crm')) {
      box.innerHTML = `<div class="crm"><div class="st-seg crm-nav" role="tablist" aria-label="Разделы CRM">${[['over', 'Обзор'], ['clients', 'Клиенты'], ['tasks', 'Задачи']].map(([k, l]) =>
        `<button type="button" role="tab" data-crm-view="${k}">${l}<span class="tab-cnt" hidden></span></button>`).join('')}</div><div id="crmBody"></div></div>`;
      box.querySelectorAll('[data-crm-view]').forEach(b => (b.onclick = () => show(b.dataset.crmView)));
    }
    return show(view);
  }
  function show(next, opts) {
    if (next !== view && body()) body().innerHTML = '';
    view = next;
    document.querySelectorAll('[data-crm-view]').forEach(b => { b.classList.toggle('on', b.dataset.crmView === view); b.setAttribute('aria-selected', b.dataset.crmView === view); });
    return view === 'clients' ? clients(opts) : view === 'tasks' ? tasks() : overview();
  }
  function badges(due) {
    for (const [k, n] of [['clients', due.contacts], ['tasks', due.tasks]]) {
      const el = document.querySelector(`[data-crm-view="${k}"] .tab-cnt`);
      if (el) { el.textContent = n; el.hidden = !n; el.title = 'Срок сегодня или раньше'; }
    }
    const tab = $('#crmCnt'), n = due.tasks + due.contacts;
    tab.textContent = n; tab.hidden = !n;
  }
  const failed = e => { if (body()) body().innerHTML = `<p class="empty">${esc(e.message === 'Нет такого метода.' ? 'В демо-режиме CRM недоступна.' : e.message)}</p>`; };

  // ───────── Обзор ─────────
  async function overview() {
    const n = ++seq;
    if (!body().querySelector('.crm-over')) body().innerHTML = '<p class="empty">Считаем показатели…</p>';
    try {
      const d = await API.admin.crm(statQuery());
      if (!fresh(n, 'over')) return;
      drawOverview(d);
      // Посещения из Метрики приходят дольше: страница уже показана, числа подставим.
      if (d.visits.state !== 'loading') return;
      const full = await API.admin.crm({ ...statQuery(), wait: 1 });
      if (fresh(n, 'over')) drawOverview(full);
    } catch (e) { if (fresh(n, 'over')) failed(e); }
  }
  const goButton = (g, i, main) => g.url ? `<a class="adm-btn adm-btn-sm${main ? ' adm-btn-accent' : ''}" href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.label)}</a>`
    : btn(`data-go="${i}"`, esc(g.label), main ? 'adm-btn-accent' : '');
  function focusHtml(f) {
    const rows = all.focus ? f.items : f.items.slice(0, 6);
    return `<section class="adm-panel">
      <div class="sup-head"><h3>На что сделать упор</h3><small class="mut">по данным за 30 дней${f.buys < 20 ? `. За это время ${times(f.buys)}, поэтому выводы предварительные` : ''}</small></div>
      ${rows.length ? `<ol class="crm-fx">${rows.map((x, i) => `<li data-focus="${esc(x.key)}">
        <div class="crm-fx-t"><h4>${esc(x.title)} <span class="adm-pill ${x.tone}">${esc(x.tag)}</span></h4><p>${esc(x.why)}</p>${x.how ? `<p class="mut">${esc(x.how)}</p>` : ''}</div>
        <div class="crm-fx-a">${x.go.map((g, k) => goButton(g, `${i}.${k}`, !k && x.tone === 'bad')).join('')}
          ${btn(`data-focus-task="${i}"${x.tasked ? ' disabled' : ''}`, x.tasked ? 'В задачах' : 'В задачи')}
          <button type="button" class="crm-hide" data-focus-hide="${i}" title="Убрать подсказку на неделю">Скрыть</button></div></li>`).join('')}</ol>`
        : '<p class="empty st-empty">Поводов вмешаться нет.</p>'}
      ${f.items.length > 6 ? `<button type="button" class="st-more" data-all="focus">${all.focus ? 'Свернуть' : `Показать ещё ${f.items.length - 6}`}</button>` : ''}
      ${f.hidden.length ? `<details class="crm-hidden"${all.hidden ? ' open' : ''}><summary>Скрыто на неделю: ${f.hidden.length}</summary>${f.hidden.map(h => `<p>${esc(h.title)} <button type="button" class="kpi-link" data-focus-back="${esc(h.key)}">Вернуть</button></p>`).join('')}</details>` : ''}
    </section>`;
  }
  // Путь покупателя: полоска — какая доля дошла до шага от его основы (подпись справа говорит от какой).
  function wayHtml(d) {
    const c = d.cur, wait = d.visits.state === 'loading' ? '…' : '—';
    const step = (label, n, base, of) => `<div class="crm-step"><span>${label}</span><b>${n == null ? wait : num(n)}</b>
      <div class="crm-meter"${base == null ? ' data-none' : ''}>${base ? `<i style="width:${Math.min(100, n / base * 100).toFixed(1)}%"></i>` : ''}</div><small>${base ? `${share(n, base)} ${of}` : ''}</small></div>`;
    return `<section class="adm-panel"><div class="sup-head"><h3>Путь покупателя</h3><small class="mut">${esc(rangeText(d.period.from, d.period.to))}</small></div>
      <div class="crm-way">
        <div class="crm-step crm-step-1"><span>Зашли на сайт</span><b>${c.people == null ? wait : num(c.people)}</b><small>${c.visits ? `${num(c.visits)} ${plural(c.visits, 'посещение', 'посещения', 'посещений')}` : ''}</small></div>
        ${step('Зарегистрировались', c.regs, c.people, 'зашедших')}
        ${step('Оформили заказ', c.ordered, c.people, 'зашедших')}
        ${step('Оплатили', c.buyers, c.ordered || null, 'оформивших')}
        ${step('Купили снова', c.repeat, c.buyers || null, 'покупателей')}
      </div></section>`;
  }
  function tilesHtml(d) {
    const c = d.cur, p = d.prev, wait = d.visits.state === 'loading' ? '…' : '—';
    const tile = (label, value, line, tip, chip = '') => `<div class="crm-tile"><small title="${esc(tip)}">${label}</small><div class="kpi-v"><b>${value}</b>${chip}</div><span>${line.replace(/ ₽/g, '\u00a0₽')}</span></div>`;
    const conv = x => x?.people ? x.buyers / x.people * 1e4 : null;
    const direct = d.sources.find(s => s.spend != null), end = Math.min(Date.now(), new Date(d.period.to));
    // Расход обновляется раз в три часа. Отстал заметно — говорим, на какое время число.
    const late = d.ads?.at && end - Date.parse(d.ads.at) > 12 * 3600e3 ? `, данные на ${when(d.ads.at)}` : '';
    const part = c.known < c.orders ? `, известна по ${num(c.known)} из ${num(c.orders)} заказов` : '';
    return `<section class="adm-panel"><div class="sup-head"><h3>Показатели</h3><span class="adm-sp"></span><button type="button" class="kpi-link crm-chart" data-chart>График по дням</button></div><div class="crm-tiles">
      ${tile('Покупают из зашедших', c.people ? share(c.buyers, c.people) : wait, c.people ? `${num(c.buyers)} из ${num(c.people)}` : '&nbsp;', 'Сколько людей из зашедших на сайт заплатили за заказ', p?.people >= 50 && p.buyers && c.people ? delta(conv(c), conv(p), String, `Было ${share(p.buyers, p.people)}: ${num(p.buyers)} из ${num(p.people)}`) : '')}
      ${tile('Прибыль с покупателя', c.buyers && c.known ? money(c.profit / c.buyers) : '—', !c.buys ? 'покупок не было' : c.known ? `с одной покупки ${money(c.profit / c.buys)}` : 'закупка неизвестна', `Прибыль за период, делённая на число покупателей${part}`)}
      ${d.ads ? tile('Реклама', money(d.ads.sum), (direct?.buyers ? `${money(d.ads.sum / direct.buyers)} за покупателя` : 'покупателей не привела') + late, `Расход в Яндекс Директе с НДС${d.ads.at ? `, данные на ${when(d.ads.at)}` : ''}`)
        + tile('Прибыль после рекламы', money(c.profit - d.ads.sum), `прибыль ${money(c.profit)}`, `Прибыль по заказам минус расход на рекламу${part}`) : ''}
      ${tile('Не оплатили', money(c.lostSum), c.lost ? `<button type="button" class="kpi-link" data-seg="unpaid">${people(c.lost)}</button>` : 'брошенных заказов нет', 'Сумма заказов, которые оформили и не оплатили. Несколько попыток купить одно и то же считаются за одну')}
      ${tile('Повторные покупки', d.all.buyers ? share(d.all.repeat, d.all.buyers) : '—', d.all.buyers ? `${num(d.all.repeat)} из ${num(d.all.buyers)} за всё время` : 'покупателей пока нет', 'Доля покупателей, у которых больше одной покупки')}
      ${tile('Ответ в поддержке', c.answerMs == null ? '—' : lasting(c.answerMs), d.waiting ? `<button type="button" class="kpi-link" data-seg="support">ждут ответа: ${num(d.waiting)}</button>` : c.answers ? `ответов за период: ${num(c.answers)}` : 'вопросов не было', 'Обычное время от сообщения клиента до ответа: половина ответов быстрее, половина дольше')}
      ${tile('Отзывы', num(c.reviews), c.rating ? `средняя оценка ${String(c.rating).replace('.', ',')}` : c.buys ? `на ${times(c.buys)}` : 'покупок не было', 'Отзывы покупателей за период')}
    </div></section>`;
  }
  const cut = (key, rows) => all[key] ? rows : rows.slice(0, LIM);
  const more = (key, n) => n > LIM ? `<button type="button" class="st-more" data-all="${key}">${all[key] ? 'Свернуть' : `Показать все (${n})`}</button>` : '';
  const cell = (n, base) => `<td class="num">${num(n)}${n && base ? `<small>${share(n, base)}</small>` : ''}</td>`;
  const profitCell = x => x.orders ? x.known ? `<td class="num${x.profit < 0 ? ' neg' : ''}">${money(x.profit)}${x.known < x.orders ? `<small title="Остальные заказы выданы без закупки у поставщика">по ${x.known} из ${x.orders}</small>` : ''}</td>` : '<td class="num mut" title="Нет заказов, закупленных у поставщика">—</td>' : '<td class="num mut">0 ₽</td>';
  function gamesHtml(d) {
    const seen = d.cur.people != null, wait = d.visits.state === 'loading' ? '…' : '—';
    const rows = d.games.slice().sort((a, b) => (b.people || 0) - (a.people || 0) || b.revenue - a.revenue || b.ordered - a.ordered);
    return `<section class="adm-panel"><div class="sup-head"><h3>Игры</h3><small class="mut">сколько людей открыли страницу и что из этого вышло</small></div>
      ${rows.length ? `<div class="adm-table st-table"><table><thead><tr><th>Игра</th><th class="num">Открыли страницу</th><th class="num" title="Процент — от открывших страницу">Оформили заказ</th><th class="num" title="Процент — от оформивших заказ">Оплатили</th><th class="num">Выручка</th><th class="num">Прибыль</th><th class="num" title="Прибыль на каждые 100 человек, открывших страницу: по ней видно, куда выгоднее вести людей">Прибыль на 100 человек</th></tr></thead>
        <tbody>${cut('games', rows).map(x => { const g = games()[x.id]; return `<tr><td><div class="gm">${g ? `<img src="${esc(gIcon(g))}" alt="">` : ''}<span>${esc(x.name)}</span></div></td>
          <td class="num">${x.people == null ? wait : num(x.people)}${x.seconds ? `<small title="Среднее время на сайте у тех, кто зашёл через эту страницу">${spent(x.seconds)} на сайте</small>` : ''}</td>${cell(x.ordered, x.people)}${cell(x.buyers, x.ordered)}
          <td class="num">${money(x.revenue)}</td>${profitCell(x)}
          <td class="num">${!seen ? wait : x.people >= 30 ? x.known || !x.orders ? money(x.profit / x.people * 100) : '—' : '<span class="mut" title="Меньше 30 человек">мало данных</span>'}</td></tr>`; }).join('')}</tbody></table></div>${more('games', rows.length)}`
        : '<p class="empty st-empty">За этот период не было ни посещений, ни заказов.</p>'}</section>`;
  }
  const spent = s => { s = Math.round(s); return s < 60 ? `${s} с` : `${Math.floor(s / 60)} мин${s % 60 ? ` ${s % 60} с` : ''}`; };
  function sourcesHtml(d) {
    const wait = d.visits.state === 'loading' ? '…' : '—', ads = !!d.ads;
    const rows = d.sources.slice().sort((a, b) => (b.people || 0) - (a.people || 0) || b.revenue - a.revenue || b.ordered - a.ordered);
    return `<section class="adm-panel" id="crmSources"><div class="sup-head"><h3>Откуда приходят</h3><small class="mut">последний известный источник</small></div>
      ${rows.length ? `<div class="adm-table st-table"><table><thead><tr><th>Источник</th><th class="num">Зашли</th><th class="num" title="Процент — от зашедших">Регистрации</th><th class="num" title="Процент — от зашедших">Оформили заказ</th><th class="num" title="Процент — от оформивших заказ">Оплатили</th><th class="num">Выручка</th><th class="num">Прибыль</th>${ads ? '<th class="num">Расход</th>' : ''}</tr></thead>
        <tbody>${cut('sources', rows).map(x => `<tr><td>${esc(x.group)}</td><td class="num">${x.people == null ? wait : num(x.people)}</td>${cell(x.regs, x.people)}${cell(x.ordered, x.people)}${cell(x.buyers, x.ordered)}
          <td class="num">${money(x.revenue)}</td>${profitCell(x)}${ads ? `<td class="num${x.spend == null ? ' mut' : ''}">${x.spend == null ? '—' : money(x.spend)}</td>` : ''}</tr>`).join('')}</tbody></table></div>${more('sources', rows.length)}`
        : '<p class="empty st-empty">За этот период никто не заходил.</p>'}
      <p class="cat-hint">${d.visits.state === 'error' ? `<b class="neg">${esc(d.visits.error)}.</b> Посещения покажем, когда она ответит. ` : d.visits.state === 'off' ? 'Метрика не подключена, посещений не видно. ' : ''}Посещения считает Яндекс Метрика, остальное — база магазина. Без админов, заблокированных, ботов и клиентов с отметкой «Не клиент», поэтому числа могут немного отличаться от карточек сверху.</p></section>`;
  }
  function drawOverview(d) {
    over = d;
    badges(d.due);
    body().innerHTML = `<div class="crm-over">${focusHtml(d.focus)}<div class="crm-two">${wayHtml(d)}${tilesHtml(d)}</div>${gamesHtml(d)}${sourcesHtml(d)}</div>`;
    const root = body(), on = (sel, fn) => root.querySelectorAll(sel).forEach(b => (b.onclick = () => fn(b)));
    on('[data-all]', b => { all[b.dataset.all] = !all[b.dataset.all]; drawOverview(over); });
    on('[data-chart]', () => open({ tab: 'stats' }));
    on('[data-seg]', b => b.dataset.seg === 'support' ? open({ tab: 'support', filter: 'waiting' }) : show('clients', { segment: b.dataset.seg }));
    on('[data-go]', b => {
      const [i, k] = b.dataset.go.split('.'), go = d.focus.items[i].go[k];
      if (go.anchor) return document.getElementById(go.anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return go.view === 'clients' ? show('clients', { segment: go.segment }) : open(go);
    });
    on('[data-focus-task]', async b => {
      const x = d.focus.items[b.dataset.focusTask];
      b.disabled = true;
      try { const r = await API.admin.crmAddTask({ title: x.title, note: x.why, focus: x.key, owner: me.id, req: newKey() }, tz()); x.tasked = true; b.textContent = 'В задачах'; badges(r.due); toast('Добавлено в задачи'); }
      catch (e) { b.disabled = false; toast(e.message); }
    });
    on('[data-focus-hide]', b => hide(d.focus.items[b.dataset.focusHide].key, 7, b));
    on('[data-focus-back]', b => hide(b.dataset.focusBack, 0, b));
    const det = root.querySelector('.crm-hidden');
    if (det) det.ontoggle = () => (all.hidden = det.open);
  }
  async function hide(key, days, b) {
    b.disabled = true;
    try { await API.admin.crmFocus(key, days); toast(days ? 'Скрыто на неделю' : 'Вернули'); await overview(); }
    catch (e) { b.disabled = false; toast(e.message); }
  }

  // ───────── Клиенты ─────────
  async function clients(opts) {
    if (opts) list = { ...list, q: '', sort: '', ...opts, rows: [] };
    const n = ++seq;
    if (!body().querySelector('.crm-list')) body().innerHTML = '<p class="empty">Загружаем клиентов…</p>';
    try {
      const d = await API.admin.crmClients({ segment: list.segment, q: list.q, sort: list.sort, tzo: tz() });
      if (!fresh(n, 'clients')) return;
      Object.assign(list, d);
      drawClients();
    } catch (e) { if (fresh(n, 'clients')) failed(e); }
  }
  const kindPill = c => c.out ? `<span class="adm-pill">${OUT[c.out]}</span>` : `<span class="adm-pill ${KIND[c.kind][1]}">${KIND[c.kind][0]}</span>${c.idle ? ' <span class="adm-pill">Давно без покупок</span>' : ''}`;
  function rowHtml(c) {
    const o = c.last, lost = c.drop && o && o.at === c.drop.at;
    return `<tr class="clickable" data-client="${c.id}">
      <td><button type="button" class="user-link">${esc(c.name || 'Без имени')}</button><small>${esc(c.email || 'почты нет')}${c.telegram ? ' · Telegram' : ''}</small></td>
      <td>${kindPill(c)}</td>
      <td class="num${c.buys ? '' : ' crm-no'}">${c.buys ? `${rub(c.spent)}<small>${times(c.buys)}${c.known ? ` · прибыль ${money(c.profit)}` : ''}</small>` : '<span class="mut">—</span>'}</td>
      <td class="crm-last">${o ? `${esc(o.title)}<small>${rub(o.sum)} · ${lost ? `<span class="neg">не оплачен</span>${c.drop.tries > 1 ? `, ${c.drop.tries} ${plural(c.drop.tries, 'попытка', 'попытки', 'попыток')}` : ''}` : esc(STATUS[o.status] || o.status).toLowerCase()} · ${when(o.at)}</small>` : `<span class="mut">Регистрация ${when(c.at)}</span>`}</td>
      <td class="crm-src">${esc(c.source)}</td>
      <td class="crm-st${c.stage || c.owner || c.nextOn ? '' : ' crm-no'}">${c.stage || c.owner || c.nextOn ? `<span class="adm-pill${c.stage === 'work' || c.stage === 'wait' ? ' adm-p' : ''}">${STAGE[c.stage]}</span><small>${[c.owner && esc(nameOf(list.admins, c.owner)), c.nextOn && `<span class="${c.nextOn <= day() ? 'neg' : ''}">связь ${dm(c.nextOn)}</span>`].filter(Boolean).join(' · ')}</small>` : '<span class="mut">—</span>'}</td></tr>`;
  }
  function drawClients() {
    badges(list.due);
    const c = list.counts, keep = ['all', 'unpaid', 'once', 'regular', 'none'];
    const root = body(), typing = document.activeElement?.id === 'crmSearch';
    root.innerHTML = `<div class="crm-list"><div class="crm-bar">
        <div class="sup-chips">${Object.entries(SEG).filter(([k]) => c[k] || keep.includes(k) || list.segment === k).map(([k, l]) => `<button type="button" class="sup-chip${list.segment === k ? ' on' : ''}" data-seg="${k}" aria-pressed="${list.segment === k}">${l} <b>${c[k]}</b></button>`).join('')}</div>
        <div class="crm-find"><input type="search" id="crmSearch" class="adm-input" placeholder="Имя, почта, ID или номер заказа" aria-label="Поиск клиента" value="${esc(list.q)}">
          <select id="crmSort" class="adm-input" aria-label="Порядок">${options(SORT, list.sort)}</select></div></div>
      <div class="adm-table">${list.rows.length ? `<table><thead><tr><th>Клиент</th><th>Статус</th><th class="num">Покупки</th><th>Последний заказ</th><th class="crm-src">Источник</th><th>Этап</th></tr></thead><tbody>${list.rows.map(rowHtml).join('')}</tbody></table>` : '<p class="empty">Никого не нашли.</p>'}</div>
      ${list.total > list.rows.length ? `<button type="button" class="st-more" id="crmMore">Показать ещё ${Math.min(100, list.total - list.rows.length)} из ${num(list.total)}</button>` : ''}</div>`;
    const find = $('#crmSearch');
    if (typing) { find.focus(); find.setSelectionRange(find.value.length, find.value.length); }
    let t;
    find.oninput = () => { list.q = find.value; clearTimeout(t); t = setTimeout(() => clients(), 250); };
    $('#crmSort').onchange = e => { list.sort = e.target.value; clients(); };
    root.querySelectorAll('[data-seg]').forEach(b => (b.onclick = () => { list.segment = b.dataset.seg; list.sort = ''; clients(); }));
    root.querySelectorAll('[data-client]').forEach(r => (r.onclick = () => openClient(r.dataset.client)));
    if ($('#crmMore')) $('#crmMore').onclick = async e => {
      e.target.disabled = true;
      try { const d = await API.admin.crmClients({ segment: list.segment, q: list.q, sort: list.sort, tzo: tz(), offset: list.rows.length }); list.rows.push(...d.rows); if (body()?.querySelector('.crm-list')) drawClients(); }
      catch (ex) { toast(ex.message); e.target.disabled = false; }
    };
  }

  // ───────── Карточка клиента ─────────
  const CROSS = '<button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>';
  let shown = 0;
  async function openClient(id) {
    shown = Number(id);
    sheet.innerHTML = '<p class="empty">Загружаем клиента…</p>';
    modal.hidden = false;
    try { const d = await API.admin.crmClient(id); if (shown === Number(id)) drawClient(d); }
    catch (e) { sheet.innerHTML = `${CROSS}<p class="empty">${esc(e.message)}</p>`; }
  }
  // Готовые тексты — только те, для которых есть повод. Админ правит их перед отправкой.
  function templates(c, log) {
    const got = log.find(x => x.kind === 'order' && x.paid && x.lines.some(l => l.status === 'done')), item = got?.lines.find(l => l.status === 'done')?.title;
    return [
      c.drop && ['Про неоплаченный заказ', `Здравствуйте! Вы оформили заказ «${c.drop.title}» на ${rub(c.drop.sum)}, но оплата не прошла. Подскажите, пожалуйста, что помешало? Если нужна помощь, ответьте на это сообщение.`],
      item && !c.reviews && ['Попросить отзыв', `Здравствуйте! Спасибо за покупку «${item}». Если всё пришло, оцените, пожалуйста, заказ в «Моих покупках»: ${location.origin}/#/account`],
      c.event?.on && !c.event.joined && c.event.paid > 0 && ['Про ивент', `Здравствуйте! У нас идёт новогодний ивент, и ваша покупка в нём учитывается. Чтобы участвовать, привяжите Telegram в профиле: ${location.origin}/new-year`],
    ].filter(Boolean);
  }
  const MODES = { note: ['Заметка', 'Заметка для админов, клиент её не увидит', 'Сохранить заметку'],
    telegram: ['В Telegram', 'Клиент получит это сообщение от бота поддержки', 'Отправить в Telegram'], mail: ['На почту', 'Письмо откроется в вашей почтовой программе', 'Открыть письмо'],
    site: ['В чат на сайте', 'Клиент увидит сообщение, когда зайдёт на сайт', 'Отправить в чат'], contact: ['Уже связались', 'Где связались и о чём договорились', 'Записать'] };
  function logHtml(x) {
    const line = (title, extra = '') => `<li><time>${when(x.at)}</time><div><b>${title}</b>${extra}</div></li>`;
    const quote = x.text ? `<p>${esc(x.text)}</p>` : '';
    switch (x.kind) {
      case 'reg': return line('Регистрация');
      case 'order': return line(`${x.paid ? 'Покупка' : 'Заказ'} на ${rub(x.sum)}`, x.lines.map(l => `<p>${esc(l.title)} <span class="mut">${esc(l.id)}, ${esc(STATUS[l.status] || l.status).toLowerCase()}</span></p>`).join('')
        + (x.lost ? `<p class="mut">${x.opened ? 'Дошёл до страницы оплаты' : 'До страницы оплаты не дошёл'}</p>` : ''));
      case 'review': return line(`Отзыв, оценка ${x.rating}`, quote);
      case 'in': return line('Сообщение от клиента', quote || (x.file ? '<p class="mut">Вложение</p>' : ''));
      case 'out': return line(`${x.by ? esc(x.by) : 'Поддержка'}: сообщение клиенту`, (quote || (x.file ? '<p class="mut">Вложение</p>' : '')) + (x.failed ? '<p class="neg">Не доставлено</p>' : ''));
      case 'contact': return line(`${esc(x.by || 'Админ')}: связались с клиентом`, `${quote}<button type="button" class="crm-hide" data-note-del="${x.note}">Удалить запись</button>`);
      default: return line(`${esc(x.by || 'Админ')}: заметка`, `${quote}<button type="button" class="crm-hide" data-note-del="${x.note}">Удалить</button>`);
    }
  }
  function drawClient(d) {
    const c = d.client, id = c.id, draft = drafts.get(id) || { mode: 'note', text: '' };
    const stat = (l, v) => `<div class="u-stat"><small>${l}</small><b>${v}</b></div>`;
    const modes = Object.keys(MODES).filter(m => m === 'telegram' ? c.telegram : m === 'mail' ? c.email : true);
    const mailto = (text = '') => `mailto:${encodeURIComponent(c.email).replace('%40', '@')}${text ? `?subject=${encodeURIComponent('Ваш заказ в Vaigame')}&body=${encodeURIComponent(text)}` : ''}`;
    if (!modes.includes(draft.mode)) draft.mode = 'note';
    const texts = templates(c, d.log), thread = d.log.find(x => x.thread)?.thread;
    sheet.innerHTML = `${CROSS}
      <div class="u-head"><span class="ava">${esc((c.name || '?').trim()[0]?.toUpperCase() || '?')}</span><div>
        <h2>${esc(c.name || 'Без имени')} <span class="mono crm-id">#${id}</span></h2>
        <p class="sub-t">${kindPill(c)} ${[c.email ? `<a class="kpi-link" href="${esc(mailto())}">${esc(c.email)}</a>` : 'почты нет', c.telegram ? 'Telegram привязан' : 'Telegram не привязан', esc(c.source)].join(' · ')}</p></div></div>
      ${c.buys ? `<div class="u-meta">${stat('Покупок', num(c.buys))}${stat('Потрачено', rub(c.spent))}${stat('Прибыль', c.known ? money(c.profit) : '—')}${stat('Средний чек', rub(c.avg))}</div>` : ''}
      ${c.drop ? `<p class="crm-drop"><b>Не оплачен заказ на ${rub(c.drop.sum)}.</b> ${esc(c.drop.title)}, ${when(c.drop.at)}. ${c.drop.opened ? 'Клиент открыл страницу оплаты и ушёл' : 'До страницы оплаты клиент не дошёл'}${c.drop.tries > 1 ? `, попыток — ${c.drop.tries}` : ''}.</p>` : ''}
      ${c.note ? `<p class="crm-drop"><b>Заметка в профиле.</b> ${esc(c.note)}</p>` : ''}
      ${c.event?.on && (c.event.joined || c.event.paid) ? `<p class="crm-drop"><b>Ивент.</b> ${c.event.joined ? 'Участвует' : 'Не участвует'}, ${c.event.paid ? `покупки с начала ивента на ${rub(c.event.paid)}` : 'покупок с начала ивента нет'}.</p>` : ''}
      <div class="u-box crm-work"><h4>Работа с клиентом</h4><div class="crm-fields">
        <label><span>Этап</span><select class="adm-input" id="crmStage">${options(STAGE, c.stage)}</select></label>
        <label><span>Ответственный</span><select class="adm-input" id="crmOwner">${owners(d.admins, c.owner)}</select></label>
        <label><span>Когда связаться</span><input type="date" class="adm-input" id="crmNext" value="${c.nextOn || ''}"></label></div></div>
      <form class="u-box crm-write" id="crmWrite" novalidate>
        <div class="crm-modes" role="group" aria-label="Что сделать">${modes.map(m => `<button type="button" class="sup-chip" data-mode="${m}">${MODES[m][0]}</button>`).join('')}</div>
        <div class="crm-texts" id="crmTexts"><span class="mut">Готовый текст:</span>${texts.map(([l], i) => `<button type="button" class="kpi-link" data-text="${i}">${l}</button>`).join('')}</div>
        <textarea id="crmText" maxlength="3000" rows="3">${esc(draft.text)}</textarea>
        <div class="crm-send"><small class="mut" id="crmHint"></small><button type="submit" class="adm-btn adm-btn-accent adm-btn-sm" id="crmSend"></button></div></form>
      <div class="u-box crm-ctasks"><h4>Задачи</h4>${d.tasks.map(t => `<label class="chk"><input type="checkbox" data-done="${t.id}"> <span>${esc(t.title)}${t.dueOn ? ` <span class="${t.dueOn < day() ? 'neg' : 'mut'}">до ${dm(t.dueOn)}</span>` : ''}</span></label>`).join('')}
        <form class="crm-add" id="crmAdd" novalidate><input type="text" id="crmAddText" maxlength="200" placeholder="Новая задача по клиенту" aria-label="Новая задача"><button type="submit" class="adm-btn adm-btn-sm">Добавить</button></form></div>
      <div class="crm-hist"><h3>История</h3><span class="adm-sp"></span>${thread ? btn('id="crmThread"', 'Открыть переписку') : ''}${btn('id="crmProfile"', 'Профиль и баланс')}</div>
      <ul class="crm-log">${d.log.map(logHtml).join('')}</ul>`;

    const act = async (fn, done) => {
      try { const next = await fn(); if (shown === id && !modal.hidden) drawClient(next); if (active() && view !== 'over') show(view); if (done) toast(done); return true; }
      catch (e) { toast(e.message); return false; }
    };
    const save = b => act(() => API.admin.crmUpdate(id, b), 'Сохранено');
    $('#crmStage').onchange = e => save({ stage: e.target.value });
    $('#crmOwner').onchange = e => save({ owner: e.target.value || null });
    onDate($('#crmNext'), v => save({ nextOn: v }));
    const area = $('#crmText'), send = $('#crmSend');
    const mode = m => {
      if (m !== draft.mode) draft.key = null;
      draft.mode = m; drafts.set(id, draft);
      sheet.querySelectorAll('[data-mode]').forEach(b => { b.classList.toggle('on', b.dataset.mode === m); b.setAttribute('aria-pressed', b.dataset.mode === m); });
      area.placeholder = MODES[m][1]; area.setAttribute('aria-label', MODES[m][1]); send.textContent = MODES[m][2];
      const out = ['telegram', 'site', 'mail'].includes(m), stop = out && c.stage === 'quiet';
      $('#crmHint').textContent = stop ? 'Клиент отмечен «Не беспокоить».' : out ? 'Пишите по заказу или вопросу клиента. Для рекламы есть «Рассылка».' : '';
      $('#crmTexts').hidden = !out || !texts.length; send.disabled = stop;
    };
    mode(draft.mode);
    sheet.querySelectorAll('[data-mode]').forEach(b => (b.onclick = () => { mode(b.dataset.mode); area.focus(); }));
    sheet.querySelectorAll('[data-text]').forEach(b => (b.onclick = () => {
      if (area.value.trim() && !texts.some(t => t[1] === area.value) && !confirm('Заменить набранный текст?')) return;
      area.value = draft.text = texts[b.dataset.text][1]; draft.key = null; area.focus();
    }));
    area.oninput = () => { draft.text = area.value; draft.key = null; };
    // Письмо уходит из почты админа: магазин писем не отправляет. В историю попадёт, когда админ подтвердит, что отправил.
    function letter(text) {
      // Адрес длиннее 2048 знаков Windows почтовой программе не передаёт: длинный текст вставят из буфера.
      const full = mailto(text), long = full.length > 2000;
      navigator.clipboard?.writeText(text).catch(() => {});
      Object.assign(document.createElement('a'), { href: long ? mailto() : full }).click();
      $('#crmHint').innerHTML = `${long ? 'Текст скопирован, вставьте его в письмо.' : 'Если письмо не открылось, текст уже скопирован.'} Отправили? <button type="button" class="kpi-link" id="crmMailed">Записать в историю</button>`;
      $('#crmMailed').onclick = () => {
        draft.key ||= newKey();
        act(async () => { const next = await API.admin.crmNote(id, { kind: 'contact', text: 'Письмо: ' + text, req: draft.key }); drafts.delete(id); return next; }, 'Записано');
      };
    }
    $('#crmWrite').onsubmit = async e => {
      e.preventDefault();
      const value = area.value.trim(), m = draft.mode, out = m === 'telegram' || m === 'site';
      if (!value) return area.focus();
      if (m === 'mail') return letter(value);
      if (out && !confirm(`Отправить клиенту ${c.name || '#' + id} ${m === 'telegram' ? 'в Telegram' : 'в чат на сайте'}?\n\n${value}`)) return;
      send.disabled = true;
      // Ключ живёт, пока текст не изменили: повтор после обрыва связи не отправит второе сообщение.
      draft.key ||= newKey();
      const ok = await act(async () => {
        const next = await (out ? API.admin.crmMessage(id, { channel: m, text: value, req: draft.key }) : API.admin.crmNote(id, { kind: m, text: value, req: draft.key }));
        drafts.delete(id);
        return next;
      }, out ? 'Отправлено' : 'Записано');
      if (!ok) send.disabled = false;
    };
    sheet.querySelectorAll('[data-note-del]').forEach(b => (b.onclick = () => { if (confirm('Удалить запись?')) act(() => API.admin.crmNoteDelete(b.dataset.noteDel)); }));
    sheet.querySelectorAll('[data-done]').forEach(b => (b.onchange = () => act(async () => { await API.admin.crmTask(b.dataset.done, { done: true }, tz()); return API.admin.crmClient(id); }, 'Задача закрыта')));
    $('#crmAdd').onsubmit = e => {
      e.preventDefault();
      const title = $('#crmAddText').value.trim();
      if (title) act(async () => { await API.admin.crmAddTask({ title, clientId: id, owner: me.id, req: newKey() }, tz()); return API.admin.crmClient(id); }, 'Добавлено в задачи');
    };
    $('#crmProfile').onclick = () => { modal.hidden = true; openProfile(id); };
    if (thread) $('#crmThread').onclick = () => { modal.hidden = true; open({ tab: 'support', search: String(thread) }); };
  }

  // ───────── Задачи ─────────
  async function tasks() {
    const n = ++seq;
    if (!body().querySelector('.crm-tasks')) body().innerHTML = '<p class="empty">Загружаем задачи…</p>';
    try { const d = await API.admin.crmTasks(tz()); if (fresh(n, 'tasks')) drawTasks(d); }
    catch (e) { if (fresh(n, 'tasks')) failed(e); }
  }
  function drawTasks(d) {
    badges(d.due);
    const today = day(), rows = mine ? d.open.filter(t => t.owner === me.id) : d.open;
    const groups = [['Просрочено', t => t.dueOn && t.dueOn < today], ['Сегодня', t => t.dueOn === today], ['Дальше', t => t.dueOn > today], ['Без срока', t => !t.dueOn]].map(([l, f]) => [l, rows.filter(f)]).filter(g => g[1].length);
    const row = t => `<li><input type="checkbox" data-done="${t.id}" aria-label="Сделано: ${esc(t.title)}">
      <div><b>${esc(t.title)}</b>${t.note ? `<p>${esc(t.note)}</p>` : ''}${t.clientId ? `<button type="button" class="kpi-link" data-client="${t.clientId}">${esc(t.client || '#' + t.clientId)}</button>` : ''}</div>
      <select class="adm-input" data-owner="${t.id}" aria-label="Ответственный">${owners(d.admins, t.owner)}</select>
      <input type="date" class="adm-input" data-due="${t.id}" value="${t.dueOn || ''}" aria-label="Срок">
      <button type="button" class="crm-hide" data-del="${t.id}">Удалить</button></li>`;
    body().innerHTML = `<div class="crm-tasks">
      <form class="adm-panel crm-new" id="crmNew" novalidate>
        <label class="crm-new-t"><span>Что сделать</span><input class="adm-input" id="crmTitle" maxlength="200" placeholder="Например, подключить оплату картой"></label>
        <label><span>Ответственный</span><select class="adm-input" id="crmWho">${owners(d.admins, me.id)}</select></label>
        <label><span>Срок</span><input type="date" class="adm-input" id="crmDue"></label>
        <button type="submit" class="adm-btn adm-btn-accent">Добавить</button></form>
      <div class="crm-bar"><div class="sup-chips"><button type="button" class="sup-chip${mine ? '' : ' on'}" data-mine="">Все <b>${d.open.length}</b></button><button type="button" class="sup-chip${mine ? ' on' : ''}" data-mine="1">Мои <b>${d.open.filter(t => t.owner === me.id).length}</b></button></div></div>
      ${groups.length ? groups.map(([l, xs]) => `<section class="adm-panel"><h3${l === 'Просрочено' ? ' class="neg"' : ''}>${l}</h3><ul class="crm-tl">${xs.map(row).join('')}</ul></section>`).join('') : `<p class="empty">${mine ? 'Ваших задач нет.' : 'Задач пока нет. Добавьте свою или возьмите из «Обзора».'}</p>`}
      ${d.done.length ? `<details class="adm-panel crm-done"${all.done ? ' open' : ''}><summary>Сделано: ${d.done.length}</summary><ul class="crm-tl">${d.done.map(t => `<li><input type="checkbox" checked data-undo="${t.id}" aria-label="Вернуть в работу: ${esc(t.title)}"><div><b>${esc(t.title)}</b><p class="mut">${esc(t.doneBy || '')} ${when(t.doneAt)}</p></div></li>`).join('')}</ul></details>` : ''}</div>`;
    const root = body(), each = (sel, ev, fn) => root.querySelectorAll(sel).forEach(el => (el[ev] = () => fn(el)));
    const act = async (fn, done) => { try { const next = await fn(); if (active() && view === 'tasks' && body()) drawTasks(next); if (done) toast(done); } catch (e) { toast(e.message); tasks(); } };
    const edit = (id, b, done) => act(() => API.admin.crmTask(id, b, tz()), done);
    $('#crmNew').onsubmit = e => {
      e.preventDefault();
      const title = $('#crmTitle').value.trim();
      if (!title) return $('#crmTitle').focus();
      act(() => API.admin.crmAddTask({ title, owner: $('#crmWho').value || null, dueOn: $('#crmDue').value || null, req: newKey() }, tz()), 'Задача добавлена');
    };
    each('[data-mine]', 'onclick', b => { mine = !!b.dataset.mine; drawTasks(d); });
    each('[data-done]', 'onchange', el => edit(el.dataset.done, { done: true }, 'Сделано'));
    each('[data-undo]', 'onchange', el => edit(el.dataset.undo, { done: false }, 'Вернули в работу'));
    each('[data-owner]', 'onchange', el => edit(el.dataset.owner, { owner: el.value || null }, 'Сохранено'));
    root.querySelectorAll('[data-due]').forEach(el => onDate(el, v => edit(el.dataset.due, { dueOn: v }, 'Сохранено')));
    each('[data-del]', 'onclick', el => { if (confirm('Удалить задачу?')) edit(el.dataset.del, { delete: true }, 'Удалено'); });
    each('[data-client]', 'onclick', el => openClient(el.dataset.client));
    const det = root.querySelector('.crm-done');
    if (det) det.ontoggle = () => (all.done = det.open);
  }
  // Период сменили: обзор пересчитать, остальное от него не зависит.
  return { render, period: () => { if (view === 'over' && body()) overview(); } };
};
