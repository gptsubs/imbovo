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
  const SUP_ST = { creating: 'создаём заказ', pending: 'в очереди', processing: 'выполняет', completed: 'выдал', failed: 'ошибка', cancelled: 'отменил', refunded: 'вернул деньги', error: 'не закуплен' };
  const SUP_CLS = { completed: 'ok', failed: 'bad', cancelled: 'bad', refunded: 'bad', error: 'bad' };
  const usd = n => n == null ? '—' : '$' + Number(n).toFixed(Number(n) < 1 ? 4 : 2);
  const PAY_L = { SBP: 'СБП', CARD: 'карта', CRYPTO: 'USDT', BALANCE: 'баланс' };
  // События безопасности в журнале
  const SEC_EV = {
    'security.admin.login': '🔐 вход на сайт', 'security.admin.2fa': '🔐 вход в админку по коду', 'security.2fa.on': '🔐 подключено приложение',
    'security.2fa.fail': '⚠️ неверный код админки', 'security.2fa.backup': '🔐 новые резервные коды', 'security.admin.pw_locked': '⚠️ подбор пароля: вход закрыт',
    'security.admin.session_end': '🔐 завершён сеанс', 'security.admin.sessions_end_all': '🔐 выход на других устройствах', 'security.2fa.reset_cli': '🔐 сброс кода (сервер)',
    // Действия админов
    'order.status': 'статус заказа', 'order.code': 'код к заказу', 'order.create': 'заказ вручную', 'order.supplier': 'закупка у поставщика',
    'user.balance': 'баланс покупателя', 'user.update': 'изменён покупатель', 'user.sessions_end': 'покупатель разлогинен',
    'game.create': 'добавлена игра', 'game.update': 'изменена игра', 'game.delete': 'удалена игра',
    'catalog.update': 'изменён каталог', 'catalog.manual': 'товар вручную', 'catalog.reset': 'сброс каталога', 'catalog.record_warning': 'предупреждение каталога',
    'promo.create': 'новый промокод', 'promo.toggle': 'промокод вкл/выкл', 'promo.delete': 'удалён промокод',
    'review.hide': 'отзыв скрыт/показан', 'review.delete': 'удалён отзыв', 'review.reply.delete': 'удалён ответ на отзыв',
    'request.clear': 'заявки очищены', 'request.delete': 'удалена заявка', 'broadcast': 'рассылка',
    'suppliers.auto': 'автозакуп вкл/выкл', 'suppliers.pick': 'поставщик товара', 'suppliers.data': 'данные от поставщика', 'suppliers.markup': 'наценка', 'suppliers.settings': 'настройки поставщика',
    'ref.settings': 'рефералы: условия', 'ref.payout': 'рефералы: выплата', 'ref.reject': 'рефералы: отказ в выводе', 'user.ref': 'рефералы: пользователь',
  };
  // Операции по балансу покупателя
  const TXL = { topup: 'Пополнение', order: 'Оплата заказа', refund: 'Возврат за заказ', admin: 'Изменение админом', referral: 'С реферального баланса' };
  // «Пригласи друга»: операции по реферальному балансу, статусы заявок на вывод, отметки «похоже на самого себя».
  const RTXL = { reward: 'Начисление', reversal: 'Отмена начисления', transfer: 'На баланс сайта', withdraw: 'Заявка на вывод', withdraw_back: 'Возврат по заявке', admin: 'Изменение админом' };
  const WDL = { pending: 'Новая', processing: 'В работе', paid: 'Выплачено', rejected: 'Отклонено', canceled: 'Отменил пользователь' };
  const WDC = { pending: 'adm-p', processing: 'adm-p', paid: 'ok', rejected: 'bad', canceled: '' };
  const FLAGL = { same_browser: 'тот же браузер', same_account: 'тот же аккаунт в игре', same_ip: 'тот же IP' };
  const FLAGT = {
    same_browser: 'Друг зарегистрировался в браузере, где входил пригласивший, — возможно, это он сам',
    same_account: 'Друг покупал на тот же аккаунт в игре, на который покупал пригласивший, — возможно, это он сам',
    same_ip: 'Друг зарегистрировался с IP-адреса, с которого заходил пригласивший: общий Wi-Fi или это он сам',
  };
  const VIAL = { link: 'по ссылке', code: 'по коду' };
  const flagPill = f => f ? `<span class="adm-pill bad" title="${FLAGT[f] || ''}">${FLAGL[f] || f}</span>` : '';
  const flagsCell = f => !f || !(f.browser || f.acct || f.ip) ? '<span class="mut">—</span>'
    : [f.browser ? `<span class="adm-pill bad" title="${FLAGT.same_browser}">браузер: ${f.browser}</span>` : '',
      f.acct ? `<span class="adm-pill bad" title="${FLAGT.same_account}">аккаунт в игре: ${f.acct}</span>` : '',
      f.ip ? `<span class="adm-pill bad" title="${FLAGT.same_ip}">IP: ${f.ip}</span>` : ''].join(' ');
  const newKey = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  // Ключ начисления — «заказ:N»: N > 1, если заказ вернули и он снова стал выполненным. Ключ заявки или правки — как есть.
  const refLabel = h => ['reward', 'reversal'].includes(h.kind) ? h.ref.replace(/:(\d+)$/, (m, n) => n === '1' ? '' : ` (${n}-е начисление)`) : h.ref.startsWith('adm-') ? '' : h.ref;
  // Смена статуса: при отмене заказа, оплаченного с баланса, сервер возвращает деньги на баланс.
  // Отмена, пока идёт закупка у поставщика или после того, как покупатель открыл код, — только после подтверждения.
  const setOrderStatus = async (id, st) => {
    try { return await API.admin.setStatus(id, st); }
    catch (e) {
      if (e.code !== 'CONFIRM') throw e;
      if (!confirm(`${id}: ${e.message}\n\nВсё равно сменить статус на «${STATUS[st]}»?`)) throw new Error('Статус не изменён');
      return API.admin.setStatus(id, st, true);
    }
  };
  // Ключ операции с балансом: повтор после обрыва связи с той же суммой и причиной не начислит второй раз.
  let balPending = null;
  // «Ждёт оплаты» — только у неоплаченного заказа: вернуть в него нельзя (сервер такой переход тоже не примет).
  const stOptions = cur => Object.entries(STATUS).filter(([k]) => k !== 'pending' || cur === 'pending')
    .map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${v}</option>`).join('');
  const statusToast = (id, st, r) => toast(`${id}: ${STATUS[st]}${r && r.refunded ? ` · ${rub(r.refunded)} вернули на баланс` : ''}`);
  const gIcon = g => g?.iconUrl || (g?.icon ? 'assets/games/' + g.icon : 'assets/icon.svg');
  const pct = n => String(Math.round(Number(n) * 100) / 100).replace('.', ',') + '%';
  const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };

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

  // ───────── Вход в админку: код из приложения-аутентификатора ─────────
  // Без кода админ на сервере — обычный покупатель. Код подтверждает этот браузер в этой сети на 12 часов.
  // Если права закончились посреди работы (сменилась сеть, прошло 12 часов), окно кода появится снова,
  // а действие, на котором это случилось, повторится само после ввода кода.
  const gate = $('#gate'), gateBody = $('#gateBody');
  const fmtKey = k => k.replace(/(.{4})/g, '$1 ').trim();
  async function adminGate() {
    let st;
    try { st = await API.admin.tfa(); } catch (e) { gateBody.innerHTML = `<h1>Нет доступа</h1><p>${esc(e.message)}</p>`; gate.hidden = false; return false; }
    if (st.active) return true;
    const appWas = !$('#app').hidden;
    $('#app').hidden = true;
    gate.hidden = false;
    const ok = await new Promise(resolve => (st.enabled ? gateVerify : st.canSetup ? gateSetup : gateReauth)(resolve, st));
    gate.hidden = true;
    $('#app').hidden = !appWas;
    return ok;
  }
  function codeForm(btnText, onCode) {
    return {
      html: `<form id="gateForm" novalidate><input class="adm-input gate-code" id="gateCode" inputmode="numeric" autocomplete="one-time-code" maxlength="9" placeholder="000000" aria-label="Код из приложения"><button class="adm-btn adm-btn-accent" type="submit">${btnText}</button></form><p class="err" id="gateErr" hidden></p>`,
      bind() {
        const input = $('#gateCode'), err = $('#gateErr');
        input.focus();
        $('#gateForm').onsubmit = async e => {
          e.preventDefault();
          const code = input.value.trim();
          if (!code) return input.focus();
          const btn = $('#gateForm button'); btn.disabled = true; err.hidden = true;
          try { await onCode(code); }
          catch (ex) { err.textContent = ex.message; err.hidden = false; input.select(); }
          finally { btn.disabled = false; }
        };
      },
    };
  }
  function gateVerify(resolve, st) {
    const f = codeForm('Войти', async code => { await API.admin.tfaVerify(code); resolve(true); });
    gateBody.innerHTML = `<h1>Вход в админку</h1>
      <p id="gateHint">Введите шестизначный код из приложения.</p>
      ${f.html}
      <button type="button" class="gate-alt" id="gateAlt">Ввести резервный код</button>
      <p class="mut">Доступ действует до ${st.hours || 12} часов в этом браузере и сети, после двух часов бездействия нужен новый код. Резервных кодов осталось: ${st.backupLeft}.</p>`;
    f.bind();
    let backup = false;
    $('#gateAlt').onclick = () => {
      backup = !backup;
      const i = $('#gateCode');
      i.setAttribute('inputmode', backup ? 'text' : 'numeric'); i.placeholder = backup ? 'XXXX-XXXX' : '000000'; i.value = ''; i.focus();
      $('#gateHint').textContent = backup ? 'Введите резервный код вида XXXX-XXXX. Каждый код действует один раз.' : 'Введите шестизначный код из приложения.';
      $('#gateAlt').textContent = backup ? 'Ввести код из приложения' : 'Ввести резервный код';
    };
  }
  async function gateSetup(resolve) {
    gateBody.innerHTML = '<p class="mut">Готовим ключ…</p>';
    let k;
    try { k = await API.admin.tfaSetup(); } catch (e) { return gateReauth(resolve, { why: e.message }); }
    let qr = '';
    try { const q = qrcode(0, 'M'); q.addData(k.uri); q.make(); qr = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true }); } catch (e) {}
    const f = codeForm('Подключить', async code => {
      const r = await API.admin.tfaEnable(code);
      gateBackup(resolve, r.backupCodes);
    });
    gateBody.innerHTML = `<h1>Защита админки</h1>
      <p>Подключите приложение: в админку будут входить по коду из него.</p>
      <ol>
        <li>Установите приложение-аутентификатор: Google Authenticator, Яндекс Ключ, Microsoft Authenticator или 1Password.</li>
        <li>Отсканируйте QR-код. С телефона — <a href="${esc(k.uri)}">откройте ссылку</a> или введите ключ вручную.</li>
        <li>Введите 6 цифр, которые покажет приложение.</li>
      </ol>
      ${qr ? `<div class="gate-qr">${qr}</div>` : ''}
      <div class="gate-key"><span>${esc(fmtKey(k.secret))}</span><button type="button" class="adm-btn adm-btn-sm" id="gateCopyKey">Скопировать</button></div>
      ${f.html}`;
    f.bind();
    $('#gateCopyKey').onclick = () => navigator.clipboard?.writeText(k.secret).then(() => toast('Ключ скопирован'), () => toast('Не удалось скопировать'));
  }
  function gateBackup(resolve, codes) {
    gateBody.innerHTML = `<h1>Приложение подключено</h1>
      <p>Сохраните резервные коды для входа без приложения. Каждый код действует один раз. После закрытия окна коды больше не показываются.</p>
      <ul class="gate-backup">${codes.map(c => `<li>${esc(c)}</li>`).join('')}</ul>
      <div class="gate-row"><button type="button" class="adm-btn" id="gateCopyCodes">Скопировать коды</button><button type="button" class="adm-btn adm-btn-accent" id="gateDone">Коды сохранены — открыть админку</button></div>`;
    $('#gateCopyCodes').onclick = () => navigator.clipboard?.writeText(codes.join('\n')).then(() => toast('Коды скопированы'), () => toast('Не удалось скопировать'));
    $('#gateDone').onclick = () => resolve(true);
  }
  function gateReauth(resolve, st) {
    gateBody.innerHTML = `<h1>Войдите заново</h1>
      <p>${st && st.why ? esc(st.why) : 'Подключить приложение можно в течение часа после входа на сайт. Войдите заново — админка откроется сама.'}</p>
      <div class="gate-row"><button type="button" class="adm-btn adm-btn-accent" id="gateRelogin">Выйти и войти заново</button><a class="adm-btn" href="./">На сайт</a></div>`;
    $('#gateRelogin').onclick = async () => { await API.logout().catch(() => {}); location.href = './#/login-admin'; };
  }
  if (!(await adminGate())) return;
  let gateP = null;
  const regate = () => gateP || (gateP = adminGate().finally(() => { gateP = null; }));
  for (const k of Object.keys(API.admin)) {
    if (k.startsWith('tfa')) continue;
    const call = API.admin[k];
    API.admin[k] = async (...a) => {
      try { return await call(...a); }
      catch (e) { if (e.code !== 'ADMIN_2FA' || !(await regate())) throw e; return call(...a); }
    };
  }
  $('#admLock').hidden = false;
  $('#admLock').onclick = async () => { await API.admin.tfaLock().catch(() => {}); location.href = './'; };

  $('#me').textContent = `${me.name}${me.email ? ' · ' + me.email : ''}`;
  $('#app').hidden = false;
  $('#admAddOrder').hidden = false;
  $('#statusFilter').insertAdjacentHTML('beforeend', Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join(''));

  let gamesMap = {};
  let fullCatalog = { categories: [], games: [] };
  async function loadCatalog() {
    try {
      fullCatalog = await API.admin.catalog();
      // Удалённые ручные игры — только для названий и иконок в старых заказах.
      gamesMap = Object.fromEntries([...(fullCatalog.archived || []), ...fullCatalog.games].map(g => [g.id, g]));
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
    const refEl = $('#refCnt');
    if (refEl) { refEl.textContent = s.refWithdrawals || 0; refEl.hidden = !(s.refWithdrawals > 0); }
    const top = (s.topGames || []).map(g => `<li><span>${esc(gamesMap[g.gameId]?.name || g.gameId)}</span><b>${rub(g.s)}</b></li>`).join('') || '<li class="mut">Пока нет оплат</li>';
    $('#stats').innerHTML = `
      <div class="kpi"><small>Выручка</small><b>${rub(s.revenue)}</b><span>сегодня ${rub(s.revenueToday)}${s.balances || s.topupsToday ? `<br>на балансах ${rub(s.balances)} у ${s.balanceUsers} · пополнено сегодня ${rub(s.topupsToday)}` : ''}</span></div>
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
  let supLoaded = false, supForce = false;

  const supNameOf = (s, id) => s.options.find(x => x.id === id)?.name || id;
  // Закупка у поставщика по заказу: статус, номер у поставщика, ошибка и кнопки «Закупить» / «Проверить».
  function supCell(o) {
    const s = o.sup;
    if (!s) return '<small>вручную</small>';
    const active = ['creating', 'pending', 'processing'].includes(s.status);
    const canBuy = s.mapped && s.ready && ['paid', 'processing'].includes(o.status) && !active && s.status !== 'completed';
    return `<div class="sup-cell">
      <span class="adm-pill ${SUP_CLS[s.status] || (s.status ? 'adm-p' : '')}">${esc(s.supplierName)}${s.status ? ': ' + esc(SUP_ST[s.status] || s.status) : ''}</span>
      ${s.orderId ? `<button type="button" class="sup-id" data-copy-id="${esc(s.orderId)}" title="Скопировать номер у поставщика">№ <span class="mono">${esc(s.orderId)}</span></button>` : ''}
      ${s.costText ? `<small>закупка ${esc(s.costText)}</small>` : ''}
      ${s.error && s.status !== 'completed' ? `<small class="sup-err" title="${esc(s.error)}" data-sup-err>${esc(s.error).replace(/; (?=[A-Z][\w ]{1,20}: )/g, '<br>')}</small>` : ''}
      ${s.status === 'completed' && !o.code && isCodeGame(o.gameId) && ['paid', 'processing'].includes(o.status) ? '<small class="sup-err">код не пришёл — возьмите его в кабинете поставщика и выдайте вручную</small>' : ''}
      ${s.mapped && !s.ready ? '<small>нет API-ключа</small>' : ''}
      ${canBuy && s.options.length > 1 ? `<select class="sup-pick" data-sup-pick="${esc(o.id)}" aria-label="У кого закупить">
        <option value="">${s.pick ? `${esc(supNameOf(s, s.pick))} (как у товара)` : 'у кого дешевле'}</option>
        ${s.options.map(x => `<option value="${esc(x.id)}">только ${esc(x.name)}</option>`).join('')}</select>` : ''}
      ${canBuy ? `<button type="button" class="adm-btn adm-btn-sm${s.status && s.orderId ? '' : ' adm-btn-accent'}" data-sup-buy="${esc(o.id)}">${s.status && s.orderId ? 'Повторить закупку' : 'Закупить'}</button>` : ''}
      ${s.orderId && active ? `<button type="button" class="adm-btn adm-btn-sm" data-sup-refresh="${esc(o.id)}">Проверить</button>` : ''}
    </div>`;
  }

  function switchTab(next) {
    tab = next;
    $$('.adm-tabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === tab));
    $('#statusFilter').hidden = tab !== 'orders';
    $('#userFilter').hidden = tab !== 'users';
    $('#reviewFilter').hidden = tab !== 'reviews';
    $('#supFilter').hidden = tab !== 'suppliers';
    $('#search').hidden = !['orders', 'users', 'catalog', 'requests', 'reviews', 'suppliers'].includes(tab);
    $('#search').placeholder = tab === 'catalog' ? 'Поиск игры...' : tab === 'suppliers' ? 'Поиск: игра, товар, позиция поставщика' : tab === 'requests' ? 'Поиск: игра, пользователь, email' : tab === 'reviews' ? 'Поиск: отзыв, ответ, имя, email, заказ, игра' : tab === 'users' ? 'Поиск: имя, email, ID, заметка' : 'Поиск: номер, аккаунт, email, ник';
  }

  async function renderTab() {
    const q = $('#search').value.trim();
    const box = $('#table');

    if (tab === 'orders') {
      const { orders } = await API.admin.orders($('#statusFilter').value, q);
      box.innerHTML = `<div class="adm-table ord-table">${orders.length ? `<table><thead><tr><th>Заказ</th><th>Товар</th><th>Куда</th><th>Покупатель</th><th>Сумма</th><th>Создан</th><th>Код</th><th>Поставщик</th><th>Статус</th></tr></thead><tbody>${orders.map(o => `
        <tr><td class="mono">${esc(o.id)}${o.promoCode ? `<small>🏷 ${esc(o.promoCode)} (−${rub(o.discount)})</small>` : ''}${o.refUser ? `<small title="Покупатель пришёл по приглашению: пригласившему начислится процент">🎁 пригласил #${o.refUser}${o.refDisc ? ` · скидка друга −${rub(o.refDisc)}` : ''}</small>` : ''}</td>
          <td><div class="gm">${gamesMap[o.gameId] ? `<img src="${esc(gIcon(gamesMap[o.gameId]))}" alt="">` : ''}<span>${esc(o.title)}</span></div></td>
          <td class="acc"><span class="mono">${esc(o.account)}</span></td>
          <td class="who"><button type="button" class="user-link" data-uid="${o.userId}">${esc(o.userName || '—')}</button><small>${esc(o.userEmail || 'id ' + o.userId)}</small></td>
          <td class="num">${rub(o.amount)}${o.fee ? `<small title="Включая комиссию платёжной системы — её оплатил покупатель">комиссия ${esc(PAY_L[o.payMethod] || '')} ${rub(o.fee)}</small>` : ''}${o.payMethod === 'BALANCE' ? '<small title="Оплачен с баланса покупателя. При отмене деньги вернутся на баланс">с баланса</small>' : ''}</td>
          <td>${when(o.createdAt)}</td>
          <td class="code-cell">${o.code
            ? `<span class="mono code-mask" title="${esc(o.code)}">${esc(o.code.slice(0, 4))}•••</span>${o.codeRevealedAt
              ? `<small class="ok-t" title="IP ${esc(o.codeRevealIp || '—')} · ${esc(o.codeRevealUa || '')}">открыт ${when(o.codeRevealedAt)}</small>`
              : `<small>не открыт</small><button type="button" class="adm-btn adm-btn-sm" data-code="${esc(o.id)}">Заменить</button>`}`
            : !['paid', 'processing', 'done'].includes(o.status) ? '<small>—</small>'
            : isCodeGame(o.gameId) ? `<button type="button" class="adm-btn adm-btn-sm${o.status === 'done' ? '' : ' adm-btn-accent'}" data-code="${esc(o.id)}">Выдать код</button>`
            : `<button type="button" class="adm-btn adm-btn-sm adm-btn-ghost" data-code="${esc(o.id)}" title="Выдать код вручную">+ код</button>`}</td>
          <td>${supCell(o)}</td>
          <td><select class="stsel s-${esc(o.status)}" data-id="${esc(o.id)}">${stOptions(o.status)}</select></td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">Заказов не найдено.</p>'}</div>`;
      box.querySelectorAll('.stsel').forEach(sel => (sel.onchange = async () => {
        try { const r = await setOrderStatus(sel.dataset.id, sel.value); sel.className = 'stsel s-' + sel.value; statusToast(sel.dataset.id, sel.value, r); stats(); }
        catch (e) { toast(e.message); renderTab(); }
      }));
      box.querySelectorAll('[data-uid]').forEach(b => (b.onclick = () => openUserModal(b.dataset.uid)));
      // Причина «не закуплен» длинная (по каждому поставщику) — свёрнута до 6 строк, нажатие раскрывает (на телефоне нет подсказки при наведении).
      box.querySelectorAll('[data-sup-err]').forEach(e => (e.onclick = () => e.classList.toggle('open')));
      box.querySelectorAll('[data-copy-id]').forEach(b => (b.onclick = () => navigator.clipboard?.writeText(b.dataset.copyId).then(() => toast('Номер у поставщика скопирован'), () => toast('Не удалось скопировать'))));
      box.querySelectorAll('[data-sup-buy]').forEach(b => (b.onclick = async () => {
        const o = orders.find(x => x.id === b.dataset.supBuy);
        const only = box.querySelector(`[data-sup-pick="${CSS.escape(o.id)}"]`)?.value || null;
        const who = only || o.sup.pick || (o.sup.options.length === 1 ? o.sup.options[0].id : null);
        const whoText = who ? `у ${supNameOf(o.sup, who)}` : `у того, у кого сейчас дешевле (${o.sup.options.map(x => x.name).join(' или ')})`;
        if (!confirm(`Купить ${whoText}: «${o.title}»\nПолучатель: ${o.account}\n\nДеньги спишутся с баланса поставщика. Проверка на убыток при ручном запуске не делается.`)) return;
        b.disabled = true;
        try {
          const r = await API.admin.orderSupplier(o.id, 'buy', only);
          toast(r.retry ? `${o.id}: поставщик не ответил, повторим автоматически` : `${o.id}: заказ отправлен поставщику`);
          stats(); renderTab();
        } catch (e) { toast(e.message); b.disabled = false; }
      }));
      box.querySelectorAll('[data-sup-refresh]').forEach(b => (b.onclick = async () => {
        b.disabled = true;
        try { const r = await API.admin.orderSupplier(b.dataset.supRefresh, 'refresh'); toast(`Статус у поставщика: ${SUP_ST[r.status] || r.status}`); stats(); renderTab(); }
        catch (e) { toast(e.message); b.disabled = false; }
      }));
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
      box.innerHTML = `<div class="cat-bar"><button type="button" class="adm-btn adm-btn-accent" id="addGame">+ Добавить игру или сервис</button>
        <small class="mut">Ручные игры и товары выдаёте вы: после оплаты заказ появится во вкладке «Заказы» и будет ждать выдачи.</small></div>
        <div class="cat-list">${list.map(g => {
        const isOpen = expandedGames.has(g.id);
        const hiddenPkgs = (g.packages || []).filter(p => p.hidden).length;
        const manualPkgs = (g.packages || []).filter(p => p.manual).length;
        const priceRange = !g.custom && !(g.packages || []).length ? 'товаров пока нет — добавьте их в «Товары и цены»'
          : g.custom
          ? `${g.custom.fee ? `Наценка ${g.custom.fee}%` : 'Без наценки'} · Россия: от ${rub(g.custom.min)} до ${rub(g.custom.max)}${g.custom.regions?.length > 1 ? ` · регионов: ${g.custom.regions.length}` : ''}`
          : `${(g.packages || []).length - hiddenPkgs}/${(g.packages || []).length} ${plural((g.packages || []).length, 'товар', 'товара', 'товаров')}${manualPkgs && !g.manual ? `, ручных ${manualPkgs}` : ''} · от ${rub(Math.min(...g.packages.map(p => p.price)))}`;
        return `<div class="cat-card${g.hidden ? ' is-hidden' : ''}" data-gid="${esc(g.id)}">
          <div class="cat-head">
            <img src="${esc(gIcon(g))}" alt="">
            <div class="cat-info">
              <b>${esc(g.name)}</b> ${g.hidden ? '<span class="adm-pill bad">Скрыта</span>' : !(g.packages || []).some(p => !p.hidden) && !g.custom ? '<span class="adm-pill bad">Не видна: нет товаров</span>' : '<span class="adm-pill ok">На витрине</span>'} ${g.manual ? '<span class="adm-pill adm-p" title="Добавлена в админке, выдаётся вручную">ручная</span>' : g.hasOverride || g.metaOverride ? `<span class="adm-pill adm-p" title="${g.metaOverride ? 'Изменена карточка игры. ' : ''}${g.hasOverride ? 'Изменены цены, видимость или тексты товаров.' : ''}">изменена</span>` : ''} ${g.recordWarning ? '<span class="adm-pill adm-p" title="Перед открытием кода клиент видит требование записи экрана">🎥 запись экрана</span>' : ''}
              <small>${esc(g.cur)} · ${priceRange}${g.updatedBy ? ` · изм. ${esc(g.updatedBy)}` : ''}</small>
            </div>
            <div class="cat-actions">
              <button type="button" class="adm-btn adm-btn-sm" data-rec-game="${esc(g.id)}" title="Предупреждение о записи экрана и невозврате перед открытием кода">🎥 ${g.recordWarning ? 'Запись: вкл' : 'Запись: выкл'}</button>
              <button type="button" class="adm-btn adm-btn-sm" data-toggle-game="${esc(g.id)}">${g.hidden ? 'Показать' : 'Скрыть'}</button>
              <button type="button" class="adm-btn adm-btn-sm" data-expand-game="${esc(g.id)}">${isOpen ? 'Свернуть ▲' : g.custom ? 'Наценка и лимиты ▼' : 'Товары и цены ▼'}</button>
              <button type="button" class="adm-btn adm-btn-sm" data-edit-game="${esc(g.id)}" title="Название, подпись, категория, поле получателя, иконка и описание игры">Изменить</button>
              ${g.manual ? `<button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-del-game="${esc(g.id)}">Удалить</button>`
              : g.hasOverride ? `<button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-reset-game="${esc(g.id)}" title="Вернуть базовые цены, видимость, названия и описания товаров (ручные товары и карточка игры останутся)">Сброс</button>` : ''}
            </div>
          </div>
          ${isOpen ? `<div class="cat-body">
            ${g.custom ? `<div class="custom-grid">
              <label><span>Наценка сервиса, %</span><input type="number" step="0.5" min="0" max="50" data-cf="fee" value="${g.custom.fee}"></label>
              <label><span>Россия: мин. сумма, ₽</span><input type="number" min="10" max="500000" data-cf="min" value="${g.custom.min}"></label>
              <label><span>Россия: макс. сумма, ₽</span><input type="number" min="100" max="1000000" data-cf="max" value="${g.custom.max}"></label>
            </div>
            <p class="cat-hint">Наценка добавляется к сумме пополнения во всех регионах. Комиссия платёжной системы считается отдельно при оплате (вкладка «Поставщики» → «Цены и комиссия»).</p>` : `<div class="pkg-grid">${(g.packages || []).map(p => pkgRow(p)).join('')}</div>
            <p class="cat-hint">Название и описание видит покупатель: описание показывается в блоке «Ваш заказ», когда выбран товар. Пустое название — как в каталоге, пустая цена — не закреплена.</p>`}
            <div class="pkg-save-bar">
              ${g.custom ? '' : `<button type="button" class="adm-btn adm-btn-sm" data-add-pkg>+ Добавить товар</button><small class="mut">${g.manual ? 'Все товары этой игры выдаются вручную.' : 'Добавленные вами товары выдаются вручную.'}</small>`}
              <span class="adm-sp"></span>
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
        if (!confirm(`Сбросить «${gamesMap[gid]?.name}»: цены, видимость, названия и описания товаров станут как в каталоге?\n\nРучные товары и карточка игры (название, иконка, описание) останутся.`)) return;
        try { await API.admin.updateGame(gid, { reset: true }); toast('Сброшено: цены и товары как в каталоге'); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      // Видимость, удаление и новые ручные товары — до нажатия «Сохранить изменения» только в форме.
      box.querySelector('.cat-list').addEventListener('click', e => {
        const b = e.target.closest('[data-toggle-pkg],[data-del-pkg],[data-add-pkg]');
        if (!b) return;
        if (b.dataset.addPkg !== undefined) {
          const grid = b.closest('.cat-body').querySelector('.pkg-grid');
          grid.insertAdjacentHTML('beforeend', pkgRow(null));
          grid.lastElementChild.querySelector('.pkg-title').focus();
          return;
        }
        const row = b.closest('.pkg-row');
        if (b.dataset.delPkg !== undefined) {
          if (row.classList.contains('is-new')) return row.remove();
          const del = !row.classList.contains('is-del');
          row.classList.toggle('is-del', del);
          b.textContent = del ? 'Вернуть' : 'Удалить';
          b.title = del ? 'Не удалять' : 'Удалить товар';
          row.querySelectorAll('input, textarea').forEach(i => (i.disabled = del));
          return;
        }
        const nextHidden = !row.classList.contains('is-hidden');
        row.classList.toggle('is-hidden', nextHidden);
        b.textContent = nextHidden ? 'Скрыт' : 'Виден';
      });
      $('#addGame').onclick = () => openGameModal(null);
      box.querySelectorAll('[data-edit-game]').forEach(b => (b.onclick = () => openGameModal(gamesMap[b.dataset.editGame])));
      box.querySelectorAll('[data-del-game]').forEach(b => (b.onclick = async () => {
        const g = gamesMap[b.dataset.delGame];
        if (!confirm(`Удалить «${g.name}» с сайта вместе с её товарами?\n\nСтарые заказы и отзывы останутся. Вернуть игру нельзя — только создать заново.`)) return;
        try { await API.admin.deleteGame(g.id); toast(`${g.name}: удалена`); stats(); renderTab(); }
        catch (e) { toast(e.message); }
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
          body.added = [];
          for (const r of card.querySelectorAll('.pkg-row')) {
            const v = r.querySelector('.pkg-price').value.trim();
            const hidden = r.classList.contains('is-hidden');
            const title = r.querySelector('.pkg-title').value.trim();
            const desc = r.querySelector('.pkg-desc').value.trim();
            if (r.dataset.pid) { body.packages[r.dataset.pid] = { price: v === '' ? null : Number(v), hidden, title, desc }; continue; }
            if (r.classList.contains('is-new')) {
              if (!title && !v && !desc) continue;
              if (!title || !(Number(v) > 0)) { toast('У нового товара укажите название и цену'); r.querySelector(title ? '.pkg-price' : '.pkg-title').focus(); return; }
              body.added.push({ title, price: Number(v), hidden, desc });
            } else {
              body.packages[r.dataset.mid] = r.classList.contains('is-del') ? { delete: true } : { title, price: Number(v), hidden, desc };
            }
          }
          const dels = Object.values(body.packages).filter(x => x.delete).length;
          if (dels && !confirm(`Удалить ${dels} ${plural(dels, 'товар', 'товара', 'товаров')} с сайта? Старые заказы останутся.`)) return;
        }
        try { await API.admin.updateGame(gid, body); toast(`Сохранено: ${g.name}`); stats(); renderTab(); }
        catch (e) { toast(e.message); }
      }));
      return;
    }

    if (tab === 'suppliers') {
      if (!supLoaded || supForce) box.innerHTML = '<p class="empty">Загружаем цены и остатки у поставщиков…</p>';
      let d;
      try { d = await API.admin.suppliers(supForce); }
      catch (e) { box.innerHTML = `<p class="empty">${esc(e.message === 'Нет такого метода.' ? 'В демо-режиме таблица поставщиков недоступна.' : e.message)}</p>`; return; }
      finally { supForce = false; }
      if (tab !== 'suppliers') return;
      supLoaded = true;
      const f = $('#supFilter').value, ql = q.toLowerCase();
      const loss = r => r.profitRub != null && r.profitRub < 0;
      const noStock = r => !!r.noStock;
      const off = r => !!r.supplier && !r.auto;
      const all = d.rows;
      const cnt = { all: all.length, sup: all.filter(r => r.supplier).length, manual: all.filter(r => !r.supplier).length, loss: all.filter(loss).length, stock: all.filter(noStock).length, off: all.filter(off).length };
      const rows = all.filter(r => {
        if (f === 'sup' && !r.supplier) return false;
        if (f === 'manual' && r.supplier) return false;
        if (f === 'loss' && !loss(r)) return false;
        if (f === 'stock' && !noStock(r)) return false;
        if (f === 'off' && !off(r)) return false;
        return !ql || [r.gameName, r.title, ...(r.offers || [{ name: 'вручную' }]).flatMap(x => [x.name, x.ref || '', x.offerName || ''])].join(' ').toLowerCase().includes(ql);
      });
      // Регионы Steam — один товар у поставщиков: выбор поставщика и автозакуп общие, переключатели только в первой строке.
      const keyN = new Map(), keySeen = new Set();
      for (const r of rows) keyN.set(r.gameId + '|' + r.packageId, (keyN.get(r.gameId + '|' + r.packageId) || 0) + 1);
      for (const r of rows) { const k = r.gameId + '|' + r.packageId; r.shared = keyN.get(k) > 1; r.lead = !keySeen.has(k); keySeen.add(k); }
      const groups = [];
      for (const r of rows) {
        let g = groups[groups.length - 1];
        if (!g || g.id !== r.gameId) groups.push(g = { id: r.gameId, name: r.gameName, icon: r.icon, iconUrl: r.iconUrl, markup: r.gameMarkup, custom: !!r.custom, rows: [] });
        g.rows.push(r);
      }
      const rateSrc = { manual: 'задан вручную', supplier: 'курс Bulk Epin', fallback: 'запасной: поставщик не ответил' }[d.rateSource] || '';
      const rateTxt = n => `${Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`;
      // У FoxReload свой курс доллара в ценах: насколько дешевле платить с долларового баланса, если доллар у нас по курсу из настроек.
      const rateTile = s => !s.usdRate ? `<div><small>Курс для расчёта</small><b>${rateTxt(d.rate)}</b><span>${esc(rateSrc)}</span></div>`
        : `<div><small>Доллар в их ценах</small><b>${rateTxt(s.usdRate)}</b><span>${(p => p >= 1 ? `в $ дешевле на ${p} % (у нас ${rateTxt(d.rate)})` : p <= -1 ? `в ₽ дешевле на ${-p} % (у нас ${rateTxt(d.rate)})` : `как у нас: ${rateTxt(d.rate)}`)(Math.round((1 - d.rate / s.usdRate) * 100))}</span></div>`;
      // Ячейки по поставщикам: у товара может быть несколько — по строке на каждого, тот, у кого купим сейчас, выделен.
      const many = r => (r.offers?.length || 0) > 1;
      const per = (r, fn) => r.offers.map(x => `<span class="sof${many(r) && x.use ? ' use' : ''}${many(r) && !x.use ? ' alt' : ''}">${fn(x)}</span>`).join('');
      const stockOf = x => !x.ready ? '<small>нет API-ключа</small>'
        : x.missing ? '<span class="neg">пропал у поставщика</span>'
        : x.stock === 0 ? '<span class="neg">нет</span>'
        : x.stock != null ? `${x.stock.toLocaleString('ru-RU')} шт.`
        : x.costRub != null ? '<span class="pos">есть</span>'
        : `<small${x.offersError ? ` title="${esc(x.offersError)}"` : ''}>нет данных</small>`;
      // Цена в $ — по ней сравниваем поставщиков; рядом — сколько это в ₽ (или сколько спишется с рублёвого баланса FoxReload).
      const costOf = x => x.cmpUsd == null ? '<small>нет данных</small>'
        : `${usd(x.cmpUsd)} ${x.payable !== false && x.payCur === 'rub' ? `<small title="Сравниваем по цене в $, а спишется с рублёвого баланса поставщика">платим ${rub(Math.round(x.costRub))}</small>` : `<small>≈ ${rub(Math.round(x.costRub))}</small>`}${x.payable === false ? ' <small class="neg" title="На балансе у поставщика меньше, чем стоит товар">мало баланса</small>' : ''}`;
      const refOf = (r, x) => `${many(r) ? `<b class="sof-n">${esc(x.name)}</b> ` : ''}${x.offerName ? esc(x.offerName) : '<span class="mut">—</span>'}${many(r) ? '' : `<small class="mono sof-ref">${esc(x.ref)}</small>`}`;
      const whoCell = r => !r.offers ? '<span class="adm-pill">Вручную</span>'
        : !many(r) ? `<span class="adm-pill adm-p">${esc(r.offers[0].name)}</span>`
        : r.shared && !r.lead ? `<small>выбор — в первой строке, он на все регионы</small><small>сейчас: ${esc(r.supplierName)}</small>`
        : `<select class="sup-pick" data-pick-g="${esc(r.gameId)}" data-pick-p="${esc(r.packageId)}" aria-label="У кого покупать: ${esc(r.gameName)}, ${esc(r.title)}">
            <option value=""${r.pick ? '' : ' selected'}>Дешевле</option>${r.offers.map(x => `<option value="${esc(x.sid)}"${r.pick === x.sid ? ' selected' : ''}>Только ${esc(x.name)}</option>`).join('')}</select>
          ${r.shared ? '<small>на все регионы</small>' : ''}<small>сейчас: ${esc(r.supplierName)}</small>`;
      const priceNote = r => r.custom ? `<small>${r.serviceFee ? `наценка ${pct(r.serviceFee)}` : 'без наценки'}</small>`
        : r.pinned ? '<small title="Закреплена во вкладке «Товары и цены»">закреплена</small>'
        : d.pricing.auto && r.autoPrice ? '<small>по наценке</small>'
        : !d.pricing.auto && r.markupPrice && r.markupPrice !== r.price ? `<small title="Такой будет цена, если включить цены по наценке">с наценкой ${rub(r.markupPrice)}</small>` : '';
      const chip = (k, label, n, cls = '') => `<button type="button" class="sup-chip${f === k ? ' on' : ''}${cls && n ? ' ' + cls : ''}" data-sf="${k}">${label} <b>${n}</b></button>`;
      const balRub = s => s.balances ? Math.round(s.balances.reduce((t, b) => t + (b.cur === 'usd' ? b.amount * d.rate : b.amount), 0)) : null;
      // Баланс в двух валютах: крупно тот, где больше денег, второй и сумма — строкой ниже (иначе не влезает в карточку).
      const balCell = s => {
        if (!s.balances || !s.balances.length) return '<b>—</b><span>нет данных</span>';
        const [a, ...rest] = s.balances.map(b => ({ text: b.cur === 'usd' ? '$' + Number(b.amount).toFixed(2) : rub(Math.round(b.amount * 100) / 100), eq: b.cur === 'usd' ? b.amount * d.rate : b.amount })).sort((x, y) => y.eq - x.eq);
        return `<b>${a.text}</b><span>${rest.length ? `+ ${rest.map(x => x.text).join(' + ')} · всего ≈ ${rub(balRub(s))}` : s.balances[0].cur === 'usd' ? `≈ ${rub(balRub(s))}` : 'в рублях'}</span>`;
      };
      box.innerHTML = `
        <div class="sup-top">
          <div class="sup-cards">${d.suppliers.map(s => `<div class="adm-panel">
              <div class="sup-head"><h3>${esc(s.name)}</h3>${!s.connected ? '<span class="adm-pill bad">нет API-ключа</span>' : s.error ? '<span class="adm-pill bad">нет связи</span>' : '<span class="adm-pill ok">подключён</span>'}</div>
              <div class="sup-kv">
                <div><small>Баланс</small>${balCell(s)}</div>
                ${rateTile(s)}
                <div><small>Товаров у него</small><b>${s.lots}</b><span>${(n => n ? `нет у него: ${n}` : 'есть все')(all.filter(r => r.offers && !r.offers.some(x => x.sid === s.id)).length)}</span></div>
                <div><small>Цены проверены</small><b>${s.checkedAt ? when(s.checkedAt) : '—'}</b><span>обновляются автоматически</span></div>
              </div>
              ${s.error ? `<p class="sup-note bad">${esc(s.name)}: ${esc(s.error)}</p>` : ''}
              ${s.connected && s.cant ? `<p class="sup-note bad">Баланса хватает не на всё: ${s.cant} из ${s.lots} товаров дороже, чем есть на балансе. ${d.suppliers.length > 1 ? 'Такие заказы купятся у другого поставщика, если он есть, иначе придут вам с пометкой «не закуплен».' : 'Такие заказы не купятся автоматически — придут вам с пометкой «не закуплен».'} Пополните баланс в кабинете поставщика.</p>` : ''}
            </div>`).join('')}
          </div>
          <div class="adm-panel">
            <div class="sup-head"><h3>Автозакуп</h3><span class="adm-sp"></span><button type="button" class="adm-btn adm-btn-sm" id="supReload">Обновить цены</button></div>
            <button type="button" class="sup-sw" id="supAll" aria-pressed="${d.autoAll}"><span class="tgl${d.autoAll ? ' on' : ''}"></span><span>${d.autoAll ? 'Включён: после оплаты заказ сразу покупается у поставщика' : 'Выключен: все заказы выдаются вручную'}</span></button>
            <div class="sup-set">
              <label><span>Курс $, ₽ (пусто — курс Bulk Epin)</span><input type="number" step="0.01" min="0" id="supRate" value="${d.rateSource === 'manual' ? d.rate : ''}" placeholder="${d.supplierRate ? Number(d.supplierRate).toFixed(2) : ''}"></label>
              <label><span>Допустимый убыток, % от заказа</span><input type="number" step="0.5" min="0" max="50" id="supLoss" value="${d.maxLossPct}"></label>
            </div>
            <div class="sup-save"><small class="mut">Если закупка выйдет в минус больше допустимого, автозакуп не сработает и заказ придёт вам.${d.suppliers.length > 1 ? ' Товар, который есть у нескольких поставщиков, покупается у того, у кого дешевле в долларах, — или только у выбранного в таблице.' : ''}</small><button type="button" class="adm-btn adm-btn-accent adm-btn-sm" id="supSave">Сохранить</button></div>
          </div>
        </div>
        <div class="adm-panel price-panel">
          <div class="sup-head"><h3>Цены и комиссия</h3><span class="adm-sp"></span><button type="button" class="adm-btn adm-btn-accent adm-btn-sm" id="prSave">Сохранить</button></div>
          <div class="price-grid">
            <div>
              <button type="button" class="sup-sw" id="prAuto" aria-pressed="${d.pricing.auto}"><span class="tgl${d.pricing.auto ? ' on' : ''}"></span><span>${d.pricing.auto ? 'Цены по наценке: включены' : 'Цены по наценке: выключены'}</span></button>
              <label class="pr-field"><span>Наценка к себестоимости, %</span><input type="number" step="1" min="0" max="300" id="prMarkup" value="${d.pricing.markup}"></label>
              <p class="sup-note">Цена = себестоимость у поставщика × курс × (1 + наценка), округление вверх до …9 ₽. ${d.pricing.auto ? 'Цены пересчитываются сами при обновлении цен поставщика.' : 'Сейчас на сайте базовые цены — в таблице ниже видно, какой станет цена с наценкой.'} Свою наценку для игры можно задать в строке игры. Цена, закреплённая вручную во вкладке «Товары и цены», не меняется.</p>
            </div>
            <div>
              <table class="fee-table"><thead><tr><th>Способ оплаты</th><th>cisPay берёт</th><th>Комиссия для покупателя</th></tr></thead><tbody>${d.pay.methods.map(m => `
                <tr class="${m.active ? '' : 'row-muted'}"><td><b>${esc(m.label)}</b><small>${m.active ? 'включён' : m.known ? 'выключен в cisPay' : 'нет данных'}</small></td>
                  <td>${m.known ? pct(m.sysFee) : '—'}${m.known && m.custShare ? `<small>из них ${pct(m.custShare)} платит покупатель на стороне cisPay</small>` : ''}</td>
                  <td><input type="number" step="0.1" min="0" max="30" data-payfee="${esc(m.method)}" value="${m.custom ? m.fee : ''}" placeholder="${m.shop}"><small>${m.custom ? 'задано вручную' : 'как у cisPay'}</small></td></tr>`).join('')}</tbody></table>
              <p class="sup-note">Комиссия добавляется к сумме заказа при оплате — покупатель видит её в «Вашем заказе» до оплаты. Пустое поле — как берёт cisPay. Прибыль в таблице: цена + комиссия${d.pay.byDefault ? ` ${esc(PAY_L[d.pay.byDefault] || d.pay.byDefault)} ${pct(d.pay.cust)}` : ''} − доля cisPay ${pct(d.pay.shop)} − себестоимость у того поставщика, у кого купим.</p>
            </div>
          </div>
        </div>
        <div class="sup-chips">${chip('', 'Все', cnt.all)}${chip('sup', 'Через поставщика', cnt.sup)}${chip('manual', 'Вручную', cnt.manual)}${chip('loss', 'В минус', cnt.loss, 'bad')}${chip('stock', 'Нет в наличии', cnt.stock, 'bad')}${chip('off', 'Автозакуп выкл.', cnt.off)}</div>
        <div class="adm-table sup-table">${rows.length ? `<table><thead><tr><th>Товар</th><th class="num">Цена</th><th>Поставщик</th><th>Позиция у поставщика</th><th class="num">Себестоимость</th><th class="num">Прибыль</th><th>Наличие</th><th>Автозакуп</th></tr></thead><tbody>${groups.map(g => `
          <tr class="sup-g"><td colspan="8"><div class="gm"><img src="${esc(gIcon(g))}" alt=""><b>${esc(g.name)}</b><small>${g.rows.length} ${plural(g.rows.length, 'товар', 'товара', 'товаров')}</small>
            ${!g.custom && g.rows.some(r => r.supplier) ? `<label class="mk-in" title="Своя наценка для этой игры. Пусто — общая ${d.pricing.markup}%">наценка <input type="number" min="0" max="300" step="1" data-mk="${esc(g.id)}" value="${g.markup ?? ''}" placeholder="${d.pricing.markup}">%</label>` : ''}</div></td></tr>
          ${g.rows.map(r => `<tr class="${r.hidden ? 'row-muted' : ''}">
            <td><b>${esc(r.title)}</b>${r.hidden ? ' <span class="adm-pill">скрыт на сайте</span>' : ''}</td>
            <td class="num">${rub(r.price)}${priceNote(r)}</td>
            <td class="sup-who">${whoCell(r)}</td>
            <td class="sup-ref">${r.offers ? per(r, x => refOf(r, x)) : '<small>выдаёт оператор</small>'}</td>
            <td class="num">${r.offers ? per(r, costOf) : '—'}</td>
            <td class="num ${r.profitRub == null ? '' : r.profitRub < 0 ? 'neg' : 'pos'}">${r.profitRub != null ? `${r.profitRub > 0 ? '+' : ''}${rub(r.profitRub)}<small>${r.marginPct}%</small>` : '—'}</td>
            <td>${r.offers ? per(r, stockOf) : '—'}</td>
            <td>${r.supplier && r.shared && !r.lead ? '<small>как в первой строке</small>' : r.supplier ? `<button type="button" class="tgl${r.auto ? ' on' : ''}" data-auto-g="${esc(r.gameId)}" data-auto-p="${esc(r.packageId)}" aria-pressed="${r.auto}" aria-label="Автозакуп: ${esc(r.gameName)}, ${esc(r.title)}" title="${r.auto ? 'Автозакуп включён' : 'Выключен — выдача вручную'}"></button>` : '—'}</td>
          </tr>`).join('')}`).join('')}</tbody></table>` : '<p class="empty">Товаров не найдено.</p>'}</div>`;
      box.querySelectorAll('[data-pick-g]').forEach(sel => (sel.onchange = async () => {
        sel.disabled = true;
        try {
          await API.admin.supplierPick({ gameId: sel.dataset.pickG, packageId: sel.dataset.pickP, pick: sel.value || null });
          toast(sel.value ? `Товар покупается только у ${sel.selectedOptions[0].textContent.replace(/^Только /, '')}` : 'Товар покупается у того, у кого дешевле');
          renderTab();
        } catch (e) { toast(e.message); sel.disabled = false; }
      }));
      $('#supReload') && ($('#supReload').onclick = () => { supForce = true; renderTab(); });
      $('#supAll').onclick = async () => {
        if (d.autoAll && !confirm('Выключить автозакуп для всех товаров? Оплаченные заказы будут ждать ручной выдачи.')) return;
        try { await API.admin.supplierSettings({ autoAll: !d.autoAll }); toast(d.autoAll ? 'Автозакуп выключен' : 'Автозакуп включён'); renderTab(); }
        catch (e) { toast(e.message); }
      };
      $('#supSave').onclick = async () => {
        try {
          await API.admin.supplierSettings({ usdRate: Number($('#supRate').value || 0), maxLossPct: Number($('#supLoss').value || 0) });
          toast('Настройки автозакупа сохранены'); renderTab();
        } catch (e) { toast(e.message); }
      };
      $('#prAuto').onclick = async () => {
        if (!d.pricing.auto && !confirm(`Включить цены по наценке ${$('#prMarkup').value || d.pricing.markup}%? Цены товаров поставщика на сайте пересчитаются от себестоимости.`)) return;
        try { await API.admin.supplierSettings({ priceAuto: !d.pricing.auto, markupPct: Number($('#prMarkup').value || 0) }); toast(d.pricing.auto ? 'Цены по наценке выключены — на сайте базовые цены' : 'Цены по наценке включены'); renderTab(); }
        catch (e) { toast(e.message); }
      };
      $('#prSave').onclick = async () => {
        const payFees = {};
        box.querySelectorAll('[data-payfee]').forEach(i => (payFees[i.dataset.payfee] = i.value.trim() === '' ? null : Number(i.value)));
        try { await API.admin.supplierSettings({ markupPct: Number($('#prMarkup').value || 0), payFees }); toast('Цены и комиссия сохранены'); renderTab(); }
        catch (e) { toast(e.message); }
      };
      box.querySelectorAll('[data-mk]').forEach(i => (i.onchange = async () => {
        const v = i.value.trim();
        try {
          await API.admin.supplierMarkup({ gameId: i.dataset.mk, pct: v === '' ? null : Number(v) });
          toast(v === '' ? 'Наценка игры: как у всех' : `Наценка игры: ${v}%`); renderTab();
        } catch (e) { toast(e.message); }
      }));
      box.querySelectorAll('[data-sf]').forEach(b => (b.onclick = () => { $('#supFilter').value = b.dataset.sf; renderTab(); }));
      box.querySelectorAll('[data-auto-g]').forEach(b => (b.onclick = async () => {
        const on = !b.classList.contains('on');
        b.disabled = true;
        try {
          await API.admin.supplierAuto({ gameId: b.dataset.autoG, packageId: b.dataset.autoP, auto: on });
          b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.title = on ? 'Автозакуп включён' : 'Выключен — выдача вручную';
          toast(on ? 'Автозакуп включён' : 'Автозакуп выключен: товар выдаётся вручную');
        } catch (e) { toast(e.message); }
        b.disabled = false;
      }));
      return;
    }

    if (tab === 'users') {
      const { users } = await API.admin.users(q, $('#userFilter').value);
      box.innerHTML = `<div class="adm-table">${users.length ? `<table><thead><tr><th>ID</th><th>Имя</th><th>Email</th><th>Вход</th><th>Заказов</th><th>Потратил</th><th>Баланс</th><th>Регистрация</th><th></th></tr></thead><tbody>${users.map(u => `
        <tr class="clickable" data-open-user="${u.id}">
          <td class="mono">#${u.id}</td>
          <td><b>${esc(u.name)}</b> ${u.isAdmin ? '<span class="adm-pill adm-p">админ</span>' : ''} ${u.isBanned ? '<span class="adm-pill bad">ЧС</span>' : ''}${u.adminNote ? `<small>📝 ${esc(u.adminNote.slice(0, 50))}</small>` : ''}</td>
          <td>${esc(u.email || '—')}</td>
          <td>${(u.providers.length ? u.providers.map(p => PROV[p] || p) : ['Email']).map(p => `<span class="adm-pill">${esc(p)}</span>`).join(' ')}</td>
          <td class="num">${u.orders}</td>
          <td class="num">${rub(u.spent)}</td>
          <td class="num">${u.balance ? rub(u.balance) : '—'}</td>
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

    if (tab === 'ref') {
      let d;
      try { d = await API.admin.ref(); }
      catch (e) { box.innerHTML = `<p class="empty">${esc(e.message === 'Нет такого метода.' ? 'В демо-режиме рефералы недоступны.' : e.message)}</p>`; return; }
      if (tab !== 'ref') return;
      const st = d.settings, t = d.totals;
      const isOpen = w => w.status === 'pending' || w.status === 'processing';
      const pending = d.withdrawals.filter(isOpen);
      const done = d.withdrawals.filter(w => !isOpen(w));
      const gameName = id => gamesMap[id]?.name || id;
      const wdRow = w => `<tr>
          <td class="mono">${esc(w.id)}<small>${when(w.createdAt)}</small></td>
          <td class="who"><button type="button" class="user-link" data-uid="${w.userId}">${esc(w.userName)}</button><small>#${w.userId}${w.userEmail ? ' · ' + esc(w.userEmail) : ''}${w.blogger ? '' : ' · <b class="neg">не блогер</b>'}</small></td>
          <td class="num">${rub(w.amount)}${isOpen(w) && w.refBalance < 0 ? `<small class="neg" title="После заявки вернули заказ друга, и начисление за него сняли">остаток −${rub(-w.refBalance)}</small>` : ''}</td>
          <td><b>${esc(w.method)}</b><small class="wd-det">${esc(w.details)}</small></td>
          <td>${w.flags.friends ? `${w.flags.friends} ${plural(w.flags.friends, 'друг', 'друга', 'друзей')}` : '<span class="mut">нет друзей</span>'}<div style="margin-top:3px">${flagsCell(w.flags)}</div></td>
          <td>${w.status === 'pending'
            ? `<div class="wd-act"><button type="button" class="adm-btn adm-btn-sm adm-btn-accent" data-wd-take="${esc(w.id)}">Взять в работу</button><button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-wd-reject="${esc(w.id)}">Отклонить</button></div>`
            : w.status === 'processing'
            ? `<div class="wd-act"><button type="button" class="adm-btn adm-btn-sm adm-btn-accent" data-wd-paid="${esc(w.id)}">Выплачено</button><button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-wd-reject="${esc(w.id)}">Отклонить</button></div><small>в работе: ${esc(w.takenBy || '—')} · ${when(w.takenAt)}</small>`
            : `<span class="adm-pill ${WDC[w.status]}">${WDL[w.status] || w.status}</span><small>${when(w.decidedAt)}${w.decidedBy ? ' · ' + esc(w.decidedBy) : ''}</small>${w.note ? `<small>${esc(w.note)}</small>` : ''}`}</td>
        </tr>`;
      const wdTable = list => `<div class="adm-table"><table><thead><tr><th>Заявка</th><th>Пользователь</th><th class="num">Сумма</th><th>Куда</th><th>Проверка</th><th>Решение</th></tr></thead><tbody>${list.map(wdRow).join('')}</tbody></table></div>`;
      const lossText = l => !l.total ? 'Себестоимость товаров пока неизвестна — откройте «Поставщики», чтобы загрузить цены.'
        : !l.losing ? `При ${pct(l.pct)} пригласившему начисление меньше прибыли на всех ${l.total} товарах с известной себестоимостью.`
        : `При ${pct(l.pct)} пригласившему начисление больше прибыли на ${l.losing} из ${l.total} товаров: ${l.examples.map(x => `${esc(x.game)} — ${esc(x.title)} (прибыль ${rub(x.profit)}, начисление ${rub(x.reward)})`).join('; ')}${l.losing > l.examples.length ? ' и др.' : ''}.`;
      box.innerHTML = `
        <div class="adm-panel">
          <div class="sup-kv ref-kv">
            <div><small>Пришли по приглашению</small><b>${t.friends}</b><span>купили: ${t.buyers}</span></div>
            <div><small>Начислено пригласившим</small><b>${rub(t.earned)}</b><span>в ожидании ${rub(t.hold)}</span></div>
            <div><small>На реферальных балансах</small><b>${rub(t.balances)}</b><span>переведено на баланс сайта ${rub(t.transferred)}</span></div>
            <div><small>Скидки друзьям</small><b>${rub(t.discounts)}</b><span>выплачено блогерам ${rub(t.paidOut)}</span></div>
          </div>
        </div>
        <div class="adm-panel">
          <div class="sup-head"><h3>Заявки на вывод</h3>${pending.length ? `<span class="adm-pill adm-p">ждут: ${pending.length}</span>` : ''}</div>
          ${pending.length ? wdTable(pending) : '<p class="mut">Новых заявок нет.</p>'}
          <p class="sup-note">Нажмите «Взять в работу» — пользователь больше не сможет отменить заявку, а другой админ увидит, что ей занимаетесь вы. Переведите деньги по реквизитам и нажмите «Выплачено». При отказе сумма вернётся на реферальный баланс, причину увидит пользователь. «Проверка» — сколько друзей зарегистрировались в том же браузере или с того же IP, что и пригласивший, или покупали на тот же аккаунт в игре.</p>
          ${done.length ? `<details class="ref-done"><summary>Обработанные заявки (${done.length})</summary>${wdTable(done)}</details>` : ''}
        </div>
        <form class="adm-panel" id="refSet" novalidate>
          <div class="sup-head"><h3>Условия программы</h3><span class="adm-sp"></span><button type="submit" class="adm-btn adm-btn-accent adm-btn-sm">Сохранить</button></div>
          <button type="button" class="sup-sw" id="refOn"></button>
          <div class="sup-set ref-set">
            <label><span>Пригласившему, % с покупки</span><input type="number" step="0.5" min="0" max="50" id="rsPct" value="${st.pct}"></label>
            <label><span>Скидка другу на первую покупку, %</span><input type="number" step="0.5" min="0" max="50" id="rsDisc" value="${st.discPct}"></label>
            <label><span>Скидка другу не больше, ₽</span><input type="number" step="10" min="0" id="rsDiscMax" value="${st.discMax}"></label>
            <label><span>Ожидание начисления, дней</span><input type="number" step="1" min="0" max="90" id="rsHold" value="${st.holdDays}"></label>
            <label><span>Минимальный вывод, $</span><input type="number" step="1" min="1" id="rsMin" value="${st.minUsd}"></label>
            <label><span>Минимальный вывод, ₽</span><input type="text" disabled value="${rub(st.minRub)} (курс ${Number(st.usdRate).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽)"></label>
          </div>
          <p class="sup-note${d.loss.losing ? ' bad' : ''}" id="rsLoss">${lossText(d.loss)}</p>
          <div class="ref-games">
            <span>Без программы (ни скидки, ни начислений):</span>
            <div id="rsGames"></div>
            <select id="rsGameAdd"></select>
          </div>
          <div class="ref-methods">
            <span>Способы вывода для блогеров:</span>
            <div id="rsMethods">${st.methods.map(m => `<div class="ref-m" data-mid="${esc(m.id)}"><input type="text" class="rm-name" value="${esc(m.name)}" placeholder="Название, например СБП" maxlength="40"><input type="text" class="rm-hint" value="${esc(m.hint || '')}" placeholder="Что указать: номер телефона и банк…" maxlength="120"><button type="button" class="adm-btn adm-btn-sm" data-m-del aria-label="Убрать способ">×</button></div>`).join('')}</div>
            <button type="button" class="adm-btn adm-btn-sm" id="rsMethodAdd">+ Способ вывода</button>
          </div>
        </form>
        <div class="adm-panel">
          <div class="sup-head"><h3>Пригласившие</h3></div>
          ${d.referrers.length ? `<div class="adm-table"><table><thead><tr><th>Пользователь</th><th>Код</th><th class="num">Условия</th><th class="num">Переходы</th><th class="num">Друзья</th><th class="num">Купили</th><th class="num">Начислено</th><th class="num">Баланс</th><th class="num">Выплачено</th><th>Проверка</th></tr></thead><tbody>${d.referrers.map(r => `
            <tr class="clickable" data-open-user="${r.id}">
              <td><b>${esc(r.name)}</b> ${r.blogger ? '<span class="adm-pill adm-p">блогер</span>' : ''}${r.off ? ' <span class="adm-pill bad">выключен</span>' : ''}${r.banned ? ' <span class="adm-pill bad">ЧС</span>' : ''}<small>#${r.id}${r.email ? ' · ' + esc(r.email) : ''}</small></td>
              <td class="mono">${esc(r.code || '—')}</td>
              <td class="num">${pct(r.pct ?? st.pct)}<small>другу ${pct(r.discPct ?? st.discPct)} до ${rub(r.discMax ?? st.discMax)}</small></td>
              <td class="num">${r.clicks}</td>
              <td class="num">${r.friends}</td>
              <td class="num">${r.buyers}</td>
              <td class="num">${rub(r.earned)}${r.hold ? `<small>ждёт ${rub(r.hold)}</small>` : ''}</td>
              <td class="num${r.balance < 0 ? ' neg' : ''}">${rub(r.balance)}</td>
              <td class="num">${r.paid ? rub(r.paid) : '—'}</td>
              <td>${flagsCell(r.flags)}</td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="mut">Пока никто никого не пригласил.</p>'}
        </div>`;
      box.querySelectorAll('[data-uid]').forEach(b => (b.onclick = e => { e.stopPropagation(); openUserModal(b.dataset.uid); }));
      box.querySelectorAll('[data-open-user]').forEach(tr => (tr.onclick = () => openUserModal(tr.dataset.openUser)));
      // Заявки: «Взять в работу» → перевод денег → «Выплачено»; «Отклонить» — с причиной, сумма вернётся на реферальный баланс.
      box.querySelectorAll('[data-wd-take]').forEach(b => (b.onclick = async () => {
        b.disabled = true;
        try { await API.admin.refWithdrawal(b.dataset.wdTake, { action: 'take' }); toast(`${b.dataset.wdTake}: в работе — переведите деньги и нажмите «Выплачено»`); renderTab(); }
        catch (e) { toast(e.message); renderTab(); }
      }));
      box.querySelectorAll('[data-wd-paid]').forEach(b => (b.onclick = async () => {
        const w = pending.find(x => x.id === b.dataset.wdPaid);
        const debt = w.refBalance < 0 ? `\n\n⚠ Реферальный баланс сейчас −${rub(-w.refBalance)}: после заявки вернули заказ друга. Возможно, стоит отклонить заявку и попросить подать новую на меньшую сумму.` : '';
        const note = prompt(`Заявка ${w.id}: ${rub(w.amount)} → ${w.method}, ${w.details}\nПолучатель: ${w.userName} (#${w.userId})${debt}\n\nОтметить выплаченной? Сначала переведите деньги.\nКомментарий для пользователя (необязательно), например номер перевода:`, '');
        if (note === null) return;
        b.disabled = true;
        try { await API.admin.refWithdrawal(w.id, { action: 'paid', note }); toast(`${w.id}: выплачено`); stats(); renderTab(); }
        catch (e) { toast(e.message); renderTab(); }
      }));
      box.querySelectorAll('[data-wd-reject]').forEach(b => (b.onclick = async () => {
        const w = pending.find(x => x.id === b.dataset.wdReject);
        const note = prompt(`Отклонить заявку ${w.id} на ${rub(w.amount)}?\nСумма вернётся на реферальный баланс ${w.userName}.\n\nПричина — её увидит пользователь:`, '');
        if (note === null) return;
        if (note.trim().length < 3) return toast('Напишите причину — её увидит пользователь');
        b.disabled = true;
        try { await API.admin.refWithdrawal(w.id, { action: 'reject', note }); toast(`${w.id}: отклонено, ${rub(w.amount)} вернулись на реферальный баланс`); stats(); renderTab(); }
        catch (e) { toast(e.message); renderTab(); }
      }));
      // Условия: выключатель, игры без программы, способы вывода, пересчёт «в минус» при смене процента.
      let on = st.on;
      const gamesOff = [...st.gamesOff];
      const drawOn = () => {
        $('#refOn').setAttribute('aria-pressed', on);
        $('#refOn').innerHTML = `<span class="tgl${on ? ' on' : ''}"></span><span>${on ? 'Программа работает' : 'Программа выключена: ссылки не действуют, скидок и новых начислений нет'}</span>`;
      };
      $('#refOn').onclick = () => { on = !on; drawOn(); };
      const drawGames = () => {
        $('#rsGames').innerHTML = gamesOff.map(id => `<span class="adm-pill" data-g="${esc(id)}">${esc(gameName(id))} <button type="button" data-g-del="${esc(id)}" aria-label="Убрать">×</button></span>`).join('') || '<span class="mut">все игры участвуют</span>';
        $('#rsGameAdd').innerHTML = `<option value="">+ Добавить игру</option>${fullCatalog.games.filter(g => !g.partner && !gamesOff.includes(g.id)).map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}`;
      };
      drawOn(); drawGames();
      $('#rsGames').onclick = e => { const b = e.target.closest('[data-g-del]'); if (!b) return; gamesOff.splice(gamesOff.indexOf(b.dataset.gDel), 1); drawGames(); };
      $('#rsGameAdd').onchange = e => { if (e.target.value) { gamesOff.push(e.target.value); drawGames(); } };
      $('#rsMethodAdd').onclick = () => {
        $('#rsMethods').insertAdjacentHTML('beforeend', '<div class="ref-m" data-mid=""><input type="text" class="rm-name" placeholder="Название, например USDT" maxlength="40"><input type="text" class="rm-hint" placeholder="Что указать: адрес кошелька, сеть…" maxlength="120"><button type="button" class="adm-btn adm-btn-sm" data-m-del aria-label="Убрать способ">×</button></div>');
        $('#rsMethods .ref-m:last-child .rm-name').focus();
      };
      $('#rsMethods').onclick = e => { if (e.target.closest('[data-m-del]')) e.target.closest('.ref-m').remove(); };
      let lossT;
      $('#rsPct').oninput = () => {
        clearTimeout(lossT);
        lossT = setTimeout(async () => {
          try { const l = await API.admin.refLoss($('#rsPct').value); $('#rsLoss').innerHTML = lossText(l); $('#rsLoss').classList.toggle('bad', l.losing > 0); } catch (e) {}
        }, 300);
      };
      $('#refSet').onsubmit = async e => {
        e.preventDefault();
        const methods = $$('#rsMethods .ref-m').map(r => ({ id: r.dataset.mid, name: r.querySelector('.rm-name').value, hint: r.querySelector('.rm-hint').value })).filter(m => m.name.trim());
        const body = { on, pct: $('#rsPct').value, discPct: $('#rsDisc').value, discMax: $('#rsDiscMax').value, holdDays: $('#rsHold').value, minUsd: $('#rsMin').value, gamesOff, methods };
        if (!on && st.on && !confirm('Выключить программу? Ссылки перестанут действовать, друзья не получат скидку, новых начислений не будет. Уже начисленное останется на балансах.')) return;
        try { await API.admin.refSettings(body); toast('Условия сохранены'); renderTab(); } catch (ex) { toast(ex.message); }
      };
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
              <td style="text-align:right;white-space:nowrap"><button type="button" class="adm-btn adm-btn-sm" data-req-add="${esc(r.displayQuery)}" title="Создать ручную игру с этим названием">+ В каталог</button> <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-clear-req="${esc(r.normalizedQuery)}">Очистить</button></td>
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
      box.querySelectorAll('[data-req-add]').forEach(b => (b.onclick = async () => { await loadCatalog(); openGameModal(null, b.dataset.reqAdd); }));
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
        <tr${l.action.startsWith('security.') ? ' class="sec-row"' : ''}><td class="mono">${when(l.created_at)}</td><td><b>${esc(l.admin_name)}</b></td><td class="mono">${esc(SEC_EV[l.action] || l.action)}</td><td class="mono">${esc(l.target || '—')}</td><td>${esc(l.details || '—')}</td></tr>`).join('')}</tbody></table>`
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
        <button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>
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
            <p style="margin-top:4px">Пароль: <b>${u.hasPassword ? 'задан' : 'только соцсети'}</b> · Сеансов: <b>${u.activeSessions}</b>${u.activeSessions ? ' <button type="button" class="adm-btn adm-btn-sm" id="uEndSess" title="Выйти из профиля на всех устройствах (украли пароль, потерял телефон)">Завершить все</button>' : ''}</p>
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
        <div class="u-box" style="margin-bottom:12px">
          <h4>Баланс: <span style="color:var(--ink);font-size:14px;text-transform:none;letter-spacing:0">${rub(u.balance)}</span></h4>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input type="text" id="uBalAmt" inputmode="decimal" placeholder="+500 или −200" style="width:140px;flex:none">
            <input type="text" id="uBalNote" placeholder="Причина — её увидит покупатель" maxlength="200" style="flex:1;min-width:180px">
            <button type="button" class="adm-btn adm-btn-accent adm-btn-sm" id="uBalGo">Изменить баланс</button>
          </div>
          ${u.balanceHistory.length ? `<div class="u-orders" style="max-height:200px;margin-top:10px"><table><thead><tr><th>Дата</th><th>Операция</th><th>Сумма</th><th>Остаток</th></tr></thead><tbody>${u.balanceHistory.map(t => `
            <tr><td>${when(t.at)}</td>
              <td>${esc(TXL[t.kind] || t.kind)}${t.ref && t.kind !== 'admin' ? ` <span class="mono">${esc(t.ref)}</span>` : ''}${t.note ? `<br><span class="mut">${esc(t.note)}</span>` : ''}</td>
              <td class="mono"><b${t.amount > 0 ? ' style="color:var(--ok)"' : ''}>${t.amount > 0 ? '+' : '−'}${rub(Math.abs(t.amount))}</b></td>
              <td class="mono">${rub(t.balanceAfter)}</td></tr>`).join('')}</tbody></table></div>`
            : '<p class="mut" style="margin-top:8px">Операций по балансу не было.</p>'}
        </div>
        ${refBoxHtml(u)}
        <h3 style="font-size:15px;margin-top:12px">История заказов (${u.orders.length})</h3>
        <div class="u-orders">${u.orders.length ? `<table><thead><tr><th>Заказ</th><th>Товар</th><th>Аккаунт</th><th>Сумма</th><th>Дата</th><th>Статус</th></tr></thead><tbody>${u.orders.map(o => `
          <tr>
            <td class="mono">${esc(o.id)}</td>
            <td>${esc(o.title)}</td>
            <td class="mono">${esc(o.account)}</td>
            <td class="mono"><b>${rub(o.amount)}</b></td>
            <td>${when(o.createdAt)}</td>
            <td><select class="stsel s-${esc(o.status)}" data-ust="${esc(o.id)}">${stOptions(o.status)}</select></td>
          </tr>`).join('')}</tbody></table>` : '<p class="empty">Заказов пока нет.</p>'}</div>`;

      $('#uSaveNote').onclick = async () => {
        try { await API.admin.updateUser(u.id, { adminNote: $('#uNote').value }); toast('Заметка сохранена'); renderTab(); }
        catch (e) { toast(e.message); }
      };
      $('#uAddOrd').onclick = () => { modal.hidden = true; openAddOrderModal(u.id); };
      if ($('#uEndSess')) $('#uEndSess').onclick = async () => {
        if (!confirm(`Завершить все сеансы ${u.name}? Ему придётся войти заново на всех устройствах.`)) return;
        try { const r = await API.admin.endUserSessions(u.id); toast(`Завершено сеансов: ${r.ended}`); openUserModal(u.id); }
        catch (e) { toast(e.message); }
      };
      $('#uBalGo').onclick = async e => {
        const btn = e.currentTarget;
        if (btn.disabled) return;
        const raw = $('#uBalAmt').value.trim(), note = $('#uBalNote').value.trim();
        const n = Math.round(Number(raw.replace(/[\s\u00a0]/g, '').replace(/[−–—]/g, '-').replace(',', '.')));
        if (!n) return toast('Укажите сумму: например 500 или −200');
        if (note.length < 3) return toast('Напишите причину — её увидит покупатель');
        if (!confirm(`${n > 0 ? 'Начислить' : 'Списать'} ${rub(Math.abs(n))} ${n > 0 ? 'на баланс' : 'с баланса'} ${u.name}?`)) return;
        const sig = `${u.id}|${n}|${note}`;
        if (!balPending || balPending.sig !== sig) balPending = { sig, key: Date.now().toString(36) + Math.random().toString(36).slice(2, 10) };
        btn.disabled = true;
        try {
          const r = await API.admin.userBalance(u.id, { amount: n, note, reqKey: balPending.key });
          balPending = null;
          toast(r.repeated ? `Это начисление уже прошло. Баланс ${u.name}: ${rub(r.balance)}` : `Баланс ${u.name}: ${rub(r.balance)}`);
          openUserModal(u.id); stats(); renderTab();
        } catch (e) { toast(e.message); btn.disabled = false; }
      };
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
      bindRefBox(u);
      body.querySelectorAll('[data-ust]').forEach(sel => (sel.onchange = async () => {
        try { const r = await setOrderStatus(sel.dataset.ust, sel.value); sel.className = 'stsel s-' + sel.value; statusToast(sel.dataset.ust, sel.value, r); stats(); renderTab(); if (r && r.refunded) openUserModal(u.id); }
        catch (e) { toast(e.message); openUserModal(u.id); }
      }));
    } catch (e) {
      body.innerHTML = `<button type="button" class="icon-btn x" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button><p class="empty">${esc(e.message)}</p>`;
    }
  }

  // ───────── Карточка пользователя: «Пригласи друга» ─────────
  // Блогер (может выводить деньги), свой код, процент и скидка его друзьям, выключение, отвязка, правка реферального баланса.
  function refBoxHtml(u) {
    const r = u.ref, df = r.defaults;
    return `<div class="u-box ref-box" style="margin-bottom:12px">
      <h4>Пригласи друга: <span class="u-h-val${r.balance < 0 ? ' neg' : ''}">${rub(r.balance)}</span>${r.hold ? ` <span class="mut" style="text-transform:none;letter-spacing:0">+ ${rub(r.hold)} в ожидании</span>` : ''}</h4>
      <p>${r.code ? `Код <b class="mono">${esc(r.code)}</b> · <a href="${esc(r.link)}" target="_blank" rel="noopener" class="kpi-link">ссылка</a> · переходов: <b>${r.clicks}</b> · друзей: <b>${r.friends.length}</b>` : '<span class="mut">Код появится, когда пользователь откроет «Пригласи друга» — или задайте его ниже.</span>'}</p>
      ${r.invitedBy ? `<p style="margin-top:6px">Пришёл от <button type="button" class="user-link kpi-link" data-ref-uid="${r.invitedBy.id}">${esc(r.invitedBy.name)} #${r.invitedBy.id}</button> ${VIAL[r.invitedBy.via] || ''} ${when(r.invitedBy.at)} ${flagPill(r.invitedBy.flag)} <button type="button" class="adm-btn adm-btn-sm" id="urUnbind" title="Пригласивший больше не будет получать процент с покупок этого пользователя">Отвязать</button></p>` : ''}
      ${r.unbound ? '<p class="mut" style="margin-top:6px">Отвязан от пригласившего — по ссылкам и кодам больше не привязывается.</p>' : ''}
      <div class="ref-tg">
        <button type="button" class="sup-sw" id="urBlogger" aria-pressed="${r.blogger}"><span class="tgl${r.blogger ? ' on' : ''}"></span><span>Блогер: может выводить деньги</span></button>
        <button type="button" class="sup-sw" id="urOff" aria-pressed="${r.off}"><span class="tgl${r.off ? ' on' : ''}"></span><span>Программа выключена для него</span></button>
      </div>
      <div class="sup-set ref-uset">
        <label><span>Код</span><input type="text" id="urCode" value="${esc(r.code || '')}" maxlength="24" placeholder="например, ALISA"></label>
        <label><span>Ему, % (пусто — ${pct(df.pct)})</span><input type="number" step="0.5" min="0" max="50" id="urPct" value="${r.pct ?? ''}" placeholder="${df.pct}"></label>
        <label><span>Скидка друзьям, % (пусто — ${pct(df.discPct)})</span><input type="number" step="0.5" min="0" max="50" id="urDisc" value="${r.discPct ?? ''}" placeholder="${df.discPct}"></label>
        <label><span>Скидка не больше, ₽ (пусто — ${df.discMax})</span><input type="number" step="10" min="0" id="urDiscMax" value="${r.discMax ?? ''}" placeholder="${df.discMax}"></label>
      </div>
      <p class="sup-note bad" id="urLoss" hidden></p>
      <div style="display:flex;justify-content:flex-end;margin-top:8px"><button type="button" class="adm-btn adm-btn-accent adm-btn-sm" id="urSave">Сохранить условия</button></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <input type="text" id="urAdjAmt" inputmode="decimal" placeholder="+500 или −200" style="width:140px;flex:none">
        <input type="text" id="urAdjNote" placeholder="Причина — её увидит пользователь" maxlength="200" style="flex:1;min-width:180px">
        <button type="button" class="adm-btn adm-btn-sm" id="urAdjGo">Изменить реферальный баланс</button>
      </div>
      ${r.friends.length ? `<div class="u-orders" style="max-height:220px;margin-top:12px"><table><thead><tr><th>Друг</th><th>Пришёл</th><th>Проверка</th><th>Покупок</th><th>На сумму</th><th>Начислено</th></tr></thead><tbody>${r.friends.map(f => `
        <tr><td><button type="button" class="user-link" data-ref-uid="${f.id}">${esc(f.name)}</button> <span class="mut">#${f.id}</span></td>
          <td>${when(f.at)}<br><span class="mut">${VIAL[f.via] || ''}</span></td><td>${flagPill(f.flag) || '<span class="mut">—</span>'}</td>
          <td class="mono">${f.buys}</td><td class="mono">${rub(f.spent)}</td><td class="mono"><b>${rub(f.earned)}</b></td></tr>`).join('')}</tbody></table></div>` : ''}
      ${r.history.length ? `<div class="u-orders" style="max-height:200px;margin-top:10px"><table><thead><tr><th>Дата</th><th>Операция</th><th>Сумма</th><th>Остаток</th></tr></thead><tbody>${r.history.map(h => `
        <tr><td>${when(h.at)}</td>
          <td>${esc(RTXL[h.kind] || h.kind)}${h.friend ? ` <span class="mut">${esc(h.friend)}</span>` : ''}${h.ref && refLabel(h) ? ` <span class="mono">${esc(refLabel(h))}</span>` : ''}${h.note ? `<br><span class="mut">${esc(h.note)}</span>` : ''}</td>
          <td class="mono"><b${h.amount > 0 ? ' style="color:var(--ok)"' : ''}>${h.amount > 0 ? '+' : '−'}${rub(Math.abs(h.amount))}</b></td>
          <td class="mono">${rub(h.balanceAfter)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${r.withdrawals.length ? `<p style="margin-top:10px">Заявки на вывод: ${r.withdrawals.map(w => `<span class="adm-pill ${WDC[w.status]}" title="${esc(w.method)} · ${esc(w.details)}${w.note ? ' · ' + esc(w.note) : ''}">${esc(w.id)} · ${rub(w.amount)} · ${WDL[w.status] || w.status}</span>`).join(' ')}</p>` : ''}
    </div>`;
  }
  let refAdjPending = null;
  function bindRefBox(u) {
    const r = u.ref;
    const save = async (b, msg) => {
      try { await API.admin.userRef(u.id, b); toast(msg); openUserModal(u.id); if (tab === 'ref') renderTab(); }
      catch (e) { toast(e.message); }
    };
    $$('#userModalBody [data-ref-uid]').forEach(b => (b.onclick = () => openUserModal(b.dataset.refUid)));
    if ($('#urUnbind')) $('#urUnbind').onclick = () => {
      if (confirm(`Отвязать ${u.name} от ${r.invitedBy.name}? Пригласивший перестанет получать процент с его будущих покупок. Заново привязать покупателя (по ссылке или коду) будет нельзя.`)) save({ unbind: true }, 'Отвязан от пригласившего');
    };
    $('#urBlogger').onclick = () => {
      if (confirm(r.blogger ? `Убрать статус блогера у ${u.name}? Выводить деньги он больше не сможет, только переводить на баланс сайта.` : `Сделать ${u.name} блогером? Он сможет выводить реферальный баланс деньгами.`)) save({ blogger: !r.blogger }, r.blogger ? 'Больше не блогер' : 'Теперь блогер');
    };
    $('#urOff').onclick = () => {
      if (confirm(r.off ? `Включить программу для ${u.name} снова?` : `Выключить программу для ${u.name}? Его ссылка перестанет давать скидку, начисления будут ждать, переводы и вывод — недоступны.`)) save({ off: !r.off }, r.off ? 'Программа включена' : 'Программа выключена');
    };
    // Процент выше обычного: показываем, на скольких товарах начисление больше прибыли.
    let lossT;
    const lossCheck = () => {
      clearTimeout(lossT);
      const v = Number($('#urPct').value);
      if (!$('#urPct').value || !(v > r.defaults.pct)) { $('#urLoss').hidden = true; return; }
      lossT = setTimeout(async () => {
        try {
          const l = await API.admin.refLoss(v);
          $('#urLoss').textContent = !l.total ? 'Себестоимость товаров неизвестна — проверить, уйдут ли товары в минус, не получится.'
            : l.losing ? `При ${pct(v)} начисление больше прибыли на ${l.losing} из ${l.total} товаров — например, ${l.examples.slice(0, 3).map(x => `${x.game} — ${x.title}: прибыль ${rub(x.profit)}, начисление ${rub(x.reward)}`).join('; ')}.`
            : `При ${pct(v)} все ${l.total} товаров с известной себестоимостью остаются в плюсе.`;
          $('#urLoss').classList.toggle('bad', l.losing > 0);
          $('#urLoss').hidden = false;
        } catch (e) {}
      }, 300);
    };
    $('#urPct').oninput = lossCheck;
    lossCheck();
    $('#urSave').onclick = () => save({ code: $('#urCode').value, pct: $('#urPct').value, discPct: $('#urDisc').value, discMax: $('#urDiscMax').value }, 'Условия сохранены');
    $('#urAdjGo').onclick = async e => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      const raw = $('#urAdjAmt').value.trim(), note = $('#urAdjNote').value.trim();
      const n = Math.round(Number(raw.replace(/[\s ]/g, '').replace(/[−–—]/g, '-').replace(',', '.')));
      if (!n) return toast('Укажите сумму: например 500 или −200');
      if (note.length < 3) return toast('Напишите причину — её увидит пользователь');
      if (!confirm(`${n > 0 ? 'Начислить' : 'Списать'} ${rub(Math.abs(n))} ${n > 0 ? 'на реферальный баланс' : 'с реферального баланса'} ${u.name}?`)) return;
      const sig = `${u.id}|${n}|${note}`;
      if (!refAdjPending || refAdjPending.sig !== sig) refAdjPending = { sig, key: newKey() };
      btn.disabled = true;
      try {
        const res = await API.admin.userRef(u.id, { adjust: { amount: n, note, reqKey: refAdjPending.key } });
        refAdjPending = null;
        toast(`Реферальный баланс ${u.name}: ${rub(res.refBalance)}`);
        openUserModal(u.id); stats();
        if (tab === 'ref') renderTab();
      } catch (ex) { toast(ex.message); btn.disabled = false; }
    };
  }

  // ───────── Товары игры (из каталога и ручные) и ручные игры ─────────
  // p — товар из каталога админки; null — новый ручной товар. У товара из каталога пустое название — как в каталоге.
  function pkgRow(p) {
    const manual = !p || p.manual;
    const renamed = p && !manual && p.title !== p.baseTitle;
    const info = !p ? 'Новый товар — выдаёте вы'
      : manual ? 'Ручной товар — выдаёте вы'
      : `${p.pinned ? 'Цена закреплена' : p.autoPrice ? 'Цена по наценке' : 'Базовая цена'} · база ${rub(p.basePrice ?? p.price)}${renamed ? ` · в каталоге: «${esc(p.baseTitle)}»` : ''}`;
    return `<div class="pkg-row${manual ? ' manual' : ''}${p ? '' : ' is-new'}${p?.hidden ? ' is-hidden' : ''}"${!p ? '' : manual ? ` data-mid="${esc(p.id)}"` : ` data-pid="${esc(p.id)}"`}>
      <div class="pkg-line">
        <input class="pkg-title" maxlength="80" value="${p ? esc(p.title) : ''}" placeholder="${manual ? 'Название, например «500 кристаллов»' : esc(p.baseTitle)}" aria-label="Название товара">
        <input class="pkg-price" type="number" min="1" max="1000000" value="${!p ? '' : manual || p.pinned ? p.price : ''}" placeholder="${manual ? '₽' : p.price}" aria-label="Цена, ₽"${manual ? '' : ' title="Пустое поле — цена не закреплена: по наценке (если включено) или базовая"'}>
        <button type="button" class="adm-btn adm-btn-sm" data-toggle-pkg>${p?.hidden ? 'Скрыт' : 'Виден'}</button>
        ${manual ? '<button type="button" class="adm-btn adm-btn-sm adm-btn-ghost pkg-x" data-del-pkg title="Удалить товар">Удалить</button>' : ''}
      </div>
      <textarea class="pkg-desc" rows="1" maxlength="400" placeholder="Описание для покупателя (необязательно)" title="Что входит, как активировать, для какого региона. Покупатель видит описание в блоке «Ваш заказ», когда выбирает этот товар." aria-label="Описание товара">${p?.desc ? esc(p.desc) : ''}</textarea>
      <small class="pkg-meta">${info}</small>
    </div>`;
  }

  let editGame = null, gameIcon;   // gameIcon: undefined — не менялась, null — убрать, строка — новая картинка (data:URL)
  const npRow = () => `<div class="np-row"><input class="adm-input np-t" maxlength="80" placeholder="Название товара"><input class="adm-input np-p" type="number" min="1" max="1000000" placeholder="Цена, ₽"><button type="button" class="adm-btn adm-btn-ghost" data-np-del title="Убрать строку">Убрать</button></div>`;
  function openGameModal(g, presetName = '') {
    editGame = g; gameIcon = undefined;
    const isBase = !!g && !g.manual;
    $('#gmTitle').textContent = g ? `Изменить: ${g.name}` : 'Новая игра или сервис';
    $('#gmSub').textContent = isBase
      ? 'Игра из основного каталога. Здесь меняется только то, что видит покупатель, — товары, цены и автозакуп остаются как были.'
      : 'Товары этой игры выдаёте вы: после оплаты заказ появится во вкладке «Заказы» и будет ждать выдачи.';
    $('#gmName').value = g ? g.name : presetName;
    $('#gmCur').value = g ? g.cur : '';
    $('#gmCat').innerHTML = fullCatalog.categories.map(c => `<option value="${esc(c.id)}"${(g ? g.cat : 'cur') === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
    $('#gmField').value = g ? g.field.label : 'ID игрока';
    $('#gmPh').value = g ? g.field.placeholder || '' : '';
    $('#gmDesc').value = g?.desc || '';
    $('#gmPopular').checked = !!g?.popular;
    $('#gmFresh').checked = g ? !!g.fresh : true;
    $('#gmCode').checked = !!g?.recordWarning;
    $('#gmHiddenRow').hidden = !!g;
    $('#gmHidden').checked = false;
    $('#gmPkgs').hidden = !!g;
    $('#gmPkgList').innerHTML = g ? '' : npRow() + npRow();
    $('#gmIconImg').src = g ? gIcon(g) : 'assets/icon.svg';
    // У игры из каталога своя иконка лежит в game-icons; «Исходная» возвращает иконку из каталога.
    $('#gmIconDel').textContent = isBase ? 'Исходная' : 'Убрать';
    $('#gmIconDel').hidden = isBase ? !String(g.iconUrl || '').startsWith('game-icons/') : !g?.iconUrl || g.iconUrl === 'assets/icon.svg';
    $('#gmResetMeta').hidden = !(isBase && g.metaOverride);
    $('#gmErr').hidden = true;
    $('#gmSubmit').textContent = g ? 'Сохранить' : 'Создать';
    $('#gameModal').hidden = false;
    setTimeout(() => $('#gmName').focus(), 30);
  }
  $('#gmAddPkg').onclick = () => { $('#gmPkgList').insertAdjacentHTML('beforeend', npRow()); $('#gmPkgList').lastElementChild.querySelector('.np-t').focus(); };
  $('#gmPkgList').addEventListener('click', e => { if (e.target.closest('[data-np-del]')) e.target.closest('.np-row').remove(); });
  $('#gmIconPick').onclick = () => $('#gmIconFile').click();
  $('#gmIconDel').onclick = () => { gameIcon = null; $('#gmIconImg').src = editGame?.orig?.iconUrl || 'assets/icon.svg'; $('#gmIconDel').hidden = true; };
  $('#gmResetMeta').onclick = async () => {
    const g = editGame;
    if (!g || !confirm(`Вернуть карточку «${g.orig?.name || g.name}» как в каталоге?\n\nНазвание, подпись, категория, поле получателя, метки, иконка и описание станут исходными. Товары и цены не изменятся.`)) return;
    try {
      await API.admin.saveGame(g.id, { resetMeta: true });
      $('#gameModal').hidden = true;
      toast(`${g.orig?.name || g.name}: карточка как в каталоге`);
      stats(); await renderTab();
    } catch (ex) { $('#gmErr').textContent = ex.message; $('#gmErr').hidden = false; }
  };
  // Иконка: обрезаем по центру в квадрат 256×256 прямо в браузере и отправляем WebP (или JPEG).
  $('#gmIconFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) return toast('Файл больше 15 МБ — выберите поменьше.');
    try {
      const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Не получилось открыть картинку.')); i.src = src; });
      const side = Math.min(img.naturalWidth, img.naturalHeight), S = 256;
      const c = document.createElement('canvas'); c.width = c.height = S;
      const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
      let data = c.toDataURL('image/webp', 0.88);
      if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', 0.9);
      gameIcon = data; $('#gmIconImg').src = data; $('#gmIconDel').hidden = false;
    } catch (ex) { toast(ex.message || 'Не удалось открыть картинку'); }
  };
  $('#gameForm').onsubmit = async e => {
    e.preventDefault();
    const err = $('#gmErr'); err.hidden = true;
    const body = {
      name: $('#gmName').value, cur: $('#gmCur').value, cat: $('#gmCat').value,
      fieldLabel: $('#gmField').value, fieldPlaceholder: $('#gmPh').value, desc: $('#gmDesc').value,
      popular: $('#gmPopular').checked, fresh: $('#gmFresh').checked,
      ...(gameIcon !== undefined ? { icon: gameIcon } : {}),
    };
    if (!editGame) {
      const same = fullCatalog.games.find(x => x.name.trim().toLowerCase() === body.name.trim().toLowerCase());
      if (same && !confirm(`«${same.name}» уже есть в каталоге. Ручной товар можно добавить прямо в неё: «Товары и цены» → «+ Добавить товар».\n\nВсё равно создать отдельную игру с таким же названием?`)) return;
      body.hidden = $('#gmHidden').checked;
      body.recordWarning = $('#gmCode').checked;
      body.packages = [];
      for (const r of $$('#gmPkgList .np-row')) {
        const title = r.querySelector('.np-t').value.trim(), price = r.querySelector('.np-p').value.trim();
        if (!title && !price) continue;
        if (!title || !(Number(price) > 0)) { err.textContent = 'У каждого товара укажите название и цену (или уберите пустую строку).'; err.hidden = false; return; }
        body.packages.push({ title, price: Number(price) });
      }
    }
    $('#gmSubmit').disabled = true;
    let newId = null;
    try {
      if (editGame) {
        await API.admin.saveGame(editGame.id, body);
        if ($('#gmCode').checked !== !!editGame.recordWarning) await API.admin.updateGame(editGame.id, { recordWarning: $('#gmCode').checked });
        toast(`Сохранено: ${body.name.trim()}`);
      } else {
        const r = await API.admin.createGame(body);
        expandedGames.add(r.id); newId = r.id;
        toast(body.packages.length ? `Добавлено: ${body.name.trim()}${body.hidden ? ' (скрыта)' : ' — уже на сайте'}` : `Добавлено: ${body.name.trim()}. Теперь добавьте товары — без них игры не видно на сайте.`);
        $('#search').value = '';
        if (tab !== 'catalog') switchTab('catalog');
      }
      $('#gameModal').hidden = true;
      stats(); await renderTab();
      // Новая игра — в конце списка: прокручиваем к ней.
      if (newId) document.querySelector(`.cat-card[data-gid="${CSS.escape(newId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    $('#gmSubmit').disabled = false;
  };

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
  $('#supFilter').onchange = renderTab;
  $('#admRefresh').onclick = () => { stats(); renderTab(); toast('Обновлено'); };

  await Promise.all([stats(), renderTab()]);
  setInterval(() => {
    if (!document.hidden && (tab === 'orders' || tab === 'users') && $('#userModal').hidden && $('#addOrderModal').hidden && $('#reviewReplyModal').hidden && !document.activeElement?.classList.contains('stsel')) {
      stats(); renderTab();
    }
  }, 15000);
})();
