// CRM: срочные случаи, задачи и клиенты. Общие кнопки, листы и числа приходят из admin-crm.js (X).
// Задачу по случаю заполняет сервер, он же держит на случай одну открытую задачу: здесь только показ и действия.
window.createCrmWork = function (X) {
  const { SRC_BY, esc, toast, num, plural, api, env, me, STATUS, money, share, count, people, orders, day, dm, when, lasted, short, ui, keepUi, act, btn, link, goLink, kv, neg, body, load, badges, openSheet, back, show, redraw, refresh, top, SHEETS, DO, taskNote, statQuery, seen } = X;
  const newKey = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  const options = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${String(cur ?? '') === k ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const owners = (admins, cur) => `<option value="">Не назначен</option>${admins.map(a => `<option value="${a.id}"${a.id === cur ? ' selected' : ''}>${esc(a.name)}${a.id === me.id ? ' (я)' : ''}</option>`).join('')}`;
  const nameOf = (admins, id) => admins.find(a => a.id === id)?.name || '';
  const drafts = new Map(); // недописанные тексты: живут, пока страница открыта
  // Дату набирают по цифрам, и браузер сообщает о каждой: сохраняем, когда закончили.
  function onDate(el, save) {
    let t, was = el.value;
    const done = () => { clearTimeout(t); if (el.value === was || !el.validity.valid || (el.value && el.value < '2020')) return; was = el.value; save(el.value || null); };
    el.onchange = () => { clearTimeout(t); t = setTimeout(done, 900); };
    el.onblur = done;
  }

  // ───────── Случай ─────────
  const ICON = { ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', warn: '<path d="M9.2 9.2a2.9 2.9 0 1 1 4.2 2.6c-.9.5-1.4 1-1.4 2.1M12 17.4v.1"/>' };
  const sureHtml = s => s ? `<p class="crm-sure ${s[1]}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[s[1]] || ICON.warn}</svg>${esc(s[0])}</p>` : '';
  const TSTATE = { new: 'Новая', work: 'В работе', wait: 'Ждём клиента', done: 'Завершена' };
  const dueText = n => n === 0 ? 'Срок сегодня' : n === 1 ? 'Срок завтра' : `Срок до ${dm(day(n))}`;
  // Одна карточка — одна основная кнопка: завести задачу или открыть ту, что уже есть. Остальное — ссылки туда, откуда взялась цифра.
  function caseHtml(c, idea = false) {
    const t = c.task, size = [c.people ? people(c.people) : '', c.sum ? money(c.sum) : ''].filter(Boolean).join(', ');
    return `<li class="crm-case${c.calm ? ' calm' : ''}"><div><p class="crm-case-h"><span class="adm-pill ${c.tone}">${esc(idea ? c.tag : c.urgent)}</span>${size ? `<b>${size}</b>` : ''}</p>
      <h4>${esc(c.title)}</h4><p>${esc(c.seen)}</p><p class="crm-next"><b>Дальше.</b> ${esc(c.next)}</p>${sureHtml(c.sure)}</div>
      <div class="crm-case-a">${t ? btn('open', { k: 'task', id: t.id }, 'Открыть задачу', 'adm-btn-accent') : btn('take', { key: c.key }, 'В задачи', idea ? '' : 'adm-btn-accent')}
        ${[].concat(c.go || []).map(goLink).join('')}${idea && !t ? link('hide', { key: c.key, days: 7 }, 'Скрыть', 'mut') : ''}
        <small>${t ? `${esc(TSTATE[t.state] || '')}, <span>${taskNote(t)}</span>` : `${dueText(c.due)}, <span>ответственного нет</span>`}</small></div></li>`;
  }
  const calmText = 'Срочного нет: оплаченные заказы выданы, никто не ждёт ответа дольше часа.';
  function queueHtml(d) {
    const q = d.queue;
    return `<section class="adm-panel crm-queue"><div class="crm-h"><h3>Сейчас требуют внимания</h3>${q.total > q.items.length ? link('open', { k: 'queue' }, `Все ${q.total}`) : ''}</div>
      ${q.sum ? `<p class="crm-note bad">Заплатили и ждут товар или решения: ${money(q.sum)}.</p>` : ''}
      ${q.items.length ? `<ul class="crm-list">${q.items.map(c => caseHtml(c)).join('')}</ul><p class="crm-foot">Очередь всегда на текущий момент, период на неё не влияет.</p>` : `<p class="crm-calm">${calmText}</p>`}</section>`;
  }
  SHEETS.queue = {
    title: () => 'Вся очередь', key: () => [], load: () => api.crmQueue(),
    draw(d) {
      const hot = d.items.filter(c => !c.calm), calm = d.items.filter(c => c.calm);
      return `<p class="crm-period">На ${when(d.at)}, от периода отчёта не зависит</p>${hot.length ? `<ul class="crm-list">${hot.map(c => caseHtml(c)).join('')}</ul>` : `<p class="crm-calm">${calmText}</p>`}
        ${calm.length ? `<div class="crm-h crm-gap"><h3>Отложены или ждут клиента</h3></div><ul class="crm-list">${calm.map(c => caseHtml(c)).join('')}</ul>` : ''}`;
    },
  };
  // Кнопка для страницы игры и источника: задача запомнит период и цифры, которые были на экране.
  const takeHtml = (key, t, slice) => t ? `${btn('open', { k: 'task', id: t.id }, 'Открыть задачу', 'adm-btn-accent')}<small>${taskNote(t)}</small>` : `${btn('take', { key, slice }, 'В задачи', 'adm-btn-accent')}<small>Задача запомнит период и эти цифры</small>`;
  DO.take = async ({ key, slice }, b) => {
    const place = X.place();
    b.disabled = true;
    try {
      const d = await api.crmTake(key, slice || statQuery());
      X.stale();
      const stay = X.active() && X.place() === place; // пока ждали ответа, человек мог уйти в другое место: туда лист не выскочит
      toast((d.repeated ? `Задача уже есть, ${d.task.ownerName ? 'ответственный — ' + d.task.ownerName : 'ответственного нет'}` : 'Задача создана') + (stay ? '' : '. Она в CRM, в разделе «Задачи»'));
      seen.set(X.idOf({ k: 'task', id: d.task.id }), d);
      if (stay) openSheet({ k: 'task', id: d.task.id });
    } catch (e) { b.disabled = false; toast(e.message); if (e.code === 'CASE_GONE') { X.stale(); refresh(); } }
  };

  // ───────── Задача ─────────
  const LOG = { new: 'Задача создана', take: 'Взята в работу', steal: 'Взята в работу', assign: 'Ответственный', later: 'Срок', wait: 'Ждём клиента', contact: 'Связались с клиентом', note: 'Заметка', edit: 'Название изменено, было', finish: 'Итог', auto: 'Закрылась сама', reopen: 'Снова в работе', lost: 'Сообщение не дошло, задача снова в работе' };
  const RESULT = { done: 'Сделано', failed: 'Не получилось', dup: 'Дубликат', unknown: 'Причина неизвестна', other: 'Купил другой пакет' };
  // «Оплатил» и «выдано» магазин ставит сам, по факту. Две оплаты подряд: итог — ответ покупателя.
  const ENDS = { unpaid: ['failed', 'dup', 'unknown'], deliver: ['failed', 'dup'], double: [['done', 'Нужны обе покупки'], ['dup', 'Вторая лишняя, вернём деньги'], ['failed', 'Не ответил']] };
  const endsOf = (t, L) => [...(L?.other ? ['other'] : []), ...(ENDS[t.kind] || ['done', 'failed', 'dup', 'unknown'])].map(k => Array.isArray(k) ? k : [k, RESULT[k]]);
  const SAID = { take: 'Задача у вас', assign: 'Ответственный изменён', later: 'Срок изменён', wait: 'Отметили: ждём клиента', contact: 'Записали контакт', note: 'Заметка сохранена', finish: 'Итог записан', reopen: 'Задача снова открыта' };
  const FORMS = {
    finish: ['Записать итог', (t, text, L) => `<div class="crm-chips" role="radiogroup" aria-label="Итог">${endsOf(t, L).map(([k, l], i) => `<label class="crm-radio"><input type="radio" name="result" value="${k}"${i ? '' : ' checked'}><span>${l}</span></label>`).join('')}</div>
      <textarea class="adm-input" name="text" maxlength="1000" rows="2" placeholder="Что выяснили" aria-label="Что выяснили">${text}</textarea>
      ${t.kind === 'unpaid' ? '<small>«Оплатил сам» и «Оплатил после контакта» магазин поставит сам, когда придут деньги.</small>' : t.kind === 'double' ? '<small>Напишите, что ответил покупатель: от этого зависит, выдавать товар или возвращать деньги.</small>' : t.kind === 'deliver' ? '<small>Когда товар выдадут или деньги вернут, задача закроется сама.</small>' : ''}<button class="adm-btn adm-btn-sm adm-btn-accent">Закрыть задачу</button>`],
    contact: ['Уже связались', (t, text) => `<textarea class="adm-input" name="text" maxlength="1000" rows="2" placeholder="Где связались и о чём договорились" aria-label="Где связались и о чём договорились">${text}</textarea>
      <label class="crm-inline"><span>Вернуться к задаче</span><input type="date" class="adm-input" name="dueOn" value="${day(1)}" min="${day()}"></label><button class="adm-btn adm-btn-sm adm-btn-accent">Записать</button>`],
    later: ['Отложить', (t, text) => `<div class="crm-chips">${[['Завтра', 1], ['Через 3 дня', 3], ['Через неделю', 7]].map(([l, n]) => btn('act', { do: 'later', dueOn: day(n) }, l)).join('')}</div>
      <label class="crm-inline"><span>Или другая дата</span><input type="date" class="adm-input" name="dueOn" min="${day()}" value="${t.dueOn && t.dueOn >= day() ? t.dueOn : ''}" required></label>
      <input class="adm-input" name="text" maxlength="300" placeholder="Почему, если важно" aria-label="Почему" value="${text}"><button class="adm-btn adm-btn-sm adm-btn-accent">Перенести срок</button>`],
    wait: ['Ждём клиента', (t, text) => `<input class="adm-input" name="text" maxlength="300" placeholder="Чего ждём" aria-label="Чего ждём" value="${text}">
      <label class="crm-inline"><span>Проверить</span><input type="date" class="adm-input" name="dueOn" min="${day()}" value="${t.dueOn > day() ? t.dueOn : day(1)}"></label><button class="adm-btn adm-btn-sm adm-btn-accent">Отметить</button>`],
    note: ['Заметка', (t, text) => `<textarea class="adm-input" name="text" maxlength="1000" rows="2" placeholder="Заметку увидят только админы" aria-label="Заметка" required>${text}</textarea><button class="adm-btn adm-btn-sm adm-btn-accent">Сохранить</button>`],
  };
  // Что нажать первым: взять себе, потом сделать главное для этого случая. Итог, срок и заметка — рядом, вторым рядом.
  function mainButton(t, L) {
    const go = (g, l) => btn('go', g, l, 'adm-btn-accent'), order = t.order && { tab: 'orders', search: t.order };
    if (t.state === 'done') return btn('act', { do: 'reopen' }, 'Вернуть в работу');
    if (t.ended) return btn('act', { do: 'check' }, 'Закрыть задачу', 'adm-btn-accent'); // причина ушла: итог магазин уже знает
    if (t.owner && t.owner !== me.id) return btn('act', { do: 'take', force: true }, 'Забрать себе');
    if (!t.owner || t.state === 'new') return btn('act', { do: 'take' }, 'Взять в работу', 'adm-btn-accent');
    if (L?.other) return btn('form', 'finish', 'Записать итог', 'adm-btn-accent'); // купил в той же игре другой пакет: писать обычно не о чем
    if (t.kind === 'support' && t.thread) return go({ tab: 'support', search: String(t.thread) }, 'Открыть диалог');
    if ((['deliver', 'dispute'].includes(t.kind) || L?.back) && order) return go(order, 'Открыть заказ');
    if (t.clientId && ['unpaid', 'contact', 'double'].includes(t.kind) && t.state !== 'wait') return btn('write', { id: t.clientId, ...(t.kind === 'double' ? { twice: t.facts.find(f => f[0] === 'Товар')?.[1] } : {}) }, 'Написать клиенту', 'adm-btn-accent');
    return btn('form', 'finish', 'Записать итог', 'adm-btn-accent');
  }
  SHEETS.task = {
    title: (s, d) => d ? d.task.title : 'Задача', key: s => [s.id], load: s => api.crmTask(s.id),
    draw(d, s) {
      const t = d.task, open = t.state !== 'done', L = d.live, end = t.ended, late = open && !end && t.dueOn && t.dueOn < day(), main = mainButton(t, L);
      const forms = Object.entries(FORMS).filter(([k]) => end ? k === 'note' : (k !== 'contact' || t.clientId) && (k !== 'wait' || t.kind) && !(k === 'finish' && main.includes('Записать итог')));
      const form = open && (!end || s.form === 'note') && FORMS[s.form];
      return `<p class="crm-case-h"><span class="adm-pill ${{ work: 'adm-p', wait: 'warn', done: 'ok' }[t.state] || ''}">${TSTATE[t.state]}</span><span>№${t.id}${t.dueOn && open ? `, <span class="${late ? 'neg' : ''}">${late ? 'просрочена с' : 'срок'} ${dm(t.dueOn)}</span>` : ''}${open ? `, ${esc(t.ownerName || 'без ответственного')}` : ''}</span></p>
        ${open ? '' : `<p class="crm-note"><b>${esc(t.resultName || 'Сделано')}.</b> ${esc(t.resultText)}${t.resultText ? '. ' : ''}${closed(t)}${t.paidOrder ? `. ${link('go', { tab: 'orders', search: t.paidOrder }, 'Оплаченный заказ')}` : ''}</p>`}
        ${end ? `<p class="crm-note ok"><b>${esc(end.name)}.</b> ${esc(end.text)}. Делать больше ничего не нужно: задача закроется сама в течение минуты.</p>` : open && L ? `<p class="crm-note"><b>Сейчас: ${esc(L.text)}.</b> ${esc(L.hint || '')}${L.checkedAt ? ` Платёжка ответила ${when(L.checkedAt)}.` : ''}</p>` : ''}
        ${t.note ? `<p class="crm-say"><b>${open && !end ? 'Почему' : 'С чего началось'}.</b> ${esc(t.note)}</p>` : ''}${open && !end && t.next ? `<p class="crm-say"><b>Дальше.</b> ${L?.other ? 'Если клиент просто выбрал другой пакет, запишите итог «Купил другой пакет». Если нужны обе покупки, спросите, что помешало.' : esc(t.next)}</p>` : ''}${open && !end && t.kind ? sureHtml(t.sure) : ''}
        <div class="crm-do">${main}${open ? forms.map(([k, [l]]) => `<button type="button" class="adm-btn adm-btn-sm${s.form === k ? ' on' : ''}" aria-expanded="${s.form === k}" ${act('form', s.form === k ? '' : k)}>${l}</button>`).join('') : ''}</div>
        ${form ? `<form class="crm-form" data-form="${s.form}" novalidate>${form[1](t, esc(drafts.get(`t${t.id}${s.form}`) || ''), L)}</form>` : ''}
        ${open ? `<label class="crm-inline"><span>Ответственный</span><select class="adm-input" id="crmOwner">${owners(d.admins, t.owner)}</select></label>` : ''}
        ${t.facts.length ? `<div class="crm-h crm-gap"><h3>Исходные цифры</h3><small>${when(t.at)}</small></div>${kv(t.facts.map(([l, v]) => [esc(l), v.length > 60 ? `<span class="crm-long">${esc(v)}</span>${btn('copy', v, 'Скопировать')}` : esc(v)]))}` : ''}
        <p class="crm-acts">${t.go ? goLink(t.go) : ''}${t.clientId && t.client ? link('open', { k: 'client', id: t.clientId }, esc(t.client)) : ''}${t.order && t.go?.search !== t.order ? link('go', { tab: 'orders', search: t.order }, `Заказ ${esc(t.order)}`) : ''}${t.canDrop ? link('drop', t.id, 'Удалить', 'mut') : ''}</p>
        <div class="crm-h crm-gap"><h3>История</h3></div>
        <ul class="crm-log">${d.log.map(x => `<li><time>${when(x.at)}</time><div><b>${LOG[x.what] || esc(x.what)}</b>${x.text && !(x.what === 'new' && x.text === t.note) ? `<p>${esc(x.text)}</p>` : ''}<small>${esc(x.by || 'магазин')}</small></div></li>`).join('')}</ul>`;
    },
    after(d, s, root) {
      const t = d.task, form = root.querySelector('.crm-form');
      const who = root.querySelector('#crmOwner');
      if (who) who.onchange = () => run({ do: 'assign', owner: who.value || null });
      if (!form) return;
      const text = form.elements.text;
      if (text) text.oninput = () => drafts.set(`t${t.id}${s.form}`, text.value);
      if (!s.shown) { s.shown = 1; (text || form.elements.dueOn)?.focus({ preventScroll: true }); form.scrollIntoView({ block: 'nearest' }); }
      form.onsubmit = e => {
        e.preventDefault();
        const f = new FormData(form), out = { do: s.form, text: String(f.get('text') || '').trim() };
        if (f.has('dueOn')) out.dueOn = f.get('dueOn') || null;
        if (f.has('result')) out.result = f.get('result');
        if (s.form === 'later' && !out.dueOn) return toast('Укажите дату');
        if (s.form === 'note' && !out.text) return text.focus();
        run(out, form.querySelector('button:not([type="button"])'));
      };
    },
  };
  // Действие с задачей. С ним уходит версия (rev), которую человек видит на экране: если задачу уже изменил другой менеджер,
  // сервер откажет, а мы покажем свежую. Набранный текст остаётся.
  async function run(b, el) {
    const s = top(), t = s?.k === 'task' && X.shown()?.task;
    if (!t) return;
    if (el) el.disabled = true;
    try {
      const d = await api.crmAct(t.id, { ...b, ...(b.do === 'reopen' ? {} : { rev: t.rev }) });
      X.stale();
      drafts.delete(`t${t.id}${b.do}`);
      if (d.deleted) { toast('Задача удалена'); return back(); }
      if (d.ended || b.do !== 'check') toast(d.ended ? `Задача закрылась сама: ${d.ended}` : SAID[b.do] || 'Сохранено');
      if (top() !== s) return;
      s.form = ''; X.hold(); redraw(d);
      return d;
    } catch (e) {
      toast(e.message);
      if (el) el.disabled = false;
      if (['TASK_CHANGED', 'TASK_DONE', 'TASK_TAKEN'].includes(e.code) || e.status === 404) { X.stale(); try { const d = await api.crmTask(t.id); if (top() === s) redraw(d); } catch { back(); } }
    }
  }
  DO.act = (b, el) => run(b, el);
  DO.form = k => X.patch({ form: k, shown: 0 });
  DO.drop = (id, el) => { if (confirm('Удалить задачу?')) run({ do: 'delete' }, el); };
  // Перед письмом сверяемся с платёжкой: заказ могли оплатить, и тогда писать не о чем.
  DO.write = async ({ id, twice }, el) => {
    const d = await run({ do: 'check' }, el);
    if (!d || d.task.state === 'done') return;
    seen.delete(X.idOf({ k: 'client', id }));
    openSheet({ k: 'client', id, write: 1, ...(twice ? { twice } : {}) });
  };
  DO.copy = v => navigator.clipboard?.writeText(v).then(() => toast('Скопировано'), () => toast('Не удалось скопировать'));

  // ───────── Своя задача ─────────
  SHEETS.add = {
    title: () => 'Новая задача', key: s => [s.id || 0], load: () => api.crmTasks().then(d => ({ admins: d.admins })),
    draw: (d, s) => `<form class="crm-form crm-new" novalidate><label><span>Что сделать</span><input class="adm-input" name="title" maxlength="200" placeholder="Например, подключить оплату картой" value="${esc(drafts.get('new') || '')}"></label>
      <label><span>Подробности</span><textarea class="adm-input" name="note" maxlength="1000" rows="2"></textarea></label>
      <label><span>Ответственный</span><select class="adm-input" name="owner">${owners(d.admins, me.id)}</select></label><label><span>Срок</span><input type="date" class="adm-input" name="dueOn" min="${day()}"></label>
      <button class="adm-btn adm-btn-accent">Добавить</button></form>`,
    after(d, s, root) {
      const form = root.querySelector('form'), f = form.elements;
      f.title.oninput = () => drafts.set('new', f.title.value);
      f.title.focus({ preventScroll: true });
      s.req ||= newKey(); // повтор после обрыва связи не создаст вторую задачу
      form.onsubmit = async e => {
        e.preventDefault();
        if (!f.title.value.trim()) return f.title.focus();
        const b = form.querySelector('button'); b.disabled = true;
        try { await api.crmAddTask({ title: f.title.value, note: f.note.value, owner: f.owner.value || null, dueOn: f.dueOn.value || null, clientId: s.id || null, req: s.req }); drafts.delete('new'); X.stale(); toast('Задача добавлена'); back(); }
        catch (ex) { b.disabled = false; toast(ex.message); }
      };
    },
  };

  // ───────── Раздел «Задачи» ─────────
  const QUEUE = { '': 'Все открытые', mine: 'Мои', free: 'Без ответственного', today: 'Сегодня', late: 'Просрочено', wait: 'Ждём клиента', done: 'Завершено' };
  const EMPTY = { '': 'Открытых задач нет. Возьмите первую из «Обзора»: там под каждым случаем есть кнопка «В задачи».', mine: 'У вас открытых задач нет.', free: 'У каждой задачи есть ответственный.', today: 'На сегодня задач нет.', late: 'Просроченных задач нет.', wait: 'Ответа ни от кого не ждём.', done: 'Завершённых задач пока нет.' };
  const closed = t => `${t.doneBy === 'магазин' ? 'Закрылась сама' : esc(t.doneBy)}, ${when(t.doneAt)}`;
  function taskRow(t) {
    const open = t.state !== 'done', late = open && t.dueOn && t.dueOn < day();
    return `<li class="clickable" ${act('open', { k: 'task', id: t.id })}><div><button type="button" class="user-link">${esc(t.title)}</button>${t.note ? `<p>${esc(t.note)}</p>` : ''}
        <small>${open ? `${esc(t.ownerName || 'Без ответственного')}${t.dueOn ? `, <span class="${late ? 'neg' : ''}">${late ? 'просрочена с' : t.dueOn === day() ? 'срок сегодня,' : 'срок'} ${dm(t.dueOn)}</span>` : ', без срока'}` : `${esc(t.resultName || 'Сделано')}${t.resultText ? `. ${esc(t.resultText)}` : ''}. ${closed(t)}`}</small></div>
      <span class="crm-tr"><span class="adm-pill ${t.ended ? 'ok' : { work: 'adm-p', wait: 'warn', done: 'ok' }[t.state] || ''}">${t.ended ? esc(t.ended.name) : TSTATE[t.state]}</span>${t.sum ? `<b>${money(t.sum)}</b>` : ''}</span></li>`;
  }
  function drawTasks(d) {
    badges(d.due);
    const q = Object.hasOwn(QUEUE, ui.queue) ? ui.queue : '', open = d.rows.filter(t => t.state !== 'done'), rows = q ? d.rows.filter(t => t.queues.includes(q)) : open;
    body().innerHTML = `<div class="crm-ok"><div class="crm-bar crm-wrap"><div class="crm-chips">${Object.entries(QUEUE).map(([k, l]) => { const n = k ? d.counts[k] : open.length; return `<button type="button" class="sup-chip${q === k ? ' on' : ''}${k === 'late' && n ? ' bad' : ''}" aria-pressed="${q === k}" ${act('queue', k)}>${l} <b>${num(n)}</b></button>`; }).join('')}</div>${btn('open', { k: 'add' }, 'Своя задача')}</div>
      <section class="adm-panel">${rows.length ? `<ul class="crm-tl">${rows.map(taskRow).join('')}</ul>` : `<p class="crm-calm">${EMPTY[q]}</p>`}</section></div>`;
    drawTasks.last = d;
  }
  const tasks = quietly => load('tasks', () => api.crmTasks(), drawTasks, quietly);
  DO.queue = k => { keepUi({ queue: k }); if (drawTasks.last) drawTasks(drawTasks.last); };

  // ───────── Раздел «Клиенты» ─────────
  const STAGE = { '': 'Не в работе', work: 'В работе', wait: 'Ждём ответа', closed: 'Закрыто', quiet: 'Не беспокоить', skip: 'Не клиент' };
  const KIND = { regular: ['Купил снова', 'ok'], once: ['Одна покупка', 'ok'], unpaid: ['Без оплаты', 'adm-p'], open: ['Заказ не завершён', ''], none: ['Без заказов', ''], skip: ['Не клиент', ''] };
  const OUT = { skip: 'Не клиент', ban: 'Заблокирован', bot: 'Похоже на бота' };
  const SEG = { all: 'Все', due: 'Пора связаться', problem: 'С проблемой', unpaid: 'Не оплатили', once: 'Одна покупка', regular: 'Купили снова', idle: 'Давно без покупок', noreview: 'Без отзыва', none: 'Без заказов', skip: 'Не клиенты' };
  const SORT = { recent: 'Сначала свежие', spent: 'Больше потратили', lost: 'Дороже неоплаченный заказ', next: 'Ближе срок связи' };
  let list = { q: '', rows: [], total: 0 };
  const ask = more => ({ segment: ui.segment, q: list.q, sort: ui.sort, ...(more ? { offset: list.rows.length } : {}) });
  // Тихое обновление не сворачивает список, который уже долистали.
  const clients = quietly => quietly && list.rows.length > 100 ? undefined : load('clients', () => api.crmClients(ask()), d => { Object.assign(list, d); drawClients(); }, quietly, JSON.stringify(ask()));
  const kindPill = c => c.out ? `<span class="adm-pill">${OUT[c.out]}</span>` : `<span class="adm-pill ${KIND[c.kind][1]}">${KIND[c.kind][0]}</span>${c.problem ? ` <span class="adm-pill warn">${esc(c.problem)}</span>` : ''}${c.idle ? ' <span class="adm-pill">Давно без покупок</span>' : ''}`;
  function rowHtml(c) {
    const o = c.last, lost = c.drop && o && o.at === c.drop.at, busy = c.stage || c.owner || c.nextOn;
    return `<tr class="clickable" ${act('open', { k: 'client', id: c.id })}>
      <td><button type="button" class="user-link">${esc(c.name || 'Без имени')}</button><small>${esc(c.email || 'почты нет')}${c.telegram ? ', Telegram' : ''}</small></td><td>${kindPill(c)}</td>
      <td class="num${c.buys ? '' : ' crm-no'}">${c.buys ? `${money(c.spent)}<small>${count(c.buys, 'покупка', 'покупки', 'покупок')}${c.known ? `, результат ${money(c.result)}` : ''}</small>` : '<span class="mut">—</span>'}</td>
      <td class="crm-last">${o ? `${esc(short(o.title))}<small>${money(o.sum)}, ${lost ? `<span class="neg">не оплачен</span>${c.drop.tries > 1 ? ` (${count(c.drop.tries, 'попытка', 'попытки', 'попыток')})` : ''}` : esc(STATUS[o.status] || o.status).toLowerCase()}, ${when(o.at)}</small>` : `<span class="mut">Регистрация ${when(c.at)}</span>`}</td>
      <td class="crm-src">${esc(c.source)}</td>
      <td class="crm-st${busy ? '' : ' crm-no'}">${busy ? `<span class="adm-pill${c.stage === 'work' || c.stage === 'wait' ? ' adm-p' : ''}">${STAGE[c.stage]}</span><small>${[c.owner && esc(nameOf(list.admins, c.owner)), c.nextOn && `<span class="${c.nextOn <= day() ? 'neg' : ''}">связь ${dm(c.nextOn)}</span>`].filter(Boolean).join(', ')}</small>` : '<span class="mut">—</span>'}</td></tr>`;
  }
  function drawClients() {
    badges(list.due);
    const c = list.counts, always = ['all', 'problem', 'unpaid', 'once', 'regular'], root = body(), typing = document.activeElement?.id === 'crmSearch', y = scrollY;
    root.innerHTML = `<div class="crm-ok crm-clients"><div class="crm-bar"><div class="crm-chips">${Object.entries(SEG).filter(([k]) => c[k] || always.includes(k) || ui.segment === k).map(([k, l]) => `<button type="button" class="sup-chip${ui.segment === k ? ' on' : ''}" aria-pressed="${ui.segment === k}" ${act('segment', k)}>${l} <b>${num(c[k])}</b></button>`).join('')}</div>
        <div class="crm-find"><input type="search" id="crmSearch" class="adm-input" placeholder="Имя, почта, ID или номер заказа" aria-label="Поиск клиента" value="${esc(list.q)}"><select id="crmSort" class="adm-input" aria-label="Порядок">${options(SORT, list.sort)}</select></div></div>
      <div class="adm-table">${list.rows.length ? `<table><thead><tr><th>Клиент</th><th>Статус</th><th class="num">Покупки</th><th>Последний заказ</th><th class="crm-src">Источник</th><th>Этап</th></tr></thead><tbody>${list.rows.map(rowHtml).join('')}</tbody></table>` : '<p class="empty">Никого не нашли.</p>'}</div>
      ${list.total > list.rows.length ? link('moreClients', undefined, `Показать ещё ${Math.min(100, list.total - list.rows.length)} из ${num(list.total)}`, 'crm-more') : ''}</div>`;
    const find = root.querySelector('#crmSearch'), on = root.querySelector('.crm-chips .on');
    if (on) on.parentElement.scrollLeft = on.offsetLeft - on.parentElement.offsetLeft - 40; // на телефоне сегменты листаются вбок: выбранный остаётся виден
    if (typing) { find.focus({ preventScroll: true }); find.setSelectionRange(find.value.length, find.value.length); }
    scrollTo({ top: y, behavior: 'instant' });
    let t;
    find.oninput = () => { list.q = find.value; clearTimeout(t); t = setTimeout(() => clients(), 250); };
    root.querySelector('#crmSort').onchange = e => { keepUi({ sort: e.target.value }); clients(); };
  }
  DO.segment = k => { keepUi({ segment: k, sort: '' }); clients(); };
  DO.moreClients = async (_, b) => {
    const asked = JSON.stringify(ask());
    b.disabled = true;
    try { const d = await api.crmClients(ask(true)); if (asked !== JSON.stringify(ask())) return; list.rows = [...list.rows, ...d.rows]; if (body()?.querySelector('.crm-clients')) drawClients(); }
    catch (e) { toast(e.message); b.disabled = false; }
  };

  // ───────── Карточка клиента ─────────
  // Готовые тексты — только те, для которых есть повод. Админ правит их перед отправкой.
  function templates(c, log, twice) {
    const item = log.find(x => x.kind === 'order' && x.paid && x.lines.some(l => l.status === 'done'))?.lines.find(l => l.status === 'done')?.title;
    return [
      twice && ['Про две оплаты', `Здравствуйте! Мы видим две оплаты подряд за «${twice}». Подскажите, пожалуйста, нужны обе покупки? Если вторая лишняя, вернём за неё деньги.`],
      c.drop && ['Про неоплаченный заказ', `Здравствуйте! Вы оформили заказ «${c.drop.title}» на ${money(c.drop.sum)}, но ${c.drop.cat === 'Подтверждённая ошибка' ? 'оплата не прошла' : 'он остался неоплаченным'}. Подскажите, пожалуйста, что помешало? Если нужна помощь, ответьте на это сообщение.`],
      item && !c.reviews && ['Попросить отзыв', `Здравствуйте! Спасибо за покупку «${item}». Если всё пришло, оцените, пожалуйста, заказ в «Моих покупках»: ${location.origin}/#/account`],
      c.event?.on && !c.event.joined && c.event.paid > 0 && ['Про ивент', `Здравствуйте! У нас идёт новогодний ивент, и ваша покупка в нём учитывается. ${c.telegram ? 'Telegram у вас уже привязан, поэтому ивент открыт' : 'Чтобы участвовать, привяжите Telegram: достаточно отправить боту команду /start и подтвердить, что это вы. Откройте бота кнопкой на странице ивента'}: ${location.origin}/new-year`],
    ].filter(Boolean);
  }
  const MODES = { note: ['Заметка', 'Заметка для админов, клиент её не увидит', 'Сохранить заметку'], telegram: ['В Telegram', 'Клиент получит это сообщение от бота поддержки', 'Отправить в Telegram'],
    mail: ['На почту', 'Письмо откроется в вашей почтовой программе', 'Открыть письмо'], site: ['В чат на сайте', 'Клиент увидит сообщение, когда зайдёт на сайт', 'Отправить в чат'], contact: ['Уже связались', 'Где связались и о чём договорились', 'Записать'] };
  function logHtml(x) {
    const li = (title, extra = '') => `<li><time>${when(x.at)}</time><div><b>${title}</b>${extra}</div></li>`, quote = x.text ? `<p>${esc(x.text)}</p>` : '', file = x.file ? '<p class="mut">Вложение</p>' : '';
    const dialog = x.thread ? link('go', { tab: 'support', search: String(x.thread) }, 'Открыть диалог') : '';
    switch (x.kind) {
      case 'reg': return li('Регистрация');
      case 'order': return li(`${x.back ? 'Возврат' : x.paid ? 'Покупка' : 'Заказ'} на ${money(x.sum)}${x.result != null ? `, результат ${money(x.result)}` : ''}`, x.lines.map(l => `<p>${esc(short(l.title))} <span class="mut">${esc(STATUS[l.status] || l.status).toLowerCase()}</span> ${link('go', { tab: 'orders', search: l.id }, esc(l.id))}</p>`).join('') + (x.cat ? `<p class="mut">${esc(x.cat)}${x.stepText ? `. ${esc(x.stepText)}` : ''}</p>` : ''));
      case 'review': return li(`Отзыв, оценка ${x.rating}`, quote);
      case 'in': return li('Сообщение от клиента', (quote || file) + dialog);
      case 'out': return li(`${x.by ? esc(x.by) : 'Поддержка'}: сообщение клиенту`, (quote || file) + (x.failed ? '<p class="neg">Не доставлено</p>' : ''));
      default: return li(`${esc(x.by || 'Админ')}: ${x.kind === 'contact' ? 'связались с клиентом' : 'заметка'}`, `${quote}${link('noteDrop', x.note, 'Удалить', 'mut')}`);
    }
  }
  SHEETS.client = {
    title: (s, d) => d ? d.client.name || 'Без имени' : 'Клиент', key: s => [s.id], load: s => api.crmClient(s.id),
    draw(d, s) {
      const c = d.client, m = c.money, stat = (l, v) => `<div class="u-stat"><small>${l}</small><b>${v}</b></div>`, open = d.tasks.filter(t => t.state !== 'done'), done = d.tasks.filter(t => t.state === 'done');
      const draft = drafts.get(c.id) || { mode: 'note', text: '' }, modes = Object.keys(MODES).filter(k => k === 'telegram' ? c.telegram : k === 'mail' ? c.email : k === 'site' ? !c.banned : true);
      if (!modes.includes(draft.mode)) draft.mode = 'note';
      return `<p class="crm-case-h">${kindPill(c)}</p><p class="crm-say">${[`№${c.id}`, c.email ? `<a class="crm-link" href="${esc(mailto(c))}">${esc(c.email)}</a>` : 'почты нет', c.telegram ? 'Telegram привязан' : 'Telegram не привязан', `${c.source === 'Источник неизвестен' ? 'источник неизвестен' : `источник: ${esc(c.source)}`} (${SRC_BY[c.sourceBy]})`, c.seen && `был на сайте ${when(c.seen)}`].filter(Boolean).join(', ')}</p>
        ${d.next && !d.next.task ? `<div class="crm-h crm-gap"><h3>Следующее действие</h3></div><ul class="crm-list">${caseHtml(d.next)}</ul>` : ''}
        ${open.length ? `<div class="crm-h crm-gap"><h3>Задачи</h3>${link('open', { k: 'add', id: c.id }, 'Добавить')}</div><ul class="crm-tl">${open.map(taskRow).join('')}</ul>` : `<p class="crm-acts">${link('open', { k: 'add', id: c.id }, 'Своя задача по клиенту')}</p>`}
        ${c.buys || m.back ? `<div class="u-meta">${stat('Покупок', num(c.buys))}${stat('Потрачено', money(c.spent))}${stat('Результат', m.unknown && !c.known ? '—' : money(m.result))}${stat('Возвраты', money(m.back))}${stat('Средний чек', money(c.avg))}${stat('Обращений', num(c.talks.n))}</div>
        ${m.unknown ? `<p class="crm-say">У ${count(m.unknown, 'заказа', 'заказов', 'заказов')} закупка неизвестна, в результат ${plural(m.unknown, 'он не вошёл', 'они не вошли', 'они не вошли')}.</p>` : ''}<p class="crm-say">${d.client.games.map(g => `${esc(g.name)}: ${orders(g.orders)}, ${g.unknown === g.orders ? 'закупка неизвестна' : money(g.result)}`).join('; ')}</p>` : ''}
        ${c.drop ? `<p class="crm-say"><b>Не оплачено ${money(c.drop.sum)}.</b> ${esc(short(c.drop.title))}, ${when(c.drop.at)}. ${esc(c.drop.cat)}${c.drop.tries > 1 ? `, попыток ${c.drop.tries}` : ''}.</p>` : ''}
        ${c.note ? `<p class="crm-say"><b>Заметка в профиле.</b> ${esc(c.note)}</p>` : ''}
        ${c.event?.on && (c.event.joined || c.event.paid) ? `<p class="crm-say"><b>Ивент.</b> ${c.event.joined ? 'Участвует' : 'Не участвует'}, ${c.event.paid ? `в ивент идут покупки на ${money(c.event.paid * 100)}` : 'покупок с начала ивента нет'}.</p>` : ''}
        <div class="u-box"><h4>Работа с клиентом</h4><div class="crm-fields"><label><span>Этап</span><select class="adm-input" id="crmStage">${options(STAGE, c.stage)}</select></label><label><span>Ответственный</span><select class="adm-input" id="crmCOwner">${owners(d.admins, c.owner)}</select></label><label><span>Когда связаться</span><input type="date" class="adm-input" id="crmNext" value="${c.nextOn || ''}"></label></div></div>
        <form class="u-box crm-write" id="crmWrite" novalidate><div class="crm-chips" role="group" aria-label="Что сделать">${modes.map(k => `<button type="button" class="sup-chip" data-mode="${k}">${MODES[k][0]}</button>`).join('')}</div>
          <div class="crm-texts" id="crmTexts"><span class="mut">Готовый текст:</span>${templates(c, d.log, s.twice).map(([l], i) => `<button type="button" class="crm-link" data-text="${i}">${l}</button>`).join('')}</div>
          <textarea id="crmText" maxlength="3000" rows="3">${esc(draft.text)}</textarea><div class="crm-send"><small class="mut" id="crmHint"></small><button type="submit" class="adm-btn adm-btn-accent adm-btn-sm" id="crmSend"></button></div></form>
        <div class="crm-h crm-gap"><h3>История</h3></div><p class="crm-acts">${c.talks.thread ? link('go', { tab: 'support', search: String(c.talks.thread) }, 'Открыть переписку') : ''}${link('profile', c.id, 'Профиль и баланс')}</p>
        <ul class="crm-log">${d.log.map(logHtml).join('')}</ul>${done.length ? `<div class="crm-h crm-gap"><h3>Завершённые задачи</h3></div><ul class="crm-tl">${done.map(taskRow).join('')}</ul>` : ''}`;
    },
    after(d, s, root) {
      const c = d.client, id = c.id, $ = q => root.querySelector(q), draft = drafts.get(id) || { mode: 'note', text: '' }, texts = templates(c, d.log, s.twice), area = $('#crmText'), send = $('#crmSend');
      const put = next => { if (top()?.k === 'client' && top().id === s.id) redraw(next); };
      // Пока писали, у клиента всё изменилось: показываем свежую карточку. Набранное остаётся, а нетронутая заготовка о неоплате больше не нужна.
      const failed = e => {
        toast(e.message);
        if (e.code !== 'CLIENT_CHANGED') return false;
        if (texts.some(([l, text]) => l === 'Про неоплаченный заказ' && text === draft.text)) draft.text = '';
        X.stale(); api.crmClient(id).then(put, () => {});
        return false;
      };
      const go = async (fn, done) => { try { const next = await fn(); X.stale(); put(next); if (done) toast(done); return true; } catch (e) { return failed(e); } };
      const save = b => go(() => api.crmUpdate(id, b), 'Сохранено');
      $('#crmStage').onchange = e => save({ stage: e.target.value });
      $('#crmCOwner').onchange = e => save({ owner: e.target.value || null });
      onDate($('#crmNext'), v => save({ nextOn: v }));
      const mode = m => {
        if (m !== draft.mode) draft.key = null;
        draft.mode = m; drafts.set(id, draft);
        root.querySelectorAll('[data-mode]').forEach(b => { b.classList.toggle('on', b.dataset.mode === m); b.setAttribute('aria-pressed', b.dataset.mode === m); });
        area.placeholder = MODES[m][1]; area.setAttribute('aria-label', MODES[m][1]); send.textContent = MODES[m][2];
        const out = ['telegram', 'site', 'mail'].includes(m), stop = out && c.stage === 'quiet';
        $('#crmHint').textContent = stop ? 'Клиент отмечен «Не беспокоить».' : out ? 'Пишите по заказу или вопросу клиента. Для рекламы есть «Рассылка».' : '';
        $('#crmTexts').hidden = !out || !texts.length; send.disabled = stop;
      };
      // Пришли из задачи «Написать клиенту»: сразу подходящий канал и текст, отправляет человек.
      if (s.write) {
        s.write = 0;
        draft.mode = c.telegram ? 'telegram' : c.email ? 'mail' : 'site';
        if (!draft.text && (s.twice || c.drop)) area.value = draft.text = texts[0][1];
        requestAnimationFrame(() => { $('#crmWrite')?.scrollIntoView({ block: 'center' }); area.focus({ preventScroll: true }); });
      }
      mode(draft.mode);
      root.querySelectorAll('[data-mode]').forEach(b => (b.onclick = () => { mode(b.dataset.mode); area.focus(); }));
      root.querySelectorAll('[data-text]').forEach(b => (b.onclick = () => {
        if (area.value.trim() && !texts.some(t => t[1] === area.value) && !confirm('Заменить набранный текст?')) return;
        area.value = draft.text = texts[b.dataset.text][1]; draft.key = null; area.focus();
      }));
      area.oninput = () => { draft.text = area.value; draft.key = null; drafts.set(id, draft); };
      // Письмо уходит из почты админа: магазин писем не отправляет. В историю попадёт, когда админ подтвердит, что отправил.
      // Сначала сервер проверяет, что повод ещё есть: заказ могли оплатить, пока писали.
      async function letter(text) {
        navigator.clipboard?.writeText(text).catch(() => {}); // сразу по нажатию: после ожидания браузер скопировать уже не даст
        send.disabled = true;
        try { await api.crmMessage(id, { channel: 'mail', text, drop: c.drop?.key }); } catch (e) { return failed(e); } finally { send.disabled = false; }
        // Адрес длиннее 2048 знаков Windows почтовой программе не передаёт: длинный текст вставят из буфера.
        const full = mailto(c, text), long = full.length > 2000, href = long ? mailto(c) : full;
        Object.assign(document.createElement('a'), { href }).click();
        $('#crmHint').innerHTML = `Текст скопирован${long ? ', вставьте его в письмо' : ''}. Не открылось — <a class="crm-link" href="${esc(href)}">откройте письмо</a>. Отправили? <button type="button" class="crm-link" id="crmMailed">Записать в историю</button>`;
        $('#crmMailed').onclick = () => { draft.key ||= newKey(); go(async () => { const next = await api.crmNote(id, { kind: 'contact', text: 'Письмо: ' + text, req: draft.key }); drafts.delete(id); return next; }, 'Записано'); };
      }
      $('#crmWrite').onsubmit = async e => {
        e.preventDefault();
        const value = area.value.trim(), m = draft.mode, out = m === 'telegram' || m === 'site';
        if (!value) return area.focus();
        if (m === 'mail') return letter(value);
        if (out && !confirm(`Отправить клиенту ${c.name || '№' + id} ${m === 'telegram' ? 'в Telegram' : 'в чат на сайте'}?\n\n${value}`)) return;
        send.disabled = true;
        draft.key ||= newKey(); // ключ живёт, пока текст не изменили: повтор после обрыва связи не отправит второе сообщение
        const ok = await go(async () => { const next = await (out ? api.crmMessage(id, { channel: m, text: value, req: draft.key, drop: c.drop?.key }) : api.crmNote(id, { kind: m, text: value, req: draft.key })); drafts.delete(id); return next; }, out ? 'Отправлено' : 'Записано');
        if (!ok) send.disabled = false;
      };
      DO.noteDrop = v => { if (confirm('Удалить запись?')) go(() => api.crmNoteDelete(v)); };
    },
  };
  const mailto = (c, text = '') => `mailto:${encodeURIComponent(c.email).replace('%40', '@')}${text ? `?subject=${encodeURIComponent('Ваш заказ в Vaigame')}&body=${encodeURIComponent(text)}` : ''}`;
  DO.profile = id => { X.closeAll(); env.openProfile(id); };

  return { caseHtml, queueHtml, takeHtml, tasks, clients };
};
