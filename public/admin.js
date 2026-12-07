// Админка Vaigame: заказы, товары и цены (скрытие/редактирование), карточки пользователей, ЧС, промокоды, рассылка и журнал.
(async function () {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rub = n => Number(n || 0).toLocaleString('ru-RU') + ' ₽';
  const when = s => {
    if (!s) return '—';
    const d = new Date(/Z|T/.test(s) ? s : s.replace(' ', 'T') + 'Z');
    return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  const STATUS = { pending: 'Ждёт оплаты', paid: 'Оплачен', processing: 'Выдаётся', done: 'Выполнен', canceled: 'Отменён', refunded: 'Возврат' };
  const PROV = { google: 'Google', discord: 'Discord', steam: 'Steam', telegram: 'Telegram' };

  let toastT;
  const toast = t => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 2800); };
  if ($('#admTheme')) $('#admTheme').onclick = () => window.__setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');

  let me = null;
  try { me = (await API.me()).user; } catch (e) {}
  if (await API.isDemo()) $('#demoNote').hidden = false;
  if (!me || !me.isAdmin) {
    $('#deny').hidden = false;
    if (me) $('#denyText').textContent = `Аккаунт «${me.name}» (${me.email || 'id ' + me.id}) не имеет прав администратора.`;
    return;
  }

  $('#me').textContent = `${me.name}${me.email ? ' · ' + me.email : ''}`;
  $('#app').hidden = false;
  $('#admAddOrder').hidden = false;
  $('#statusFilter').insertAdjacentHTML('beforeend', Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join(''));

  let gamesMap = {};
  let fullCatalog = { categories: [], games: [] };
  async function loadCatalog() {
    try {
      fullCatalog = await API.admin.catalog();
      gamesMap = Object.fromEntries(fullCatalog.games.map(g => [g.id, g]));
    } catch {
      try {
        fullCatalog = await (await fetch('catalog.json')).json();
        gamesMap = Object.fromEntries(fullCatalog.games.map(g => [g.id, g]));
      } catch {}
    }
  }
  await loadCatalog();

  // ───────── KPI статистика ─────────
  async function stats() {
    const s = await API.admin.stats();
    const queue = s.pendingFulfill ?? ((s.byStatus?.paid || 0) + (s.byStatus?.processing || 0));
    const qEl = $('#queueCnt');
    if (qEl) { qEl.textContent = queue; qEl.hidden = !queue; }
    const rEl = $('#reqCnt');
    if (rEl) { rEl.textContent = s.gameRequests || 0; rEl.hidden = !(s.gameRequests > 0); }
    const rvEl = $('#rvCnt');
    if (rvEl) { rvEl.textContent = s.unrepliedReviews || 0; rvEl.hidden = !(s.unrepliedReviews > 0); }
    const top = (s.topGames || []).map(g => `<li><span>${esc(gamesMap[g.gameId]?.name || g.gameId)}</span><b>${rub(g.s)}</b></li>`).join('') || '<li class="mut">Пока нет оплат</li>';
    $('#stats').innerHTML = `
      <div class="kpi"><small>Выручка</small><b>${rub(s.revenue)}</b><span>сегодня ${rub(s.revenueToday)}</span></div>
      <div class="kpi"><small>Заказы</small><b>${s.orders}</b><span>сегодня ${s.ordersToday} · <button type="button" class="kpi-link" id="goQueue">ждут выдачи: ${queue}</button></span></div>
      <div class="kpi"><small>Пользователи</small><b>${s.users}</b><span>новых сегодня ${s.usersToday}${s.bannedUsers ? ` · в ЧС: ${s.bannedUsers}` : ''}${s.hiddenGames ? ` · скрыто игр: ${s.hiddenGames}` : ''}</span></div>
      <div class="kpi kpi-top"><small>Топ игр по выручке</small><ul>${top}</ul></div>`;
    const goQ = $('#goQueue');
    if (goQ) goQ.onclick = () => {
      switchTab('orders');
      $('#statusFilter').value = 'queue';
      renderTab();
    };
  }

  // ───────── Вкладки ─────────
  // Товар выдаётся кодом: включено предупреждение о записи экрана или поле заказа — «… для кода».
  const isCodeGame = id => { const g = gamesMap[id]; return !!g && (g.recordWarning || /код/i.test(g.field?.label || '')); };
  let tab = 'orders';
  const expandedGames = new Set();

  function switchTab(next) {
    tab = next;
    $$('.adm-tabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === tab));
    $('#statusFilter').hidden = tab !== 'orders';
    $('#userFilter').hidden = tab !== 'users';
    $('#reviewFilter').hidden = tab !== 'reviews';
    $('#search').hidden = !['orders', 'users', 'catalog', 'requests', 'reviews'].includes(tab);
    $('#search').placeholder = tab === 'catalog' ? 'Поиск игры...' : tab === 'requests' ? 'Поиск: игра, пользователь, email' : tab === 'reviews' ? 'Поиск: отзыв, ответ, имя, email, заказ, игра' : tab === 'users' ? 'Поиск: имя, email, ID, заметка' : 'Поиск: номер, аккаунт, email, ник';
  }

  async function renderTab() {
    const q = $('#search').value.trim();
    const box = $('#table');

    if (tab === 'orders') {
      const { orders } = await API.admin.orders($('#statusFilter').value, q);
      box.innerHTML = `<div class="adm-table">${orders.length ? `<table><thead><tr><th>Заказ</th><th>Товар</th><th>Куда</th><th>Покупатель</th><th>Сумма</th><th>Создан</th><th>Код</th><th>Статус</th></tr></thead><tbody>${orders.map(o => `
        <tr><td class="mono">${esc(o.id)}${o.promoCode ? `<small>🏷 ${esc(o.promoCode)} (−${rub(o.discount)})</small>` : ''}</td>
          <td><div class="gm">${gamesMap[o.gameId] ? `<img src="assets/games/${esc(gamesMap[o.gameId].icon)}" alt="">` : ''}<span>${esc(o.title)}</span></div></td>
          <td class="mono">${esc(o.account)}</td>
          <td><button type="button" class="user-link" data-uid="${o.userId}">${esc(o.userName || '—')}</button><small>${esc(o.userEmail || 'id ' + o.userId)}</small></td>
          <td class="num">${rub(o.amount)}</td>
          <td>${when(o.createdAt)}</td>
          <td class="code-cell">${o.code
            ? `<span class="mono code-mask" title="${esc(o.code)}">${esc(o.code.slice(0, 4))}•••</span>${o.codeRevealedAt
              ? `<small class="ok-t" title="IP ${esc(o.codeRevealIp || '—')} · ${esc(o.codeRevealUa || '')}">открыт ${when(o.codeRevealedAt)}</small>`
              : `<small>не открыт</small><button type="button" class="adm-btn adm-btn-sm" data-code="${esc(o.id)}">Заменить</button>`}`
            : !['paid', 'processing', 'done'].includes(o.status) ? '<small>—</small>'
            : isCodeGame(o.gameId) ? `<button type="button" class="adm-btn adm-btn-sm${o.status === 'done' ? '' : ' adm-btn-accent'}" data-code="${esc(o.id)}">Выдать код</button>`
            : `<button type="button" class="adm-btn adm-btn-sm adm-btn-ghost" data-code="${esc(o.id)}" title="Выдать код вручную">+ код</button>`}</td>
          <td><select class="stsel s-${esc(o.status)}" data-id="${esc(o.id)}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === o.status ? ' selected' : ''}>${v}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">Заказов не найдено.</p>'}</div>`;
      box.querySelectorAll('.stsel').forEach(sel => (sel.onchange = async () => {
        try { await API.admin.setStatus(sel.dataset.id, sel.value); sel.className = 'stsel s-' + sel.value; toast(`${sel.dataset.id}: ${STATUS[sel.value]}`); stats(); }
        catch (e) { toast(e.message); }
      }));
      box.querySelectorAll('[data-uid]').forEach(b => (b.onclick = () => openUserModal(b.dataset.uid)));
      box.querySelectorAll('[data-code]').forEach(b => (b.onclick = async () => {
        const o = orders.find(x => x.id === b.dataset.code);
        const code = prompt(`Код для заказа ${o.id} (${o.title}).\nКлиент увидит его в «Моих покупках» после нажатия «Получить код». Заказ станет «Выполнен».\nПустое поле — убрать код.`, o.code || '');
        if (code === null) return;
        try { await API.admin.setCode(o.id, code); toast(code.trim() ? `${o.id}: код выдан` : `${o.id}: код убран`); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      return;
    }

    if (tab === 'catalog') {
      await loadCatalog();
      const ql = q.toLowerCase();
      const list = fullCatalog.games.filter(g => !ql || (g.name + ' ' + g.cur + ' ' + g.id).toLowerCase().includes(ql));
      box.innerHTML = `<div class="cat-list">${list.map(g => {
        const isOpen = expandedGames.has(g.id);
        const hiddenPkgs = (g.packages || []).filter(p => p.hidden).length;
        const priceRange = g.custom
          ? `Комиссия ${g.custom.fee}% · от ${rub(g.custom.min)} до ${rub(g.custom.max)}`
          : `${(g.packages || []).length - hiddenPkgs}/${(g.packages || []).length} пакетов · от ${rub(Math.min(...(g.packages || [{ price: 0 }]).map(p => p.price)))}`;
        return `<div class="cat-card${g.hidden ? ' is-hidden' : ''}" data-gid="${esc(g.id)}">
          <div class="cat-head">
            <img src="assets/games/${esc(g.icon)}" alt="">
            <div class="cat-info">
              <b>${esc(g.name)}</b> ${g.hidden ? '<span class="adm-pill bad">Скрыта</span>' : '<span class="adm-pill ok">На витрине</span>'} ${g.hasOverride ? '<span class="adm-pill adm-p">изменена</span>' : ''} ${g.recordWarning ? '<span class="adm-pill adm-p" title="Перед открытием кода клиент видит требование записи экрана">🎥 запись экрана</span>' : ''}
              <small>${esc(g.cur)} · ${priceRange}${g.updatedBy ? ` · изм. ${esc(g.updatedBy)}` : ''}</small>
            </div>
            <div class="cat-actions">
              <button type="button" class="adm-btn adm-btn-sm" data-rec-game="${esc(g.id)}" title="Предупреждение о записи экрана и невозврате перед открытием кода">🎥 ${g.recordWarning ? 'Запись: вкл' : 'Запись: выкл'}</button>
              <button type="button" class="adm-btn adm-btn-sm" data-toggle-game="${esc(g.id)}">${g.hidden ? 'Показать' : 'Скрыть'}</button>
              <button type="button" class="adm-btn adm-btn-sm" data-expand-game="${esc(g.id)}">${isOpen ? 'Свернуть цены ▲' : 'Цены и пакеты ▼'}</button>
              ${g.hasOverride ? `<button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-reset-game="${esc(g.id)}">Сброс</button>` : ''}
            </div>
          </div>
          ${isOpen ? `<div class="cat-body">
            ${g.custom ? `<div class="custom-grid">
              <label><span>Комиссия, %</span><input type="number" step="0.5" min="0" max="50" data-cf="fee" value="${g.custom.fee}"></label>
              <label><span>Мин. сумма, ₽</span><input type="number" min="10" max="500000" data-cf="min" value="${g.custom.min}"></label>
              <label><span>Макс. сумма, ₽</span><input type="number" min="100" max="1000000" data-cf="max" value="${g.custom.max}"></label>
            </div>` : `<div class="pkg-grid">${(g.packages || []).map(p => `
              <div class="pkg-row${p.hidden ? ' is-hidden' : ''}" data-pid="${esc(p.id)}">
                <div class="pkg-t"><b>${esc(p.title)}</b><small>база: ${rub(p.basePrice ?? p.price)}</small></div>
                <input class="pkg-price" type="number" min="1" max="1000000" value="${p.price}" aria-label="Цена">
                <button type="button" class="adm-btn adm-btn-sm" data-toggle-pkg>${p.hidden ? 'Скрыт' : 'Виден'}</button>
              </div>`).join('')}</div>`}
            <div class="pkg-save-bar">
              <button type="button" class="adm-btn adm-btn-accent adm-btn-sm" data-save-game="${esc(g.id)}">Сохранить изменения</button>
            </div>
          </div>` : ''}
        </div>`;
      }).join('') || '<p class="empty">Игр не найдено.</p>'}</div>`;

      box.querySelectorAll('[data-toggle-game]').forEach(b => (b.onclick = async () => {
        const gid = b.dataset.toggleGame;
        const g = gamesMap[gid];
        try {
          await API.admin.updateGame(gid, { hidden: !g.hidden });
          toast(`${g.name}: ${!g.hidden ? 'скрыта с сайта' : 'возвращена на сайт'}`);
          stats(); renderTab();
        } catch (e) { toast(e.message); }
      }));
      box.querySelectorAll('[data-rec-game]').forEach(b => (b.onclick = async () => {
        const g = gamesMap[b.dataset.recGame];
        try {
          await API.admin.updateGame(g.id, { recordWarning: !g.recordWarning });
          toast(`${g.name}: предупреждение о записи экрана ${!g.recordWarning ? 'включено' : 'выключено'}`);
          renderTab();
        } catch (e) { toast(e.message); }
      }));
      box.querySelectorAll('[data-expand-game]').forEach(b => (b.onclick = () => {
        const gid = b.dataset.expandGame;
        if (expandedGames.has(gid)) expandedGames.delete(gid); else expandedGames.add(gid);
        renderTab();
      }));
      box.querySelectorAll('[data-reset-game]').forEach(b => (b.onclick = async () => {
        const gid = b.dataset.resetGame;
        if (!confirm(`Сбросить цены и видимость «${gamesMap[gid]?.name}» к базовым?`)) return;
        try { await API.admin.updateGame(gid, { reset: true }); toast('Сброшено к базовым ценам'); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      box.querySelectorAll('[data-toggle-pkg]').forEach(b => (b.onclick = () => {
        const row = b.closest('.pkg-row');
        const nextHidden = !row.classList.contains('is-hidden');
        row.classList.toggle('is-hidden', nextHidden);
        b.textContent = nextHidden ? 'Скрыт' : 'Виден';
      }));
      box.querySelectorAll('[data-save-game]').forEach(b => (b.onclick = async () => {
        const gid = b.dataset.saveGame;
        const card = b.closest('.cat-card');
        const g = gamesMap[gid];
        const body = {};
        if (g.custom) {
          body.custom = {
            fee: Number(card.querySelector('[data-cf="fee"]').value),
            min: Number(card.querySelector('[data-cf="min"]').value),
            max: Number(card.querySelector('[data-cf="max"]').value),
          };
        } else {
          body.packages = {};
          card.querySelectorAll('.pkg-row').forEach(r => {
            body.packages[r.dataset.pid] = {
              price: Number(r.querySelector('.pkg-price').value),
              hidden: r.classList.contains('is-hidden'),
            };
          });
        }
        try { await API.admin.updateGame(gid, body); toast(`Сохранено: ${g.name}`); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      return;
    }

    if (tab === 'users') {
      const { users } = await API.admin.users(q, $('#userFilter').value);
      box.innerHTML = `<div class="adm-table">${users.length ? `<table><thead><tr><th>ID</th><th>Имя</th><th>Email</th><th>Вход</th><th>Заказов</th><th>Потратил</th><th>Регистрация</th><th></th></tr></thead><tbody>${users.map(u => `
        <tr class="clickable" data-open-user="${u.id}">
          <td class="mono">#${u.id}</td>
          <td><b>${esc(u.name)}</b> ${u.isAdmin ? '<span class="adm-pill adm-p">админ</span>' : ''} ${u.isBanned ? '<span class="adm-pill bad">ЧС</span>' : ''}${u.adminNote ? `<small>📝 ${esc(u.adminNote.slice(0, 50))}</small>` : ''}</td>
          <td>${esc(u.email || '—')}</td>
          <td>${(u.providers.length ? u.providers.map(p => PROV[p] || p) : ['Email']).map(p => `<span class="adm-pill">${esc(p)}</span>`).join(' ')}</td>
          <td class="num">${u.orders}</td>
          <td class="num">${rub(u.spent)}</td>
          <td>${when(u.createdAt)}</td>
          <td><button type="button" class="adm-btn adm-btn-sm">Карточка</button></td>
        </tr>`).join('')}</tbody></table>`
        : '<p class="empty">Пользователей не найдено.</p>'}</div>`;
      box.querySelectorAll('[data-open-user]').forEach(tr => (tr.onclick = () => openUserModal(tr.dataset.openUser)));
      return;
    }

    if (tab === 'promos') {
      const { promos } = await API.admin.promos();
      box.innerHTML = `
        <form class="adm-panel promo-form" id="promoForm">
          <label><span>Код</span><input id="prCode" placeholder="SALE10" maxlength="24" required></label>
          <label><span>Тип</span><select id="prType"><option value="percent">Скидка %</option><option value="fixed">Скидка ₽</option></select></label>
          <label><span>Размер</span><input id="prVal" type="number" min="1" value="10" required></label>
          <label><span>От суммы, ₽</span><input id="prMin" type="number" min="0" value="0"></label>
          <label><span>Лимит (пусто = ∞)</span><input id="prMax" type="number" min="1" placeholder="∞"></label>
          <button type="submit" class="adm-btn adm-btn-accent" style="height:40px">Создать</button>
        </form>
        <div class="adm-table">${promos.length ? `<table><thead><tr><th>Код</th><th>Скидка</th><th>Условия</th><th>Использований</th><th>Статус</th><th></th></tr></thead><tbody>${promos.map(p => `
          <tr>
            <td class="mono"><b>${esc(p.code)}</b></td>
            <td><b>${p.type === 'percent' ? p.value + '%' : rub(p.value)}</b></td>
            <td>${p.min_amount ? 'от ' + rub(p.min_amount) : 'любая сумма'}</td>
            <td class="mono">${p.uses}${p.max_uses ? ' / ' + p.max_uses : ' / ∞'}</td>
            <td>${p.active ? '<span class="adm-pill ok">Активен</span>' : '<span class="adm-pill bad">Выкл</span>'}</td>
            <td style="text-align:right;white-space:nowrap">
              <button type="button" class="adm-btn adm-btn-sm" data-ptog="${esc(p.code)}">${p.active ? 'Выкл' : 'Вкл'}</button>
              <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-pdel="${esc(p.code)}">Удалить</button>
            </td>
          </tr>`).join('')}</tbody></table>`
          : '<p class="empty">Промокодов пока нет. Создайте первый выше.</p>'}</div>`;
      $('#promoForm').onsubmit = async e => {
        e.preventDefault();
        try {
          await API.admin.savePromo({
            action: 'create', code: $('#prCode').value, type: $('#prType').value,
            value: Number($('#prVal').value), minAmount: Number($('#prMin').value || 0),
            maxUses: $('#prMax').value ? Number($('#prMax').value) : null,
          });
          toast('Промокод сохранён'); renderTab();
        } catch (ex) { toast(ex.message); }
      };
      box.querySelectorAll('[data-ptog]').forEach(b => (b.onclick = async () => {
        try { await API.admin.savePromo({ action: 'toggle', code: b.dataset.ptog }); renderTab(); } catch (e) { toast(e.message); }
      }));
      box.querySelectorAll('[data-pdel]').forEach(b => (b.onclick = async () => {
        if (!confirm(`Удалить промокод ${b.dataset.pdel}?`)) return;
        try { await API.admin.savePromo({ action: 'delete', code: b.dataset.pdel }); toast('Удалён'); renderTab(); } catch (e) { toast(e.message); }
      }));
      return;
    }

    if (tab === 'broadcast') {
      const info = await API.admin.broadcastCount();
      box.innerHTML = `
        <form class="adm-panel" id="bcForm">
          <h3>Рассылка в Telegram (@vaigame_bot)</h3>
          <p class="mut" style="font-size:14px;margin-bottom:12px">Получателей в базе бота: <b>${info.count}</b>. Поддерживается HTML-разметка (<code>&lt;b&gt;</code>, <code>&lt;code&gt;</code>, <code>&lt;a href="..."&gt;</code>).</p>
          <textarea class="bc-area" id="bcText" placeholder="Например: 🔥 Скидка 10% на Roblox по промокоду SALE10 — только до конца недели!"></textarea>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:12px;flex-wrap:wrap">
            <span class="mut" id="bcRes" style="font-size:13.5px"></span>
            <button type="submit" class="adm-btn adm-btn-accent" id="bcBtn"${!info.count || !info.botEnabled ? ' disabled' : ''}>Отправить рассылку (${info.count})</button>
          </div>
        </form>`;
      $('#bcForm').onsubmit = async e => {
        e.preventDefault();
        const text = $('#bcText').value.trim();
        if (!text) return toast('Введите текст рассылки');
        if (!confirm(`Отправить сообщение ${info.count} пользователям в Telegram?`)) return;
        const btn = $('#bcBtn'); btn.disabled = true; btn.textContent = 'Отправляем...';
        try {
          const r = await API.admin.broadcast(text);
          $('#bcRes').textContent = `Готово: доставлено ${r.sent} из ${r.total}${r.failed ? `, ошибок: ${r.failed}` : ''}.`;
          toast(`Доставлено: ${r.sent}/${r.total}`);
          $('#bcText').value = '';
        } catch (ex) { toast(ex.message); }
        btn.disabled = false; btn.textContent = `Отправить рассылку (${info.count})`;
      };
      return;
    }

    if (tab === 'reviews') {
      const { reviews } = await API.admin.reviews(q, $('#reviewFilter').value);
      const st = n => '★'.repeat(n) + '<i>' + '★'.repeat(5 - n) + '</i>';
      box.innerHTML = `<div class="adm-table">${reviews.length ? `<table><thead><tr><th>Дата</th><th>Оценка</th><th>Отзыв и ответ</th><th>Товар / заказ</th><th>Автор</th><th></th></tr></thead><tbody>${reviews.map(r => `
        <tr${r.hidden ? ' class="row-muted"' : ''}>
          <td>${when(r.createdAt)}${r.edited ? '<small>изменён</small>' : ''}</td>
          <td class="rv-st">${st(r.rating)}</td>
          <td class="rv-txt">
            <div>${r.text ? esc(r.text) : '<small>без комментария</small>'}${r.hidden ? ' <span class="adm-pill bad">скрыт</span>' : ''}</div>
            ${r.reply ? `<div class="adm-rv-reply">
              <div class="adm-rv-reply-head">
                <img src="assets/icon.svg" alt="" width="16" height="16">
                <b>Vaigame</b><span class="adm-pill adm-p">Модератор</span>
                <small>${when(r.reply.at)}${r.replyBy ? ` · ${esc(r.replyBy)}` : ''}</small>
              </div>
              <div class="adm-rv-reply-txt">${esc(r.reply.text)}</div>
            </div>` : ''}
          </td>
          <td>${esc(gamesMap[r.gameId]?.name || r.gameId)}<small class="mono">${esc(r.orderId)}</small></td>
          <td><button type="button" class="user-link" data-uid="${r.userId}">${esc(r.userName)}</button><small>${esc(r.userEmail || 'id ' + r.userId)}</small></td>
          <td style="text-align:right">
            <div class="rv-actions">
              <button type="button" class="adm-btn adm-btn-sm${r.reply ? '' : ' adm-btn-accent'}" data-rv-reply="${r.id}">${r.reply ? 'Изменить ответ' : 'Ответить'}</button>
              <button type="button" class="adm-btn adm-btn-sm" data-rv-hide="${r.id}" data-hidden="${r.hidden ? 1 : 0}">${r.hidden ? 'Показать' : 'Скрыть'}</button>
              <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-rv-del="${r.id}">Удалить</button>
            </div>
          </td>
        </tr>`).join('')}</tbody></table>`
        : '<p class="empty">Отзывов по этому фильтру нет. Покупатели оставляют их в «Моих покупках» после выполнения заказа.</p>'}</div>`;
      box.querySelectorAll('[data-uid]').forEach(b => (b.onclick = () => openUserModal(b.dataset.uid)));
      box.querySelectorAll('[data-rv-reply]').forEach(b => (b.onclick = () => {
        const rv = reviews.find(x => String(x.id) === String(b.dataset.rvReply));
        if (rv) openReviewReplyModal(rv);
      }));
      box.querySelectorAll('[data-rv-hide]').forEach(b => (b.onclick = async () => {
        const hide = b.dataset.hidden !== '1';
        try { await API.admin.updateReview(b.dataset.rvHide, { hidden: hide }); toast(hide ? 'Отзыв скрыт с сайта' : 'Отзыв снова виден'); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      box.querySelectorAll('[data-rv-del]').forEach(b => (b.onclick = async () => {
        if (!confirm('Удалить отзыв навсегда? Покупатель сможет оставить новый.')) return;
        try { await API.admin.updateReview(b.dataset.rvDel, { delete: true }); toast('Отзыв удалён'); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      return;
    }

    if (tab === 'requests') {
      const { top, items } = await API.admin.gameRequests(q);
      box.innerHTML = `
        <div class="adm-panel" style="padding:18px 20px">
          <h3>Топ запрашиваемых игр (${top.length})</h3>
          <div class="adm-table" style="margin-top:10px">${top.length ? `<table><thead><tr><th>Игра / сервис</th><th>Запросов</th><th>Уникальных юзеров</th><th>Последний запрос</th><th></th></tr></thead><tbody>${top.map(r => `
            <tr>
              <td><b>${esc(r.displayQuery)}</b><small class="mono">${esc(r.normalizedQuery)}</small></td>
              <td class="num"><span class="adm-pill adm-p">${r.count}</span></td>
              <td class="num">${r.uniqueUsers}</td>
              <td>${when(r.lastAt)}</td>
              <td style="text-align:right"><button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-clear-req="${esc(r.normalizedQuery)}">Очистить</button></td>
            </tr>`).join('')}</tbody></table>`
            : '<p class="empty">Запросов на новые игры пока нет.</p>'}</div>
        </div>
        <div class="adm-panel" style="padding:18px 20px">
          <h3>Все запросы (${items.length})</h3>
          <div class="adm-table" style="margin-top:10px">${items.length ? `<table><thead><tr><th>Время</th><th>Игра / сервис</th><th>Пользователь</th><th></th></tr></thead><tbody>${items.map(r => `
            <tr>
              <td class="mono">${when(r.createdAt)}</td>
              <td><b>${esc(r.query)}</b></td>
              <td><button type="button" class="user-link" data-uid="${r.userId}">${esc(r.userName || '—')}</button><small>${esc(r.userEmail || 'id ' + r.userId)}</small></td>
              <td style="text-align:right"><button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-del-req="${r.id}">Удалить</button></td>
            </tr>`).join('')}</tbody></table>`
            : '<p class="empty">Пока пусто.</p>'}</div>
        </div>`;
      box.querySelectorAll('[data-uid]').forEach(b => (b.onclick = () => openUserModal(b.dataset.uid)));
      box.querySelectorAll('[data-clear-req]').forEach(b => (b.onclick = async () => {
        const norm = b.dataset.clearReq;
        if (!confirm(`Удалить все запросы для «${norm}»?`)) return;
        try { await API.admin.deleteGameRequest({ normalizedQuery: norm }); toast('Запросы очищены'); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      box.querySelectorAll('[data-del-req]').forEach(b => (b.onclick = async () => {
        try { await API.admin.deleteGameRequest({ id: Number(b.dataset.delReq) }); toast('Запрос удалён'); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      return;
    }

    if (tab === 'logs') {
      const { logs } = await API.admin.logs();
      box.innerHTML = `<div class="adm-table">${logs.length ? `<table><thead><tr><th>Время</th><th>Админ</th><th>Действие</th><th>Объект</th><th>Детали</th></tr></thead><tbody>${logs.map(l => `
        <tr><td class="mono">${when(l.created_at)}</td><td><b>${esc(l.admin_name)}</b></td><td class="mono">${esc(l.action)}</td><td class="mono">${esc(l.target || '—')}</td><td>${esc(l.details || '—')}</td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">Действий пока не записано.</p>'}</div>`;
    }
  }

  // ───────── Карточка пользователя ─────────
  async function openUserModal(uid) {
    const modal = $('#userModal');
    const body = $('#userModalBody');
    body.innerHTML = '<p class="empty">Загрузка профиля...</p>';
    modal.hidden = false;
    try {
      const { user: u } = await API.admin.userDetail(uid);
      const initial = (u.name || '?').trim()[0]?.toUpperCase() || '?';
      body.innerHTML = `
        <button type="button" class="icon-btn x" data-close aria-label="Закрыть">✕</button>
        <div class="u-head">
          <span class="ava">${esc(initial)}</span>
          <div>
            <h2>${esc(u.name)} <span class="mono" style="font-size:15px;color:var(--muted)">#${u.id}</span></h2>
            <p class="sub-t" style="margin-top:2px">${esc(u.email || 'Без email')} ${u.isAdmin ? '· <span class="adm-pill adm-p">Админ</span>' : ''} ${u.isBanned ? '· <span class="adm-pill bad">В чёрном списке</span>' : ''}</p>
          </div>
        </div>
        <div class="u-meta">
          <div class="u-stat"><small>Заказов</small><b>${u.stats.totalOrders}</b></div>
          <div class="u-stat"><small>Оплачено</small><b>${u.stats.paidOrders}</b></div>
          <div class="u-stat"><small>Потратил</small><b>${rub(u.stats.spent)}</b></div>
          <div class="u-stat"><small>Средний чек</small><b>${rub(u.stats.avgCheck)}</b></div>
        </div>
        <div class="u-grid">
          <div class="u-box">
            <h4>Данные и привязки</h4>
            <p>Регистрация: <b>${when(u.createdAt)}</b></p>
            <p style="margin-top:4px">Активность: <b>${when(u.lastSeenAt)}</b></p>
            <p style="margin-top:4px">Пароль: <b>${u.hasPassword ? 'задан' : 'только соцсети'}</b> · Сессий: <b>${u.activeSessions}</b></p>
            <div style="margin-top:8px;display:flex;flex-direction:column;gap:4px">
              ${u.identities.length ? u.identities.map(i => `<div><span class="adm-pill">${esc(PROV[i.provider] || i.provider)}</span> <span class="mono">${esc(i.subject)}</span></div>`).join('') : '<span class="mut">Соцсети не привязаны</span>'}
            </div>
          </div>
          <div class="u-box">
            <h4>Заметка админа</h4>
            <textarea id="uNote" placeholder="Комментарий по клиенту (виден только админам)...">${esc(u.adminNote)}</textarea>
            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
              <button type="button" class="adm-btn adm-btn-accent adm-btn-sm" id="uSaveNote">Сохранить заметку</button>
              <button type="button" class="adm-btn adm-btn-sm" id="uAddOrd">+ Добавить заказ</button>
              ${u.id !== me.id ? `<button type="button" class="adm-btn adm-btn-sm" id="uToggleAdm">${u.isAdmin ? 'Снять админа' : 'Сделать админом'}</button>` : ''}
            </div>
          </div>
        </div>
        ${u.id !== me.id ? `<div class="u-box" style="margin-bottom:12px">
          <h4>Чёрный список</h4>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input type="text" id="uBanReason" placeholder="Причина блокировки (необязательно)" value="${esc(u.banReason)}" style="flex:1;min-width:180px">
            <button type="button" class="adm-btn adm-btn-sm ${u.isBanned ? '' : 'adm-btn-danger'}" id="uToggleBan">${u.isBanned ? 'Разблокировать' : 'Заблокировать'}</button>
          </div>
        </div>` : ''}
        <h3 style="font-size:15px;margin-top:12px">История заказов (${u.orders.length})</h3>
        <div class="u-orders">${u.orders.length ? `<table><thead><tr><th>Заказ</th><th>Товар</th><th>Аккаунт</th><th>Сумма</th><th>Дата</th><th>Статус</th></tr></thead><tbody>${u.orders.map(o => `
          <tr>
            <td class="mono">${esc(o.id)}</td>
            <td>${esc(o.title)}</td>
            <td class="mono">${esc(o.account)}</td>
            <td class="mono"><b>${rub(o.amount)}</b></td>
            <td>${when(o.createdAt)}</td>
            <td><select class="stsel s-${esc(o.status)}" data-ust="${esc(o.id)}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === o.status ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
          </tr>`).join('')}</tbody></table>` : '<p class="empty">Заказов пока нет.</p>'}</div>`;

      $('#uSaveNote').onclick = async () => {
        try { await API.admin.updateUser(u.id, { adminNote: $('#uNote').value }); toast('Заметка сохранена'); renderTab(); }
        catch (e) { toast(e.message); }
      };
      $('#uAddOrd').onclick = () => { modal.hidden = true; openAddOrderModal(u.id); };
      if ($('#uToggleAdm')) $('#uToggleAdm').onclick = async () => {
        if (!confirm(`${u.isAdmin ? 'Снять права админа с' : 'Сделать админом'} ${u.name}?`)) return;
        try { await API.admin.updateUser(u.id, { isAdmin: !u.isAdmin }); toast('Обновлено'); openUserModal(u.id); renderTab(); }
        catch (e) { toast(e.message); }
      };
      if ($('#uToggleBan')) $('#uToggleBan').onclick = async () => {
        try {
          await API.admin.updateUser(u.id, { isBanned: !u.isBanned, banReason: $('#uBanReason').value });
          toast(!u.isBanned ? 'Пользователь добавлен в чёрный список' : 'Пользователь разблокирован');
          openUserModal(u.id); stats(); renderTab();
        } catch (e) { toast(e.message); }
      };
      body.querySelectorAll('[data-ust]').forEach(sel => (sel.onchange = async () => {
        try { await API.admin.setStatus(sel.dataset.ust, sel.value); sel.className = 'stsel s-' + sel.value; toast(`${sel.dataset.ust}: ${STATUS[sel.value]}`); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
    } catch (e) {
      body.innerHTML = `<button type="button" class="icon-btn x" data-close>✕</button><p class="empty">${esc(e.message)}</p>`;
    }
  }

  // ───────── Ручное добавление заказа ─────────
  async function openAddOrderModal(preselectUserId) {
    $('#aoErr').hidden = true;
    const { users } = await API.admin.users('', '');
    $('#aoUser').innerHTML = users.map(u => `<option value="${u.id}"${String(u.id) === String(preselectUserId) ? ' selected' : ''}>#${u.id} · ${esc(u.name)}${u.email ? ' (' + esc(u.email) + ')' : ''}</option>`).join('');
    $('#aoGame').innerHTML = fullCatalog.games.filter(g => !g.partner).map(g => `<option value="${esc(g.id)}">${esc(g.name)}${g.hidden ? ' (скрыта)' : ''}</option>`).join('');
    const syncPkgs = () => {
      const g = gamesMap[$('#aoGame').value];
      if (!g || g.custom || !(g.packages && g.packages.length)) {
        $('#aoPkgRow').hidden = true;
        $('#aoPkg').innerHTML = '';
        $('#aoAmount').value = 1000;
      } else {
        $('#aoPkgRow').hidden = false;
        $('#aoPkg').innerHTML = g.packages.map(p => `<option value="${esc(p.id)}" data-price="${p.price}">${esc(p.title)} — ${rub(p.price)}</option>`).join('');
        $('#aoAmount').value = g.packages[0].price;
      }
      if (g?.field?.placeholder) $('#aoAccount').placeholder = g.field.placeholder;
    };
    $('#aoGame').onchange = syncPkgs;
    $('#aoPkg').onchange = () => {
      const opt = $('#aoPkg').selectedOptions[0];
      if (opt?.dataset.price) $('#aoAmount').value = opt.dataset.price;
    };
    syncPkgs();
    $('#aoAccount').value = '';
    $('#addOrderModal').hidden = false;
  }
  $('#admAddOrder').onclick = () => openAddOrderModal();
  $('#addOrderForm').onsubmit = async e => {
    e.preventDefault();
    const err = $('#aoErr'); err.hidden = true;
    try {
      const r = await API.admin.createOrder({
        userId: Number($('#aoUser').value),
        gameId: $('#aoGame').value,
        packageId: $('#aoPkgRow').hidden ? null : $('#aoPkg').value,
        amount: Number($('#aoAmount').value),
        account: $('#aoAccount').value,
        status: $('#aoStatus').value,
      });
      $('#addOrderModal').hidden = true;
      toast(`Создан заказ ${r.order.id}`);
      stats(); renderTab();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  };

  // ───────── Ответ модератора на отзыв ─────────
  let replyReview = null;
  const syncRrCnt = () => { $('#rrCnt').textContent = `${$('#rrText').value.length} / 1000`; };
  $('#rrText').addEventListener('input', () => { syncRrCnt(); $('#rrErr').hidden = true; });

  function openReviewReplyModal(r) {
    replyReview = r;
    const gameName = gamesMap[r.gameId]?.name || r.gameId;
    $('#rrMeta').textContent = `${'★'.repeat(r.rating)} · ${r.userName} · ${gameName} (${r.orderId})`;
    const qEl = $('#rrQuote');
    qEl.textContent = r.text || 'Оценка без комментария';
    qEl.classList.toggle('is-empty', !r.text);
    $('#rrText').value = r.reply?.text || '';
    syncRrCnt();
    $('#rrErr').hidden = true;
    $('#rrDel').hidden = !r.reply;
    $('#rrSubmit').textContent = r.reply ? 'Сохранить ответ' : 'Опубликовать ответ';
    $('#reviewReplyModal').hidden = false;
    setTimeout(() => $('#rrText').focus(), 30);
  }

  $('#reviewReplyForm').onsubmit = async e => {
    e.preventDefault();
    if (!replyReview) return;
    const err = $('#rrErr'); err.hidden = true;
    const text = $('#rrText').value.trim();
    if (!text) { err.textContent = 'Напишите текст ответа.'; err.hidden = false; return; }
    const btn = $('#rrSubmit'); btn.disabled = true;
    try {
      const hadReply = !!replyReview.reply;
      await API.admin.updateReview(replyReview.id, { reply: text });
      $('#reviewReplyModal').hidden = true;
      toast(hadReply ? 'Ответ модератора обновлён' : 'Ответ модератора опубликован');
      stats(); renderTab();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    btn.disabled = false;
  };

  $('#rrDel').onclick = async () => {
    if (!replyReview || !confirm('Удалить ответ модератора с этого отзыва?')) return;
    const err = $('#rrErr'); err.hidden = true;
    const btn = $('#rrDel'); btn.disabled = true;
    try {
      await API.admin.updateReview(replyReview.id, { reply: '' });
      $('#reviewReplyModal').hidden = true;
      toast('Ответ модератора удалён');
      stats(); renderTab();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    btn.disabled = false;
  };

  // Модалки: закрытие по фону, крестику и Escape
  $$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) m.hidden = true; }));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.modal').forEach(m => (m.hidden = true)); });

  // События навигации и фильтров
  $$('.adm-tabs button').forEach(b => (b.onclick = () => { switchTab(b.dataset.tab); renderTab(); }));
  let searchT;
  $('#search').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(renderTab, 220); });
  $('#statusFilter').onchange = renderTab;
  $('#userFilter').onchange = renderTab;
  $('#reviewFilter').onchange = renderTab;
  $('#admRefresh').onclick = () => { stats(); renderTab(); toast('Обновлено'); };

  await Promise.all([stats(), renderTab()]);
  setInterval(() => {
    if (!document.hidden && (tab === 'orders' || tab === 'users') && $('#userModal').hidden && $('#addOrderModal').hidden && $('#reviewReplyModal').hidden && !document.activeElement?.classList.contains('stsel')) {
      stats(); renderTab();
    }
  }, 15000);
})();
