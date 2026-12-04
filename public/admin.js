// Админка Vaigame: статистика, заказы со сменой статуса, пользователи.
(async function () {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rub = n => Number(n || 0).toLocaleString('ru-RU') + ' ₽';
  const when = s => { if (!s) return '—'; const d = new Date(/Z|T/.test(s) ? s : s.replace(' ', 'T') + 'Z'); return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
  const STATUS = { pending: 'Ждёт оплаты', paid: 'Оплачен', processing: 'Выдаётся', done: 'Выполнен', canceled: 'Отменён', refunded: 'Возврат' };
  const PROV = { google: 'Google', discord: 'Discord', steam: 'Steam', telegram: 'Telegram' };
  let toastT;
  const toast = t => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 2600); };
  const themeBtn = $('#admTheme');
  if (themeBtn) themeBtn.onclick = () => window.__setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');

  let games = {};
  try { (await (await fetch('catalog.json?v=1796403931')).json()).games.forEach(g => (games[g.id] = g)); } catch (e) {}

  let me = null;
  try { me = (await API.me()).user; } catch (e) {}
  if (await API.isDemo()) $('#demoNote').hidden = false;
  if (!me || !me.isAdmin) {
    $('#deny').hidden = false;
    if (me) $('#denyText').textContent = `Аккаунт «${me.name}» не администратор. Назначить: node server.js make-admin ${me.email || me.id}`;
    return;
  }
  $('#me').textContent = me.name;
  $('#app').hidden = false;
  $('#statusFilter').insertAdjacentHTML('beforeend', Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join(''));

  async function stats() {
    const s = await API.admin.stats();
    const top = (s.topGames || []).map(g => `<li><span>${esc(games[g.gameId]?.name || g.gameId)}</span><b>${rub(g.s)}</b></li>`).join('') || '<li class="mut">Пока нет оплат</li>';
    $('#stats').innerHTML = `
      <div class="kpi"><small>Выручка</small><b>${rub(s.revenue)}</b><span>сегодня ${rub(s.revenueToday)}</span></div>
      <div class="kpi"><small>Заказы</small><b>${s.orders}</b><span>сегодня ${s.ordersToday} · ждут оплаты ${s.byStatus.pending || 0} · выдаются ${(s.byStatus.paid || 0) + (s.byStatus.processing || 0)}</span></div>
      <div class="kpi"><small>Пользователи</small><b>${s.users}</b><span>новых сегодня ${s.usersToday}</span></div>
      <div class="kpi kpi-top"><small>Топ игр по выручке</small><ul>${top}</ul></div>`;
  }

  let tab = 'orders';
  async function table() {
    const q = $('#search').value.trim();
    $('#statusFilter').hidden = tab !== 'orders';
    if (tab === 'orders') {
      const { orders } = await API.admin.orders($('#statusFilter').value, q);
      $('#table').innerHTML = orders.length ? `<table><thead><tr><th>Заказ</th><th>Товар</th><th>Куда</th><th>Покупатель</th><th>Сумма</th><th>Создан</th><th>Статус</th></tr></thead><tbody>${orders.map(o => `
        <tr><td class="mono">${esc(o.id)}</td>
          <td><div class="gm">${games[o.gameId] ? `<img src="assets/games/${esc(games[o.gameId].icon)}" alt="">` : ''}<span>${esc(o.title)}</span></div></td>
          <td class="mono">${esc(o.account)}</td>
          <td>${esc(o.userName || '—')}<small>${esc(o.userEmail || 'id ' + o.userId)}</small></td>
          <td class="num">${rub(o.amount)}</td>
          <td>${when(o.createdAt)}</td>
          <td><select class="stsel s-${esc(o.status)}" data-id="${esc(o.id)}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === o.status ? ' selected' : ''}>${v}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">Заказов не найдено.</p>';
      $$('.stsel').forEach(sel => (sel.onchange = async () => {
        try { await API.admin.setStatus(sel.dataset.id, sel.value); sel.className = 'stsel s-' + sel.value; toast(`${sel.dataset.id}: ${STATUS[sel.value]}`); stats(); }
        catch (e) { toast(e.message); }
      }));
    } else {
      const { users } = await API.admin.users(q);
      $('#table').innerHTML = users.length ? `<table><thead><tr><th>ID</th><th>Имя</th><th>Email</th><th>Вход</th><th>Заказов</th><th>Потратил</th><th>Регистрация</th></tr></thead><tbody>${users.map(u => `
        <tr><td class="mono">${u.id}</td><td>${esc(u.name)}${u.isAdmin ? ' <span class="adm-pill">админ</span>' : ''}</td><td>${esc(u.email || '—')}</td>
          <td>${(u.providers.length ? u.providers.map(p => PROV[p] || p) : ['Email']).map(p => `<span class="adm-pill">${esc(p)}</span>`).join(' ')}</td>
          <td class="num">${u.orders}</td><td class="num">${rub(u.spent)}</td><td>${when(u.createdAt)}</td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">Пользователей не найдено.</p>';
    }
  }

  $$('.adm-tabs button').forEach(b => (b.onclick = () => {
    tab = b.dataset.tab;
    $$('.adm-tabs button').forEach(x => x.classList.toggle('on', x === b));
    table();
  }));
  let t;
  $('#search').addEventListener('input', () => { clearTimeout(t); t = setTimeout(table, 250); });
  $('#statusFilter').onchange = table;

  await Promise.all([stats(), table()]);
  // Автообновление, пока вкладка открыта и никто не меняет статус прямо сейчас.
  setInterval(() => { if (!document.hidden && !document.activeElement?.classList.contains('stsel')) { stats(); table(); } }, 15000);
})();
