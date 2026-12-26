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
  const STATUS = { pending: 'Ждёт оплаты', unpaid: 'Не оплачен', paid: 'Оплачен', processing: 'Выдаётся', done: 'Выполнен', canceled: 'Отменён', refunded: 'Возврат' };
  const PROV = { google: 'Google', discord: 'Discord', steam: 'Steam', telegram: 'Telegram' };
  const SUP_ST = { creating: 'создаём заказ', pending: 'в очереди', processing: 'выполняет', completed: 'выдал', failed: 'ошибка', cancelled: 'отменил', refunded: 'вернул деньги', error: 'не закуплен' };
  const SUP_CLS = { completed: 'ok', failed: 'bad', cancelled: 'bad', refunded: 'bad', error: 'bad' };
  const usd = n => n == null ? '—' : '$' + Number(n).toFixed(Number(n) < 1 ? 4 : 2);
  const PAY_L = { SBP: 'СБП', CARD: 'карта', CRYPTO: 'USDT', BALANCE: 'баланс', BONUS: 'бонусы', GIFT: 'приз' };
  // События безопасности в журнале
  const SEC_EV = {
    'security.admin.login': '🔐 вход на сайт', 'security.admin.resume': '🔐 доверенный браузер', 'security.admin.2fa': '🔐 вход в админку по коду', 'security.2fa.on': '🔐 подключено приложение',
    'security.2fa.fail': '⚠️ неверный код админки', 'security.2fa.backup': '🔐 новые резервные коды', 'security.admin.pw_locked': '⚠️ подбор пароля: вход закрыт', 'security.admin.pw_reset': '🔐 новый пароль по коду из письма',
    'security.admin.session_end': '🔐 завершён сеанс', 'security.admin.sessions_end_all': '🔐 выход на других устройствах', 'security.2fa.reset_cli': '🔐 сброс кода (сервер)',
    // Действия админов
    'support.reply': 'ответ в поддержку', 'support.close': 'обращение закрыто', 'support.open': 'обращение открыто',
    'order.status': 'статус заказа', 'order.code': 'код к заказу', 'order.create': 'заказ вручную', 'order.supplier': 'закупка у поставщика',
    'user.balance': 'баланс покупателя', 'user.update': 'изменён покупатель', 'user.sessions_end': 'покупатель разлогинен',
    'game.create': 'добавлена игра', 'game.update': 'изменена игра', 'game.delete': 'удалена игра',
    'catalog.update': 'изменён каталог', 'catalog.manual': 'товар вручную', 'catalog.reset': 'сброс каталога', 'catalog.record_warning': 'предупреждение каталога',
    'promo.create': 'новый промокод', 'promo.toggle': 'промокод вкл/выкл', 'promo.delete': 'удалён промокод',
    'review.hide': 'отзыв скрыт/показан', 'review.delete': 'удалён отзыв', 'review.reply.delete': 'удалён ответ на отзыв',
    'request.clear': 'заявки очищены', 'request.delete': 'удалена заявка', 'broadcast': 'рассылка',
    'suppliers.auto': 'автозакуп вкл/выкл', 'suppliers.pick': 'поставщик товара', 'suppliers.data': 'данные от поставщика', 'suppliers.markup': 'наценка', 'suppliers.settings': 'настройки поставщика', 'health.mute': 'скрыта проблема во «Внимании»',
    'ref.settings': 'рефералы: условия', 'ref.payout': 'рефералы: выплата', 'ref.reject': 'рефералы: отказ в выводе', 'user.ref': 'рефералы: пользователь',
    'crm.stage': 'CRM: этап клиента', 'crm.message': 'CRM: сообщение клиенту', 'crm.focus': 'CRM: подсказка скрыта/возвращена',
    'crm.task': 'CRM: новая задача', 'crm.task.done': 'CRM: задача сделана', 'crm.task.reopen': 'CRM: задача снова в работе', 'crm.task.delete': 'CRM: задача удалена',
  };
  // Операции по балансу покупателя
  const TXL = { topup: 'Пополнение', order: 'Оплата заказа', refund: 'Возврат за заказ', admin: 'Изменение админом', referral: 'С реферального баланса',
    supplement: 'Доплата за заказ', supplement_return: 'Возврат доплаты' };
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
  // «Не оплачен» магазин ставит сам, это уже закрытый заказ: отменять его незачем.
  const seenStatus = o => o.unpaid ? 'unpaid' : o.status;
  const stOptions = cur => Object.entries(STATUS).filter(([k]) => k === cur || k !== 'pending' && k !== 'unpaid' && !(k === 'canceled' && cur === 'unpaid'))
    .map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${v}</option>`).join('');
  const statusToast = (id, st, r) => toast(`${id}: ${STATUS[st]}${r && r.refunded ? ` · ${rub(r.refunded)} вернули на баланс` : ''}`);
  const gIcon = g => g?.iconUrl || (g?.icon ? 'assets/games/' + g.icon : 'assets/icon.svg');
  const pct = n => String(Math.round(Number(n) * 100) / 100).replace('.', ',') + '%';
  const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };

  let toastT;
  const toast = t => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 2800); };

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
    if (st.remembered) {
      try { if ((await API.admin.tfaResume()).active) return true; } catch {}
    }
    document.querySelector('.help-viewer[open]')?.close();
    // Открытая карточка закрыла бы собой окно кода: прячем её, после входа возвращаем.
    const appWas = !$('#app').hidden, cards = $$('.modal:not([hidden])');
    cards.forEach(m => (m.hidden = true));
    $('#app').hidden = true;
    gate.hidden = false;
    const ok = await new Promise(resolve => (st.enabled ? gateVerify : st.canSetup ? gateSetup : gateReauth)(resolve, st));
    gate.hidden = true;
    $('#app').hidden = !appWas;
    cards.forEach(m => (m.hidden = false));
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
  const deviceChoice = `<label class="gate-remember"><input id="rememberAdmin" type="checkbox">
    <span>Запомнить этот браузер до 30 дней<small>Только на личном устройстве. При смене IP или выходе из аккаунта код понадобится снова.</small></span></label>`;
  function gateVerify(resolve, st) {
    const f = codeForm('Войти', async code => { await API.admin.tfaVerify(code, !backup && $('#rememberAdmin').checked); resolve(true); });
    gateBody.innerHTML = `<h1>Вход в админку</h1>
      <p id="gateHint">Введите шестизначный код из приложения.</p>
      ${deviceChoice}${f.html}
      <button type="button" class="gate-alt" id="gateAlt">Ввести резервный код</button>
      <p class="mut">Без запоминания код нужен через ${st.hours || 12} часов или после двух часов бездействия. Осталось резервных кодов — ${st.backupLeft}.</p>`;
    f.bind();
    let backup = false;
    $('#gateAlt').onclick = () => {
      backup = !backup;
      $('.gate-remember').hidden = backup;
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
      const r = await API.admin.tfaEnable(code, $('#rememberAdmin').checked);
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
      ${deviceChoice}${f.html}`;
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
      catch (e) {
        if (e.code !== 'ADMIN_2FA') throw e;
        const history = $('#priceHistory').open ? $('#priceHistory') : $('#buyHistory');
        const reopen = history.open;
        if (reopen) history.close();
        if (!(await regate())) throw e;
        if (reopen) history.showModal();
        return call(...a);
      }
    };
  }
  $('#admLock').hidden = false;
  const buyerTest = $('#buyerTest[data-ready]');
  if (buyerTest) buyerTest.hidden = false;
  $('#admLock').onclick = async () => {
    try { await API.admin.tfaLock(); location.href = './'; }
    catch (e) { toast('Не удалось закрыть админку. '+e.message); }
  };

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

  // ───────── Популярность — тот же порядок, что на витрине (rank.js) ─────────
  // Своих счётчиков продаж нет: порядок игр и товаров — по рейтингу витрин конкурентов, как на сайте.
  // game, lot — место игры и товара в этом порядке (скрытые — на своём месте).
  // w — вес товара, как в «Популярном» на главной: игра — по месту среди видимых на сайте, товар — по месту в игре; скрытое — без веса.
  // Steam — один товар со строкой на регион: w — все его быстрые суммы, region — суммы региона.
  function popularity() {
    const R = window.VGRank, game = new Map(), lot = new Map(), w = new Map(), region = new Map();
    if (!R) return { game, lot, w, region };
    R.sortGames(fullCatalog.games).forEach((g, i) => {
      game.set(g.id, i);
      R.sortPackages(g.id, (g.packages || []).slice()).forEach((p, j) => lot.set(g.id + '|' + p.id, j));
    });
    // Как в каталоге для покупателей: без скрытых игр и товаров и без игр, где не осталось товаров.
    const shown = fullCatalog.games.filter(g => !g.hidden && (g.custom || g.partner || (g.packages || []).some(p => !p.hidden)));
    R.sortGames(shown).forEach((g, rank) => {
      const month = R.gameMonth(rank);
      if (g.custom) {
        const q = (g.custom.regions || []).filter(r => r.cur === 'RUB' || r.rate > 0)
          .flatMap(r => (r.quick || []).map((a, i) => ({ cur: r.cur, s: R.steamScore(r.cur, i) }))).sort((a, b) => b.s - a.s);
        R.lotWeights(month, q.length).forEach((x, j) => {
          region.set(g.id + '|' + q[j].cur, (region.get(g.id + '|' + q[j].cur) || 0) + x);
          w.set(g.id + '|', (w.get(g.id + '|') || 0) + x);
        });
        return;
      }
      const ps = R.sortPackages(g.id, g.packages.filter(p => !p.hidden));
      R.pkgWeights(month, ps).forEach((x, j) => w.set(g.id + '|' + ps[j].id, x));
    });
    return { game, lot, w, region };
  }

  // ───────── Статистика за период ─────────
  // Период выбирается над карточками и запоминается в этом браузере. Карточки сравнивают его с таким же прошлым периодом
  // на тот же момент (сегодня — со вчера до этого часа). Вкладка «Статистика» — график и разбивка за тот же период.
  const MON_G = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MON_S = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const MON_N = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const num = n => Number(n || 0).toLocaleString('ru-RU');
  const money = n => (n < 0 ? '−' : '') + rub(Math.abs(Math.round(n)));
  const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let period = { kind: '7d' };
  try { const v = JSON.parse(store.get('vaigame-adm-period')); if (v && /^(today|yesterday|7d|30d|month|prevmonth|all|custom)$/.test(v.kind)) period = v; } catch {}
  const periodChips = () => {
    const m = new Date().getMonth();
    return [['today', 'Сегодня'], ['yesterday', 'Вчера'], ['7d', '7 дней'], ['30d', '30 дней'], ['month', cap(MON_N[m])], ['prevmonth', cap(MON_N[(m + 11) % 12])], ['all', 'Всё время'], ['custom', 'Даты…']];
  };
  const statQuery = detail => ({ period: period.kind, tzo: -new Date().getTimezoneOffset(),
    ...(period.kind === 'custom' ? { from: period.from, to: period.to } : {}), ...(detail ? { detail: 1 } : {}) });
  // Подпись периода из местного времени сервера ('YYYY-MM-DDTHH:MM', конец не включается): «4–10 декабря», «9 декабря до 20:04».
  const pd = s => ({ y: +s.slice(0, 4), m: +s.slice(5, 7) - 1, d: +s.slice(8, 10) });
  const prevDay = s => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) - 864e5).toISOString().slice(0, 10);
  function rangeText(from, to) {
    const part = to.slice(11, 16) !== '00:00', a = pd(from), b = pd(part ? to : prevDay(to));
    const yr = x => x.y !== new Date().getFullYear() ? ` ${x.y}` : '';
    const s = a.y !== b.y ? `${a.d} ${MON_G[a.m]} ${a.y} – ${b.d} ${MON_G[b.m]} ${b.y}`
      : a.m !== b.m ? `${a.d} ${MON_G[a.m]} – ${b.d} ${MON_G[b.m]}${yr(b)}`
      : a.d !== b.d ? `${a.d}–${b.d} ${MON_G[a.m]}${yr(b)}` : `${a.d} ${MON_G[a.m]}${yr(b)}`;
    return part ? `${s} до ${to.slice(11, 16)}` : s;
  }
  // Изменение к прошлому периоду: ▲/▼ и проценты (от нуля или минуса — разница в рублях или штуках).
  function delta(cur, prev, fmt, was) {
    if (prev == null) return '';
    const t = ` title="${esc(was)}"`;
    if (Math.round(cur) === Math.round(prev)) return `<span class="dlt"${t}>как было</span>`;
    const up = cur > prev, p = Math.round(Math.abs(cur - prev) / prev * 100);
    return `<span class="dlt ${up ? 'up' : 'down'}"${t}><span aria-hidden="true">${up ? '▲' : '▼'}</span> ${prev > 0 ? (p > 999 ? '>999' : p) + '%' : fmt(Math.abs(cur - prev))}</span>`;
  }
  function renderPeriodBar(P) {
    $('#stPeriods').innerHTML = periodChips().map(([k, l]) => `<button type="button" class="st-chip${period.kind === k ? ' on' : ''}" data-period="${k}" aria-pressed="${period.kind === k}">${l}</button>`).join('');
    $('#stCustom').hidden = period.kind !== 'custom';
    if (period.kind === 'custom') { $('#stFrom').value ||= period.from; $('#stTo').value ||= period.to; }
    if (!P) return;
    const cmp = P.cmpFrom ? ` · сравниваем с ${rangeText(P.cmpFrom, P.cmpTo)}` : '';
    $('#stRange').textContent = (P.kind === 'all' ? `Всё время: ${rangeText(P.from, P.to)}` : rangeText(P.from, P.to)) + cmp;
  }
  function renderKpi(s) {
    const queue = s.pendingFulfill || 0;
    const badge = (id, n) => { const el = $(id); if (el) { el.textContent = n || 0; el.hidden = !(n > 0); } };
    badge('#helpCnt', s.supportWaiting); badge('#nyCnt',s.winterWaiting); badge('#crmCnt', (s.crm?.tasks || 0) + (s.crm?.contacts || 0));
    badge('#queueCnt', queue); badge('#reqCnt', s.gameRequests); badge('#rvCnt', s.unrepliedReviews); badge('#refCnt', s.refWithdrawals);
    // «Внимание»: есть срочное — красный значок с числом срочных, иначе — число важных.
    const h = s.health || {};
    badge('#hlCnt', h.crit || h.warn); $('#hlCnt')?.classList.toggle('crit', h.crit > 0);
    if ($('#hlCnt')) $('#hlCnt').title = `Срочно: ${h.crit || 0} · Важно: ${h.warn || 0}`;
    renderPeriodBar(s.period);
    const c = s.cur, p = s.prev;
    const was = p ? `За ${rangeText(s.period.cmpFrom, s.period.cmpTo)}: ` : '';
    const kpi = (label, value, d, lines, tip = '') => `<div class="kpi"><small${tip ? ` title="${esc(tip)}"` : ''}>${label}</small>
      <div class="kpi-v"><b>${value}</b>${d}</div>${lines.filter(Boolean).map(l => `<span>${l}</span>`).join('')}</div>`;
    const noCost = c.orders - c.nCost;
    const seg = (...parts) => parts.filter(Boolean).map(x => `<span class="nw">${x}</span>`).join(' · ');
    $('#stats').innerHTML = [
      kpi('Выручка', money(c.revenue), delta(c.revenue, p?.revenue, money, was + money(p?.revenue)), [
        seg(c.orders ? `средний чек ${money(c.avg)}` : 'оплат не было', p && `было ${money(p.revenue)}`),
        seg(c.topups && `пополнили баланс на ${money(c.topups)}`, s.balances && `на балансах ${money(s.balances)}`),
      ], 'Сумма оплаченных заказов, оформленных за период, вместе с комиссией за способ оплаты. Отменённые и возвраты не входят.'),
      kpi('Прибыль', money(c.profit), c.nCost || p?.nCost ? delta(c.profit, p?.profit, money, was + money(p?.profit)) : '', [
        c.nCost ? seg(`маржа ${pct(Math.round(c.profit / c.revCost * 1000) / 10)}`, `по ${c.nCost} из ${c.orders} ${plural(c.orders, 'заказа', 'заказов', 'заказов')}`) : 'нет заказов, закупленных у поставщика',
        c.nCost && noCost ? `не учтены: ${noCost} без закупки у поставщика` : '',
      ], 'Оплата покупателя минус комиссия платёжной системы, закупка у поставщика и процент пригласившему. Считается по заказам, закупленным у поставщика: у выданных вручную себестоимость неизвестна.'),
      kpi('Оплаченные заказы', num(c.orders), delta(c.orders, p?.orders, num, was + num(p?.orders)), [
        c.created ? seg(`оформили ${num(c.created)}`, `оплатили ${Math.round(c.orders / c.created * 100)}%`) : 'заказов не оформляли',
        `<button type="button" class="kpi-link" id="goQueue">ждут выдачи: ${queue}</button>`,
      ], 'Заказы, оформленные за период и оплаченные (отменённые и возвраты не входят). «Оформили» — все заказы за период, и неоплаченные тоже.'),
      kpi('Покупатели', num(c.buyers), delta(c.buyers, p?.buyers, num, was + num(p?.buyers)), [
        c.buyers ? seg(`новых ${num(c.newBuyers)}`, `покупали раньше ${num(c.buyers - c.newBuyers)}`) : 'покупок не было',
        seg(`регистраций ${num(c.regs)}`, `всего ${num(s.users)}`, s.bannedUsers && `в ЧС ${s.bannedUsers}`),
      ], 'Сколько разных людей оплатили заказы за период. Новые — первая оплата за всё время пришлась на этот период.'),
    ].join('');
    $('#goQueue').onclick = () => {
      if (!leaveCatalogOk()) return;
      switchTab('orders');
      $('#statusFilter').value = 'queue';
      renderTab();
    };
  }
  // Один запрос на всё: карточки и, на вкладке «Статистика», график с разбивкой. Ответ на устаревший запрос не рисуется.
  let statSeq = 0;
  async function stats() {
    const seq = ++statSeq, detail = tab === 'stats';
    let s;
    try { s = await API.admin.stats(statQuery(detail)); } catch (e) { if (seq === statSeq) throw e; return; }
    if (seq !== statSeq) return;
    renderKpi(s);
    if (detail && tab === 'stats' && s.detail) renderStatsTab(s);
  }
  // Период запоминается, только когда сервер его принял; неверные даты оставляют прежний период и открытую форму.
  async function setPeriod(next) {
    const was = period;
    period = next;
    renderPeriodBar(null);
    try {
      await stats();
      if (period === next) store.set('vaigame-adm-period', JSON.stringify(next));
      if (tab === 'crm') crmUi.period();
    } catch (e) {
      if (period !== next) return;
      period = was;
      renderPeriodBar(null);
      if (next.kind === 'custom') openCustom();
      toast(e.message);
    }
  }
  // Свой период: по умолчанию — последние 14 дней; показываем после «Показать».
  function openCustom() {
    const t = new Date(), f = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 13);
    if (!$('#stFrom').value) $('#stFrom').value = period.from || isoDay(f);
    if (!$('#stTo').value) $('#stTo').value = period.to || isoDay(t);
    $('#stCustom').hidden = false;
    $$('#stPeriods .st-chip').forEach(x => x.classList.toggle('on', x.dataset.period === 'custom'));
  }
  $('#stPeriods').addEventListener('click', e => {
    const b = e.target.closest('[data-period]');
    if (!b) return;
    if (b.dataset.period !== 'custom') return setPeriod({ kind: b.dataset.period });
    openCustom();
    $('#stFrom').focus();
  });
  $('#stCustom').onsubmit = e => {
    e.preventDefault();
    let from = $('#stFrom').value, to = $('#stTo').value;
    if (!from || !to) return toast('Выберите обе даты');
    if (from > to) [from, to] = [to, from];
    $('#stFrom').value = from; $('#stTo').value = to;
    setPeriod({ kind: 'custom', from, to });
  };

  // ───────── Вкладка «Статистика»: график и разбивка ─────────
  const CHART = { revenue: ['Выручка', money], profit: ['Прибыль', money], orders: ['Заказы', num] };
  const UNIT_T = { hour: 'по часам', day: 'по дням', month: 'по месяцам' };
  let chartMetric = CHART[store.get('vaigame-adm-chart')] ? store.get('vaigame-adm-chart') : 'revenue';
  let statMore = {};
  // Подписи столбцов: на оси — коротко, в подсказке — полностью.
  const keyShort = (k, unit, first) => unit === 'hour' ? `${k.slice(11, 13)}:00`
    : unit === 'day' ? `${+k.slice(8, 10)} ${MON_S[+k.slice(5, 7) - 1]}`
    : `${k.slice(5, 7) === '05' ? 'май' : MON_S[+k.slice(5, 7) - 1]}${first || k.slice(5, 7) === '01' ? ` ${k.slice(0, 4)}` : ''}`;
  const keyLong = (k, unit) => unit === 'hour' ? `${+k.slice(8, 10)} ${MON_G[+k.slice(5, 7) - 1]}, ${k.slice(11, 13)}:00–${String(+k.slice(11, 13) + 1).padStart(2, '0')}:00`
    : unit === 'day' ? `${+k.slice(8, 10)} ${MON_G[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}, ${['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][new Date(k + 'T12:00').getDay()]}`
    : `${MON_N[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
  // Ось: «круглые» деления, крупные числа — в тысячах.
  const niceStep = v => { const e = 10 ** Math.floor(Math.log10(v)), f = v / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e; };
  const axisNum = (v, m, big) => m === 'orders' || big < 1e4 ? num(v) : big >= 1e6 ? `${String(Math.round(v / 1e5) / 10).replace('.', ',')} млн` : v ? `${String(Math.round(v / 100) / 10).replace('.', ',')} тыс` : '0';
  function chartHtml(s, width) {
    const ser = s.detail.series, m = chartMetric, unit = s.period.unit, now = s.period.nowKey;
    const vals = ser.map(x => x[m]);
    const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
    const step = Math.max(m === 'orders' ? 1 : 10, niceStep((hi - lo) / 4 || 1));
    const top = Math.max(step, Math.ceil(hi / step) * step), bot = Math.floor(lo / step) * step;
    const pos = v => (v - bot) / (top - bot) * 100;
    const ticks = []; for (let t = bot; t <= top + step / 2; t += step) ticks.push(t);
    const every = Math.max(1, Math.ceil(ser.length / Math.max(3, Math.floor(width / 64))));
    const z = pos(0);
    const cols = ser.map((x, i) => {
      const v = x[m], fut = x.k > now;
      const h = Math.abs(pos(v) - z);
      const bar = v ? `<i class="ch-bar${v < 0 ? ' neg' : ''}" style="bottom:${(v < 0 ? pos(v) : z).toFixed(2)}%;height:${Math.max(h, 0.8).toFixed(2)}%"></i>` : '';
      return `<button type="button" class="ch-col${fut ? ' fut' : ''}" data-i="${i}" aria-label="${esc(keyLong(x.k, unit))}: ${esc(CHART[m][1](v))}"${fut ? ' tabindex="-1"' : ''}>${bar}</button>`;
    }).join('');
    const xl = ser.map((x, i) => `<span>${i % every === 0 ? esc(keyShort(x.k, unit, i === 0)) : ''}</span>`).join('');
    return `<div class="ch" style="--n:${ser.length}">
      <div class="ch-y" aria-hidden="true">${ticks.map(t => `<span style="bottom:${pos(t).toFixed(2)}%">${axisNum(t, m, Math.max(top, -bot))}</span>`).join('')}</div>
      <div class="ch-plot">${ticks.map(t => `<i class="ch-gl${t === 0 ? ' z' : ''}" style="bottom:${pos(t).toFixed(2)}%"></i>`).join('')}<div class="ch-cols">${cols}</div></div>
      <div class="ch-x" aria-hidden="true">${xl}</div>
      <div class="ch-tip" role="status" hidden></div>
    </div>`;
  }
  function bindChart(root, s) {
    const ch = root.querySelector('.ch'), tip = ch.querySelector('.ch-tip'), unit = s.period.unit;
    const show = col => {
      const x = s.detail.series[+col.dataset.i];
      if (!x || col.classList.contains('fut')) return (tip.hidden = true);
      tip.innerHTML = `<b>${esc(keyLong(x.k, unit))}</b>
        <span><i>Выручка</i>${money(x.revenue)}</span><span><i>Заказы</i>${num(x.orders)}</span>
        <span><i>Прибыль</i>${x.nCost ? `${money(x.profit)}${x.nCost < x.orders ? ` <small>по ${x.nCost} из ${x.orders}</small>` : ''}` : '—'}</span>`;
      tip.hidden = false;
      ch.querySelectorAll('.ch-col.on').forEach(c => c.classList.remove('on'));
      col.classList.add('on');
      const cr = ch.getBoundingClientRect(), r = col.getBoundingClientRect();
      const left = Math.min(Math.max(r.left - cr.left + r.width / 2 - tip.offsetWidth / 2, 0), cr.width - tip.offsetWidth);
      tip.style.left = `${left}px`;
    };
    const hide = () => { tip.hidden = true; ch.querySelectorAll('.ch-col.on').forEach(c => c.classList.remove('on')); };
    ch.addEventListener('pointerover', e => { const c = e.target.closest('.ch-col'); if (c) show(c); });
    ch.addEventListener('pointerleave', hide);
    ch.addEventListener('focusin', e => { const c = e.target.closest('.ch-col'); if (c) show(c); });
    ch.addEventListener('focusout', hide);
  }
  const SPAY = { SBP: 'СБП', CARD: 'Карта', CRYPTO: 'USDT', BALANCE: 'С баланса сайта', MANUAL: 'Заказ создан в админке', '': 'Не указан' };
  const shareCell = (v, total) => { const p = total > 0 ? v / total * 100 : 0; return `<td class="st-sh"><span class="st-bar-t"><i style="width:${Math.max(p ? 2 : 0, p).toFixed(1)}%"></i></span><small>${p >= 10 || !p ? Math.round(p) : String(Math.round(p * 10) / 10).replace('.', ',')}%</small></td>`; };
  const profitCell = x => !x.nCost ? '<td class="num mut" title="Нет заказов, закупленных у поставщика">—</td>'
    : `<td class="num ${x.profit < 0 ? 'neg' : ''}">${money(x.profit)}${x.nCost < x.n ? `<small title="Прибыль известна по ${x.nCost} из ${x.n} заказов — остальные без закупки у поставщика">по ${x.nCost} из ${x.n}</small>` : ''}</td>`;
  const pkgName = x => {
    const g = gamesMap[x.gameId];
    if (!x.packageId) return `${g?.name || x.gameId}: пополнение`;
    return `${g?.name || x.gameId}: ${(g?.packages || []).find(p => p.id === x.packageId)?.title || String(x.title || '').replace(/^.*?: /, '')}`;
  };
  // «Откуда приходят покупатели»: последний значимый переход перед регистрацией и заказом (метки рекламы, сайт, поиск).
  // Ниже — что сервер отправил в Яндекс Метрику: по этим оплатам учится стратегия Директа.
  function sourcesPanel(s, d, total, cut, more, empty) {
    const src = d.sources || [], ym = s.metrika;
    const ymLine = !ym ? 'Яндекс Метрика на сайте не подключена.'
      : `Яндекс Метрика: <a href="https://metrika.yandex.ru/dashboard?id=${esc(ym.id)}" target="_blank" rel="noopener">счётчик ${esc(ym.id)}</a> — посещения, Вебвизор, поисковые фразы. `
        + (!ym.token ? '<b class="neg">Оплаты в Директ не отправляются: не задан токен.</b>'
          : [`Оплат передано за 30 дней: ${num(ym.sent)}${ym.sent ? `, из них первых покупок ${num(ym.firstSent)}` : ''}.`,
            ym.firstOff?.length ? `Заказы ${esc(ym.firstOff.join(', '))} не считаются первой покупкой для Директа — на них нет наценки.` : '',
            ym.unlinked ? `У ${num(ym.unlinked)} Метрика не нашла визит.` : '',
            ym.pending ? `Ждут отправки: ${num(ym.pending)}.` : '',
            ym.failed ? `<b class="neg">Не ушли: ${num(ym.failed)}</b> — подробности во «Внимании».` : '',
            ym.sent ? 'Сколько оплат связалось с визитами, видно в настройках счётчика, раздел «Загрузка данных».' : ''].filter(Boolean).join(' '));
    return `<div class="adm-panel st-src"><div class="sup-head"><h3>Откуда приходят покупатели</h3><small class="mut">последний известный источник за 90 дней (прямые заходы его не меняют), без админов</small></div>
      ${src.length ? `<div class="adm-table st-table"><table><thead><tr><th>Источник</th><th class="num">Регистрации</th><th class="num">Заказы</th><th class="num">Оплачено</th><th class="num">Выручка</th><th>Доля выручки</th></tr></thead><tbody>${cut('sources', src).map(x => `
        <tr><td>${esc(x.group)}</td><td class="num">${num(x.regs)}</td><td class="num">${num(x.created)}</td><td class="num">${num(x.paid)}</td><td class="num">${money(x.revenue)}</td>${shareCell(x.revenue, total)}</tr>`).join('')}</tbody></table></div>${more('sources', src.length)}` : empty('За этот период не было ни регистраций, ни заказов.')}
      <p class="cat-hint">${ymLine}</p>
    </div>`;
  }
  function renderStatsTab(s) {
    const box = $('#table'), d = s.detail, c = s.cur;
    const total = c.revenue, LIM = 8;
    const more = (key, n) => n > LIM ? `<button type="button" class="st-more" data-more="${key}">${statMore[key] ? 'Свернуть' : `Показать все (${n})`}</button>` : '';
    const cut = (key, rows) => statMore[key] ? rows : rows.slice(0, LIM);
    const empty = t => `<p class="empty st-empty">${t}</p>`;
    const fulfilName = x => x.kind === 'auto' ? `Автозакуп · ${esc(x.supplierName || 'поставщик')}` : x.kind === 'wait' ? 'Закупается у поставщика' : x.kind === 'fail' ? 'Автозакуп не прошёл' : 'Без поставщика (вручную)';
    const stOrder = ['pending', 'unpaid', 'paid', 'processing', 'done', 'canceled', 'refunded'];
    const stRows = d.statuses.slice().sort((a, b) => stOrder.indexOf(a.status) - stOrder.indexOf(b.status));
    const created = stRows.reduce((a, x) => a + x.n, 0);
    const disc = d.discounts;
    const discRows = [
      disc.promoN ? `<tr><td>Промокоды</td><td class="num">${num(disc.promoN)}</td><td class="num">−${rub(disc.promo)}</td></tr>` : '',
      disc.friendN ? `<tr><td>Скидка друга</td><td class="num">${num(disc.friendN)}</td><td class="num">−${rub(disc.friend)}</td></tr>` : '',
      disc.rewardsN ? `<tr><td title="Процент пригласившему с оплаченных заказов его друзей">Начислено пригласившим</td><td class="num">${num(disc.rewardsN)}</td><td class="num">${rub(disc.rewards)}</td></tr>` : '',
      c.fees ? `<tr><td title="Комиссию за способ оплаты платит покупатель сверх цены — она уже в выручке">Комиссия за оплату, платят покупатели</td><td class="num">${num(c.orders)}</td><td class="num">${rub(c.fees)}</td></tr>` : '',
    ].join('');
    box.innerHTML = `<div class="st-tab">
      <div class="adm-panel st-chart">
        <div class="sup-head"><h3>${CHART[chartMetric][0]} ${UNIT_T[s.period.unit]}</h3><span class="adm-sp"></span>
          <div class="st-seg" role="group" aria-label="Что показать на графике">${Object.entries(CHART).map(([k, [l]]) => `<button type="button" data-metric="${k}" class="${chartMetric === k ? 'on' : ''}" aria-pressed="${chartMetric === k}">${l}</button>`).join('')}</div>
        </div>
        <div class="st-chart-body"></div>
        ${chartMetric === 'profit' ? '<p class="cat-hint">Прибыль — только по заказам, закупленным у поставщика: у выданных вручную себестоимость неизвестна.</p>' : ''}
        <details class="st-tbl"><summary>Таблицей</summary><div class="adm-table"><table><thead><tr><th>${s.period.unit === 'hour' ? 'Час' : s.period.unit === 'day' ? 'День' : 'Месяц'}</th><th class="num">Заказы</th><th class="num">Выручка</th><th class="num">Прибыль</th></tr></thead><tbody>${d.series.filter(x => x.k <= s.period.nowKey).map(x => `<tr><td>${esc(keyLong(x.k, s.period.unit))}</td><td class="num">${num(x.orders)}</td><td class="num">${money(x.revenue)}</td><td class="num">${x.nCost ? money(x.profit) : '—'}</td></tr>`).join('')}</tbody></table></div></details>
      </div>
      <div class="st-two">
        <div class="adm-panel"><div class="sup-head"><h3>Игры</h3><small class="mut">по выручке</small></div>
          ${d.games.length ? `<div class="adm-table st-table"><table><thead><tr><th>Игра</th><th class="num">Заказы</th><th class="num">Выручка</th><th>Доля</th><th class="num">Прибыль</th></tr></thead><tbody>${cut('games', d.games).map(x => `
            <tr><td><div class="gm">${gamesMap[x.gameId] ? `<img src="${esc(gIcon(gamesMap[x.gameId]))}" alt="">` : ''}<span>${esc(gamesMap[x.gameId]?.name || x.gameId)}</span></div></td>
              <td class="num">${num(x.n)}</td><td class="num">${money(x.revenue)}</td>${shareCell(x.revenue, total)}${profitCell(x)}</tr>`).join('')}</tbody></table></div>${more('games', d.games.length)}` : empty('За этот период оплаченных заказов нет.')}
        </div>
        <div class="adm-panel"><div class="sup-head"><h3>Товары</h3><small class="mut">15 самых продаваемых</small></div>
          ${d.products.length ? `<div class="adm-table st-table"><table><thead><tr><th>Товар</th><th class="num">Заказы</th><th class="num">Выручка</th><th class="num">Прибыль</th></tr></thead><tbody>${cut('products', d.products).map(x => `
            <tr><td><div class="gm">${gamesMap[x.gameId] ? `<img src="${esc(gIcon(gamesMap[x.gameId]))}" alt="">` : ''}<span>${esc(pkgName(x))}</span></div></td>
              <td class="num">${num(x.n)}</td><td class="num">${money(x.revenue)}</td>${profitCell(x)}</tr>`).join('')}</tbody></table></div>${more('products', d.products.length)}` : empty('Продаж за этот период нет.')}
        </div>
      </div>
      ${sourcesPanel(s, d, total, cut, more, empty)}
      <div class="st-four">
        <div class="adm-panel"><h3>Способы оплаты</h3>
          ${d.pay.length ? `<div class="adm-table st-table st-mini"><table><tbody>${d.pay.map(x => `<tr><td>${esc(SPAY[x.method] || x.method)}</td><td class="num">${num(x.n)}</td><td class="num">${money(x.revenue)}</td>${shareCell(x.revenue, total)}</tr>`).join('')}</tbody></table></div>` : empty('Оплат не было.')}
        </div>
        <div class="adm-panel"><h3>Выдача</h3>
          ${d.fulfil.length ? `<div class="adm-table st-table st-mini"><table><tbody>${d.fulfil.map(x => `<tr><td>${fulfilName(x)}</td><td class="num">${num(x.n)}</td><td class="num">${money(x.revenue)}</td>${shareCell(x.revenue, total)}</tr>`).join('')}</tbody></table></div>` : empty('Оплат не было.')}
        </div>
        <div class="adm-panel"><h3>Все оформленные заказы</h3>
          ${stRows.length ? `<div class="adm-table st-table st-mini"><table><tbody>${stRows.map(x => `<tr><td><span class="st-dot s-${esc(x.status)}"></span>${esc(STATUS[x.status] || x.status)}</td><td class="num">${num(x.n)}</td><td class="num">${money(x.s)}</td>${shareCell(x.n, created)}</tr>`).join('')}</tbody></table></div>` : empty('Заказов не оформляли.')}
        </div>
        <div class="adm-panel"><h3>Скидки и комиссии</h3>
          ${discRows ? `<div class="adm-table st-table st-mini"><table><tbody>${discRows}</tbody></table></div>` : empty('Скидок и начислений не было.')}
        </div>
      </div>
    </div>`;
    const body = box.querySelector('.st-chart-body');
    body.innerHTML = chartHtml(s, body.clientWidth || 900);
    bindChart(body, s);
    box.querySelectorAll('[data-metric]').forEach(b => (b.onclick = () => { chartMetric = b.dataset.metric; store.set('vaigame-adm-chart', chartMetric); renderStatsTab(s); }));
    box.querySelectorAll('[data-more]').forEach(b => (b.onclick = () => { statMore[b.dataset.more] = !statMore[b.dataset.more]; renderStatsTab(s); }));
  }

  // ───────── Вкладки ─────────
  // Товар выдаётся кодом: включено предупреждение о записи экрана или поле заказа — «… для кода».
  const isCodeGame = id => { const g = gamesMap[id]; return !!g && (g.recordWarning || /код/i.test(g.field?.label || '')); };
  let tab = 'orders';
  const expandedGames = new Set();
  let supLoaded = false, supForce = false;
  // Порядок товаров во вкладке «Поставщики»: 'pop' — все подряд по популярности, 'games' — по играм. Запоминается в браузере.
  let supOrder = store.get('vaigame-adm-suporder') === 'games' ? 'games' : 'pop';
  // «По играм» игры свёрнуты, как во вкладке «Товары и цены»: здесь — раскрытые (до перезагрузки страницы).
  const supOpen = new Set();
  const ICON_CHEV = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const supNameOf = (s, id) => s.options.find(x => x.id === id)?.name || id;
  function adjustmentControls(o) {
    const a = o.adjustment;
    if (!a) return '';
    const btn = (action, text) => `<button type="button" class="adm-btn adm-btn-sm" data-adjust="${action}" data-oid="${esc(o.id)}">${text}</button>`;
    if (a.state === 'draft') return btn('offer', `Предложить доплату ${rub(a.amount)} или возврат`);
    if (a.state === 'offered') return `<small>Ждём решения · доплата ${rub(a.amount)} или возврат</small>` + btn('withdraw', 'Снять предложение');
    if (a.state === 'refund') return (o.cartId ? '<small class="neg">Возврат за одну позицию корзины</small>' : '<small class="neg">Запрошен полный возврат</small>') + btn('refund', 'Вернуть ' + rub(o.amount));
    if (a.state === 'refunding') return (o.cartId ? '<small>Сверьте частичный возврат в cisPay. Не возвращайте весь счёт и не повторяйте перевод.</small>' : '<small>Сверьте возврат в cisPay. Повторно деньги не отправляем.</small>') + btn('refund', 'Проверить возврат');
    return `<small>${a.state === 'returned' ? 'Доплата возвращена' : 'Доплачено с баланса'} · ${rub(a.amount)}</small>`;
  }
  async function adjustOrder(o, button) {
    const a = o.adjustment, action = button.dataset.adjust;
    const data = { action, version: a.version };
    if (action === 'offer' && !confirm(`Показать покупателю в «Моих покупках» доплату ${rub(a.amount)} или возврат ${rub(o.amount)}? Выдача приостановится до решения.`)) return;
    if (action === 'withdraw' && !confirm('Снять предложение и вернуться к ручной выдаче? Деньги не спишутся.')) return;
    if (action === 'refund' && a.state === 'refund') {
      const dest = o.payMethod === 'BALANCE' ? 'на баланс покупателя' : o.cartId ? 'только за этот товар из корзины '+o.cartId : 'по исходному платежу в cisPay';
      const value = prompt(`Заказ ${o.id}. Вернуть ${rub(o.amount)} ${dest}? Действие необратимо. Введите сумму в рублях для подтверждения.`);
      if (value == null) return;
      if (value.trim() !== String(o.amount)) return toast('Сумма не совпадает. Запрос не отправлен.');
      data.confirmAmount = o.amount;
    }
    button.disabled = true;
    try {
      const r = await API.admin.adjustment(o.id, data);
      toast(r.pending ? 'Проверьте возврат в cisPay. Повторный запрос отключён.' : r.refunded ? 'Возврат подтверждён' :
        action === 'offer' ? 'Предложение доступно покупателю' : 'Предложение снято');
    } catch (e) { toast(e.message); }
    await renderTab();
  }
  // Закупка у поставщика по заказу: статус, номер у поставщика, ошибка и кнопки «Закупить» / «Проверить».
  function supCell(o) {
    const s = o.sup;
    const history = (s?.status || ['paid', 'processing', 'done', 'refunded'].includes(o.status)) && $('#demoNote').hidden
      ? `<button type="button" class="user-link sup-history" data-buy-history="${esc(o.id)}">История закупки</button>` : '';
    if (!s) return '<small>вручную</small>' + history;
    const active = ['creating', 'pending', 'processing'].includes(s.status);
    const canBuy = s.mapped && s.ready && ['paid', 'processing'].includes(o.status) && !active && s.status !== 'completed'
      && !['offered', 'refund', 'refunding'].includes(o.adjustment?.state);
    const noCode = s.status === 'completed' && !o.code && isCodeGame(o.gameId) && ['paid', 'processing'].includes(o.status);
    return `<div class="sup-cell">
      <span class="adm-pill ${SUP_CLS[s.status] || (s.status ? 'adm-p' : '')}">${esc(s.supplierName)}${s.status ? ': ' + esc(SUP_ST[s.status] || s.status) : ''}</span>
      ${s.orderId ? `<button type="button" class="sup-id" data-copy-id="${esc(s.orderId)}" title="Скопировать номер у поставщика">№ <span class="mono">${esc(s.orderId)}</span></button>` : ''}
      ${s.costText ? `<small>закупка ${esc(s.costText)}</small>` : ''}
      ${history}
      ${adjustmentControls(o)}
      ${s.error && s.status !== 'completed' ? `<small class="sup-err" title="${esc(s.error)}" data-sup-err>${esc(s.error).replace(/; (?=[A-Z][\w ]{1,20}: )/g, '<br>')}</small>` : ''}
      ${noCode ? '<small class="sup-err">код не пришёл — нажмите «Проверить» или возьмите его в кабинете поставщика и выдайте вручную</small>' : ''}
      ${s.mapped && !s.ready ? '<small>нет API-ключа</small>' : ''}
      ${canBuy && s.options.length > 1 ? `<select class="sup-pick" data-sup-pick="${esc(o.id)}" aria-label="У кого закупить">
        <option value="">${s.pick ? `${esc(supNameOf(s, s.pick))} (как у товара)` : 'Дешевле'}</option>
        ${s.options.map(x => `<option value="${esc(x.id)}">только ${esc(x.name)}</option>`).join('')}</select>` : ''}
      ${canBuy ? `<button type="button" class="adm-btn adm-btn-sm${s.status && s.orderId ? '' : ' adm-btn-accent'}" data-sup-buy="${esc(o.id)}">${s.status && s.orderId ? 'Повторить закупку' : 'Закупить'}</button>` : ''}
      ${s.ready && (active || (noCode && s.orderId)) ? `<button type="button" class="adm-btn adm-btn-sm" data-sup-refresh="${esc(o.id)}">Проверить</button>` : ''}
    </div>`;
  }

  const buyReasons = {
    first: 'Первый в очереди', reserve: 'Резерв', dearer: 'Дороже выбранного варианта', funds: 'Мало средств', loss: 'Превышен лимит убытка',
    excluded: 'Выбран другой поставщик', disabled: 'Нет API-ключа', off: 'Автозакупка выключена',
    manual: 'Товар выдаётся вручную', unmapped: 'Нет привязки товара', timeout: 'Истекло время ожидания',
    stock: 'Нет в наличии', price: 'Изменилась цена', details: 'Нужно проверить параметры заказа',
    limit: 'Лимит запросов', unavailable: 'Временный сбой', access: 'Отказано в доступе',
    no_price: 'Нет цены', error: 'Ошибка поставщика',
  };
  const bhNum = (n, min = 2, max = 4) => Number(n).toLocaleString('ru-RU', { minimumFractionDigits: min, maximumFractionDigits: max });
  const bhUsd = n => '$' + bhNum(n, 2, 6);
  const priceLot = r => [r.gameId, r.packageId, r.region || ''].join('|');
  function brawlInventory(data, rows) {
    if (!data) return '';
    const stocked = data.items.filter(x => x.gift && x.stock > 0 && !x.login);
    const count = data.items.filter(x => x.gift && !x.unknown).length;
    const title = data.error || count < 2 ? 'Не удалось сверить все подарки'
      : stocked.length ? 'Появились подарки, проверьте условия выдачи' : 'Нет доступных подарков';
    const label = `Brawl Stars · GordStore · ${title}`;
    if (!rows) return stocked.length || data.error || count < 2 ? `<p class="sup-note">${label}. Подробнее во вкладке «Поставщики».</p>` : '';
    const byId = new Map(rows.filter(r => r.gameId === 'brawl-stars').map(r => [r.packageId, r]));
    if (!byId.size) return '';
    return `<details class="adm-panel brawl-stock">
      <summary>${label} · ${when(data.checkedAt)}</summary>
      <p class="sup-note">Сверка по каталогу поставщика. Она не включает продажи, выдачу или передачу данных покупателя. Остатки могут измениться.</p>
      ${data.items.map(x => {
        const text = x.unknown ? 'Требуется сверка товара' : x.login ? 'Нужен вход в аккаунт' :
          x.mismatch ? 'В описании указан Plus. Требуется сверка' : x.gift ? 'Подарок через друзей' : 'Проверьте условия';
        return `<div><b>№ ${x.id} · ${esc(byId.get(x.pkg)?.title || x.pkg)}</b><span>${x.unknown ? 'Нет данных' : bhRub(x.cost, 2) + ' · ' + x.stock + ' шт.'}</span><small>${text}</small></div>`;
      }).join('')}
      ${data.items.some(x => x.warning) ? '<p class="sup-note">В описании подарочных пропусков GordStore оценивает риск отзыва в 5–8%. Статистику выдач поставщик не приводит.</p>' : ''}
    </details>`;
  }
  async function showPriceHistory(row) {
    const dialog = $('#priceHistory'), body = $('#priceHistoryBody');
    const key = priceLot(row);
    dialog.dataset.lot = key;
    $('#priceHistoryLot').textContent = row.gameName + ' · ' + row.title;
    body.textContent = 'Загружаем цены…';
    dialog.showModal();
    try {
      const { entries, more } = await API.admin.prices(key);
      if (dialog.dataset.lot !== key || !dialog.open) return;
      if (!entries.length) { body.textContent = 'Подтверждённых цен пока нет.'; return; }
      const name = sid => esc(row.offers.find(x => x.sid === sid)?.name || sid);
      const time = ms => bhTime(new Date(ms).toISOString());
      const change = (a, b) => {
        if (!(a > 0 && b > 0) || a === b) return '';
        const pct = 100 * (a / b - 1);
        return ` <small class="${pct > 0 ? 'neg' : 'pos'}">${pct > 0 ? '+' : ''}${bhNum(pct)}%</small>`;
      };
      const prices = new Map();
      const rows = [...entries].reverse().map(e => {
        const prev = prices.get(e.sid) || {};
        prices.set(e.sid, e);
        const src = { quote: 'Проверка заказа', archive: 'Архив прайса', catalog: 'Прайс' }[e.source];
        const status = e.available === false ? 'Нет в наличии' : e.payable === false ? 'Не хватает средств' :
          e.available == null ? 'Наличие неизвестно' : e.payable ? 'Хватает средств' : 'Баланс неизвестен';
        const fromUsd = e.usd > 0 && e.rate > 0 && Math.abs(e.usd * e.rate - e.cost) < 0.00001;
        const label = e.currency && e.payable ? 'Себестоимость · ' + e.currency.toUpperCase()
          : fromUsd ? 'Оценка из $ по курсу' : 'Оценка по прайсу';
        return { sid: e.sid, html: `<div class="bh-offer"><div><b>${name(e.sid)}</b><small>${src}</small>${time(e.since)}
          ${e.seen > e.since ? '<small>по ' + time(e.seen) + '</small>' : ''}</div>
          <div><small>Прайс в $</small><b>${e.usd ? bhUsd(e.usd) : '—'}</b>${change(e.usd, prev.usd)}
            ${e.rate ? '<small>Курс ' + bhRub(e.rate) + '</small>' : ''}</div>
          <div><small>Прайс в ₽</small><b>${e.rub ? bhRub(e.rub) : '—'}</b>${change(e.rub, prev.rub)}</div>
          <div><small>${esc(label)}</small>
            <b>${e.cost ? bhRub(e.cost, 2) : '—'}</b><small>${status}</small></div></div>` };
      }).reverse();
      body.innerHTML = `<p>На витрине <b>${rub(row.price)}</b>${row.price > row.listPrice ? ' · установленная цена ' + rub(row.listPrice) : ''}</p>
        <p class="mut">Изменения за 90 дней, время вашего устройства. Проценты считаются от предыдущего прайса того же поставщика в той же валюте. Одинаковые проверки объединены.${more ? ' Показаны последние 500 записей.' : ''}</p>
        <select aria-label="Поставщик"><option value="">Все поставщики</option>${[...prices.keys()].map(s => `<option value="${esc(s)}">${name(s)}</option>`).join('')}</select>
        <div class="bh-offers"></div>`;
      const select = body.querySelector('select');
      select.onchange = () => { body.querySelector('.bh-offers').innerHTML = rows.filter(r => !select.value || select.value === r.sid).map(r => r.html).join(''); };
      select.onchange();
    } catch (e) { if (dialog.dataset.lot === key) body.textContent = e.message; }
  }
  const bhRub = (n, digits = 4) => bhNum(n, 2, digits) + ' руб.';
  const bhTime = s => new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z').toLocaleString('ru-RU',
    { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

  function buyOffers(event, name) {
    // У старых записей сравнение в долларах и прежние причины выбора.
    const cheapest = event.strategy === 'cheapest';
    return `<div class="bh-offers">${event.offers.map(x => {
      const first = x.reason === 'first' || (cheapest && x.selected === true);
      let why = buyReasons[x.reason];
      if (x.reason === 'first') why = event.pick ? 'Назначен для закупки' : cheapest ? 'Лучшая цена в ₽' : 'Лучшая доступная цена в $';
      if (cheapest && x.reason === 'funds') why = first ? 'Выбран · нужно пополнить баланс' : 'Недостаточно средств';
      if (cheapest && x.reason === 'dearer' && x.costRub === event.offers[0].costRub) why = 'Та же цена · недостаточно средств';
      const title = `<div><b>${name(x.sid)}</b><small class="${first ? 'bh-pick' : ''}">${esc(why)}${x.http ? ' · HTTP ' + esc(x.http) : ''}</small></div>`;
      if (x.cmpUsd == null) return `<div class="bh-offer">${title}<span class="bh-note">${['excluded','disabled'].includes(x.reason) ? 'Цена не запрашивалась' : 'Нет предложения'}</span></div>`;
      const balance = [x.balanceUsd != null && bhUsd(x.balanceUsd), x.balanceRub != null && bhRub(x.balanceRub)].filter(Boolean);
      const profit = Math.round(x.profit * 100) / 100;
      return `<div class="bh-offer${first ? ' first' : ''}">${title}
        <div><small>${cheapest ? 'Себестоимость' : 'Сравнение в $'}</small><b>${cheapest ? bhRub(x.costRub) : bhUsd(x.cmpUsd)}</b>
          <small>${x.cur === 'usd' ? (cheapest ? 'По курсу магазина' : '≈ ' + bhRub(x.costRub, 2)) : 'Оплата в рублях'}</small></div>
        <div><small>Доступно${x.cachedBalance ? ' (кэш)' : ''}</small><b>${balance.join('<br>') || 'Нет данных'}</b>
          ${!cheapest && !x.payable && x.reason !== 'funds' ? '<small class="bh-bad">Недостаточно средств</small>' : ''}</div>
        <div><small>К списанию</small><b>${x.cur === 'usd' ? bhUsd(x.cmpUsd) : bhRub(x.costRub)}</b>
          <small class="${profit < 0 ? 'bh-bad' : 'bh-good'}">${profit < 0 ? 'Убыток' : 'Прибыль'} ${bhRub(Math.abs(profit))}</small></div>
      </div>`;
    }).join('')}</div>`;
  }

  function buyTimeline({ events, names, last }) {
    const name = sid => esc(names[sid] || sid);
    if (!events.length) return `${last ? `<b>${name(last.sid)} · ${esc(SUP_ST[last.status] || last.status)}</b>
      ${last.costUsd != null ? bhUsd(last.costUsd) : last.costRub != null ? bhRub(last.costRub) : ''}
      ${last.startedAt ? `<p>Начало закупки ${bhTime(last.startedAt)}</p>` : ''}` : ''}
      <p class="mut">Для этого заказа сравнение предложений не записано.</p>`;
    const actions = {
      paid: 'Магазин подтвердил оплату', start: 'Начали закупку', accepted: 'Заказ принят', declined: 'Попытка не прошла', retry: 'Повторим запрос по тому же заказу',
      stock_wait: 'Закупка отделена от заказа. Ждём код в резерв',
      stock_ready: 'Код в резерве для следующего покупателя',
      stock_assigned: 'Код из резерва выдан по другому заказу',
      stock_used: 'Выдан код из резерва без повторной закупки',
      stock_refunded: 'Поставщик вернул деньги за резервную закупку',
      stock_failed: 'Резервная закупка не выполнена. Проверьте возврат у поставщика',
      stock_review: 'Резервный код требует проверки. Автовыдача заблокирована',
      found: 'Нашли ранее созданный заказ', stopped: 'Закупка остановлена', exhausted: 'Нет подходящего предложения. Нужна ручная выдача',
      manual_review: 'Ручная проверка поставщиком', action_required: 'Нужно подтверждение у поставщика',
      check_failed: 'Не удалось проверить статус', skipped: 'Закупку не запускали',
      offered: 'Предложены доплата или полный возврат', withdrawn: 'Предложение снято',
      offer_reduced: 'Сумма доплаты уменьшилась', price_recovered: 'Доплата не понадобилась',
      refund_requested: 'Покупатель запросил возврат', refund_started: 'Запрошен возврат в cisPay',
      login_wait: 'Ждём от покупателя почту и пароль', login_sent: 'Почта и пароль получены',
      login_again: 'Попросили ввести почту и пароль ещё раз',
      supplement_paid: 'Покупатель доплатил с баланса', supplement_returned: 'Доплата возвращена на баланс',
    };
    const delivery = { sent: 'Уведомление отправлено в Telegram', queued: 'Telegram · ожидает отправки',
      failed: 'Не удалось отправить уведомление в Telegram', obsolete: 'Уведомление уже не требуется' };
    return events.map(e => {
      let text, detail = '', offers = '';
      if (e.kind === 'quotes') {
        text = (e.force ? 'Ручная закупка' : 'Автозакупка') + (e.pick ? ' · только ' + name(e.pick)
          : e.strategy === 'cheapest' ? ' · по минимальной цене в рублях' : ' · по цене в долларах');
        detail = `Оплачено ${bhRub(e.amount)} · комиссия ${bhNum(e.feePct, 0, 2)}%${e.sponsored ? ' · из фонда акции ' + bhRub(e.sponsored) : ''}${e.supplement ? ' · доплата ' + bhRub(e.supplement) : ''} · осталось ${bhRub(e.net)}<br>
          Курс ${bhNum(e.rate, 2, 6)} руб./$ · ${e.force ? 'без проверки убытка' : 'лимит убытка ' + bhNum(e.maxLossPct, 0, 2) + '%'}`;
        offers = buyOffers(e, name);
      } else {
        const label = e.kind === 'status' ? (e.missingCode ? 'Выполнен без кода' : SUP_ST[e.status] || 'Статус изменился')
          : e.kind === 'manual_status' ? 'Администратор · ' + STATUS[e.status]
          : e.kind === 'exhausted' && e.reason === 'funds' ? 'После пополнения баланса повторите закупку вручную' : actions[e.kind] || e.kind;
        text = (e.sid ? name(e.sid) + ' · ' : '') + esc(label);
        const price = e.costUsd != null ? bhUsd(e.costUsd) : e.costRub != null ? bhRub(e.costRub) : e.amount ? bhRub(e.amount) : '';
        detail = [e.attempt && 'Попытка №' + e.attempt, price && (e.kind === 'status' ? 'Сумма у поставщика ' : '') + price,
          e.supplierOrderId && '№ ' + e.supplierOrderId, e.relatedOrder && 'Связанный заказ ' + e.relatedOrder, buyReasons[e.reason], delivery[e.delivery]].filter(Boolean).map(esc).join(' · ');
      }
      return `<div class="bh-event"><time>${bhTime(e.at)}</time><div><b>${text}</b>${detail ? '<small>' + detail + '</small>' : ''}</div>${offers}</div>`;
    }).join('');
  }

  async function openBuyHistory(order) {
    const dialog = $('#buyHistory'), body = $('#buyHistoryBody'), reload = $('#buyHistoryReload');
    const id = order.id;
    dialog.dataset.id = id;
    $('#buyHistoryOrder').textContent = id + ' · ' + order.title;
    body.textContent = 'Загружаем историю…';
    reload.disabled = true;
    reload.onclick = () => openBuyHistory(order);
    if (!dialog.open) dialog.showModal();
    try {
      const data = await API.admin.supplierHistory(id);
      if (dialog.dataset.id === id) body.innerHTML = buyTimeline(data);
    } catch (e) { if (dialog.dataset.id === id) body.textContent = e.message; }
    finally { if (dialog.dataset.id === id) reload.disabled = false; }
  }

  // Активация на сайте (ByPrice): код у нас, покупатель входит в свой аккаунт; здесь — шаг, код, аккаунт и кнопки.
  const ACT_ST = { prep: 'код покупается', wait: 'ждёт покупателя', login: 'покупатель входит', confirm: 'ждёт подтверждения', relogin: 'нужен повторный вход в Epic',
    queued: 'подключается', review: 'проверка у ByPrice', done: 'готово', failed: 'не прошла' };
  const ACT_CLS = { done: 'ok', failed: 'bad', queued: 'adm-p', review: 'adm-p' };
  function actCell(o) {
    const a = o.act, open = ['paid', 'processing'].includes(o.status);
    if (a.kind === 'login') return loginCell(o, a, open);
    if (!a.code) return `<div class="sup-cell"><span class="adm-pill">Активация: ${esc(ACT_ST.prep)}</span>${open ? '<small>код ещё не куплен — смотрите столбец «Поставщик»</small>' : ''}</div>`;
    return `<div class="sup-cell">
      <span class="adm-pill ${ACT_CLS[a.state] || ''}">Активация: ${esc(ACT_ST[a.state] || a.state)}</span>
      <button type="button" class="sup-id" data-copy-code="${esc(a.code)}" title="Скопировать код ByPrice — покупатель его не видит">код <span class="mono">${esc(a.code.slice(0, 6))}•••</span></button>
      ${a.who ? `<small>аккаунт: <b>${esc(a.who)}</b></small>` : ''}
      ${a.porder ? `<button type="button" class="sup-id" data-copy-id="${esc(a.porder)}" title="Номер заявки у ByPrice — для их поддержки">заявка <span class="mono">${esc(a.porder)}</span></button>` : ''}
      ${a.credited ? `<small>начислено ${esc(a.credited)} V-Bucks</small>` : ''}
      <small>входов: ${esc(a.tries)} из ${esc(a.maxTries)}${a.doneAt ? ` · готово ${when(a.doneAt)}` : ''}</small>
      ${a.error && a.state !== 'done' ? `<small class="sup-err" data-sup-err title="${esc(a.error)}">${esc(a.error)}</small>` : ''}
      ${open && ['login', 'confirm', 'relogin', 'queued', 'review'].includes(a.state) ? `<button type="button" class="adm-btn adm-btn-sm" data-act-do="refresh" data-act-id="${esc(o.id)}">Проверить</button>` : ''}
      ${open && a.canRetry ? `<button type="button" class="adm-btn adm-btn-sm adm-btn-accent" data-act-do="retry" data-act-id="${esc(o.id)}">Повторить начисление</button>` : ''}
      ${open && a.state !== 'done' && (a.state !== 'wait' || a.tries >= a.maxTries) ? `<button type="button" class="adm-btn adm-btn-sm" data-act-do="reset" data-act-id="${esc(o.id)}" title="Покупатель начнёт вход заново с тем же кодом">Начать заново</button>` : ''}
      ${open && a.state !== 'done' ? `<button type="button" class="adm-btn adm-btn-sm adm-btn-ghost" data-code="${esc(o.id)}" title="Крайний случай: покупатель увидит код ByPrice и активирует его сам на их сайте. Заказ станет «Выполнен».">+ выдать код</button>` : ''}
    </div>`;
  }

  // Пополнение через вход в аккаунт: почту и пароль покупатель вводит у себя, сервер держит их в памяти до суток. Здесь их не видно.
  function loginCell(o, a, open) {
    const buying = ['creating', 'pending', 'processing'].includes(o.sup?.status);
    return `<div class="sup-cell">
      <span class="adm-pill ${a.state === 'done' ? 'ok' : a.state === 'queued' ? 'adm-p' : ''}">${{ wait: 'Ждём почту и пароль', queued: 'Почта и пароль есть', done: 'Аккаунт пополнен' }[a.state]}</span>
      ${a.tries ? `<small>покупатель вводил: ${esc(a.tries)} из ${esc(a.maxTries)}</small>` : ''}
      ${open && a.error ? `<small class="sup-err" data-sup-err title="Это видит покупатель">${esc(a.error)}</small>` : ''}
      ${open && a.tries && !buying ? `<small>${a.hasLogin ? 'повторить закупку можно с теми же данными' : 'данные уже стёрты: для закупки нужны новые'}</small>` : ''}
      ${open && !buying && (a.state === 'queued' || a.tries >= a.maxTries) ? `<button type="button" class="adm-btn adm-btn-sm" data-act-do="reset" data-act-id="${esc(o.id)}">Попросить ещё раз</button>` : ''}
    </div>`;
  }

  // ───────── «Внимание»: только то, что требует человека ─────────
  // Сервер раз в 5 минут смотрит цены и остатки поставщиков, их балансы и заказы. Здесь — открытые проблемы: срочные сверху,
  // внутри группы — популярные товары первыми. Пусто — всё в порядке. «Скрыть» убирает проблему из списка на неделю
  // (на сайте это ничего не меняет); решится сама — исчезнет сама.
  const HL_SEV = { crit: 'Срочно', warn: 'Важно', info: 'К сведению' };
  const HL = [
    { k: 'failed', sev: 'crit', t: 'Закупка не прошла', d: 'Заказ оплачен. Проверьте причину в истории закупки. Если не хватило средств, пополните баланс поставщика и повторите закупку вручную.', go: 'supfail' },
    { k: 'actfail', sev: 'crit', t: 'Активация не прошла', d: 'Покупатель заплатил, а ByPrice не подключил покупку. Причина и номер заявки — в заказе.', go: 'queue' },
    { k: 'supdown', sev: 'crit', t: 'Поставщик не отвечает', d: 'Пока его данные не обновятся, наличие на сайте по нему не меняется: что продавалось — продаётся, чего не было — не продаётся.' },
    { k: 'nostock', sev: 'crit', t: 'Нет ни у одного поставщика', d: 'На сайте эти товары показаны «Нет в наличии», купить их нельзя. Появятся у поставщика — вернутся в продажу сами.' },
    { k: 'stuck', sev: 'warn', t: 'Заказ завис у поставщика', d: 'Поставщик больше 2 часов не выдаёт товар. Проверьте заказ в его кабинете.', go: 'queue' },
    { k: 'manual', sev: 'warn', t: 'Ждут ручной выдачи', d: 'Оплачены больше 30 минут назад, автозакупа по ним нет — выдайте вручную.', go: 'queue' },
    { k: 'loss', sev: 'warn', t: 'Продаём в минус', d: 'Закупка дороже, чем мы получаем с покупателя. Поднимите цену в «Товарах и ценах» или наценку в «Поставщиках».' },
    { k: 'single', sev: 'warn', t: 'Популярный товар остался у одного поставщика', d: 'Кончится и у него — товар пропадёт с сайта. Из первой сотни по популярности.' },
    { k: 'metrika', sev: 'warn', t: 'Оплаты не уходят в Яндекс Метрику', d: 'О продажах Директ узнаёт только от нашего сервера: неотправленные оплаты он не учтёт при настройке рекламы. «Неизвестно» — Метрика не подтвердила получение; повторно такие не шлём, чтобы не было дублей.' },
    { k: 'rate', sev: 'warn', t: 'Курс доллара не обновляется', d: 'Биржа не отвечает или называет странный курс. Себестоимость и цены Steam считаем по последнему верному. Если это надолго, впишите курс вручную в «Поставщиках».' },
    { k: 'missing', sev: 'info', t: 'Поставщик убрал товар из своего каталога', d: 'Его продают другие поставщики, но привязку к этому стоит поправить — это делает разработчик.' },
  ];
  const hlDate = s => new Date(/Z|T/.test(s) ? s : s.replace(' ', 'T') + 'Z');
  const ago = s => {
    const m = Math.max(1, Math.round((Date.now() - hlDate(s)) / 60e3));
    return m < 60 ? `${m} мин` : m < 48 * 60 ? `${Math.round(m / 60)} ч` : `${Math.round(m / 1440)} дн`;
  };
  // Баланс: нулевые части не показываем (у FoxReload — рубли и доллары), всё по нулям — «0».
  const hlBal = b => { const xs = (b || []).filter(x => Number(x.amount) > 0); return !b ? '—' : (xs.length ? xs : b.slice(0, 1)).map(x => x.cur === 'rub' ? rub(Math.round(x.amount)) : Number(x.amount) > 0 ? usd(x.amount) : '$0').join(' + '); };
  const hlLot = i => {
    const g = gamesMap[i.info.gameId];
    return `<div class="gm">${g ? `<img src="${esc(gIcon(g))}" alt="">` : ''}<span><b>${esc(i.info.title || i.info.name || '')}</b><small>${esc(i.info.gameName || '')}</small></span></div>`;
  };
  const hlOrder = o => {
    const g = gamesMap[o.gameId];
    return `<div class="gm">${g ? `<img src="${esc(gIcon(g))}" alt="">` : ''}<span><b>${esc(o.title)}</b><small class="mono">${esc(o.id)}</small></span></div>`;
  };
  // Что именно не так — одной строкой по каждому виду проблемы.
  function hlWhat(i) {
    const x = i.info;
    switch (i.kind) {
      case 'nostock': return x.why.map(w => `${esc(w.name)} — ${esc(w.why)}`).join(' · ')
        + (x.pick ? `<small class="hl-hint">Покупаем только у ${esc(x.pick)}${x.alt.length ? `, а у ${esc(x.alt.join(' и '))} есть — снимите выбор поставщика в «Поставщиках»` : ''}.</small>` : '');
      case 'loss': return `Цена ${rub(x.price)}, выходит <span class="neg">${rub(x.profitRub)} (${x.marginPct}%)</span> у ${esc(x.via)}`
        + (x.refuse ? ' <span class="adm-pill bad" title="Убыток больше допустимого в настройках «Поставщиков» — заказ придёт вам для ручной выдачи">автозакуп откажет</span>' : '');
      case 'single': return `Остался только у ${esc(x.left)}${x.gone.length ? ` · ${x.gone.map(w => `${esc(w.name)} — ${esc(w.why)}`).join(' · ')}` : ''}`;
      case 'missing': return `${esc(x.name)}${x.ref ? ` <small class="mono">${esc(x.ref)}</small>` : ''}`;
      case 'supdown': return `${x.error ? esc(x.error) : 'Нет свежих данных'}${x.okAt ? ` · последний ответ ${when(x.okAt)}` : ''}`;
      case 'rate': return `Считаем по ${rub(x.rate)}${x.okAt ? ` · последний ответ ${when(x.okAt)}` : ' · биржа ещё ни разу не ответила'}${x.error ? ` · ${esc(x.error)}` : ''}`;
      case 'metrika': return [x.noToken && 'Не задан токен Метрики (METRIKA_TOKEN) — оплаты не отправляются',
        x.late && `${x.late} ${plural(x.late, 'оплата ждёт', 'оплаты ждут', 'оплат ждут')} отправки дольше часа`,
        x.error && `Метрика отклонила ${x.error} ${plural(x.error, 'оплату', 'оплаты', 'оплат')}`,
        x.unknown && `${x.unknown} ${plural(x.unknown, 'оплата', 'оплаты', 'оплат')} — неизвестно, приняла ли Метрика`,
        x.expired && `${x.expired} ${plural(x.expired, 'оплата не успела', 'оплаты не успели', 'оплат не успели')} уйти за 10 дней`].filter(Boolean).map(esc).join(' · ')
        + (x.lastError ? `<small class="hl-hint">Последняя ошибка: ${esc(x.lastError)}</small>` : '');
    }
    return '';
  }
  function hlGroup(G, items, muted) {
    if (!items.length) return '';
    const LIM = 6, isOrder = !!G.go || ['failed', 'actfail', 'stuck', 'manual'].includes(G.k);
    const tr = (i, n) => {
      const order = !i.kind;
      const name = order ? hlOrder(i) : ['supdown', 'metrika', 'rate'].includes(i.kind)
        ? `<div class="gm"><span><b>${esc(i.info.name)}</b></span></div>` : hlLot(i);
      const what = order ? `${i.error ? esc(i.error) : i.supplier ? esc(i.supplier) : ''}` : hlWhat(i);
      const since = order ? i.createdAt : i.since;
      const acts = order ? '' : muted
        ? `<button type="button" class="adm-btn adm-btn-sm" data-hl-mute="${esc(i.key)}" data-days="0">Вернуть</button><small>скрыто до ${when(i.mutedUntil)}</small>`
        : `${i.info.gameId && i.kind !== 'missing' ? `<button type="button" class="adm-btn adm-btn-sm adm-btn-ghost" data-hl-find="${esc(i.info.title)}" title="Открыть товар в «Поставщиках»">В «Поставщиках»</button>` : ''}<button type="button" class="adm-btn adm-btn-sm adm-btn-ghost" data-hl-mute="${esc(i.key)}" data-days="7" title="Убрать из списка на 7 дней. На сайте ничего не изменится">Скрыть на неделю</button>`;
      return `<tr${n >= LIM ? ' data-hl-rest hidden' : ''}><td>${name}</td><td class="hl-what">${what}</td><td class="hl-since" title="${esc(when(since))}">${order ? 'оплачен ' : ''}${ago(since)}${order ? ' назад' : ''}</td><td class="hl-acts">${acts}</td></tr>`;
    };
    return `<section class="hl-g ${G.sev}${muted ? ' muted' : ''}">
      <div class="hl-gh"><span class="hl-sev">${HL_SEV[G.sev]}</span><h3>${esc(G.t)} <b>${items.length}</b></h3>${isOrder && !muted ? `<button type="button" class="adm-btn adm-btn-sm" data-hl-go="${G.go}">Открыть заказы</button>` : ''}</div>
      ${muted ? '' : `<p class="hl-d">${esc(G.d)}</p>`}
      <div class="adm-table hl-table"><table><thead><tr><th>${isOrder ? 'Заказ' : G.k === 'supdown' ? 'Поставщик' : ['metrika', 'rate'].includes(G.k) ? 'Сервис' : 'Товар'}</th><th>Что не так</th><th>${isOrder ? 'Когда' : 'Сколько уже'}</th><th></th></tr></thead>
      <tbody>${items.map(tr).join('')}</tbody></table></div>
      ${items.length > LIM ? `<button type="button" class="hl-more" data-hl-more>Показать ещё ${items.length - LIM}</button>` : ''}
    </section>`;
  }
  async function renderStock(box) {
    box.innerHTML = '<p class="empty">Считаем подписки…</p>';
    let d;
    try { d = await API.admin.stock(); }
    catch (e) { if (tab === 'stock') box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
    if (tab !== 'stock') return;
    const uncertain = d.items.some(x => x.uncertain);
    box.innerHTML = `<section class="adm-stock"><h2>Отложенный спрос</h2>
      <p class="sec-sub">Уникальных подписчиков в Telegram — <b>${d.total}</b>. Один человек может ждать несколько товаров.</p>
      <div class="adm-table">${d.items.length ? `<table><thead><tr><th>Игра или товар</th><th>Ожидают</th>${uncertain ? '<th>Доставка не подтверждена</th>' : ''}</tr></thead>
        <tbody>${d.items.map(r => `<tr><td>${esc(r.name)}${r.pkg ? '' : '<small>Любой товар</small>'}</td><td><b>${r.people}</b></td>${uncertain ? `<td>${r.uncertain}</td>` : ''}</tr>`).join('')}</tbody></table>`
        : '<p class="empty">Пока никто не подписался на поступление.</p>'}</div>
      ${d.hidden.length ? `<details><summary>Страницы скрытых игр · ${d.hidden.length}</summary>
        <p class="sec-sub">Страницы ожидания доступны по ссылке. В каталоге и поиске скрытых игр нет. Для окончательно снятых игр можно отключить страницу.</p>
        <div class="adm-table"><table><thead><tr><th>Игра</th><th>По прямой ссылке</th><th>Действие</th></tr></thead>
        <tbody>${d.hidden.map(g => `<tr><td>${esc(g.name)}</td>
          <td>${g.retired ? 'Ошибка 404' : `<a target="_blank" rel="noopener" href="${esc(g.path)}">Страница ожидания ↗</a>`}</td>
          <td><button class="adm-btn adm-btn-sm" type="button" data-stock-id="${esc(g.id)}">${g.retired ? 'Вернуть страницу' : 'Отключить страницу'}</button></td></tr>`).join('')}
        </tbody></table></div></details>` : ''}</section>`;
    box.querySelectorAll('[data-stock-id]').forEach(btn => btn.onclick = async () => {
      const g = d.hidden.find(x => x.id === btn.dataset.stockId);
      if (!g.retired && !confirm(`Отключить страницу «${g.name}»? Ссылка начнёт возвращать 404. Все подписки на игру и её товары будут удалены без возможности восстановления.`)) return;
      btn.disabled = true;
      try {
        await API.admin.retire(g.id, !g.retired);
        if (tab === 'stock') {
          await renderStock(box);
          const details = box.querySelector('.adm-stock details');
          if (details) details.open = true;
        }
      } catch (e) { btn.disabled = false; toast(e.message); }
    });
  }

  async function renderHealth(box, refresh) {
    if (refresh || !box.querySelector('.hl')) box.innerHTML = `<p class="empty">${refresh ? 'Спрашиваем поставщиков заново — это до минуты…' : 'Проверяем поставщиков…'}</p>`;
    let d;
    try { d = await API.admin.health(refresh); } catch (e) { box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
    if (tab !== 'health') return;
    const byW = (a, b) => (b.info.w || 0) - (a.info.w || 0);
    const issues = d.issues.filter(i => HL.some(g => g.k === i.kind));
    const active = issues.filter(i => !i.mutedUntil), muted = issues.filter(i => i.mutedUntil);
    const list = (k, src) => ['failed', 'actfail', 'stuck', 'manual'].includes(k) ? (src ? [] : d.orders[k] || []) : (src || active).filter(i => i.kind === k).sort(byW);
    const groups = HL.map(G => hlGroup(G, list(G.k))).join('');
    const mutedHtml = HL.map(G => hlGroup(G, list(G.k, muted), true)).join('');
    const sups = d.suppliers.map(s => `<span class="hl-sup${s.fresh || s.loading ? '' : ' bad'}" title="${esc(s.error || '')}"><i></i><b>${esc(s.name)}</b> ${s.fresh ? `данные ${s.okAt ? ago(s.okAt) + ' назад' : '—'}` : s.loading ? 'загружает цены' : 'не отвечает'} · ${hlBal(s.balances)}</span>`).join('');
    box.innerHTML = `<div class="hl">
      <div class="hl-head">
        <div><h2>Требует внимания</h2><small>Проверено ${d.checkedAt ? when(d.checkedAt) : '—'}. Цены и остатки поставщиков обновляются сами примерно раз в 10 минут${d.suppliers.some(s => s.id === 'resellcodes') ? ', у ReSellCodes — раз в час' : ''}${d.soldOut ? ` · на сайте «Нет в наличии»: ${d.soldOut} ${plural(d.soldOut, 'товар', 'товара', 'товаров')}` : ''}.</small></div>
        <button type="button" class="adm-btn adm-btn-sm" id="hlRefresh">Спросить поставщиков сейчас</button>
      </div>
      ${sups ? `<div class="hl-sups">${sups}</div>` : ''}
      ${brawlInventory(d.brawl)}
      ${groups || `<div class="hl-ok"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><b>Всё в порядке</b><small>Нет открытых проблем с товарами и заказами.</small></div>`}
      ${muted.length ? `<details class="hl-muted"><summary>Скрыто: ${muted.length}</summary>${mutedHtml}</details>` : ''}
    </div>`;
    box.querySelector('#hlRefresh').onclick = () => renderHealth(box, true);
    box.querySelectorAll('[data-hl-more]').forEach(b => (b.onclick = () => { b.closest('.hl-g').querySelectorAll('[data-hl-rest]').forEach(tr => (tr.hidden = false)); b.remove(); }));
    box.querySelectorAll('[data-hl-go]').forEach(b => (b.onclick = () => { switchTab('orders'); $('#statusFilter').value = b.dataset.hlGo; renderTab(); }));
    box.querySelectorAll('[data-hl-find]').forEach(b => (b.onclick = () => { switchTab('suppliers'); $('#supFilter').value = ''; $('#search').value = b.dataset.hlFind; renderTab(); }));
    box.querySelectorAll('[data-hl-mute]').forEach(b => (b.onclick = async () => {
      b.disabled = true;
      try { await API.admin.healthMute(b.dataset.hlMute, Number(b.dataset.days)); toast(Number(b.dataset.days) ? 'Скрыто на неделю' : 'Вернули в список'); }
      catch (e) { toast(e.message); }
      stats(); renderHealth(box);
    }));
  }

  const {resetSupport, renderSupport} = window.createSupportUI({
    esc, when, toast, STATUS, active: () => tab === 'support',
    openOrder(id) { switchTab('orders'); $('#statusFilter').value = ''; $('#search').value = id; renderTab(); },
  });

  const crmUi = window.createCrmUI({
    esc, toast, num, plural, rangeText, gIcon, statQuery, me, STATUS,
    games: () => gamesMap, active: () => tab === 'crm', current: () => tab, openProfile: openUserModal, go: goTab,
  });
  // Переход из CRM в другую вкладку сразу с нужным фильтром или поиском. Правки цен перед уходом не теряем.
  function goTab(go) {
    if (!leaveCatalogOk()) return;
    $$('#table .cat-card.is-dirty').forEach(c => c.classList.remove('is-dirty'));
    switchTab(go.tab, go);
    $('#statusFilter').value = go.status || '';
    if (go.filter != null) $(go.tab === 'support' ? '#supportFilter' : '#supFilter').value = go.filter;
    $('#search').value = go.search || '';
    // На телефоне над списком стоят показатели: сразу показываем то, за чем пришли.
    return renderTab().then(() => { if ($('#table').getBoundingClientRect().top > innerHeight / 2) $('.adm-tabs').scrollIntoView({ block: 'start', behavior: 'instant' }); });
  }

  function switchTab(next, go) {
    if (tab === 'support' || next === 'support') { resetSupport(); $('#search').value = ''; $('#supportFilter').value = ''; }
    const was = tab;
    tab = next;
    crmUi.moved(was, next, go);
    $('#supportFilter').hidden = tab !== 'support';
    $$('.adm-tabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === tab));
    $('#statusFilter').hidden = tab !== 'orders';
    $('#userFilter').hidden = tab !== 'users';
    $('#reviewFilter').hidden = tab !== 'reviews';
    $('#supFilter').hidden = tab !== 'suppliers';
    $('#search').hidden = !['orders', 'users', 'catalog', 'requests', 'reviews', 'suppliers', 'support'].includes(tab);
    $('#search').placeholder = tab === 'support' ? 'Заказ, имя, Telegram или текст' : tab === 'catalog' ? 'Поиск игры...' : tab === 'suppliers' ? 'Поиск: игра, товар, позиция поставщика' : tab === 'requests' ? 'Поиск: игра, пользователь, email' : tab === 'reviews' ? 'Поиск: отзыв, ответ, имя, email, заказ, игра' : tab === 'users' ? 'Поиск: имя, email, ID, заметка' : 'Поиск: номер, аккаунт, email, ник';
  }

  async function renderTab() {
    const q = $('#search').value.trim();
    const box = $('#table');
    // Перерисовка списка товаров стёрла бы несохранённые цены и тексты.
    if (tab === 'catalog' && box.querySelector('.cat-card.is-dirty') && !leaveCatalogOk()) return;

    if (tab === 'stats') {
      if (!box.querySelector('.st-tab')) box.innerHTML = '<p class="empty">Считаем статистику…</p>';
      try { await stats(); } catch (e) { box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
      return;
    }

    if (tab === 'crm') return crmUi.render(box);
    if (tab === 'winter') return window.renderWinterAdmin({ box, esc, rub, toast, STATUS, current:()=>tab==='winter', stats });
    if (tab === 'stock') return renderStock(box);
    if (tab === 'health') return renderHealth(box);
    if (tab === 'support') return renderSupport(box);

    if (tab === 'orders') {
      const { orders } = await API.admin.orders($('#statusFilter').value, q);
      if (tab !== 'orders') return;
      box.innerHTML = `<div class="adm-table ord-table">${orders.length ? `<table><thead><tr><th>Заказ</th><th>Товар</th><th>Куда</th><th>Покупатель</th><th>Сумма</th><th>Создан</th><th>Код</th><th>Поставщик</th><th>Статус</th></tr></thead><tbody>${orders.map(o => `
        <tr><td class="mono">${esc(o.id)}${o.cartId ? `<small style="overflow-wrap:anywhere">Корзина ${esc(o.cartId)} · ${rub(o.cartTotal)} за ${o.cartCount} шт.</small>` : ''}${o.hasSupport ? `<small><button type="button" class="user-link" data-support-order="${esc(o.id)}">Поддержка</button></small>` : ''}${o.promoCode ? `<small>🏷 ${esc(o.promoCode)} (−${rub(o.discount)})</small>` : ''}${o.refUser ? `<small title="Покупатель пришёл по приглашению: пригласившему начислится процент">🎁 пригласил #${o.refUser}${o.refDisc ? ` · скидка друга −${rub(o.refDisc)}` : ''}</small>` : ''}${o.src ? `<small class="src-cell" title="${esc(['Откуда пришёл покупатель перед заказом', o.src.detail, o.src.at ? 'переход ' + when(o.src.at) : ''].filter(Boolean).join('\n'))}">↗ ${esc(o.src.group)}</small>` : ''}</td>
          <td><div class="gm">${gamesMap[o.gameId] ? `<img src="${esc(gIcon(gamesMap[o.gameId]))}" alt="">` : ''}<span>${esc(o.title)}</span></div></td>
          <td class="acc"><span class="mono">${esc(o.account)}</span></td>
          <td class="who"><button type="button" class="user-link" data-uid="${o.userId}">${esc(o.userName || '—')}</button><small>${esc(o.userEmail || 'id ' + o.userId)}</small></td>
          <td class="num">${rub(o.amount)}${o.winterPrize ? `<small>Приз №${o.winterPrize}</small>` : ''}${o.bonus ? `<small>Бонусами ${rub(o.bonus)}</small>` : ''}${o.fee ? `<small title="Включая комиссию платёжной системы — её оплатил покупатель">комиссия ${esc(PAY_L[o.payMethod] || '')} ${rub(o.fee)}</small>` : ''}${o.payMethod === 'BALANCE' ? '<small title="Оплачен с баланса покупателя. При отмене деньги вернутся на баланс">с баланса</small>' : ''}</td>
          <td>${when(o.createdAt)}</td>
          <td class="code-cell">${o.act && !o.code ? actCell(o) : o.code
            ? `<span class="mono code-mask" title="${esc(o.code)}">${esc(o.code.slice(0, 4))}•••</span>${o.codeRevealedAt
              ? `<small class="ok-t" title="IP ${esc(o.codeRevealIp || '—')} · ${esc(o.codeRevealUa || '')}">открыт ${when(o.codeRevealedAt)}</small>`
              : `<small>не открыт</small><button type="button" class="adm-btn adm-btn-sm" data-code="${esc(o.id)}">Заменить</button>`}`
            : !['paid', 'processing', 'done'].includes(o.status) ? '<small>—</small>'
            : isCodeGame(o.gameId) ? `<button type="button" class="adm-btn adm-btn-sm${o.status === 'done' ? '' : ' adm-btn-accent'}" data-code="${esc(o.id)}">Выдать код</button>`
            : `<button type="button" class="adm-btn adm-btn-sm adm-btn-ghost" data-code="${esc(o.id)}" title="Выдать код вручную">+ код</button>`}</td>
          <td>${supCell(o)}</td>
          <td><select class="stsel s-${esc(seenStatus(o))}" data-id="${esc(o.id)}">${stOptions(seenStatus(o))}</select></td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">Заказов не найдено.</p>'}</div>`;
      box.querySelectorAll('[data-support-order]').forEach(b => b.onclick = () => {
        switchTab('support'); $('#search').value = b.dataset.supportOrder; renderTab();
      });
      box.querySelectorAll('.stsel').forEach(sel => (sel.onchange = async () => {
        try { const r = await setOrderStatus(sel.dataset.id, sel.value); sel.className = 'stsel s-' + sel.value; statusToast(sel.dataset.id, sel.value, r); stats(); }
        catch (e) { toast(e.message); renderTab(); }
      }));
      box.querySelectorAll('[data-uid]').forEach(b => (b.onclick = () => openUserModal(b.dataset.uid)));
      // Причина «не закуплен» длинная (по каждому поставщику) — свёрнута до 6 строк, нажатие раскрывает (на телефоне нет подсказки при наведении).
      box.querySelectorAll('[data-sup-err]').forEach(e => (e.onclick = () => e.classList.toggle('open')));
      box.querySelectorAll('[data-buy-history]').forEach(b => (b.onclick = () => openBuyHistory(orders.find(o => o.id === b.dataset.buyHistory))));
      box.querySelectorAll('[data-adjust]').forEach(b => (b.onclick = () => adjustOrder(orders.find(o => o.id === b.dataset.oid), b)));
      box.querySelectorAll('[data-copy-id]').forEach(b => (b.onclick = () => navigator.clipboard?.writeText(b.dataset.copyId).then(() => toast('Номер у поставщика скопирован'), () => toast('Не удалось скопировать'))));
      box.querySelectorAll('[data-copy-code]').forEach(b => (b.onclick = () => navigator.clipboard?.writeText(b.dataset.copyCode).then(() => toast('Код скопирован'), () => toast('Не удалось скопировать'))));
      // Активация: проверить у ByPrice, повторить начисление Fortnite, дать покупателю начать заново.
      box.querySelectorAll('[data-act-do]').forEach(b => (b.onclick = async () => {
        const id = b.dataset.actId, action = b.dataset.actDo, login = orders.find(o => o.id === id).act.kind === 'login';
        if (login && !confirm(`Заказ ${id}: попросим покупателя ввести почту и пароль ещё раз. Когда введёт, закупка начнётся заново.`)) return;
        if (!login && action === 'reset' && !confirm(`Заказ ${id}: покупатель начнёт вход заново с тем же кодом, счётчик входов обнулится.\n\nЕсли код уже потрачен, ByPrice его не примет — придёт тревога.`)) return;
        b.disabled = true;
        const run = force => API.admin.orderAct(id, action, force);
        try {
          let r;
          try { r = await run(false); } catch (e) {
            if (e.code !== 'CONFIRM' || !confirm(`${e.message}\n\nВсё равно начать заново?`)) throw e;
            r = await run(true);
          }
          toast(login ? `${id}: попросили почту и пароль ещё раз` : `${id}: активация — ${ACT_ST[r.state] || r.state}`);
          stats(); renderTab();
        } catch (e) { toast(e.message); b.disabled = false; }
      }));
      box.querySelectorAll('[data-sup-buy]').forEach(b => (b.onclick = async () => {
        const o = orders.find(x => x.id === b.dataset.supBuy);
        const only = box.querySelector(`[data-sup-pick="${CSS.escape(o.id)}"]`)?.value || null;
        const who = only || o.sup.pick || (o.sup.options.length === 1 ? o.sup.options[0].id : null);
        const whoText = who ? `у ${supNameOf(o.sup, who)}` : 'по самой низкой цене в рублях';
        if (!confirm(`Купить «${o.title}» ${whoText}?\nПолучатель: ${o.account}\n\nДеньги спишутся с баланса поставщика. При ручном запуске лимит убытка не действует.`)) return;
        b.disabled = true;
        try {
          const r = await API.admin.orderSupplier(o.id, 'buy', only);
          toast(r.found ? `${o.id}: у поставщика нашёлся заказ прошлой попытки — второй не покупали` : r.retry ? `${o.id}: поставщик не ответил, повторим автоматически` : `${o.id}: заказ отправлен поставщику`);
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
      box.innerHTML = `<div class="cat-bar"><button type="button" class="adm-btn adm-btn-accent" id="addGame">+ Добавить игру или сервис</button>
        <small class="mut">Ручные игры и товары выдаёте вы: после оплаты заказ появится во вкладке «Заказы» и будет ждать выдачи.</small></div>
        <div class="cat-list">${(window.VGRank ? VGRank.sortGames(fullCatalog.games) : fullCatalog.games).map(catCard).join('')}</div><p class="empty" id="catNone" hidden>Игр не найдено.</p>`;
      $('#addGame').onclick = () => openGameModal(null);
      bindCatalog(box.querySelector('.cat-list'));
      box.querySelectorAll('.cat-card').forEach(initCard);
      filterCatalog();
      loadLotCosts();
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
      const raised = r => r.price > r.listPrice;
      const noStock = r => !!r.noStock;
      const off = r => !!r.offers && !r.auto;
      const all = d.rows;
      const cnt = { all: all.length, sup: all.filter(r => r.offers).length, manual: all.filter(r => !r.offers).length, loss: all.filter(loss).length, stock: all.filter(noStock).length, off: all.filter(off).length };
      const rows = all.filter(r => {
        if (f === 'sup' && !r.offers) return false;
        if (f === 'manual' && r.offers) return false;
        if (f === 'loss' && !loss(r)) return false;
        if (f === 'raised' && !raised(r)) return false;
        if (f === 'stock' && !noStock(r)) return false;
        if (f === 'off' && !off(r)) return false;
        return !ql || [r.gameName, r.title, ...(r.offers || [{ name: 'вручную' }]).flatMap(x => [x.name, x.ref || '', x.offerName || ''])].join(' ').toLowerCase().includes(ql);
      });
      // Порядок как на сайте. «Популярные сверху» — все товары подряд, от самых покупаемых к редким (скрытые на сайте — в конце);
      // «По играм» — игры и товары в игре в том же порядке. Регионы Steam — один товар: держатся вместе, самый покупаемый регион первым.
      const pop = popularity(), byPop = supOrder === 'pop';
      const gi = r => pop.game.get(r.gameId) ?? 1e6, li = r => pop.lot.get(r.gameId + '|' + r.packageId) ?? 1e6;
      const wt = r => (r.hidden ? 0 : pop.w.get(r.gameId + '|' + r.packageId) || 0), rw = r => (r.region && pop.region.get(r.gameId + '|' + r.region)) || 0;
      rows.sort(byPop ? (a, b) => wt(b) - wt(a) || gi(a) - gi(b) || li(a) - li(b) || rw(b) - rw(a)
        : (a, b) => gi(a) - gi(b) || li(a) - li(b) || rw(b) - rw(a));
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
      const market = d.exchange, onTop = market.fee ? ` + ${bhNum(market.fee, 0, 2)}% на обмен` : '';
      const rateSrc = { manual: 'задан вручную', exchange: `биржа${onTop}, ${when(market.at)}`, supplier: 'курс Bulk Epin, биржа не ответила', fallback: 'запасной: биржа не ответила' }[d.rateSource] || '';
      const rateTxt = n => `${Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`;
      // Курс один на всех. У FoxReload можно платить и рублями, но доллар в их рублёвых ценах свой: пишем, что сейчас выгоднее.
      const rateTile = `<div><small>Курс для расчёта</small><b>${rateTxt(d.rate)}</b><span>${esc(rateSrc)}</span></div>`;
      const twoPrices = s => {
        const p = Math.round((s.usdRate / d.rate - 1) * 100), own = `в их рублёвых ценах доллар стоит ${rateTxt(s.usdRate)}`;
        return !s.usdRate ? '' : `<p class="sup-note">${p >= 1 ? `Выгоднее платить в долларах: рублями дороже на ${p}%, ${own}.` : p <= -1 ? `Выгоднее платить рублями: дешевле на ${-p}%, ${own}.` : `В долларах и в рублях сейчас одинаково: ${own}.`} Сайт платит из более выгодного кошелька, а если там не хватает денег, то из второго.</p>`;
      };
      // Выбор поставщика приходит с сервера. Остаток на балансе выводим отдельно от цены.
      const many = r => (r.offers?.length || 0) > 1;
      const offerCell = (r, x, fn) => `<span class="sof${many(r) && x.use ? ' use' : ''}${many(r) && !x.use ? ' alt' : ''}">${fn(x)}</span>`;
      const stockOf = x => !x.ready ? '<small>нет API-ключа</small>'
        : x.missing ? '<span class="neg">пропал у поставщика</span>'
        : x.stock === 0 ? '<span class="neg">нет</span>'
        : x.stock != null ? `${x.stock.toLocaleString('ru-RU')} шт.`
        : x.costRub != null ? '<span class="pos">есть</span>'
        : `<small${x.offersError ? ` title="${esc(x.offersError)}"` : ''}>нет данных</small>`;
      const costOf = x => {
        if (!(x.costRub > 0)) return '<small>нет данных</small>';
        const currency = x.payCur === 'rub' ? 'оплата в ₽' : x.sid === 'byprice' ? bhNum(x.cmpUsd, 2, 6) + ' USDT' : bhUsd(x.cmpUsd);
        const refill = x.use && x.payable === false && x.available !== false && x.ready !== false;
        return `${bhNum(x.costRub, 2, 2)} ₽ <small>${currency}</small>${refill ? ' <small class="mut" title="Пополните баланс поставщика и повторите закупку в разделе «Заказы»">пополнить</small>' : ''}`;
      };
      const refOf = (r, x) => `${many(r) ? `<b class="sof-n">${esc(x.name)}</b> ` : ''}${x.offerName ? esc(x.offerName) : '<span class="mut">—</span>'}${many(r) ? '' : `<small class="mono sof-ref">${esc(x.ref)}</small>`}`;
      const selected = r => r.supplierName ? `сейчас: ${esc(r.supplierName)}`
        : r.noStock ? 'нет в наличии' : 'нет свежих предложений';
      const whoCell = r => !r.offers ? '<span class="adm-pill">Вручную</span>'
        : !many(r) ? `<span class="adm-pill adm-p">${esc(r.offers[0].name)}</span>`
        : r.shared && !r.lead ? `<small>выбор — в первой строке, он на все регионы</small><small>${selected(r)}</small>`
        : `<select class="sup-pick" data-pick-g="${esc(r.gameId)}" data-pick-p="${esc(r.packageId)}" aria-label="У кого покупать: ${esc(r.gameName)}, ${esc(r.title)}" title="«Дешевле» выбирает минимальную цену в рублях. При равной цене учитываем баланс.">
            <option value=""${r.pick ? '' : ' selected'}>Дешевле</option>${r.offers.map(x => `<option value="${esc(x.sid)}"${r.pick === x.sid ? ' selected' : ''}>Только ${esc(x.name)}</option>`).join('')}</select>
          ${r.shared ? '<small>на все регионы</small>' : ''}<small>${selected(r)}</small>`;
      const priceNote = r => r.custom ? (r.price > r.facePrice ? `<small title="Без защиты было бы ${rub(r.facePrice)} — дешевле закупки. Эта цена покрывает закупку и у запасных поставщиков">по закупке</small>`
          : `<small>${r.serviceFee ? `наценка ${pct(r.serviceFee)}` : 'по курсу'}</small>`)
        : raised(r) ? `<small title="При снижении закупки вернётся установленная цена">временно ↑ с ${rub(r.listPrice)}</small>`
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
      // Строки таблицы: заголовок игры (только «По играм») и товар; в общем списке у товара — иконка и название игры.
      // «По играм» игра свёрнута до строки со сводкой, нажатие показывает товары. При поиске и фильтре раскрыто всё найденное.
      const filtering = !!(f || ql), isOpen = id => filtering || supOpen.has(id);
      const hidPill = r => (r.hidden ? ' <span class="adm-pill">скрыт на сайте</span>' : '');
      const groupFlags = g => [[g.rows.filter(loss).length, 'в минус', ' bad'], [g.rows.filter(noStock).length, 'нет в наличии', ' bad'], [g.rows.filter(off).length, 'автозакуп выкл.', '']]
        .filter(([n]) => n).map(([n, label, cls]) => `<span class="adm-pill${cls}">${label}: ${n}</span>`).join('');
      const groupTr = g => `<tr class="sup-g${isOpen(g.id) ? ' open' : ''}"><td colspan="8"><div class="gm">
            <button type="button" class="sup-gt" data-sup-g="${esc(g.id)}" aria-expanded="${isOpen(g.id)}">${ICON_CHEV}<img src="${esc(gIcon(g))}" alt=""><b>${esc(g.name)}</b><small>${g.rows.length} ${plural(g.rows.length, 'товар', 'товара', 'товаров')}</small>${groupFlags(g)}</button>
            ${!g.custom && g.rows.some(r => r.offers) ? `<label class="mk-in" title="Своя наценка для этой игры. Пусто — общая ${d.pricing.markup}%">наценка <input type="number" min="0" max="300" step="1" data-mk="${esc(g.id)}" value="${g.markup ?? ''}" placeholder="${d.pricing.markup}">%</label>` : ''}</div></td></tr>`;
      // У каждого предложения своя строка. Длинное название не сдвигает цену относительно остатка.
      const rowTr = (r, g) => {
        const offers = r.offers || [null], n = offers.length;
        const product = `<td rowspan="${n}">${byPop ? `<div class="gm sup-gm"><img src="${esc(gIcon(r))}" alt=""><span><b>${esc(r.title)}</b>${hidPill(r)}<small>${esc(r.gameName)}</small></span></div>` : `<b>${esc(r.title)}</b>${hidPill(r)}`}</td>
          <td rowspan="${n}" class="num">${rub(r.price)}${priceNote(r)}${r.offers ? `<button type="button" class="sup-history" data-price-history="${esc(priceLot(r))}">История цен</button>` : ''}</td>
          <td rowspan="${n}" class="sup-who">${whoCell(r)}</td>`;
        const profit = `<td rowspan="${n}" class="num ${r.profitRub == null ? '' : r.profitRub < 0 ? 'neg' : 'pos'}">${r.profitRub != null ? `${r.profitRub > 0 ? '+' : ''}${rub(r.profitRub)}<small>${r.marginPct}%</small>` : '—'}</td>`;
        const toggle = `<td rowspan="${n}">${r.offers && r.shared && !r.lead ? '<small>как в первой строке</small>' : r.offers ? `<button type="button" class="tgl${r.auto ? ' on' : ''}" data-auto-g="${esc(r.gameId)}" data-auto-p="${esc(r.packageId)}" aria-pressed="${r.auto}" aria-label="Автозакуп: ${esc(r.gameName)}, ${esc(r.title)}" title="${r.auto ? 'Автозакуп включён' : 'Выключен — выдача вручную'}"></button>` : '—'}</td>`;
        return offers.map((x, i) => `<tr class="${n > 1 ? i === 0 ? 'sup-top-row ' : i === n - 1 ? 'sup-end-row ' : 'sup-mid-row ' : ''}${r.hidden ? 'row-muted' : ''}"${g ? ` data-g="${esc(g.id)}"${isOpen(g.id) ? '' : ' hidden'}` : ''}>
            ${i ? '' : product}
            <td class="quote-cell sup-ref">${x ? offerCell(r, x, item => refOf(r, item)) : '<small>выдаёт оператор</small>'}</td>
            <td class="quote-cell num">${x ? offerCell(r, x, costOf) : '—'}</td>
            ${i ? '' : profit}
            <td class="quote-cell">${x ? offerCell(r, x, stockOf) : '—'}</td>
            ${i ? '' : toggle}
          </tr>`).join('');
      };
      box.innerHTML = `
        <div class="sup-top">
          <div class="sup-cards">${d.suppliers.map(s => `<div class="adm-panel">
              <div class="sup-head"><h3>${esc(s.name)}</h3>${!s.connected ? '<span class="adm-pill bad">нет API-ключа</span>' : s.error ? '<span class="adm-pill bad">нет связи</span>' : '<span class="adm-pill ok">подключён</span>'}</div>
              <div class="sup-kv">
                <div><small>Баланс</small>${balCell(s)}</div>
                ${rateTile}
                <div><small>Товаров у него</small><b>${s.lots}</b><span>${(n => n ? `нет у него: ${n}` : 'есть все')(all.filter(r => r.offers && !r.offers.some(x => x.sid === s.id)).length)}</span></div>
                <div><small>Цены проверены</small><b>${s.checkedAt ? when(s.checkedAt) : '—'}</b><span>обновляются автоматически</span></div>
              </div>
              ${twoPrices(s)}${s.error ? `<p class="sup-note bad">${esc(s.name)}: ${esc(s.error)}</p>` : ''}
            </div>`).join('')}
          </div>
          <div class="adm-panel">
            <div class="sup-head"><h3>Автозакуп</h3><span class="adm-sp"></span><button type="button" class="adm-btn adm-btn-sm" id="supReload">Обновить цены</button></div>
            <button type="button" class="sup-sw" id="supAll" aria-pressed="${d.autoAll}"><span class="tgl${d.autoAll ? ' on' : ''}"></span><span>${d.autoAll ? 'Включён · запускаем закупку после оплаты' : 'Выключен · все заказы выдаются вручную'}</span></button>
            <div class="sup-set">
              <label><span>Курс $, ₽ (пусто — с биржи)</span><input type="number" step="0.01" min="0" id="supRate" value="${d.rateSource === 'manual' ? d.rate : ''}" placeholder="${Number(d.autoRate).toFixed(2)}"></label>
              <label><span>Расходы на обмен, %</span><input type="number" step="0.1" min="0" max="20" id="supFee" value="${market.fee}"></label>
              <label><span>Допустимый убыток, % от заказа</span><input type="number" step="0.5" min="0" max="50" id="supLoss" value="${d.maxLossPct}"></label>
            </div>
            <p class="sup-note">Курс берём с биржи Rapira${market.last ? `: 1 USDT ${market.error ? 'в последний раз стоил' : 'сейчас стоит'} ${rateTxt(market.last)}` : ''}. Колебания до 0,5% пропускаем, чтобы цены не прыгали. Если USDT обходятся вам дороже биржи, впишите разницу в «Расходы на обмен».</p>
            ${market.error ? `<p class="sup-note bad">Последняя проверка курса не удалась: ${esc(market.error)}.</p>` : ''}
            <div class="sup-save"><small class="mut">Если убыток превышает лимит, автозакуп остановится.</small><button type="button" class="adm-btn adm-btn-accent adm-btn-sm" id="supSave">Сохранить</button></div>
            <p class="sup-note">В режиме «Дешевле» сравниваем цены в рублях по курсу магазина. При равных ценах выбираем поставщика, у которого хватает средств.</p>
            <p class="sup-note">Если средств не хватит, заказ останется оплаченным. Покупать дороже не будем. Пополните баланс поставщика и повторите закупку вручную в разделе «Заказы».</p>
          </div>
        </div>
        ${brawlInventory(d.brawl, all)}
        <div class="adm-panel price-panel">
          <div class="sup-head"><h3>Цены и комиссия</h3><span class="adm-sp"></span><button type="button" class="adm-btn adm-btn-accent adm-btn-sm" id="prSave">Сохранить</button></div>
          <div class="price-grid">
            <div>
              <button type="button" class="sup-sw" id="prAuto" aria-pressed="${d.pricing.auto}"><span class="tgl${d.pricing.auto ? ' on' : ''}"></span><span>${d.pricing.auto ? 'Цены по наценке: включены' : 'Цены по наценке: выключены'}</span></button>
              <label class="pr-field"><span>Наценка к себестоимости, %</span><input type="number" step="1" min="0" max="300" id="prMarkup" value="${d.pricing.markup}"></label>
              <p class="sup-note">Цена по наценке = цена Bulk Epin × курс × (1 + наценка), округление вверх до …9 ₽. Свою наценку для игры можно задать в строке игры. Вручную закреплённая цена имеет приоритет над наценкой. Защита от убытка работает отдельно.</p>
            </div>
            <div>
              <table class="fee-table"><thead><tr><th>Способ оплаты</th><th>cisPay берёт</th><th>Комиссия для покупателя</th></tr></thead><tbody>${d.pay.methods.map(m => `
                <tr class="${m.active ? '' : 'row-muted'}"><td><b>${esc(m.label)}</b><small>${m.active ? 'включён' : m.known ? 'выключен в cisPay' : 'нет данных'}</small></td>
                  <td>${m.known ? pct(m.sysFee) : '—'}${m.known && m.custShare ? `<small>из них ${pct(m.custShare)} платит покупатель на стороне cisPay</small>` : ''}</td>
                  <td><input type="number" step="0.1" min="0" max="30" data-payfee="${esc(m.method)}" value="${m.custom ? m.fee : ''}" placeholder="${m.shop}"><small>${m.custom ? 'задано вручную' : 'как у cisPay'}</small></td></tr>`).join('')}</tbody></table>
              <p class="sup-note">Покупатель видит надбавку до оплаты. Пустое поле означает, что надбавка равна ставке cisPay. Для расчёта прибыли к цене товара прибавляем надбавку${d.pay.byDefault ? ` (${esc(PAY_L[d.pay.byDefault] || d.pay.byDefault)} ${pct(d.pay.cust)})` : ''} и вычитаем комиссию cisPay (${pct(d.pay.shop)} со всей суммы платежа) и стоимость закупки.</p>
            </div>
          </div>
        </div>
        <p class="sup-note">Для товаров с фиксированной ценой и автозакупкой временно повышаем цену до безубыточной, если после комиссии не хватает на закупку. Нехватка средств на балансе поставщика цену не меняет.</p>
        <div class="sup-chips">${chip('', 'Все', cnt.all)}${chip('sup', 'Через поставщика', cnt.sup)}${chip('manual', 'Вручную', cnt.manual)}${chip('raised', 'Цена повышена', all.filter(raised).length)}${chip('loss', 'В минус', cnt.loss, 'bad')}${chip('stock', 'Нет в наличии', cnt.stock, 'bad')}${chip('off', 'Автозакуп выкл.', cnt.off)}
          <div class="st-seg sup-order" role="group" aria-label="Порядок товаров">${[['pop', 'Популярные сверху', 'Все товары подряд — от самых покупаемых к редким, в том же порядке, что «Популярное» на сайте (рейтинг витрин конкурентов, не наши продажи). Скрытые на сайте — в конце'], ['games', 'По играм', 'По играм, как на сайте: популярные игры выше, внутри игры — популярные товары выше. Игры свёрнуты — нажмите на игру, чтобы увидеть товары. Здесь же — своя наценка для игры']].map(([k, label, tip]) => `<button type="button" data-so="${k}" class="${supOrder === k ? 'on' : ''}" aria-pressed="${supOrder === k}" title="${tip}">${label}</button>`).join('')}</div></div>
        <div class="adm-table sup-table">${rows.length ? `<table><thead><tr><th>Товар</th><th class="num">Цена</th><th>Поставщик</th><th>Позиция у поставщика</th><th class="num">Себестоимость</th><th class="num">Прибыль</th><th>Наличие</th><th>Автозакуп</th></tr></thead><tbody>${byPop ? rows.map(r => rowTr(r)).join('') : groups.map(g => groupTr(g) + g.rows.map(r => rowTr(r, g)).join('')).join('')}</tbody></table>` : '<p class="empty">Товаров не найдено.</p>'}</div>`;
      const priceRows = new Map(rows.map(r => [priceLot(r), r]));
      box.querySelectorAll('[data-price-history]').forEach(b => (b.onclick = () => showPriceHistory(priceRows.get(b.dataset.priceHistory))));
      box.querySelectorAll('[data-pick-g]').forEach(sel => (sel.onchange = async () => {
        sel.disabled = true;
        try {
          await API.admin.supplierPick({ gameId: sel.dataset.pickG, packageId: sel.dataset.pickP, pick: sel.value || null });
          toast(sel.value ? `Товар покупается только у ${sel.selectedOptions[0].textContent.replace(/^Только /, '')}` : 'Выбираем минимальную цену в рублях');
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
          await API.admin.supplierSettings({ usdRate: Number($('#supRate').value || 0), exchangeFee: Number($('#supFee').value || 0), maxLossPct: Number($('#supLoss').value || 0) });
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
      box.querySelectorAll('[data-so]').forEach(b => (b.onclick = () => { supOrder = b.dataset.so; store.set('vaigame-adm-suporder', supOrder); renderTab(); }));
      box.querySelectorAll('[data-sup-g]').forEach(b => (b.onclick = () => {
        const id = b.dataset.supG, open = b.getAttribute('aria-expanded') !== 'true';
        if (!filtering) open ? supOpen.add(id) : supOpen.delete(id);
        b.setAttribute('aria-expanded', open);
        b.closest('tr').classList.toggle('open', open);
        box.querySelectorAll(`tr[data-g="${CSS.escape(id)}"]`).forEach(tr => (tr.hidden = !open));
      }));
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
          <td><button type="button" class="user-link" data-uid="${r.userId}">${esc(r.userName)}</button><small>${esc(r.userEmail || 'id ' + r.userId)}</small>${r.anonymous ? '<span class="adm-pill" title="На сайте вместо имени и фото — «Анонимный покупатель»">на сайте анонимно</span>' : ''}</td>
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
            <td class="mono">${esc(o.id)}${o.cartId ? `<small>${esc(o.cartId)} · ${rub(o.cartTotal)}</small>` : ''}</td>
            <td>${esc(o.title)}</td>
            <td class="mono">${esc(o.account)}</td>
            <td class="mono"><b>${rub(o.amount)}</b></td>
            <td>${when(o.createdAt)}</td>
            <td><select class="stsel s-${esc(seenStatus(o))}" data-ust="${esc(o.id)}">${stOptions(seenStatus(o))}</select></td>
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

  // ───────── Товары и цены: карточка игры и таблица её товаров ─────────
  // Каждая игра раскрывается отдельно, без перерисовки остальных: несохранённые правки в других играх не теряются.
  // Изменённые строки подсвечены, внизу — «Изменено: N · Отменить · Сохранить». Уйти с вкладки с правками — только после вопроса.
  const ICON_DESC = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M5 6h14M5 11h14M5 16h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const ICON_DEL = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_UNDO = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function catCard(g) {
    const isOpen = expandedGames.has(g.id);
    const pk = g.packages || [];
    const hiddenPkgs = pk.filter(p => p.hidden).length;
    const manualPkgs = pk.filter(p => p.manual).length;
    const priceRange = !g.custom && !pk.length ? 'товаров пока нет — добавьте их здесь'
      : g.custom
      ? `${g.custom.fee ? `Наценка ${g.custom.fee}%` : 'Без наценки'} · Россия: от ${rub(g.custom.min)} до ${rub(g.custom.max)}${g.custom.regions?.length > 1 ? ` · регионов: ${g.custom.regions.length}` : ''}`
      : `${pk.length - hiddenPkgs}/${pk.length} ${plural(pk.length, 'товар', 'товара', 'товаров')} на сайте${manualPkgs && !g.manual ? `, ручных ${manualPkgs}` : ''} · от ${rub(Math.min(...pk.map(p => p.price)))}`;
    return `<div class="cat-card${g.hidden ? ' is-hidden' : ''}${isOpen ? ' is-open' : ''}" data-gid="${esc(g.id)}" data-name="${esc((g.name + ' ' + g.cur + ' ' + g.id).toLowerCase())}">
      <div class="cat-head">
        <button type="button" class="cat-tap" data-expand-game aria-expanded="${isOpen}" title="${isOpen ? 'Свернуть' : g.custom ? 'Наценка и лимиты' : 'Товары и цены'}">
          <img src="${esc(gIcon(g))}" alt="">
          <span class="cat-info">
            <b>${esc(g.name)}</b> ${g.hidden ? '<span class="adm-pill bad">Скрыта</span>' : !pk.some(p => !p.hidden) && !g.custom ? '<span class="adm-pill bad">Не видна: нет товаров</span>' : '<span class="adm-pill ok">На витрине</span>'} ${g.manual ? '<span class="adm-pill adm-p" title="Добавлена в админке, выдаётся вручную">ручная</span>' : g.hasOverride || g.metaOverride ? `<span class="adm-pill adm-p" title="${g.metaOverride ? 'Изменена карточка игры. ' : ''}${g.hasOverride ? 'Изменены цены, видимость или тексты товаров.' : ''}">изменена</span>` : ''} ${g.recordWarning ? '<span class="adm-pill adm-p" title="Перед открытием кода клиент видит требование записи экрана">🎥 запись экрана</span>' : ''}
            <small>${esc(g.cur)} · ${priceRange}${g.updatedBy ? ` · изм. ${esc(g.updatedBy)}` : ''}</small>
          </span>
        </button>
        <div class="cat-actions">
          <button type="button" class="adm-btn adm-btn-sm" data-rec-game title="Предупреждение о записи экрана и невозврате перед открытием кода">🎥 ${g.recordWarning ? 'Запись: вкл' : 'Запись: выкл'}</button>
          <button type="button" class="adm-btn adm-btn-sm" data-toggle-game>${g.hidden ? 'Показать' : 'Скрыть'}</button>
          <button type="button" class="adm-btn adm-btn-sm cat-open" data-expand-game aria-expanded="${isOpen}">${isOpen ? 'Свернуть ▲' : g.custom ? 'Наценка и лимиты ▼' : 'Товары и цены ▼'}</button>
          <button type="button" class="adm-btn adm-btn-sm" data-edit-game title="Название, подпись, категория, поле получателя, иконка и описание игры">Изменить</button>
          ${g.manual ? '<button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-del-game>Удалить</button>'
          : g.hasOverride ? '<button type="button" class="adm-btn adm-btn-sm adm-btn-danger" data-reset-game title="Вернуть базовые цены, видимость, названия и описания товаров (ручные товары и карточка игры останутся)">Сброс</button>' : ''}
        </div>
      </div>
      ${isOpen ? catBody(g) : ''}
    </div>`;
  }
  function catBody(g) {
    const bar = `<div class="pkg-save-bar">
        ${g.custom ? '' : `<button type="button" class="adm-btn adm-btn-sm" data-add-pkg>+ Добавить товар</button><small class="mut">${g.manual ? 'Все товары этой игры выдаются вручную.' : 'Добавленные вами товары выдаются вручную.'}</small>`}
        <span class="adm-sp"></span>
        <span class="pkg-dirty" aria-live="polite"></span>
        <button type="button" class="adm-btn adm-btn-sm" data-cancel-game hidden>Отменить</button>
        <button type="button" class="adm-btn adm-btn-accent adm-btn-sm" data-save-game disabled>Сохранить</button>
      </div>`;
    if (g.custom) return `<div class="cat-body">
      <div class="custom-grid">
        <label><span>Наценка сервиса, %</span><input type="number" step="0.5" min="0" max="50" data-cf="fee" value="${g.custom.fee}"></label>
        <label><span>Россия: мин. сумма, ₽</span><input type="number" min="10" max="500000" data-cf="min" value="${g.custom.min}"></label>
        <label><span>Россия: макс. сумма, ₽</span><input type="number" min="100" max="1000000" data-cf="max" value="${g.custom.max}"></label>
      </div>
      <p class="cat-hint">Наценка добавляется к сумме пополнения во всех регионах. Если и с ней выходит дешевле закупки, цена поднимется до закупки сама. Комиссия платёжной системы считается отдельно при оплате (вкладка «Поставщики» → «Цены и комиссия»).</p>
      ${bar}</div>`;
    return `<div class="cat-body">
      <div class="pkg-table">
        <div class="pkg-head" aria-hidden="true"><span>Товар</span><span>Цена, ₽</span><span title="Как во вкладке «Поставщики»: цена с комиссией за оплату минус доля платёжной системы и закупка у поставщика">Прибыль</span><span>На сайте</span><span></span></div>
        ${(window.VGRank ? VGRank.sortPackages(g.id, (g.packages || []).slice()) : g.packages || []).map(pkgRow).join('')}
      </div>
      <p class="cat-hint">Пустая цена — не закреплена: серым видна цена сейчас (из каталога или по наценке). Пустое название — как в каталоге. Описание покупатель видит в «Ваш заказ», когда выбирает товар.</p>
      ${bar}</div>`;
  }
  // p — товар из каталога админки; null — новый ручной товар. У товара из каталога пустое название — как в каталоге.
  function pkgRow(p) {
    const manual = !p || p.manual;
    const renamed = p && !manual && p.title !== p.baseTitle;
    const vis = !p?.hidden;
    const priceTip = manual ? 'Цена, ₽' : `${p.pinned ? 'Цена закреплена вручную' : p.autoPrice ? 'Цена по наценке' : 'Цена из каталога'}. В каталоге — ${rub(p.basePrice ?? p.price)}. Пустое поле — цена не закреплена.`;
    return `<div class="pkg-row${manual ? ' manual' : ''}${p ? '' : ' is-new'}${p?.hidden ? ' is-hidden' : ''}"${!p ? '' : manual ? ` data-mid="${esc(p.id)}"` : ` data-pid="${esc(p.id)}"`} data-h0="${p?.hidden ? 1 : 0}">
      <div class="pkg-line">
        <div class="pkg-name">
          ${p?.sale > p?.price ? `<span class="pkg-tag" title="Временная цена с учётом закупки">на сайте ${rub(p.sale)}</span>` : ''}
          <input class="pkg-title" maxlength="80" value="${p ? esc(p.title) : ''}" placeholder="${manual ? 'Название, например «500 кристаллов»' : esc(p.baseTitle)}" aria-label="Название товара"${renamed ? ` title="В каталоге: «${esc(p.baseTitle)}»"` : ''}>
          ${manual ? `<span class="pkg-tag" title="Выдаёте вы: после оплаты заказ ждёт выдачи во вкладке «Заказы»">${p ? 'ручной' : 'новый'}</span>` : renamed ? `<span class="pkg-tag" title="В каталоге: «${esc(p.baseTitle)}»">своё название</span>` : ''}
        </div>
        <input class="pkg-price" type="number" inputmode="numeric" min="1" max="1000000" value="${!p ? '' : manual || p.pinned ? p.price : ''}" placeholder="${manual ? '₽' : p.price}" aria-label="Цена, ₽" title="${esc(priceTip)}">
        <span class="pkg-profit"></span>
        <span class="pkg-vis"><button type="button" class="tgl${vis ? ' on' : ''}" data-toggle-pkg aria-pressed="${vis}" aria-label="Показывать на сайте" title="${vis ? 'Виден на сайте' : 'Скрыт с сайта'}"></button></span>
        <span class="pkg-tools">
          <button type="button" class="pkg-ic${p?.desc ? ' has' : ''}" data-desc-pkg aria-expanded="false" title="${p?.desc ? 'Описание для покупателя' : 'Добавить описание для покупателя'}">${ICON_DESC}<span>Описание</span></button>
          ${manual ? `<button type="button" class="pkg-ic pkg-x" data-del-pkg title="Удалить товар" aria-label="Удалить товар">${ICON_DEL}</button>` : ''}
        </span>
      </div>
      <div class="pkg-desc-box" hidden>
        <textarea class="pkg-desc" rows="2" maxlength="400" placeholder="Что входит, как активировать, для какого региона. Покупатель видит описание в «Ваш заказ», когда выбирает этот товар." aria-label="Описание товара">${p?.desc ? esc(p.desc) : ''}</textarea>
      </div>
    </div>`;
  }
  // Есть ли в строке несохранённые правки: поля сравниваются с исходными значениями, видимость — с data-h0.
  const rowDirty = r => {
    const f = [...r.querySelectorAll('.pkg-title, .pkg-price, .pkg-desc')];
    if (r.classList.contains('is-new')) return f.some(i => i.value.trim() !== '');
    return r.classList.contains('is-del') || f.some(i => i.value !== i.defaultValue) || r.classList.contains('is-hidden') !== (r.dataset.h0 === '1');
  };
  function syncDirty(card) {
    if (!card.querySelector('.cat-body')) { card.classList.remove('is-dirty'); return; }
    let n = 0;
    card.querySelectorAll('.pkg-row').forEach(r => { const d = rowDirty(r); r.classList.toggle('is-dirty', d); if (d) n++; });
    if ([...card.querySelectorAll('[data-cf]')].some(i => i.value !== i.defaultValue)) n++;
    card.classList.toggle('is-dirty', n > 0);
    const bar = card.querySelector('.pkg-save-bar');
    bar.querySelector('.pkg-dirty').textContent = n ? (card.querySelector('[data-cf]') ? 'Есть изменения' : `Изменено: ${n}`) : '';
    bar.querySelector('[data-cancel-game]').hidden = !n;
    bar.querySelector('[data-save-game]').disabled = !n;
  }
  function initCard(card) {
    card.querySelectorAll('.pkg-row').forEach(paintProfit);
    syncDirty(card);
  }
  const dirtyGames = () => $$('#table .cat-card.is-dirty').map(c => gamesMap[c.dataset.gid]?.name || c.dataset.gid);
  // Перед уходом с вкладки или перерисовкой: не потерять несохранённые цены и тексты.
  function leaveCatalogOk() {
    if (tab !== 'catalog') return true;
    const names = dirtyGames();
    return !names.length || confirm(`Не сохранены изменения: ${names.map(n => `«${n}»`).join(', ')}.\n\nПродолжить без сохранения?`);
  }
  window.addEventListener('beforeunload', e => { if (tab === 'catalog' && dirtyGames().length) { e.preventDefault(); e.returnValue = ''; } });
  // Поиск по играм — скрывает лишние карточки, не перерисовывая список (правки остаются).
  function filterCatalog() {
    const ql = $('#search').value.trim().toLowerCase();
    let shown = 0;
    $$('#table .cat-card').forEach(c => { const ok = !ql || c.dataset.name.includes(ql); c.hidden = !ok; if (ok) shown++; });
    const none = $('#catNone'); if (none) none.hidden = shown > 0;
  }
  // Карточку одной игры — заново из свежих данных (после сохранения, скрытия, сброса).
  async function refreshCard(gid) {
    await loadCatalog();
    const old = $(`#table .cat-card[data-gid="${CSS.escape(gid)}"]`);
    const g = fullCatalog.games.find(x => x.id === gid);
    if (!old) return;
    if (!g) { old.remove(); expandedGames.delete(gid); return filterCatalog(); }
    old.insertAdjacentHTML('afterend', catCard(g));
    const fresh = old.nextElementSibling;
    old.remove();
    initCard(fresh);
    filterCatalog();
  }
  // Раскрыть или свернуть одну игру; свернуть с правками — только после вопроса.
  function toggleCard(card) {
    const gid = card.dataset.gid, g = fullCatalog.games.find(x => x.id === gid);
    if (!g) return;
    if (expandedGames.has(gid)) {
      if (card.classList.contains('is-dirty') && !confirm(`Свернуть «${g.name}» без сохранения изменений?`)) return;
      expandedGames.delete(gid);
    } else expandedGames.add(gid);
    card.insertAdjacentHTML('afterend', catCard(g));
    const fresh = card.nextElementSibling;
    card.remove();
    initCard(fresh);
    if (expandedGames.has(gid)) fresh.querySelector('.pkg-title, [data-cf]')?.focus({ preventScroll: true });
  }
  // Прибыль товара — как во вкладке «Поставщики»: цена + комиссия за способ оплаты по умолчанию, минус доля платёжки
  // и закупка у поставщика, у которого купим. Цены поставщиков берутся из того же кеша, что и там (обновляется сам).
  let lotCosts = null, lotPay = null, lotCostsAt = 0, lotCostsP = null;
  function loadLotCosts() {
    if (lotCosts && Date.now() - lotCostsAt < 5 * 60e3) return;
    lotCostsP = lotCostsP || API.admin.suppliers(false).then(d => {
      lotCosts = new Map(d.rows.filter(r => !r.custom && r.costRub > 0).map(r => [`${r.gameId}/${r.packageId}`, { cost: r.costRub, sup: r.supplierName }]));
      lotPay = { cust: Number(d.pay?.cust) || 0, shop: Number(d.pay?.shop) || 0, label: PAY_L[d.pay?.byDefault] || '' };
      lotCostsAt = Date.now();
    }).catch(() => { lotCosts = new Map(); lotPay = { cust: 0, shop: 0, label: '' }; })
      .finally(() => { lotCostsP = null; $$('#table .pkg-row').forEach(paintProfit); });
  }
  function paintProfit(row) {
    const el = row.querySelector('.pkg-profit');
    if (!el) return;
    const gid = row.closest('.cat-card')?.dataset.gid, inp = row.querySelector('.pkg-price');
    const c = row.dataset.pid ? lotCosts?.get(`${gid}/${row.dataset.pid}`) : null;
    const price = Math.round(Number(inp.value.trim() || inp.placeholder)) || 0;
    el.className = 'pkg-profit';
    el.removeAttribute('title');
    if (!lotCosts && row.dataset.pid) { el.innerHTML = '<small class="mut">…</small>'; return; }
    if (!c || !(price > 0)) {
      el.innerHTML = '<span class="mut">—</span>';
      el.title = row.dataset.pid ? 'Нет цены у поставщика — прибыль не посчитать' : 'Выдаёте вручную — себестоимость неизвестна';
      return;
    }
    const fee = lotPay.cust > 0 ? Math.ceil(price * lotPay.cust / 100) : 0;
    const pr = Math.round((price + fee) * (1 - lotPay.shop / 100) - c.cost);
    el.classList.add(pr < 0 ? 'neg' : 'pos');
    const m = Math.round(pr / price * 1000) / 10;
    el.innerHTML = `${pr > 0 ? '+' : ''}${money(pr)}<small>${m < 0 ? '−' : ''}${pct(Math.abs(m))}</small>`;
    el.title = `Закупка у ${c.sup}: ${rub(Math.round(c.cost))}. Покупатель платит ${rub(price)}${fee ? ` + ${rub(fee)} комиссии${lotPay.label ? ` (${lotPay.label})` : ''}` : ''}, платёжная система удерживает ${pct(lotPay.shop)}.`;
  }
  function bindCatalog(list) {
    list.addEventListener('input', e => {
      const card = e.target.closest('.cat-card');
      if (!card) return;
      const row = e.target.closest('.pkg-row');
      if (row && e.target.classList.contains('pkg-price')) paintProfit(row);
      syncDirty(card);
    });
    list.addEventListener('click', async e => {
      const b = e.target.closest('button');
      const card = b?.closest('.cat-card');
      if (!b || !card) return;
      const gid = card.dataset.gid, g = gamesMap[gid], d = b.dataset;
      const row = b.closest('.pkg-row');
      if (d.expandGame !== undefined) return toggleCard(card);
      // Строка товара: видимость, описание, удаление — до «Сохранить» только в форме.
      if (d.togglePkg !== undefined) {
        const hide = !row.classList.contains('is-hidden');
        row.classList.toggle('is-hidden', hide);
        b.classList.toggle('on', !hide); b.setAttribute('aria-pressed', !hide); b.title = hide ? 'Скрыт с сайта' : 'Виден на сайте';
        return syncDirty(card);
      }
      if (d.descPkg !== undefined) {
        const box = row.querySelector('.pkg-desc-box'), open = box.hidden;
        box.hidden = !open; b.setAttribute('aria-expanded', open); b.classList.toggle('on', open);
        if (open) box.querySelector('textarea').focus();
        return;
      }
      if (d.delPkg !== undefined) {
        if (row.classList.contains('is-new')) { row.remove(); return syncDirty(card); }
        const del = !row.classList.contains('is-del');
        row.classList.toggle('is-del', del);
        b.innerHTML = del ? ICON_UNDO : ICON_DEL;
        b.title = del ? 'Не удалять' : 'Удалить товар';
        b.setAttribute('aria-label', b.title);
        row.querySelectorAll('input, textarea, [data-toggle-pkg]').forEach(i => (i.disabled = del));
        return syncDirty(card);
      }
      if (d.addPkg !== undefined) {
        card.querySelector('.pkg-table').insertAdjacentHTML('beforeend', pkgRow(null));
        const r = card.querySelector('.pkg-table').lastElementChild;
        paintProfit(r);
        r.querySelector('.pkg-title').focus();
        return;
      }
      if (d.cancelGame !== undefined) {
        // Вернуть форму как было: перерисовать игру из уже загруженных данных.
        const fresh = fullCatalog.games.find(x => x.id === gid);
        card.insertAdjacentHTML('afterend', catCard(fresh)); const n = card.nextElementSibling; card.remove(); initCard(n);
        return;
      }
      if (d.editGame !== undefined) return openGameModal(g);
      b.disabled = true;
      try {
        if (d.toggleGame !== undefined) {
          await API.admin.updateGame(gid, { hidden: !g.hidden });
          toast(`${g.name}: ${!g.hidden ? 'скрыта с сайта' : 'возвращена на сайт'}`);
          stats();
        } else if (d.recGame !== undefined) {
          await API.admin.updateGame(gid, { recordWarning: !g.recordWarning });
          toast(`${g.name}: предупреждение о записи экрана ${!g.recordWarning ? 'включено' : 'выключено'}`);
        } else if (d.resetGame !== undefined) {
          if (!confirm(`Сбросить «${g.name}»: цены, видимость, названия и описания товаров станут как в каталоге?\n\nРучные товары и карточка игры (название, иконка, описание) останутся.${card.classList.contains('is-dirty') ? '\n\nНесохранённые изменения в форме тоже пропадут.' : ''}`)) return;
          await API.admin.updateGame(gid, { reset: true });
          toast('Сброшено: цены и товары как в каталоге'); stats();
        } else if (d.delGame !== undefined) {
          if (!confirm(`Удалить «${g.name}» с сайта вместе с её товарами?\n\nСтарые заказы и отзывы останутся. Вернуть игру нельзя — только создать заново.`)) return;
          await API.admin.deleteGame(gid);
          toast(`${g.name}: удалена`); stats();
        } else if (d.saveGame !== undefined) {
          const body = catSaveBody(card, g);
          if (!body) return;
          await API.admin.updateGame(gid, body);
          toast(`Сохранено: ${g.name}`); stats();
        } else return;
        // Скрыть игру или переключить запись экрана можно и с несохранёнными правками в ней — тогда форму не трогаем.
        if (card.classList.contains('is-dirty') && (d.toggleGame !== undefined || d.recGame !== undefined)) {
          await loadCatalog();
          const fresh = fullCatalog.games.find(x => x.id === gid);
          card.classList.toggle('is-hidden', !!fresh.hidden);
          card.querySelector('[data-toggle-game]').textContent = fresh.hidden ? 'Показать' : 'Скрыть';
          card.querySelector('[data-rec-game]').textContent = `🎥 ${fresh.recordWarning ? 'Запись: вкл' : 'Запись: выкл'}`;
        } else await refreshCard(gid);
      } catch (ex) { toast(ex.message); }
      finally { if (b.isConnected) b.disabled = d.saveGame !== undefined ? !card.classList.contains('is-dirty') : false; }
    });
  }
  // Что отправить на сервер при «Сохранить»; null — не отправлять (ошибка в форме или отказ в подтверждении).
  function catSaveBody(card, g) {
    if (g.custom) {
      const v = k => Number(card.querySelector(`[data-cf="${k}"]`).value);
      return { custom: { fee: v('fee'), min: v('min'), max: v('max') } };
    }
    const body = { packages: {}, added: [] };
    for (const r of card.querySelectorAll('.pkg-row')) {
      const v = r.querySelector('.pkg-price').value.trim();
      const hidden = r.classList.contains('is-hidden');
      const title = r.querySelector('.pkg-title').value.trim();
      const desc = r.querySelector('.pkg-desc').value.trim();
      if (r.dataset.pid) { body.packages[r.dataset.pid] = { price: v === '' ? null : Number(v), hidden, title, desc }; continue; }
      if (r.classList.contains('is-new')) {
        if (!title && !v && !desc) continue;
        if (!title || !(Number(v) > 0)) { toast('У нового товара укажите название и цену'); r.querySelector(title ? '.pkg-price' : '.pkg-title').focus(); return null; }
        body.added.push({ title, price: Number(v), hidden, desc });
      } else {
        body.packages[r.dataset.mid] = r.classList.contains('is-del') ? { delete: true } : { title, price: Number(v), hidden, desc };
      }
    }
    const dels = Object.values(body.packages).filter(x => x.delete).length;
    if (dels && !confirm(`Удалить ${dels} ${plural(dels, 'товар', 'товара', 'товаров')} с сайта? Старые заказы останутся.`)) return null;
    return body;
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
      stats();
      if (tab === 'catalog') await refreshCard(g.id); else await renderTab();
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
      stats();
      if (editGame && tab === 'catalog') await refreshCard(editGame.id); else await renderTab();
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
    $('#rrAnon').hidden = !r.anonymous;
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

  // Телефон: редкие кнопки шапки — под «⋯», чтобы первый экран занимали данные.
  $('#admMoreBtn').onclick = e => { e.stopPropagation(); const on = $('#admMore').classList.toggle('open'); $('#admMoreBtn').setAttribute('aria-expanded', on); };
  document.addEventListener('click', e => { if (!e.target.closest('#admMore')) { $('#admMore').classList.remove('open'); $('#admMoreBtn').setAttribute('aria-expanded', false); } });

  // Модалки: закрытие по фону, крестику и Escape
  $$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) m.hidden = true; }));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.modal').forEach(m => (m.hidden = true)); });

  // События навигации и фильтров
  $$('.adm-tabs button').forEach(b => (b.onclick = () => {
    if (b.dataset.tab === tab) return renderTab();
    if (!leaveCatalogOk()) return;
    // Уходим с вкладки — правки сбрасываем, чтобы перерисовка не спрашивала второй раз.
    $$('#table .cat-card.is-dirty').forEach(c => c.classList.remove('is-dirty'));
    switchTab(b.dataset.tab); renderTab();
  }));
  let searchT;
  $('#search').addEventListener('input', () => { if (tab === 'support') resetSupport(); clearTimeout(searchT); searchT = setTimeout(tab === 'catalog' ? filterCatalog : renderTab, tab === 'catalog' ? 80 : 220); });
  $('#statusFilter').onchange = renderTab;
  $('#supportFilter').onchange = () => { resetSupport(); renderTab(); };
  $('#userFilter').onchange = renderTab;
  $('#reviewFilter').onchange = renderTab;
  $('#supFilter').onchange = renderTab;
  $('#admRefresh').onclick = () => {
    if (tab === 'stats') return renderTab().then(() => toast('Обновлено'));
    if (tab === 'catalog' && !leaveCatalogOk()) return;
    $$('#table .cat-card.is-dirty').forEach(c => c.classList.remove('is-dirty'));
    stats(); renderTab(); toast('Обновлено');
  };

  // Прямые ссылки: #crm и #health — из сводки в Telegram, #crm=task:12 — на задачу. После перезагрузки остаёмся там же.
  const linkedTab = location.hash.match(/^#(\w+)(=.*)?$/)?.[1];
  if (linkedTab === 'crm') { crmUi.boot(); switchTab('crm'); }
  else if (linkedTab && $(`.adm-tabs [data-tab="${linkedTab}"]`)) switchTab(linkedTab, history.state?.go);
  const linkedOrder = location.hash.match(/^#order=(VG-[A-F0-9]{8})$/i);
  if (linkedOrder) $('#search').value = linkedOrder[1];
  if (history.state?.go?.tab === tab) { const go = history.state.go; if (go.status) $('#statusFilter').value = go.status; if (go.filter && tab === 'support') $('#supportFilter').value = go.filter; if (go.filter && tab === 'suppliers') $('#supFilter').value = go.filter; $('#search').value = go.search || ''; }
  await Promise.all([stats(), renderTab()]);
  setInterval(() => {
    if (!document.hidden && tab === 'support' && !$('#app').hidden) renderSupport($('#table'), true);
  }, 5000);
  setInterval(() => {
    if (!document.hidden && (tab === 'orders' || tab === 'users') && !$('#buyHistory').open && $('#userModal').hidden && $('#addOrderModal').hidden && $('#reviewReplyModal').hidden && !document.activeElement?.classList.contains('stsel')) {
      stats(); renderTab();
    }
  }, 15000);
})();
