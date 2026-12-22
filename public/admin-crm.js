// CRM: обзор, расчёт денег, неоплаты и разборы. Случаи, задачи и клиенты — в admin-crm-work.js.
// Период задаёт полоса админки; срочная очередь и задачи от него не зависят. Суммы с сервера — в копейках, время — по Москве.
window.createCrmUI = function (env) {
  const { esc, toast, num, plural, rangeText, gIcon, games, statQuery, active } = env, api = API.admin;
  const $ = s => document.querySelector(s);
  const modal = $('#crmModal'), sheet = $('#crmModalBody');

  // ───────── Числа и время ─────────
  const RUB = ' ₽', sign = n => n < 0 ? '−' : '', sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
  const money = k => { const n = Math.round((k || 0) / 100); return sign(n) + num(Math.abs(n)) + RUB; }; // округляется только показ
  const exact = k => { const n = Math.round(k || 0), a = Math.abs(n); return `${sign(n)}${num(Math.floor(a / 100))},${String(a % 100).padStart(2, '0')}${RUB}`; };
  const signed = k => (Math.round((k || 0) / 100) > 0 ? '+' : '') + money(k);
  const share = (a, b) => b ? (Math.round(a / b * 1000) / 10).toLocaleString('ru-RU') + '%' : '—';
  const count = (n, one, few, many) => `${num(n)} ${plural(n, one, few, many)}`;
  const people = n => count(n, 'человек', 'человека', 'человек'), orders = n => count(n, 'заказ', 'заказа', 'заказов');
  const local = t => new Date(+new Date(t) + 3 * 3600e3).toISOString(); // Москва: часы там не переводят
  const day = (shift = 0) => local(Date.now() + shift * 864e5).slice(0, 10);
  const dm = s => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}` : '';
  const hm = t => local(t).slice(11, 16);
  const when = t => {
    if (!t) return '—';
    const d = local(t).slice(0, 10);
    return `${d === day() ? 'сегодня' : d === day(-1) ? 'вчера' : dm(d) + (d.slice(0, 4) === day().slice(0, 4) ? '' : '.' + d.slice(0, 4))} в ${hm(t)}`;
  };
  const lasted = t => {
    const s = Math.round(t / 1000), m = Math.round(s / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
    return s < 90 ? `${s}\u00a0с` : m < 60 ? `${m}\u00a0мин` : h < 48 ? `${h}\u00a0ч${m % 60 ? ` ${m % 60}\u00a0мин` : ''}` : count(d, 'день', 'дня', 'дней');
  };
  // «Telegram Premium: Telegram Premium 12 месяцев» — игра повторяется внутри названия товара.
  const short = t => { const i = String(t).indexOf(': '), rest = String(t).slice(i + 2); return i > 0 && rest.toLowerCase().startsWith(t.slice(0, i).toLowerCase()) ? rest : t; };

  // ───────── Память раздела: фильтры и раскрытые строки ─────────
  const KEEP = 'vaigame-crm';
  const ui = { path: 'people', all: {}, segment: 'all', sort: '', queue: '', ...(() => { try { return JSON.parse(localStorage.getItem(KEEP)) || {}; } catch { return {}; } })() };
  const keepUi = patch => { Object.assign(ui, patch); try { localStorage.setItem(KEEP, JSON.stringify(ui)); } catch {} };
  const opened = new Set();
  const keep = key => ` data-keep="${esc(key)}"${opened.has(key) ? ' open' : ''}`;

  // ───────── Кнопки ─────────
  // Каждая кнопка несёт имя действия и данные; действия собраны в DO, их дополняет admin-crm-work.js.
  const DO = {};
  const act = (name, arg) => `data-crm="${name}"${arg === undefined ? '' : ` data-arg="${esc(JSON.stringify(arg))}"`}`;
  const btn = (name, arg, label, cls = '') => `<button type="button" class="adm-btn adm-btn-sm ${cls}" ${act(name, arg)}>${label}</button>`;
  const link = (name, arg, label, cls = '') => `<button type="button" class="crm-link ${cls}" ${act(name, arg)}>${label}</button>`;
  const goLink = g => g.url ? `<a class="crm-link" href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.label)}</a>` : link('go', g, esc(g.label));
  const seg = (name, list, cur, label) => `<div class="st-seg crm-seg" role="group" aria-label="${label}">${list.map(([k, l]) => `<button type="button" class="${k === cur ? 'on' : ''}" aria-pressed="${k === cur}" ${act(name, k)}>${l}</button>`).join('')}</div>`;
  // Пояснение открывается касанием, а не наведением.
  const why = (key, title, text) => `<details class="crm-why"${keep('why-' + key)}><summary>${title}</summary><p>${text}</p></details>`;
  const click = e => {
    const b = e.target.closest('[data-crm]');
    if (!b || b.disabled) return;
    if (b.tagName !== 'SUMMARY') e.preventDefault();
    DO[b.dataset.crm]?.(b.dataset.arg === undefined ? undefined : JSON.parse(b.dataset.arg), b);
  };
  const toggled = e => { const k = e.target.dataset?.keep; if (k) opened[e.target.open ? 'add' : 'delete'](k); };
  for (const root of [$('#table'), modal, $('#crmNav')]) { root.addEventListener('click', click); root.addEventListener('toggle', toggled, true); }

  // ───────── Где мы: раздел и открытые поверх него листы ─────────
  // Лежит в истории браузера: «Назад» закрывает лист, а перезагрузка возвращает на то же место.
  const VIEWS = { over: 'Обзор', unpaid: 'Неоплаты', clients: 'Клиенты', tasks: 'Задачи' };
  const SHEETS = {}; // вид листа → { title, load, draw, after }
  let here = { view: 'over', sheets: [] }, quiet = false;
  const top = () => here.sheets.at(-1);
  const hashOf = s => { const t = s.sheets.at(-1), id = t && (t.id ?? t.key); return '#crm' + (t ? `=${t.k}${id == null ? '' : ':' + encodeURIComponent(id)}` : s.view === 'over' ? '' : '=' + s.view); };
  const HOME = { client: 'clients', task: 'tasks', add: 'tasks', tries: 'unpaid' }; // под каким разделом лежит лист из прямой ссылки
  function parse(hash) {
    let text = hash.replace(/^#crm=?/, '');
    try { text = decodeURIComponent(text); } catch {} // ссылку обрезали при копировании — откроем обзор, а не пустой экран
    const [k, id] = text.split(/:(.*)/s);
    if (VIEWS[k]) return { view: k, sheets: [] };
    if (!SHEETS[k]) return { view: 'over', sheets: [] };
    return { view: HOME[k] || 'over', sheets: [{ k, ...(id ? k === 'tries' ? { key: id } : { id: /^\d+$/.test(id) ? Number(id) : id } : {}) }] };
  }
  const put = (how, s) => { here = s; history[how + 'State']({ crm: s }, '', hashOf(s)); };
  function boot() {
    const s = history.state?.crm || parse(location.hash);
    // Прямая ссылка на лист: под ним кладём раздел, чтобы «Назад» вёл в CRM, а не за её пределы.
    if (!history.state?.crm && s.sheets.length) { put('replace', { ...s, sheets: [] }); put('push', s); } else put('replace', s);
  }
  function openSheet(spec) { keepScroll(); put('push', { ...here, sheets: [...here.sheets, spec] }); drawSheet(); }
  // Меняем вид открытого листа (разрез, период, фильтр) без нового шага назад.
  function patch(change) { put('replace', { ...here, sheets: [...here.sheets.slice(0, -1), { ...top(), ...change }] }); drawSheet(); }
  const hold = () => put('replace', here); // запомнить лист таким, какой он сейчас: после перезагрузки форма не откроется снова
  const back = () => { if (here.sheets.length) history.back(); };
  const closeAll = () => { if (here.sheets.length) history.go(-here.sheets.length); };
  function show(view, change) {
    if (change) keepUi(change);
    if (here.view !== view || here.sheets.length) { spots.set(here.view, scrollY); put('push', { view, sheets: [] }); drawSheet(); if (change) spots.delete(view); }
    return draw();
  }
  addEventListener('popstate', e => {
    const s = e.state;
    if (!s?.crm && !s?.tab) return;
    quiet = true; // шаг истории уже сделан браузером
    if (s.tab) { if (!active() && env.current() === s.tab) return void (quiet = false); keepScroll(); modal.hidden = true; env.go(s.go || { tab: s.tab }); quiet = false; return; }
    keepScroll();
    const was = active() ? here.view : null;
    here = s.crm;
    if (!active()) env.go({ tab: 'crm' }); else if (was !== here.view) draw();
    quiet = false;
    drawSheet();
  });
  // Вкладку админки сменили. Уходим из CRM новым шагом истории, чтобы «Назад» вернул на то же место.
  function moved(was, next, go) {
    document.body.classList.toggle('on-crm', next === 'crm');
    if (was === 'crm') { spots.set(here.view, scrollY); keepScroll(); }
    if (next !== 'crm') { clearSheet(); $('#crmNav').hidden = true; }
    if (quiet) return mark();
    if (next === 'crm') { if (!history.state?.crm) { history.replaceState({ tab: was }, ''); put('push', { view: 'over', sheets: [] }); } }
    else if (was === 'crm') history.pushState({ tab: next, go, from: 'crm' }, '', '#' + next);
    else if (history.state?.tab) history.replaceState({ tab: next, go, from: history.state.from }, '', '#' + next);
    mark();
  }
  const mark = () => { $('#crmBack').hidden = active() || history.state?.from !== 'crm'; };
  $('#crmBack').onclick = () => history.back();

  // Переход по ссылке случая, задачи или гипотезы. Срез (период) случая сохраняется, чтобы открылись те же цифры.
  function follow(g) {
    const slice = g.slice || { period: '30d' };
    if (g.tab) return env.go(g);
    if (g.view === 'unpaid') return openSheet(g.key ? { k: 'tries', key: g.key } : { k: 'lost', cat: g.filter || '', slice: g.filter ? { period: '7d' } : slice });
    if (g.view === 'clients') return show('clients', { segment: g.segment, sort: '' });
    if (g.view === 'client') return openSheet({ k: 'client', id: g.id });
    if (g.view === 'page' || g.view === 'source') return openSheet({ k: g.view, id: g.id, slice });
    if (g.anchor) { keepUi({ open: { ...ui.open, [g.anchor.slice(3).toLowerCase()]: true } }); if (phone.matches && here.view === 'over' && !here.sheets.length) again(); const jump = () => document.getElementById(g.anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); if (here.view !== 'over' || here.sheets.length) return Promise.resolve(show('over')).then(jump); jump(); }
  }
  const query = s => s?.slice ? s.slice.from ? { ...statQuery(), period: 'custom', from: s.slice.from, to: s.slice.to } : { ...statQuery(), period: s.slice.period } : statQuery();
  const range = P => P.kind === 'all' ? 'за всё время' : rangeText(P.from, P.to);

  // ───────── Листы ─────────
  const CROSS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  const LEFT = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M14.5 5.5L8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const seen = new Map(), tops = new Map(), spots = new Map(); // последний ответ листа, его прокрутка, прокрутка разделов
  const idOf = s => JSON.stringify(SHEETS[s.k].key ? [s.k, ...SHEETS[s.k].key(s)] : [s.k, s.id ?? s.key, query(s)]);
  let sheetSeq = 0, paintSeq = 0, drawn = '', from = null, shown = null; // shown — данные, которые человек видит на листе сейчас
  const keepScroll = () => { if (!modal.hidden && drawn) tops.set(drawn, sheet.scrollTop); };
  function clearSheet() { sheetSeq++; modal.hidden = true; drawn = ''; document.body.classList.remove('crm-lock'); }
  function paint(s, d) {
    const S = SHEETS[s.k], id = JSON.stringify([here.sheets.length, s.k, s.id ?? s.key]), same = drawn === id, y = same ? sheet.scrollTop : tops.get(id) || 0;
    const area = document.activeElement, caret = same && area?.id === 'crmText' && [area.selectionStart, area.selectionEnd];
    const kept = swap(sheet, `<header class="crm-top">${here.sheets.length > 1 ? `<button type="button" class="icon-btn" ${act('back')} aria-label="Назад">${LEFT}</button>` : ''}<h2 id="crmTitle">${esc(S.title(s, d))}</h2>
      <button type="button" class="icon-btn" ${act('close')} aria-label="Закрыть">${CROSS}</button></header><div class="crm-sheet crm-s-${s.k}">${d ? S.draw(d, s) : '<p class="empty">Загружаем…</p>'}</div>`);
    drawn = id; shown = d; paintSeq++;
    sheet.scrollTop = y;
    if (!same || !kept) sheet.focus({ preventScroll: true });
    if (d) S.after?.(d, s, sheet);
    if (caret && $('#crmText')) { $('#crmText').focus({ preventScroll: true }); $('#crmText').setSelectionRange(...caret); }
  }
  async function drawSheet(silent) {
    const s = top();
    if (!s) { const was = !modal.hidden; clearSheet(); if (was) { from?.isConnected && from.focus?.({ preventScroll: true }); refresh(60e3); } return; }
    const n = ++sheetSeq, id = idOf(s), had = seen.get(id);
    if (modal.hidden) from = document.activeElement;
    modal.hidden = false; document.body.classList.add('crm-lock');
    if (!silent) paint(s, had);
    const step = paintSeq;
    try {
      const d = await SHEETS[s.k].load(s);
      if (n !== sheetSeq) return;
      seen.set(id, d);
      // Человек уже печатает или лист перерисовали после действия — свежий ответ подставим в следующий раз.
      // Сообщение клиенту — другое дело: текст живёт в черновике, а видеть, что клиент уже оплатил, нужно до отправки.
      const el = document.activeElement, busy = sheet.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.id !== 'crmText';
      if (had && (busy || step !== paintSeq || JSON.stringify(had) === JSON.stringify(d))) return;
      paint(top(), d);
    } catch (e) {
      if (n !== sheetSeq) return;
      if (had) toast(e.message); else { sheet.querySelector('.crm-sheet').innerHTML = trouble(e); }
    }
  }
  // Действие в листе вернуло свежие данные — показываем их сразу, а раздел под листом обновляем тихо.
  function redraw(d) { const s = top(); if (!s) return; sheetSeq++; seen.set(idOf(s), d); paint(s, d); }
  const trouble = e => `<div class="empty crm-err"><p>${esc(e.message === 'Нет такого метода.' ? 'В демо-режиме CRM недоступна.' : e.message)}</p>${e.status === 404 && e.message !== 'Нет такого метода.' ? '' : btn('again', undefined, 'Повторить')}</div>`;
  modal.addEventListener('click', e => { if (e.target === modal) { e.stopPropagation(); closeAll(); } }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden) { e.stopPropagation(); back(); } }, true);
  // Клавиша Tab не уводит за открытый лист.
  modal.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const list = [...sheet.querySelectorAll('button, a[href], input, select, textarea, summary')].filter(x => !x.disabled && x.offsetParent), first = list[0], last = list.at(-1);
    if (e.shiftKey ? document.activeElement === first || document.activeElement === sheet : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
  });

  // ───────── Раздел ─────────
  const body = () => $('#crmBody');
  // Перерисовка не теряет место: кнопка, на которой стоял фокус, получает его снова.
  function swap(el, html) {
    const a = el.contains(document.activeElement) ? document.activeElement : null, fold = a?.tagName === 'SUMMARY' && a.parentElement.dataset.keep;
    el.innerHTML = html;
    if (!a) return true;
    const next = fold ? el.querySelector(`details[data-keep="${CSS.escape(fold)}"]>summary`) : a.dataset.crm && [...el.querySelectorAll('[data-crm]')].find(x => x.dataset.crm === a.dataset.crm && x.dataset.arg === a.dataset.arg);
    next?.focus({ preventScroll: true });
    return !!next;
  }
  let seq = 0, over = null, lost = null, loadedAt = 0, land = null; // land — куда прокрутить раздел, когда он нарисуется
  const kept = new Map(); // последний ответ каждого раздела
  function render(box) {
    if (!box.querySelector('.crm')) box.innerHTML = '<div class="crm"><div id="crmBody"></div></div>';
    if (top() && modal.hidden) drawSheet();
    return draw();
  }
  function nav() {
    const el = $('#crmNav');
    el.hidden = false;
    if (!el.innerHTML) el.innerHTML = Object.entries(VIEWS).map(([k, l]) => `<button type="button" ${act('view', k)} data-view="${k}">${l}<span class="tab-cnt" hidden></span></button>`).join('');
    el.querySelectorAll('button').forEach(b => { const on = b.dataset.view === here.view; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.body.classList.toggle('crm-dates', here.view === 'over' || here.view === 'unpaid'); // период нужен только этим разделам
  }
  async function draw() {
    nav();
    const el = body(), v = here.view;
    if (el.dataset.view !== v) { el.dataset.view = v; el.innerHTML = ''; land = spots.get(v) ?? (scrollY > 240 ? 0 : null); }
    return v === 'over' ? overview() : v === 'unpaid' ? unpaid() : v === 'clients' ? work.clients() : work.tasks();
  }
  // Один порядок для всех разделов: старое остаётся на экране, пока не пришло новое; ответ на устаревший запрос не рисуем.
  // key — вопрос раздела: вернулись с тем же вопросом — прошлый ответ виден сразу, свежий его сменит.
  async function load(view, ask, paintView, quietly, key = '') {
    const n = ++seq, el = body(), was = kept.get(view), put = d => { paintView(d); if (land != null) { scrollTo({ top: land, behavior: 'instant' }); land = null; } };
    if (!el.innerHTML && was?.key === key) { put(was.d); quietly = true; } else if (!el.innerHTML) el.innerHTML = '<p class="empty">Загружаем…</p>'; else if (!quietly) el.classList.add('crm-busy');
    try {
      const d = await ask();
      if (n !== seq || !active() || here.view !== view) return null;
      loadedAt = Date.now(); el.classList.remove('crm-busy'); kept.set(view, { key, d }); put(d);
      return d;
    } catch (e) {
      if (n !== seq || !active() || here.view !== view) return null;
      el.classList.remove('crm-busy');
      if (quietly) return null;
      if (el.querySelector('.crm-ok')) toast(e.message); else el.innerHTML = trouble(e);
      return null;
    }
  }
  // Обновить раздел тихо, если данные старше age. Пока человек печатает, не мешаем.
  function refresh(age = 0) {
    if (!active() || document.hidden || !body() || Date.now() - loadedAt < age || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && body().contains(document.activeElement)) return;
    const v = here.view;
    return v === 'over' ? overview(true) : v === 'unpaid' ? unpaid(true) : v === 'clients' ? work.clients(true) : work.tasks(true);
  }
  setInterval(() => { if (modal.hidden) refresh(120e3); }, 30e3);
  document.addEventListener('visibilitychange', () => { if (modal.hidden) refresh(60e3); });
  function badges(due) {
    if (!due) return;
    for (const [k, n] of [['clients', due.contacts], ['tasks', due.tasks]]) {
      const el = $(`#crmNav [data-view="${k}"] .tab-cnt`);
      if (el) { el.textContent = n; el.hidden = !n; el.title = 'Срок сегодня или раньше'; }
    }
    const tab = $('#crmCnt'), n = due.tasks + due.contacts;
    tab.textContent = n; tab.hidden = !n;
  }

  // ───────── Блоки обзора ─────────
  // На телефоне деньги, срочное и неоплаты видны сразу, остальные блоки свёрнуты до строки с главным. На компьютере открыты все.
  const phone = matchMedia('(max-width:760px)');
  phone.addEventListener('change', () => { if (active() && here.view === 'over') again(); });
  function block(key, title, { term, brief, side = '', cls = '', id = '' }, html) {
    const at = id ? ` id="${id}"` : '', when = term ? `<small>${term}</small>` : '';
    if (!phone.matches) return `<section class="adm-panel ${cls}"${at}><div class="crm-h"><h3>${title}</h3>${when}${side}</div>${html}</section>`;
    const on = !!ui.open?.[key];
    return `<section class="adm-panel crm-fold ${cls}"${at}><h3><button type="button" aria-expanded="${on}" ${act('fold', key)}><span>${title}<small>${on ? term : brief}</small></span></button></h3>${on ? `<div class="crm-fold-b">${side ? `<div class="crm-h">${side}</div>` : ''}${html}</div>` : ''}</section>`;
  }

  // ───────── Обзор: деньги ─────────
  const PART = { cost: 'Закупка', fee: 'Комиссия', back: 'Возвраты', reward: 'Реферальные', ads: 'Реклама', left: 'Осталось' };
  // Куда ушли оплаты с известной закупкой. Расходы больше оплат — «осталось» не рисуем: его нет.
  function parts(T) {
    const out = [['cost', T.cost], ['fee', T.fee], ['back', T.knownBack], ['reward', T.reward], ['ads', T.ads || 0]].filter(x => x[1] > 0), left = T.knownPaid - sum(out, x => x[1]);
    return left > 0 ? [...out, ['left', left]] : out;
  }
  function barHtml(T, ads) {
    const list = parts(T), all = sum(list, x => x[1]);
    if (!T.knownPaid || !all) return '';
    return `<div class="crm-split" aria-hidden="true">${list.map(([k, v]) => `<i class="c-${k}" style="flex-grow:${(v / all * 1000).toFixed(1)}"></i>`).join('')}</div>
      <ul class="crm-legend">${list.map(([k, v]) => `<li><button type="button" ${act('open', k === 'ads' && ads ? { k: 'source', id: ads } : { k: 'money', cut: 'order' })}><i class="c-${k}"></i>${k === 'left' && T.ads == null ? 'До рекламы' : PART[k]} <b>${money(v)}</b></button></li>`).join('')}</ul>`;
  }
  // Изменение к такому же прошлому отрезку. От нуля и от минуса проценты не считаются: показываем саму разницу.
  function change(cur, prev, f = money) {
    const diff = cur - prev;
    if (f(Math.abs(diff)) === f(0)) return '<span class="dlt">как было</span>';
    const p = prev > 0 ? Math.round(Math.abs(diff) / prev * 100) : 1e9;
    return `<span class="dlt ${diff > 0 ? 'up' : 'down'}"><span aria-hidden="true">${diff > 0 ? '▲' : '▼'}</span> ${p < 1000 ? p + '%' : f(Math.abs(diff))}</span>`;
  }
  const adsLate = (at, P) => at && Math.min(Date.now(), Date.parse(P.to + '+03:00')) - Date.parse(at) > 12 * 3600e3;
  function moneyHtml(d) {
    const { cur: c, prev: p, adsAt, moves } = d.money, P = d.period, ads = c.ads != null, main = ads ? c.after : c.result, blank = c.orders > 0 && !c.known, cmp = P.cmpFrom ? rangeText(P.cmpFrom, P.cmpTo) : '';
    const was = p && (ads ? p.after ?? p.result : p.result), open = (cut, extra) => ({ k: 'money', cut, ...extra });
    const fact = (label, value, spec, now, old, f) => `<button type="button" class="crm-fact" ${act('open', spec)}><small>${label}</small><b>${value}</b>${p && !p.empty && now != null ? change(now, old, f) : ''}</button>`;
    // Закупка неизвестна у всех заказов — результата нет, и ноль был бы неправдой.
    const said = !p || blank ? '' : !p.empty ? `${change(main, was)}<span>${signed(main - was)} к ${cmp}</span>` : c.orders ? `<span>${signed(main)}: ${cmp} продаж не было</span>` : `<span>${cmp} продаж тоже не было</span>`;
    // Сравнивать не с чем — показываем, насколько итог держится на одной продаже; есть с чем — что изменило его сильнее всего.
    const top = c.top, lean = top && c.orders > 1 && c.result > 0 ? top.result / c.result : 0;
    const story = c.orders === 1 ? 'Продажа одна. Добавлять рекламу по ней рано.'
      : p && !p.empty && moves.length ? `Сильнее всего изменили результат: ${moves.map(m => `${esc(m.name)} ${signed(m.delta)}`).join(', ')}.`
      : lean >= 0.35 ? `${share(top.result, c.result)} дала одна продажа: ${esc(short(top.title))}. Без неё было бы ${money(ads ? c.less.after : c.less.result)}.` : '';
    return `<section class="adm-panel crm-money"><div class="crm-h"><h3>${ads ? 'После рекламы осталось' : 'Осталось до рекламы'}</h3>${link('open', open('order'), 'Расчёт')}</div>
      <div class="crm-main"><button type="button" class="crm-big${main < 0 && !blank ? ' neg' : ''}" ${act('open', open('order'))}>${blank ? '—' : money(main)}</button>${said}</div>
      ${barHtml(c, d.sources.find(x => x.ads != null)?.group)}
      <div class="crm-facts">${fact('Оборот', money(c.paid), open('order'), c.paid, p?.paid)}${fact('До рекламы', blank ? '—' : money(c.result), open('game'), blank ? null : c.result, p?.result)}${fact('Покупатели', num(c.buyers), open('order'), c.buyers, p?.buyers, num)}${fact('Заказы', num(c.orders), open('order'), c.orders, p?.orders, num)}</div>
      ${story ? `<p class="crm-say">${story}</p>` : ''}
      ${c.unknown.orders ? `<p class="crm-say warn">Закупка неизвестна: ${orders(c.unknown.orders)} на ${money(c.unknown.paid)}. В результат ${plural(c.unknown.orders, 'он не вошёл', 'они не вошли', 'они не вошли')}. ${link('open', open('order', { only: 'unknown' }), 'Показать')}</p>` : ''}
      ${c.dispute.orders ? `<p class="crm-say warn">Спорных оплат: ${c.dispute.orders} на ${money(c.dispute.paid)}, в расчёт не вошли. ${link('open', open('order'), 'Показать')}</p>` : ''}
      ${ads ? adsLate(adsAt, P) ? `<p class="crm-say warn">Расход на рекламу известен только на ${when(adsAt)}.</p>` : '' : '<p class="crm-say warn">Расход на рекламу не загрузился, поэтому итога после рекламы нет.</p>'}
    </section>`;
  }

  // ───────── Обзор: неоплаты ─────────
  const term = d => d.period.kind === 'all' ? 'всё время' : rangeText(d.period.from, d.period.to);
  const lostBar = (u, all = false) => u.top ? `<div class="crm-split" aria-hidden="true"><i class="c-top" style="flex-grow:${u.top.sum}"></i>${u.rest ? `<i class="c-rest" style="flex-grow:${u.rest}"></i>` : ''}</div>
      <ul class="crm-legend crm-legend-1"><li><button type="button" ${act('open', { k: 'tries', key: u.top.key })}><i class="c-top"></i><span>${esc(short(u.top.title))}</span> <b>${money(u.top.sum)}, ${share(u.top.sum, u.sum)}</b></button></li>${u.rest ? `<li>${all ? `<button type="button" ${act('view', 'unpaid')}>` : '<div>'}<i class="c-rest"></i><span>Остальные ${u.n - 1}</span> <b>${money(u.rest)}</b>${all ? '</button>' : '</div>'}</li>` : ''}</ul>` : '';
  const LOST_WHY = 'Сумма показывает, что люди хотели купить. Это не выручка и не гарантированная потеря. Несколько попыток в одной игре за сутки считаем одной покупкой. Оплаченные позднее и спорные в сумму не входят.';
  function unpaidHtml(d) {
    const [made, , paid] = d.path.steps, u = d.unpaid, inSum = u.cats.filter(c => !['later', 'check', 'fresh'].includes(c.cat)), rest = u.cats.filter(c => !inSum.includes(c));
    const row = c => `<li><button type="button" ${act('open', { k: 'lost', cat: c.cat })}><span>${esc(c.name)}</span><b>${num(c.n)}</b><b>${money(c.sum)}</b></button></li>`;
    return `<section class="adm-panel crm-lost"><div class="crm-h"><h3>Не оплатили</h3><small>${term(d)}</small>${u.cats.length ? link('view', 'unpaid', 'Все попытки') : ''}</div>
      ${u.n ? `<div class="crm-main"><button type="button" class="crm-big" ${act('view', 'unpaid')}>${money(u.sum)}</button><span>${people(u.people)}</span></div>${lostBar(u, true)}` : `<p class="crm-calm">${!made.orders ? 'Заказов за это время не было.' : paid.people === made.people ? 'Все, кто оформил заказ, оплатили.' : 'Брошенных заказов нет.'}</p>`}
      ${inSum.length ? `<ul class="crm-rows">${inSum.map(row).join('')}</ul>` : ''}${rest.length ? `<p class="crm-sub">Отдельно, в сумму не входят</p><ul class="crm-rows">${rest.map(row).join('')}</ul>` : ''}
      ${why('lost', 'Что это за сумма', LOST_WHY)}</section>`;
  }

  // ───────── Обзор: путь покупателя ─────────
  const DROP = { noopen: 'не открыли оплату', failed: 'ошибка оплаты', expired: 'счёт истёк', unknown: 'итог неизвестен', unread: 'нет данных о счёте', check: 'нужна сверка', later: 'оплатили другим заказом', fresh: 'ещё могут оплатить', canceled: 'отменены' };
  function pathHtml(d) {
    const w = d.path, by = ui.path === 'orders' ? 'orders' : 'people', S = Object.fromEntries(w.steps.map(x => [x.key, x])), wait = d.visits.state === 'loading' ? '…' : '—';
    const drops = w.drops[by], text = list => list.length ? `Не дошли: ${list.map(x => `${DROP[x.cat] || x.cat} — ${num(x.n)}`).join(', ')}` : '';
    const step = (name, n, base, note = '', go = null) => `<li${go && n ? ` class="clickable" ${act(...go)}` : ''}><span>${go && n ? `<button type="button" class="user-link">${name}</button>` : name}</span><b>${n == null ? wait : num(n)}</b><div class="crm-meter">${base ? `<i style="width:${Math.min(100, n / base * 100).toFixed(1)}%"></i>` : ''}</div><small>${base ? `${num(n)} из ${num(base)}, ${share(n, base)}` : ''}</small>${note ? `<p>${note}</p>` : ''}</li>`;
    const fresh = d.period.from.slice(0, 10) >= w.since, to = on => ['open', { k: 'list', id: 'way', on }];
    const o = S.order, p = S.paid;
    return block('path', 'Путь до выдачи', { term: term(d), brief: o.orders ? `Оплатили ${num(p.people)} из ${num(o.people)} оформивших, ${share(p.people, o.people)}` : 'Заказов за период не было', side: seg('path', [['people', 'Люди'], ['orders', 'Заказы']], by, 'Что считать'), cls: 'crm-5' }, `
      ${o.orders ? `<p class="crm-say">Оплатили ${num(p.people)} из ${num(o.people)} оформивших (${share(p.people, o.people)}), или ${num(p.orders)} из ${orders(o.orders)} (${share(p.orders, o.orders)}).</p>` : ''}
      <ol class="crm-path">${by === 'people' ? `${step('Зашли на сайт', w.site, 0, w.visits > w.site ? `${count(w.visits, 'визит', 'визита', 'визитов')}: часть людей заходила не один раз` : '', ['go', { anchor: 'crmSources' }])}${step('Открыли страницу игры', w.page, w.site, '', ['go', { anchor: 'crmGames' }])}${step('Выбрали пакет', fresh ? w.lot : null, 0, fresh ? '' : `Измеряем с ${dm(w.since)}${w.lot == null ? '' : `, с тех пор ${num(w.lot)}`}`)}` : ''}
        ${step('Оформили заказ', o[by], 0, by === 'people' && w.linked != null && o.people ? `Из них Метрика узнала ${num(w.linked)}. Заказать можно и с главной, не открывая страницу игры` : '', to('order'))}
        ${step('Открыли оплату', S.open[by], o[by], text(drops.filter(x => x.cat === 'noopen')), to('open'))}${step('Оплатили', p[by], S.open[by], text(drops.filter(x => x.cat !== 'noopen')), to('paid'))}${step('Получили товар', S.done[by], p[by], '', to('done'))}</ol>
      ${w.wait ? `<p class="crm-say">${orders(w.wait)} без оплаты моложе 7 дней: доля ещё может вырасти.</p>` : ''}${w.late ? `<p class="crm-say">${orders(w.late)} оплатили позже чем через 7 дней, здесь их нет.</p>` : ''}${w.manual ? `<p class="crm-say">${orders(w.manual)} создал админ: сайт они не проходили, здесь их нет.</p>` : ''}
      ${why('path', 'Как считаем и что пока не измеряется', 'Берём заказы, оформленные за период, и смотрим, что с ними стало за 7 дней. Посещения считает Метрика, заказы и оплаты — магазин и платёжка. Это разные наборы людей, поэтому процента между ними нет. Просмотр цены, ввод игрового ID и ошибки на странице сайт пока не отмечает. Не считаем заказы админов, клиентов с отметкой «Не клиент», а также заблокированных и похожих на бота, если они ни разу не заплатили.' + (w.out.orders ? ` За этот период таких ${people(w.out.people)}, ${orders(w.out.orders)}.` : ''))}`);
  }

  // ───────── Обзор: игры и источники ─────────
  // На компьютере таблица. На телефоне строка: название и главное число, под ними остальное словами.
  const grid = (cols, rows) => phone.matches
    ? `<p class="crm-cols"><span>${cols[0]}</span><span>${rows.main || cols.at(-1)}</span></p><ul class="crm-cuts">${rows.map(r => `<li class="clickable" ${act('open', r.open)}><span>${r.cells[0]}<small>${r.line}</small></span><b>${r.main ?? r.cells.at(-1)}</b></li>`).join('')}</ul>`
    : `<div class="crm-grid"><table><thead><tr>${cols.map((c, i) => `<th${i ? ' class="num"' : ''}>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="clickable" ${act('open', r.open)}>${r.cells.map((c, i) => `<td${i ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const cut = (key, rows, n = 7) => ui.all[key] ? rows : rows.slice(0, n), more = (key, rows, n = 7) => rows.length > n ? link('all', key, ui.all[key] ? 'Свернуть' : `Показать все ${rows.length}`, 'crm-more') : '';
  const neg = (k, f = money) => `<span class="${k < 0 ? 'neg' : ''}">${f(k)}</span>`;
  // Результат: без закупки его нет, часть закупок неизвестна — говорим, по скольким заказам он посчитан.
  const got = (x, f = money) => !x.orders ? '<span class="mut">0 ₽</span>' : !x.known ? '<span class="mut">закупка неизвестна</span>' : neg(x.result, f) + (x.unknown ? `<small>по ${x.known} из ${x.known + x.unknown}</small>` : '');
  function gamesHtml(d) {
    const wait = d.visits.state === 'loading' ? '…' : '—', rows = d.games.slice().sort((a, b) => (b.people || 0) - (a.people || 0) || b.paid - a.paid || b.ordered - a.ordered);
    const sold = rows.filter(x => x.orders && x.known).sort((a, b) => b.result - a.result), best = [sold[0], sold.at(-1)?.result < 0 && sold.length > 1 && sold.at(-1)].filter(Boolean);
    return block('games', 'Игры', { id: 'crmGames', term: term(d), brief: best.length ? best.map(x => `${esc(x.name)} ${money(x.result)}`).join(', ') : rows.length ? `Продаж не было, чаще смотрели ${esc(rows[0].name)}` : 'Не было ни посещений, ни заказов', cls: 'crm-7' }, `
      ${rows.length ? grid(['Игра', 'Открыли', 'Оформили', 'Оплатили', 'Оборот', 'До рекламы'], cut('games', rows).map(x => {
        const g = games()[x.id], odd = x.people === 0 && x.ordered ? x.blind ? 'покупателя не видит Метрика' : 'заказали не со страницы игры' : '';
        return { open: { k: 'page', id: x.id }, line: `Открыли ${x.people == null ? wait : num(x.people)}, оформили ${num(x.ordered)}, оплатили ${num(x.buyers)}${odd ? `; ${odd}` : ''}`, cells: [`<span class="gm">${g ? `<img src="${esc(gIcon(g))}" alt="" width="24" height="24">` : ''}<button type="button" class="user-link" ${act('open', { k: 'page', id: x.id })}>${esc(x.name)}</button>${odd && !phone.matches ? `<small>${odd}</small>` : ''}</span>`,
          x.people == null ? wait : num(x.people), num(x.ordered), num(x.buyers), money(x.paid), got(x)] };
      })) + more('games', rows) : '<p class="crm-calm">За этот период не было ни посещений, ни заказов.</p>'}
      ${why('games', 'Как считаем', 'Открыли — люди по данным Метрики. Оформили — по дню заказа, оплатили и результат — по дню оплаты. Заказ можно оформить и с главной, поэтому оформивших бывает больше, чем открывших страницу. Рекламу по играм не делим: понять, какая игра сколько стоила, по нашим данным нельзя.')}`);
  }
  function sourcesHtml(d) {
    const wait = d.visits.state === 'loading' ? '…' : '—', n = d.sourceNote, rows = d.sources.filter(x => x.people || x.ordered || x.orders || x.regs).sort((a, b) => (b.people || 0) - (a.people || 0) || b.paid - a.paid || b.ordered - a.ordered), all = d.path.site;
    const lead = [...rows].sort((a, b) => b.buyers - a.buyers || (b.people || 0) - (a.people || 0))[0];
    return block('sources', 'Откуда приходят', { id: 'crmSources', term: term(d), brief: !lead ? 'Никто не заходил' : `${esc(lead.group)}: ${lead.buyers ? `${count(lead.buyers, 'покупатель', 'покупателя', 'покупателей')}${lead.after == null ? '' : `, после рекламы ${money(lead.after)}`}` : people(lead.people || 0)}`, cls: 'crm-7' }, `
      ${rows.length ? grid(['Источник', 'Зашли', 'Оформили', 'Оплатили', 'До рекламы', 'Реклама', 'Осталось'], cut('sources', rows).map(x => ({ open: { k: 'source', id: x.group }, main: x.after == null ? got(x) : neg(x.after), line: `Зашли ${x.people == null ? wait : num(x.people)}, оформили ${num(x.ordered)}, оплатили ${num(x.buyers)}${x.ads == null ? '' : `. До рекламы ${money(x.result)}, реклама ${money(x.ads)}`}`, cells: [`<button type="button" class="user-link" ${act('open', { k: 'source', id: x.group })}>${esc(x.group)}</button>`,
        x.people == null ? wait : num(x.people), num(x.ordered), num(x.buyers), got(x), x.ads == null ? '<span class="mut">—</span>' : money(x.ads), x.after == null ? '<span class="mut">—</span>' : neg(x.after)] }))) + more('sources', rows) : '<p class="crm-calm">За этот период никто не заходил.</p>'}
      ${n.extra ? `<p class="crm-say">Столбец «Зашли» не складывается: ${people(n.crossed || n.extra)} ${plural(n.crossed || n.extra, 'пришёл', 'пришли', 'пришли')} из нескольких источников. Всего посетителей ${num(all)}.</p>` : ''}
      ${n.orders || n.made ? `<p class="crm-say">Источник известен ${[n.orders && `у ${num(n.orders - n.blind)} из ${num(n.orders)} оплаченных заказов`, n.made && `у ${num(n.made - n.blindMade)} из ${num(n.made)} оформленных`].filter(Boolean).join(' и ')}.${d.money.adsAt ? ` Расход на рекламу — на ${when(d.money.adsAt)}${adsLag(d) && `, ${adsLag(d)}`}.` : ''}</p>` : ''}
      ${why('sources', 'Как считаем', `Источник — последний переход перед заказом: метка рекламной ссылки или сайт, с которого пришли. Метки нет — спрашиваем Метрику по номеру посетителя. «Прямой заход»: человека видим, а перехода не было. «Источник неизвестен»: метки нет, и Метрика не подсказала.`)}`);
  }

  // ───────── Обзор: покупатели, ответы, выдача, поставщики, работа ─────────
  const kv = list => `<dl class="crm-kv">${list.filter(Boolean).map(([l, v, note]) => `<div><dt>${l}</dt><dd>${v}</dd>${note ? `<p>${note}</p>` : ''}</div>`).join('')}</dl>`;
  function buyersHtml(d) {
    const p = d.people, w = d.was, old = (a, b) => w && w.buyers ? ' ' + change(a, b, num) : '', who = (n, on, id = 'buyers') => n ? link('open', { k: 'list', id, on }, num(n)) : '0';
    const later = x => x.of ? `${num(x.n)} из ${num(x.of)}${x.wait ? `<small>ещё ${num(x.wait)} наблюдаем</small>` : ''}` : '<span class="mut">ещё наблюдаем</span>';
    const end = s => new Date(Date.parse(s) + 6 * 864e5).toISOString().slice(0, 10), week = s => `${dm(s)}–${dm(end(s))}`;
    return block('buyers', 'Покупатели', { term: term(d), brief: `Новых ${num(p.fresh)}, ${p.back ? `вернулись ${num(p.back)}, ` : ''}вторая покупка у ${num(p.second)}`, cls: 'crm-6' }, `
      ${kv([['Купили впервые', who(p.fresh, 'fresh') + old(p.fresh, w?.fresh)], ['Вернулись из прошлых периодов', who(p.back, 'back') + old(p.back, w?.back)], ['Вторая покупка в этом же периоде', who(p.second, 'second')], ['Зарегистрировались', who(p.regs, '', 'regs') + (w ? ' ' + change(p.regs, w.regs, num) : '')]])}
      ${d.weeks.length ? `<p class="crm-sub">По неделе первой оплаты, за всё время</p><table class="crm-weeks"><thead><tr><th>Неделя</th><th class="num">Новых</th><th class="num">Снова за 7 дней</th><th class="num">Снова за 30 дней</th></tr></thead><tbody>${d.weeks.slice(0, ui.all.weeks ? 12 : 4).map(x => `<tr><td>${week(x.week)}</td><td class="num">${link('open', { k: 'list', id: 'buyers', on: 'fresh', slice: { period: 'custom', from: x.week, to: end(x.week) } }, num(x.size))}</td><td class="num">${later(x.d7)}</td><td class="num">${later(x.d30)}</td></tr>`).join('')}</tbody></table>${more('weeks', d.weeks, 4)}` : ''}
      <p class="crm-say">За всё время ${count(p.all, 'покупатель', 'покупателя', 'покупателей')}, ${plural(p.again, 'купил', 'купили', 'купили')} снова ${num(p.again)}. ${link('clients', { segment: 'regular' }, 'Показать')}</p>`);
  }
  function serviceHtml(d) {
    const a = d.answers, x = d.delivery;
    const said = [a.waiting ? `Ждут ответа ${num(a.waiting)}` : a.median != null && `Отвечаем за ${lasted(a.median)}`, x.waiting ? `ждут товар ${num(x.waiting)}` : x.median != null && `выдаём за ${lasted(x.median)}`].filter(Boolean).join(', ');
    return block('service', 'Ответы и выдача', { term: term(d), brief: said ? said[0].toUpperCase() + said.slice(1) : 'Вопросов и выдач не было', cls: 'crm-6' }, `
      ${kv([['Обычно отвечаем за', a.median == null ? '—' : link('open', { k: 'list', id: 'answers' }, lasted(a.median)), a.n ? `ответов за период: ${num(a.n)}, дольше всего ждали ${lasted(a.longest)}` : 'вопросов за период не было'],
        ['Ждут ответа сейчас', a.waiting ? link('go', { tab: 'support', filter: 'waiting' }, num(a.waiting)) : '0', a.oldest ? `дольше всех ${lasted(a.oldest.ms)}, просрочено ${num(a.late)}. ${link('go', { tab: 'support', search: String(a.oldest.thread) }, 'Открыть диалог')}` : a.soft ? `ещё ${count(a.soft, 'диалог закончился', 'диалога закончились', 'диалогов закончились')} словом «спасибо»: ответа не ждут` : ''],
        a.lost && ['Наши сообщения не дошли', link('open', { k: 'queue' }, num(a.lost)), 'клиент их не видел'],
        ['Обычно выдаём за', x.median == null ? '—' : link('open', { k: 'list', id: 'delivery' }, lasted(x.median)), x.n ? `${orders(x.n)}, дольше 30 минут — ${num(x.over)}. Самая долгая: ${esc(short(x.slow.title))}, ${x.slow.exact ? '' : 'не больше '}${lasted(x.slow.ms)}. ${link('go', { tab: 'orders', search: x.slow.id }, 'Открыть заказ')}` : 'выдач за период не было'],
        ['Оплачены и ждут выдачи', x.waiting ? link('go', { tab: 'orders', status: 'queue' }, num(x.waiting) + (x.waitingSum ? ` на ${money(x.waitingSum)}` : '')) : '0']])}
      ${why('service', 'Как считаем', 'Ждём ответа с первого вопроса клиента до нашего сообщения. «Спасибо» и «понял» вопросом не считаем. Просрочено — дольше часа. Выдача — от оплаты до товара. «Обычно» — середина: половина быстрее, половина дольше.')}`);
  }
  function suppliersHtml(d) {
    const rows = d.suppliers;
    const sumOf = f => sum(rows, x => x[f] || 0), bad = [sumOf('fails') && `отказов ${sumOf('fails')}`, sumOf('slow') && `зависло ${sumOf('slow')}`, sumOf('funds') && `не хватило денег ${count(sumOf('funds'), 'раз', 'раза', 'раз')}`].filter(Boolean).join(', ');
    return block('supply', 'Поставщики', { term: term(d), brief: sumOf('tries') ? `Закупок ${num(sumOf('done'))} из ${num(sumOf('tries'))}${bad ? ', ' + bad : ''}` : 'Закупок за период не было', side: rows.length ? link('open', { k: 'supply' }, 'По товарам') : '', cls: 'crm-5' }, `
      ${rows.length ? grid(['Поставщик', 'Закупок', 'Обычно за', 'Не вышло', 'До рекламы'], rows.map(x => ({ open: { k: 'supply', id: x.sid }, line: x.tries ? `Закупок ${num(x.done)} из ${num(x.tries)}${x.median == null ? '' : `, обычно за ${lasted(x.median)}`}${stuck(x, ', ') ? `, ${stuck(x, ', ')}` : ''}` : 'Подробностей о закупке нет', cells: [`<button type="button" class="user-link" ${act('open', { k: 'supply', id: x.sid })}>${esc(x.name)}</button>`,
        x.tries ? `${num(x.done)} из ${num(x.tries)}` : '<span class="mut">нет данных</span>', x.median == null ? '<span class="mut">—</span>' : lasted(x.median), stuck(x, '<br>') || '<span class="mut">0</span>', got({ ...x, unknown: x.orders - x.known })] }))) : '<p class="crm-calm">Закупок за период не было.</p>'}`);
  }
  const stuck = (x, by) => [x.fails && `отказов ${x.fails}`, x.slow && `зависло ${x.slow}`, x.funds && `не хватило денег ${x.funds}`, x.back && `возвратов ${x.back}`].filter(Boolean).join(by);
  function workHtml(d) {
    const w = d.work, bought = x => `${orders(x.orders)} на ${money(x.paid)}, после расходов ${money(x.result)}${x.unknown ? `, у ${x.unknown} закупка неизвестна` : ''}`;
    const q = (key, n) => n ? link('tasks', key, num(n)) : '0';
    return block('work', 'Работа с задачами', { term: term(d), brief: `Открыто ${num(w.open)}, просрочено ${num(w.late)}, закрыто ${num(w.done)}`, side: link('view', 'tasks', 'Все задачи'), cls: 'crm-work' }, !w.open && !w.done ? '<p class="crm-calm">Открытых задач нет, за этот период ничего не закрывали. Задача появится, когда вы нажмёте «В задачи».</p>' : `
      ${kv([['Закрыли за период', q('done', w.done), w.results.map(r => `${esc(r.name.toLowerCase())} — ${num(r.n)}`).join(', ')], ['Оплатили после контакта', q('done', w.after.n), w.after.n ? bought(w.after) : ''], ['Оплатили сами', q('done', w.self.n), w.self.n ? `${bought(w.self)}. Менеджеру не приписываем` : ''],
        ['Открыты сейчас', q('', w.open), w.open ? `без ответственного ${num(w.free)}, ждём клиента ${num(w.wait)}` : ''], ['Просрочены', w.late ? link('tasks', 'late', num(w.late), 'neg') : '0']])}`);
  }
  // Гипотезы роста — ниже срочного: они не горят и всегда по последним 30 дням.
  function ideasHtml(d) {
    const f = d.focus, rows = cut('ideas', f.items, 5);
    return block('ideas', 'Что проверить, чтобы продавать больше', { term: 'последние 30 дней', brief: f.items.length ? count(f.items.length, 'предположение', 'предположения', 'предположений') : 'Новых предположений нет', cls: 'crm-wide crm-ideas' }, `
      ${rows.length ? `<ul class="crm-list">${rows.map(x => work.caseHtml(x, true)).join('')}</ul>${more('ideas', f.items, 5)}` : '<p class="crm-calm">Новых предположений нет.</p>'}
      ${f.hidden.length ? `<details class="crm-why"${keep('hidden')}><summary>Скрыто на неделю: ${f.hidden.length}</summary>${f.hidden.map(h => `<p>${esc(h.title)} ${link('hide', { key: h.key, days: 0 }, 'Вернуть')}</p>`).join('')}</details>` : ''}`);
  }

  // ───────── Обзор целиком ─────────
  // Блок с ошибкой не должен прятать остальные: деньги и задачи важнее.
  const safe = (f, d) => { try { return f(d); } catch (e) { console.error(e); return '<section class="adm-panel"><p class="crm-calm">Этот блок не открылся. Остальные цифры верные.</p></section>'; } };
  function drawOver(d) {
    const el = body(), was = over && el.querySelector('.crm-over') ? JSON.stringify({ ...over, at: 0 }) : '';
    over = d;
    badges(d.due);
    if (was === JSON.stringify({ ...d, at: 0 }) && !drawOver.force) return void el.querySelectorAll('.crm-at').forEach(x => (x.textContent = hm(d.at)));
    drawOver.force = false;
    const v = d.visits, P = d.period, cmp = P.cmpFrom ? `, сравниваем с ${rangeText(P.cmpFrom, P.cmpTo)}` : '';
    const note = v.state === 'error' ? `${esc(v.error || 'Метрика не ответила')}. ${v.at ? `Посещения показаны на ${when(v.at)}` : 'Посещений пока не видно'}, деньги и заказы от неё не зависят.` : v.state === 'off' ? 'Метрика не подключена: посещений не видно, деньги и заказы верные.' : '';
    swap(el, `<div class="crm-ok"><p class="crm-period">${P.kind === 'all' ? 'Всё время, ' : ''}${rangeText(P.from, P.to)}<span class="crm-cmp">${cmp}</span>. Время московское, обновлено в <span class="crm-at">${hm(d.at)}</span></p>${note ? `<p class="crm-note">${note}</p>` : ''}
      <div class="crm-over">${safe(moneyHtml, d)}${safe(work.queueHtml, d)}${safe(unpaidHtml, d)}${safe(workHtml, d)}${safe(pathHtml, d)}${safe(gamesHtml, d)}${safe(sourcesHtml, d)}${safe(suppliersHtml, d)}${safe(buyersHtml, d)}${safe(serviceHtml, d)}${safe(ideasHtml, d)}</div></div>`);
  }
  async function overview(quietly) {
    const key = JSON.stringify(statQuery());
    let d = await load('over', () => api.crm(statQuery()), drawOver, quietly, key);
    // Посещения из Метрики приходят дольше: деньги и очередь уже на экране, числа подставим. Она думает долго — спросим ещё раз.
    for (let i = 0; d?.visits.state === 'loading'; i++) {
      const n = seq + 1, full = i < 4 ? await load('over', () => api.crm({ ...statQuery(), wait: 1 }), drawOver, true, key) : null;
      if (!full && (i === 4 || n === seq) && here.view === 'over' && active()) drawOver({ ...d, visits: { state: 'error', error: i < 4 ? 'Посещения не загрузились' : 'Метрика отвечает дольше обычного', at: d.visits.at } });
      d = full;
    }
  }
  const again = () => { drawOver.force = true; if (over && here.view === 'over') drawOver(over); };

  // ───────── Лист «Расчёт» ─────────
  const PAID_BY = { gateway: 'время сообщила платёжка', log: 'время из журнала магазина', balance: 'оплачен с баланса', manual: 'заказ создал админ', order: 'точного времени оплаты нет, взято время заказа' };
  const SRC_BY = { label: 'по метке ссылки', metrika: 'метки нет, переход видела Метрика', many: 'метки нет, в Метрике в тот день несколько источников', direct: 'переходов Метрика не видела', none: 'нет ни метки, ни номера посетителя', unseen: 'метки нет, Метрика этого посетителя не знает', nolabel: 'метки нет', late: 'метки нет, а Метрика не ответила' };
  // Оплату за покупателя Директ списывает не в ту же минуту: расход за последние дни ещё растёт.
  const adsLag = d => Date.parse(d.period.to + 'Z') > Date.now() - 3 * 864e5 ? 'за свежие покупки Директ может списать позже' : '';
  const line = (l, v, note = '', cls = '') => `<div class="${cls}"><dt>${l}</dt><dd>${v}</dd>${note ? `<p>${note}</p>` : ''}</div>`;
  function orderHtml(r) {
    const n = r.now, res = r.dispute ? '<span class="warn">спорная</span>' : r.result == null ? '<span class="mut">закупка неизвестна</span>' : neg(r.result);
    return `<li><details${keep('o-' + r.id)}><summary><span><b>${esc(short(r.title))}</b><small>${esc(r.client || 'Клиент')}, ${when(r.paidAt)}</small></span><span class="num"><b>${res}</b><small>из ${money(r.paid + r.extra)}</small></span></summary>
      <dl class="crm-sum">${line('Оплата', exact(r.paid), [r.payFee && `в том числе ${exact(r.payFee)} — наценка за способ оплаты`, r.discount && `скидка ${exact(r.discount)} уже вычтена`, r.friend && `скидка друга ${exact(r.friend)} уже вычтена`, r.bonus && `ещё ${exact(r.bonus)} оплачено бонусами`].filter(Boolean).join(', '))}
        ${r.extra ? line('Доплата', exact(r.extra), r.extraAt ? `пришла ${when(r.extraAt)}, в отчёте стоит на дне оплаты заказа` : '') : ''}${r.back ? line('Возврат', exact(-r.back), r.undone ? 'сделан в кабинете cisPay, в заказе не отмечен' : '') : ''}${line('Комиссия платёжки', exact(-r.fee), r.feeBy === 'gateway' ? 'точная сумма из ответа платёжки' : r.feeBy === 'rate' ? 'посчитана по ставке: точного ответа платёжки нет' : 'не удерживалась')}
        ${r.reward ? line('Реферальные', exact(-r.reward)) : ''}${line('Закупка', r.cost == null ? 'неизвестна' : exact(-r.cost), r.costBy === 'purchase' ? `${esc(r.supplier || 'поставщик')}, цена в момент закупки` : r.costBy === 'rate' ? `${esc(r.supplier || 'поставщик')}, пересчитана из долларов по курсу магазина` : r.costBy === 'none' ? 'товар не закупали' : 'в результат заказ не входит')}
        ${line('До рекламы', r.dispute ? 'не считаем: деньги пришли, а заказ их не учёл' : r.result == null ? '—' : exact(r.result), '', 'crm-total')}</dl>
      ${n ? `<p class="crm-say">${n.expect < 0 ? '<b class="neg">Сейчас снова в минус.</b>' : '<b>Это прошлая продажа, сейчас цена другая.</b>'} Покупатель заплатит ${money(n.pay * 100)}, закупка ${exact(Math.round(n.cost * 100))} у ${esc(n.supplier)} (${when(n.at)}). Ожидаем ${exact(n.expect)} с продажи.</p>` : ''}
      <p class="crm-say">Источник: ${esc(r.source)}, ${SRC_BY[r.sourceBy] || ''}. Оплачен ${when(r.paidAt)}, ${PAID_BY[r.paidBy] || ''}${local(r.at).slice(0, 10) !== local(r.paidAt).slice(0, 10) ? `. Оформлен ${when(r.at)}: в «Статистике» он стоит на этом дне` : ''}.</p>
      <p class="crm-acts">${link('go', { tab: 'orders', search: r.id }, `Заказ ${esc(r.id)}`)}${link('open', { k: 'client', id: r.uid }, 'Клиент')}</p></details></li>`;
  }
  const cutHtml = (rows, T, by) => {
    const max = Math.max(1, ...rows.map(x => Math.abs(x.result)));
    return `<ul class="crm-cuts">${rows.map(x => `<li${by === 'source' ? ` class="clickable" ${act('open', { k: 'source', id: x.key })}` : ''}><span>${by === 'source' ? `<button type="button" class="user-link">${esc(x.name)}</button>` : esc(short(x.name))}<small>${orders(x.orders)} на ${money(x.paid)}${x.unknown ? `, у ${x.unknown} закупка неизвестна` : ''}</small></span><b>${neg(x.result)}</b>
      <div class="crm-meter"><i class="${x.result < 0 ? 'bad' : ''}" style="width:${(Math.abs(x.result) / max * 100).toFixed(1)}%"></i></div></li>`).join('')}</ul>`;
  };
  const DIFF = { refund: 'Возвраты: деньги приходили, а «Статистика» их не считает', paidnow: 'Оформлены раньше, оплачены в этом периоде', admin: 'Заказы админов и проверочные оплаты', skip: 'Клиенты с отметкой «Не клиент»', paidother: 'Оформлены в этом периоде, оплачены в другом' };
  SHEETS.money = {
    title: () => 'Расчёт результата',
    key: s => [query(s), s.model || ''],
    load: s => api.crmMoney({ ...query(s), ...(s.model ? { model: s.model } : {}) }),
    draw(d, s) {
      const less = s.less && d.less, T = less ? d.less : d.all, top = d.all.top, by = s.cut || 'order', list = (s.only === 'unknown' ? d.rows.filter(r => r.result == null) : d.rows).filter(r => !less || r.id !== top.id), o = d.out;
      const cuts = [['order', 'Заказы'], ['item', 'Товары'], ['game', 'Игры'], ['source', 'Источники']];
      return `<p class="crm-period">${range(d.period)}, по дню оплаты, время московское</p>
        ${d.less ? `${seg('less', [['', 'Все заказы'], ['1', 'Без крупнейшего заказа']], less ? '1' : '', 'Сценарий')}${less ? `<p class="crm-note">Это проверка, насколько итог зависит от одной продажи. Убран заказ «${esc(short(top.title))}» с результатом ${money(top.result)}, расход на рекламу тот же.</p>` : ''}` : ''}
        ${d.all.orders === 1 ? '<p class="crm-note">Продажа одна. Увеличивать рекламу по ней рано: такой результат мог быть случайным.</p>' : ''}
        <dl class="crm-sum">${line('Оплачено покупателями', exact(T.paid), `${orders(T.orders)}, ${count(T.buyers, 'покупатель', 'покупателя', 'покупателей')}`)}
          ${T.unknown.orders ? line('Закупка неизвестна', exact(-T.unknown.paid), `${orders(T.unknown.orders)}. В результат ${plural(T.unknown.orders, 'не вошёл', 'не вошли', 'не вошли')}: неизвестная закупка не равна нулю`) : ''}
          ${T.knownBack ? line('Возвраты', exact(-T.knownBack)) : ''}
          ${line('Комиссия платёжки', exact(-T.fee), T.known ? `точная по ${num(T.feeExact)} из ${orders(T.known)}. Её уже заплатил покупатель внутри суммы, cisPay удержал себе` : '')}
          ${line('Закупка у поставщиков', exact(-T.cost), T.known ? `известна по ${num(T.known)} из ${orders(T.orders)}, цена на момент покупки${T.costRate ? `, у ${T.costRate} пересчитана из долларов` : ''}` : '')}
          ${line('Реферальные', exact(-T.reward))}
          ${line('До рекламы', T.orders && !T.known ? '—' : exact(T.result), T.knownPaid ? `${share(T.result, T.knownPaid)} от оплат` : '', 'crm-total')}
          ${T.ads == null ? line('Реклама', 'не загрузилась', 'расхода Яндекс Директа за эти дни нет') : line('Реклама', exact(-T.ads), `Яндекс Директ с НДС${d.adsDays.length ? `: ${d.adsDays.map(x => `${dm(x.day)} — ${exact(x.sum)}`).join(', ')}` : ', расхода за эти дни не было'}${d.adsAt ? `. Данные на ${when(d.adsAt)}${adsLag(d) && `, ${adsLag(d)}`}` : ''}`)}
          ${T.ads == null ? '' : line('После рекламы', T.orders && !T.known ? '—' : exact(T.after), 'Сервер, домен, налоги и другие постоянные расходы не учтены', 'crm-total')}</dl>
        <div class="crm-h crm-gap"><h3>Из чего сложилось</h3>${link('go', { tab: 'stats' }, 'График по дням')}</div>
        ${seg('cut', cuts, by, 'Разрез')}
        <p class="crm-say">${by === 'order' ? 'Нажмите на заказ, чтобы увидеть его расчёт.' : 'Это тот же результат, разложенный по-другому. Складывать разные разрезы нельзя.'}${by === 'source' ? ` ${s.model ? 'Показаны только метки заказов.' : 'Где метки нет, источник подсказала Метрика.'} ${link('model', s.model ? '' : 'label', s.model ? 'Учесть Метрику' : 'Только метки заказов')}` : ''}</p>
        ${s.only ? `<p class="crm-note">Показаны только заказы с неизвестной закупкой. ${link('patch', { only: '' }, 'Показать все')}</p>` : ''}
        ${by === 'order' ? list.length ? `<ul class="crm-orders">${list.map(orderHtml).join('')}</ul>` : '<p class="crm-calm">Оплат за период не было.</p>' : cutHtml(T.cuts[by], T, by)}
        ${d.moves && !less ? movesHtml(d, by) : ''}
        <div class="crm-h crm-gap"><h3>Не вошло в расчёт</h3></div>
        ${kv([o.spare.n && ['Куплено про запас', exact(o.spare.cost), o.spare.items.map(x => `${esc(x.title)}, ${esc(x.supplier)}. Код лежит и ждёт следующего покупателя: ${link('go', { tab: 'orders', search: x.id }, `заказ ${esc(x.id)}`)}`).join('<br>')],
          o.gifts.n && ['Призы и заказы за бонусы', exact(-o.gifts.cost), `${orders(o.gifts.n)}: оплаты нет, закупка была`], o.topups.n && ['Пополнения баланса', exact(o.topups.paid), `на баланс зачислено ${exact(o.topups.sum)}. В оборот попадут, когда их потратят`],
          o.skip.n && ['Клиенты с отметкой «Не клиент»', exact(o.skip.paid), orders(o.skip.n)], d.all.dispute.orders && ['Спорные оплаты', exact(d.all.dispute.paid), 'деньги пришли, а заказ их не учёл']])}
        <p class="crm-say">Заказы админов и проверочные оплаты не считаем. Блокировка клиента его прошлых оплат не убирает.</p>
        <div class="crm-h crm-gap"><h3>Сверка со «Статистикой»</h3></div>
        ${d.stats.diff.length ? `<p class="crm-say">Там ${orders(d.stats.orders)} на ${exact(d.stats.paid)}: «Статистика» считает по дню оформления. Разница:</p>${kv(d.stats.diff.map(x => [DIFF[x.key] || x.key, `${x.sum > 0 ? '+' : ''}${exact(x.sum)}`, `${x.orders > 0 ? '+' : '−'}${orders(Math.abs(x.orders))}`]))}` : `<p class="crm-say">Совпадает: ${orders(d.stats.orders)} на ${exact(d.stats.paid)}.</p>`}`;
    },
  };
  function movesHtml(d, by) {
    const list = d.moves[by === 'order' ? 'item' : by], p = d.prev;
    return `<div class="crm-h crm-gap"><h3>Что изменилось</h3></div><p class="crm-say">Прошлый такой же отрезок (${rangeText(d.period.cmpFrom, d.period.cmpTo)}): до рекламы ${exact(p.result)}${p.ads == null ? '' : `, реклама ${exact(p.ads)}, после неё ${exact(p.after)}`}.${p.ads ? ' Расход за последний, неполный день взят целиком: по часам Директ его не отдаёт.' : ''}</p>
      ${kv(list.map(m => [esc(short(m.name)), signed(m.delta), `было ${money(m.prev)}, стало ${money(m.cur)}`]))}`;
  }

  // ───────── Неоплаты: раздел и листы ─────────
  const STATE = { PENDING: 'ждёт оплату', PAID: 'оплачен', FAILED: 'закрыт с ошибкой', EXPIRED: 'истёк', REFUNDED: 'деньги возвращены', REFUSED: 'не создался', IN_PROGRESS: 'обрабатывается', UNREAD: 'подробностей пока нет' };
  function tryRow(x) {
    return `<li><time>${when(x.at)}</time><span>${esc(short(x.title))}, ${money(x.sum)}<small>${x.paidAt ? `Оплачен ${when(x.paidAt)}` : `${esc(x.stepText)}${x.state ? `. Счёт ${STATE[x.state] || esc(x.state)}` : ''}${x.bills > 1 ? `, всего счетов ${x.bills}` : ''}`}</small></span>${link('go', { tab: 'orders', search: x.id }, esc(x.id))}</li>`;
  }
  const taskNote = t => `${esc(t.owner || 'без ответственного')}${t.dueOn ? `, до ${dm(t.dueOn)}` : ''}`;
  function lostHtml(r, open) {
    const t = r.task, closed = !t && r.result && Date.parse(r.result.at) >= Date.parse(r.at); // решение записали после последней попытки
    return `<li><details${open ? ' open' : keep('u-' + r.key)}><summary><span><b>${esc(short(r.title))}</b><small>${esc(r.client.name || 'Клиент')}, ${when(r.at)}${r.tries.length > 1 ? `, ${count(r.tries.length, 'попытка', 'попытки', 'попыток')}` : ''}</small><em class="adm-pill${r.lost ? ' warn' : r.cat === 'later' ? ' ok' : ''}">${esc(r.catName)}</em></span><span class="num"><b>${money(r.sum)}</b>${t ? `<small>в задачах</small>` : r.result ? `<small>${esc(r.result.name.toLowerCase())}</small>` : ''}</span></summary>
      <p class="crm-say">${esc(r.hint)}</p>
      ${r.mixed ? '<p class="crm-say">В попытках разные пакеты: возможно, покупатель выбирал.</p>' : ''}
      <ol class="crm-tries">${r.tries.map(tryRow).join('')}</ol>
      ${kv([['Последняя попытка', `${lasted(Math.max(0, Date.now() - Date.parse(r.at)))} назад`], ['Последний шаг', esc(r.stepText), r.checkedAt ? `платёжка ответила ${when(r.checkedAt)}` : 'ответа платёжки нет'], r.cat !== 'later' && ['Как связаться', esc(r.ways.join(', ') || 'никак')], r.paid.length && ['Оплата', r.paid.map(p => `${when(p.at)}, ${money(p.sum)}`).join('<br>'), r.paid.map(p => link('go', { tab: 'orders', search: p.order }, `Заказ ${esc(p.order)}`)).join(' ')],
        r.other && ['Купил другой пакет', `${when(r.other.at)}, ${money(r.other.sum)}`, `${esc(short(r.other.title))}. ${link('go', { tab: 'orders', search: r.other.order }, `Заказ ${esc(r.other.order)}`)}`], r.result && ['Уже разбирали', esc(r.result.name), esc([r.result.text, r.result.by, when(r.result.at)].filter(Boolean).join(', '))]])}
      ${r.next && !t && !closed ? `<p class="crm-say"><b>Дальше.</b> ${esc(r.next.replace(/ Связь: .*/, ''))}</p>` : ''}
      <p class="crm-acts">${t ? btn('open', { k: 'task', id: t.id }, 'Открыть задачу', 'adm-btn-accent') + `<small>${taskNote(t)}</small>` : closed ? btn('open', { k: 'task', id: r.result.id }, 'Открыть закрытую задачу') : r.can ? btn('take', { key: r.key }, 'В задачи', 'adm-btn-accent') : ''}${link('open', { k: 'client', id: r.client.id }, 'Клиент')}</p></details></li>`;
  }
  const lostList = (d, cat, name) => {
    const rows = cat ? d.rows.filter(r => r.cat === cat) : d.rows;
    return `${d.cats.length > 1 ? `<div class="crm-chips">${[['', 'Все', d.rows.length], ...d.cats.map(c => [c.cat, c.name, c.n])].map(([k, l, n]) => `<button type="button" class="sup-chip${k === (cat || '') ? ' on' : ''}" aria-pressed="${k === (cat || '')}" ${act(name, k)}>${esc(l)} <b>${num(n)}</b></button>`).join('')}</div>` : ''}
      ${rows.length ? `<ul class="crm-orders">${rows.map(r => lostHtml(r)).join('')}</ul>` : '<p class="crm-calm">За этот период таких нет.</p>'}`;
  };
  const lostHead = d => d.n ? `<div class="crm-main"><b class="crm-big">${money(d.sum)}</b><span>${people(d.people)}, ${count(d.n, 'покупка', 'покупки', 'покупок')}</span></div>${lostBar(d)}` : '<p class="crm-calm">Неоплаченных покупок нет.</p>';
  let lostCat = '';
  function drawLost(d) {
    lost = d;
    if (lostCat && !d.cats.some(c => c.cat === lostCat)) lostCat = '';
    body().innerHTML = `<div class="crm-ok crm-unpaid"><p class="crm-period">Оформлены ${range(d.period)}, время московское</p><section class="adm-panel"><div class="crm-h"><h3>Не оплатили</h3></div>${lostHead(d)}${why('lost', 'Что это за сумма', LOST_WHY)}</section>
      <section class="adm-panel">${lostList(d, lostCat, 'cat')}</section></div>`;
  }
  const unpaid = quietly => load('unpaid', () => api.crmUnpaid(statQuery()), drawLost, quietly, JSON.stringify(statQuery()));
  SHEETS.lost = { title: () => 'Кто не оплатил', key: s => [query(s)], load: s => api.crmUnpaid(query(s)), draw: (d, s) => `<p class="crm-period">Оформлены ${range(d.period)}</p>${lostHead(d)}${lostList(d, s.cat, 'sheetCat')}${why('lost', 'Что это за сумма', LOST_WHY)}` };
  SHEETS.tries = {
    title: () => 'Попытки оплаты', key: s => [s.key], load: () => api.crmUnpaid({ ...statQuery(), period: 'all' }),
    draw(d, s) {
      const id = s.key.slice(7), r = d.rows.find(x => x.key === s.key || x.tries.some(t => t.id === id) || x.order === id);
      return r ? `<ul class="crm-orders">${lostHtml(r, true)}</ul>` : '<p class="crm-calm">Этой неоплаченной покупки больше нет: заказ отменили или удалили.</p>';
    },
  };

  // ───────── Лист «Из кого и чего сложилась цифра» ─────────
  // id — список, on — шаг или вид покупателя, src и game — заказы одного источника или одной игры.
  const LISTS = {
    way: ['Кто оформил заказ', 'Оформлены', [['order', 'Оформили'], ['open', 'Открыли оплату'], ['paid', 'Оплатили'], ['done', 'Получили товар']]],
    buyers: ['Кто платил', 'Платили', [['', 'Все'], ['fresh', 'Впервые'], ['back', 'Вернулись'], ['second', 'Вторая покупка']]],
    regs: ['Кто зарегистрировался', 'Зарегистрировались'], answers: ['Сколько ждали ответа', 'Спросили'], delivery: ['Сколько ждали товар', 'Оплачены'],
  };
  // Строка: куда ведёт, что это, подробности, число справа и что под ним.
  const ROW = {
    way: r => [r.cat && r.cat !== 'canceled' ? ['open', { k: 'tries', key: 'unpaid:' + r.id }] : ['go', { tab: 'orders', search: r.order }], short(r.title), `${r.client || 'Клиент'}, ${when(r.at)}`, money(r.sum), r.state],
    buyers: r => [['open', { k: 'client', id: r.uid }], r.client || 'Клиент', `первая покупка ${when(r.at)}${r.n > 1 ? `, всего ${r.n}, последняя ${when(r.last)}` : ''}`, money(r.sum)],
    regs: r => [['open', { k: 'client', id: r.uid }], r.client || 'Клиент', `${when(r.at)}, ${r.source}`, r.state],
    answers: r => [['go', { tab: 'support', search: String(r.thread) }], r.client || 'Гость', `вопрос ${when(r.at)}`, lasted(r.ms)],
    delivery: r => [['go', { tab: 'orders', search: r.order }], short(r.title), `${r.client || 'Клиент'}, оплачен ${when(r.at)}`, `${r.exact ? '' : 'до '}${lasted(r.ms)}`],
  };
  SHEETS.list = {
    title: s => s.src ? `Заказы: ${s.src}` : s.game ? `Заказы: ${games()[s.game]?.name || s.game}` : LISTS[s.id]?.[0] || 'Список',
    key: s => [s.id, query(s), s.model || ''], load: s => api.crmRows(s.id, { ...query(s), ...(s.model ? { model: s.model } : {}) }),
    draw(d, s) {
      const [, verb, chips] = LISTS[s.id], one = s.src || s.game, on = one ? '' : s.on ?? chips?.[0][0] ?? '', has = k => d.rows.filter(r => !k || r.on.includes(k));
      const rows = one ? d.rows.filter(r => s.src ? r.source === s.src : r.games.includes(s.game)) : chips ? has(on) : d.rows, who = new Set(rows.map(r => r.uid)).size;
      return `<p class="crm-period">${verb} ${range(d.period)}, время московское</p>
        ${chips && !one ? `<div class="crm-chips">${chips.map(([k, l]) => `<button type="button" class="sup-chip${k === on ? ' on' : ''}" aria-pressed="${k === on}" ${act('patch', { on: k })}>${l} <b>${num(has(k).length)}</b></button>`).join('')}</div>` : ''}
        <p class="crm-say">${s.id === 'way' ? `${people(who)}, ${orders(sum(rows, r => r.n))}.` : s.id === 'answers' || s.id === 'delivery' ? 'Сверху самые долгие. «Обычно» на обзоре — это середина списка.' : `${people(rows.length)}.`}</p>
        ${rows.length ? `<ul class="crm-cuts">${rows.map(r => { const [go, name, note, value, under] = ROW[s.id](r); return `<li class="clickable" ${act(...go)}><span><button type="button" class="user-link">${esc(name)}</button><small>${esc(note)}</small></span><b>${esc(value)}${under ? `<small>${esc(under)}</small>` : ''}</b></li>`; }).join('')}</ul>` : '<p class="crm-calm">За этот период таких нет.</p>'}`;
    },
  };

  // ───────── Лист источника ─────────
  SHEETS.source = {
    title: s => s.id, key: s => [query(s), s.model || '', 'src'],
    async load(s) { const q = { ...query(s), ...(s.model ? { model: s.model } : {}) }; const [o, m] = await Promise.all([api.crm({ ...q, wait: 1 }), api.crmMoney(q)]); return { period: o.period, visits: o.visits, sources: o.sources, adsAt: o.money.adsAt, days: m.adsDays, rows: m.rows }; },
    draw(d, s) {
      const x = d.sources.find(r => r.group === s.id) || { group: s.id, people: 0, regs: 0, ordered: 0, made: 0, buyers: 0, orders: 0, paid: 0, result: 0, known: 0, unknown: 0, ads: null }, rows = d.rows.filter(r => r.source === s.id), y = x.label, cost = x.ads;
      return `<p class="crm-period">${range(d.period)}, время московское</p>
        ${d.visits.state === 'error' ? `<p class="crm-note">${esc(d.visits.error || 'Метрика не ответила')}. Источник без метки сейчас не узнать.</p>` : ''}
        ${kv([['Зашли', x.people == null ? '—' : num(x.people)], ['Зарегистрировались', num(x.regs)], ['Оформили', x.made ? link('open', { k: 'list', id: 'way', src: s.id, slice: s.slice, model: s.model }, `${people(x.ordered)}, ${orders(x.made)}`) : '0'], ['Оплатили', `${people(x.buyers)}, ${orders(x.orders)}`], ['Оборот', exact(x.paid)], ['До рекламы', got(x, exact)],
          cost != null && ['Реклама', exact(cost), `${d.days.map(v => `${dm(v.day)} — ${exact(v.sum)}`).join(', ')}${d.adsAt ? `. Данные на ${when(d.adsAt)}` : ''}`], cost != null && ['После рекламы', neg(x.after, exact)],
          cost != null && ['Цена нового покупателя', x.perNew == null ? '—' : money(x.perNew), x.fresh ? `${exact(cost)} на ${count(x.fresh, 'нового покупателя', 'новых покупателей', 'новых покупателей')}` : 'новых покупателей не было'], cost != null && ['Цена любого платившего', x.perPayer == null ? '—' : money(x.perPayer), x.buyers ? `${exact(cost)} на ${count(x.buyers, 'покупателя', 'покупателей', 'покупателей')}, вместе с теми, кто покупал раньше` : '']])}
        ${y ? `<p class="crm-note">Если верить только меткам заказов, покупателей ${num(y.buyers)}, до рекламы ${money(y.result)}, после ${money(y.after)}, а цена покупателя ${y.buyers ? money(Math.round(cost / y.buyers)) : '—'}. Разница — ${orders(x.orders - y.orders)}, где метка потерялась, а Метрика видела переход с рекламы.</p>` : ''}
        ${s.model ? '<p class="crm-note">Показаны только метки заказов, без подсказки Метрики.</p>' : ''}${y || s.model ? `<p>${btn('model', s.model ? '' : 'label', s.model ? 'Учесть Метрику' : 'Только метки заказов')}</p>` : ''}
        <div class="crm-h crm-gap"><h3>Оплаченные заказы</h3></div>${rows.length ? `<ul class="crm-orders">${rows.map(orderHtml).join('')}</ul>` : '<p class="crm-calm">Оплат из этого источника за период не было.</p>'}
        <div class="crm-sticky">${work.takeHtml('source:' + s.id, d.task, periodSlice(d.period))}</div>`;
    },
  };
  // Срез для задачи: те же даты, что на экране.
  const periodSlice = P => ({ period: 'custom', from: P.from.slice(0, 10), to: P.to.slice(11, 16) === '00:00' ? new Date(Date.parse(P.to.slice(0, 10)) - 864e5).toISOString().slice(0, 10) : P.to.slice(0, 10) });

  // ───────── Лист страницы игры ─────────
  // Гипотеза собирается из цифр этой страницы: что видно точно, чего не знаем и как проверить.
  function guess(d) {
    const phone = d.devices.find(x => /смартфон/i.test(x.name)), desk = d.devices.find(x => /пк|компьютер/i.test(x.name)), out = d.lots.filter(l => l.out).length;
    const stay = d.visits ? d.stay / d.visits : 0, min = Math.min(...d.lots.filter(l => !l.out).map(l => l.price));
    if (!d.lots.length || out === d.lots.length) return ['Покупать здесь нечего: ни одного пакета нет в наличии.', 'Верните в продажу хотя бы один пакет или остановите показы этой страницы в рекламе.'];
    const gap = phone && desk && phone.visits >= 20 && desk.visits >= 20 && Math.abs(phone.bounce - desk.bounce) >= 20 ? phone.bounce > desk.bounce ? 'с телефона' : 'с компьютера' : '';
    if (gap) return [`Мешает что-то на экране ${gap}: оттуда сразу уходят заметно чаще (${Math.round(phone.bounce)}% с телефона, ${Math.round(desk.bounce)}% с компьютера).`, `Откройте страницу ${gap}, пройдите до оплаты и исправьте первое, что помешает. Потом сравните долю быстрых уходов.`];
    return [`Люди не находят на первом экране то, что искали: ${stay >= 0.8 ? `${num(d.stay)} из ${count(d.visits, 'визита', 'визитов', 'визитов')} закончились на этой же странице` : 'до заказа доходят единицы'}${d.seconds ? `, в среднем за ${lasted(d.seconds * 1000)}` : ''}.`,
      `Поставьте первым самый понятный пакет${Number.isFinite(min) ? ` (сейчас дешевле всех ${money(min * 100)})` : ''} и рядом напишите, что именно получит покупатель и куда это ввести. Меняйте одно.`];
  }
  SHEETS.page = {
    title: (s, d) => d?.name || games()[s.id]?.name || 'Страница игры', key: s => [s.id, query(s)],
    // Заказы страницы — те же строки, что в «Расчёте»: из них видно, откуда взялся плюс или минус.
    async load(s) { const d = await api.crmPage(s.id, query(s)); return d.buyers ? { ...d, rows: (await api.crmMoney(query(s))).rows.filter(r => r.game === d.name) } : d; },
    draw(d, s) {
      const st = d.steps, fresh = d.period.from.slice(0, 10) >= d.since, off = '<span class="mut">не измеряется</span>', none = '<span class="mut">—</span>', part = fresh ? '' : `измеряем с ${dm(d.since)}`, [idea, test] = guess(d);
      const last = d.buyers ? 'оплата' : d.lost ? 'оформление заказа' : st.lot ? 'выбор пакета' : 'открытие страницы';
      return `<p class="crm-period">${range(d.period)}, время московское</p>
        ${seg('slice', [['', 'Как в отчёте'], ['30d', '30 дней']], s.slice?.period === '30d' ? '30d' : s.slice ? 'x' : '', 'Период')}
        ${d.error ? `<p class="crm-note">${esc(d.error)}. Заказы показаны из базы магазина.</p>` : ''}
        <p class="crm-say">Открыли страницу ${d.people == null ? '—' : people(d.people)}${d.visits ? `, ${count(d.visits, 'визит', 'визита', 'визитов')}` : ''}. Заказ оформили ${num(d.ordered)}, оплатили ${num(d.buyers)}. Последний измеренный шаг — ${last}.</p>
        <div class="crm-h crm-gap"><h3>Где останавливаются</h3></div>
        ${kv([['Открыли страницу', d.visits == null ? none : `${num(d.visits)} визитов`, d.visits ? `${num(d.stay)} закончились здесь же, ушли сразу ${Math.round(d.bounce)}%, в среднем ${lasted((d.seconds || 0) * 1000)}` : ''],
          ['Увидели цену', off], ['Выбрали пакет', num(st.lot), part], ['Ввели игровой ID', off], ['Ошибки на странице', off], ['Перешли к оплате', num(st.pay), part], ['Оформили заказ', d.made ? link('open', { k: 'list', id: 'way', game: s.id, slice: s.slice }, `${people(d.ordered)}, ${orders(d.made)}`) : '0', d.lost ? `из них не оплачено покупок: ${num(d.lost)}` : ''], ['Оплатили', num(d.buyers), d.result ? `до рекламы ${money(d.result)}` : '']])}
        ${d.rows?.length ? `<div class="crm-h crm-gap"><h3>Оплаченные заказы</h3></div><ul class="crm-orders">${d.rows.map(orderHtml).join('')}</ul>` : ''}
        ${d.devices.length ? `<div class="crm-h crm-gap"><h3>С чего заходят</h3></div><table class="crm-weeks"><thead><tr><th>Устройство</th><th class="num">Визитов</th><th class="num">Ушли сразу</th><th class="num">Пробыли</th></tr></thead><tbody>${d.devices.map(x => `<tr><td>${esc(x.name)}</td><td class="num">${num(x.visits)}</td><td class="num">${Math.round(x.bounce)}%</td><td class="num">${lasted(x.seconds * 1000)}</td></tr>`).join('')}</tbody></table>` : ''}
        <div class="crm-h crm-gap"><h3>Что продаём</h3>${link('go', { tab: 'suppliers', search: d.name }, 'Цены и закупка')}</div>
        ${d.lots.length ? kv(d.lots.map(l => [esc(l.title), money(l.price * 100), l.out ? 'нет в наличии' : ''])) : '<p class="crm-calm">Пакетов на странице нет.</p>'}
        ${d.people >= 30 && !d.buyers || d.weak ? `<div class="crm-h crm-gap"><h3>Что проверить</h3></div><p class="crm-say"><b>Предположение.</b> ${idea}</p><p class="crm-say"><b>Проверка.</b> ${test}</p>
        <p class="crm-say"><b>Как понять, помогло ли.</b> ${d.expect >= 1 && !d.ordered ? `На других страницах при таком числе людей заказ оформили бы около ${people(Math.round(d.expect))}. ` : ''}Подождите ещё ${people(d.need)}. Если заказа снова не будет, дело почти наверняка в странице или в запросах, по которым сюда приходят. До проверки рекламу на неё не увеличивайте.</p>` : ''}
        ${d.path ? `<p class="crm-acts"><a class="crm-link" href="${esc(d.path)}" target="_blank" rel="noopener">Открыть страницу</a></p>` : ''}
        <div class="crm-sticky">${work.takeHtml('page:' + d.id, d.task, periodSlice(d.period))}</div>`;
    },
  };

  // ───────── Лист поставщиков ─────────
  SHEETS.supply = {
    title: () => 'Поставщики и товары', key: s => [query(s)], load: s => api.crmSuppliers(query(s)),
    draw(d, s) {
      const rows = s.id ? [...d.rows].sort((a, b) => (b.sid === s.id) - (a.sid === s.id)) : d.rows;
      return `<p class="crm-period">Заказы, оплаченные ${range(d.period)}</p>
        ${rows.map(x => `<section class="crm-sup"><h3>${esc(x.name)}</h3><p class="crm-say">${x.tries ? `Закупок ${num(x.tries)}, выполнено ${num(x.done)}${x.median == null ? '' : `, обычно за ${lasted(x.median)}`}.` : 'Подробностей о закупках нет: эти заказы были до записи событий.'}${x.funds ? ` <span class="warn">Денег на балансе не хватило ${count(x.funds, 'раз', 'раза', 'раз')}.</span>` : ''}</p>
          <ul class="crm-cuts">${x.lots.map(l => `<li><span>${esc(short(l.title))}<small>${[l.tries && `${num(l.done)} из ${num(l.tries)}`, l.median != null && `за ${lasted(l.median)}`, l.fails && `отказов ${l.fails}`, l.slow && `зависло ${l.slow}`, l.funds && 'не хватило денег', l.back && `возвратов ${l.back}`].filter(Boolean).join(', ') || 'выдан, подробностей нет'}</small></span><b>${l.orders ? got({ ...l, unknown: l.orders - l.known }) : '<span class="mut">не продан</span>'}</b></li>`).join('')}</ul></section>`).join('') || '<p class="crm-calm">Закупок за период не было.</p>'}
        ${d.waiting.length ? `<div class="crm-h crm-gap"><h3>Ждут поступления</h3>${link('go', { tab: 'stock' }, 'Отложенный спрос')}</div>${kv(d.waiting.slice(0, 8).map(x => [esc(x.name), people(x.people)]))}` : ''}
        <p class="crm-acts">${link('go', { tab: 'suppliers' }, 'Балансы и цены')}${link('go', { tab: 'health' }, 'Проблемы поставщиков')}${d.waiting.length ? '' : link('go', { tab: 'stock' }, 'Отложенный спрос')}</p>`;
    },
  };

  // ───────── Действия ─────────
  const X = { SRC_BY, esc, toast, num, plural, api, env, me: env.me, STATUS: env.STATUS, money, exact, signed, share, count, people, orders, day, dm, hm, when, lasted, short, ui, keepUi, keep, opened, act, btn, link, goLink, seg, why, kv, neg, got, line, grid, body, load, badges, openSheet, patch, hold, back, closeAll, show, follow, redraw, refresh, drawSheet, top, SHEETS, DO, taskNote, statQuery, seen, trouble, idOf, active, shown: () => shown, place: () => here, stale: () => { loadedAt = 0; } };
  const work = window.createCrmWork(X);
  Object.assign(DO, {
    open: s => openSheet(s), go: follow, back, close: closeAll, view: v => show(v), again: () => { if (top()) drawSheet(); else draw(); },
    clients: c => show('clients', { sort: '', ...c }), tasks: k => show('tasks', { queue: k }),
    path: k => { keepUi({ path: k }); again(); }, all: k => { keepUi({ all: { ...ui.all, [k]: !ui.all[k] } }); again(); }, fold: k => { keepUi({ open: { ...ui.open, [k]: !ui.open?.[k] } }); again(); },
    cut: k => patch({ cut: k, only: '' }), less: v => patch({ less: !!v }), model: m => patch({ model: m }), patch, sheetCat: k => patch({ cat: k }), slice: k => patch({ slice: k ? { period: k } : undefined }),
    cat: k => { lostCat = k; drawLost(lost); },
    async hide({ key, days }, b) { b.disabled = true; try { await api.crmFocus(key, days); toast(days ? 'Скрыто на неделю' : 'Вернули'); drawOver.force = true; await overview(true); } catch (e) { b.disabled = false; toast(e.message); } },
  });
  return { render, boot, moved, period: () => { if (body() && (here.view === 'over' || here.view === 'unpaid')) draw(); } };
};
