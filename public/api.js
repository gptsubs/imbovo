// Клиент API. Если сервера нет (например, на GitHub Pages), включается демо-режим:
// аккаунты и заказы хранятся в localStorage этого браузера, оплата тестовая.
window.API = (function () {
  // Каталог, способы оплаты и входа сервер кладёт в саму страницу (#boot): первый экран не ждёт запросов.
  // Берём один раз, дальше — запросы. Страница из истории браузера или старая копия не подходит: цены и вход могли смениться.
  const bootEl = document.getElementById('boot');
  let boot = {};
  try {
    const b = JSON.parse(bootEl.textContent);
    if (Math.abs(Date.now() - b.at) < 10 * 60e3 && performance.getEntriesByType('navigation')[0]?.type !== 'back_forward') boot = b;
  } catch (e) {}
  const booted = (key, load) => { const v = boot[key]; delete boot[key]; return v ? Promise.resolve(v) : load(); };

  let demo = bootEl ? false : null; // данные положил сервер — это не демо
  // Демо (аккаунты и заказы в браузере, оплата понарошку) — только на GitHub Pages, из файла и на localhost без сервера.
  // На настоящем сайте сбой /api/health не включает демо: иначе покупатель «оплатил» бы заказ, которого нет.
  const DEMO_HOST = /\.github\.io$/i.test(location.hostname) || location.protocol === 'file:';
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  async function detect() {
    if (demo !== null) return demo;
    if (DEMO_HOST) return (demo = true);
    try {
      const r = await fetch('api/health', { cache: 'no-store' });
      const j = r.ok ? await r.json().catch(() => null) : null;
      demo = !(j && j.ok) && LOCAL;
    } catch (e) { demo = LOCAL; }
    return demo;
  }

  async function real(method, path, body, signal) {
    let r;
    const binary = body instanceof Blob;
    try {
      r = await fetch('api/' + path, {
        method, signal,
        credentials: 'same-origin',
        headers: body ? { 'Content-Type': binary ? 'application/octet-stream' : 'application/json', 'X-Vaigame': '1' } : { 'X-Vaigame': '1' },
        body: binary ? body : body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { throw Object.assign(new Error('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.'), { code: 'NETWORK', status: 0 }); }
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && !path.startsWith('auth/')) window.dispatchEvent(new Event('vaigame:signedout'));
    // code — машинная причина отказа (например, ADMIN_2FA: нужен код из приложения для входа в админку).
    if (!r.ok) throw Object.assign(new Error(data.error || 'Что-то пошло не так. Попробуйте ещё раз.'), { code: data.code || null, status: r.status });
    return data;
  }

  // ───── Демо-хранилище ─────
  const KEY = 'vaigame-demo';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { users: [], orders: [], me: null }; } catch (e) { return { users: [], orders: [], me: null }; } };
  const save = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
  const fail = (m, code) => { throw Object.assign(new Error(m), { code: code || null }); };
  const hash = async t => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vaigame:' + t)))).map(b => b.toString(16).padStart(2, '0')).join('');
  // В демо каждый вошедший — администратор, чтобы можно было посмотреть админку.
  const pub = u => u && { id: u.id, email: u.email || null, name: u.name, isAdmin: true, balance: u.balance || 0 };
  // Движение по демо-балансу: + пополнение/возврат, − оплата заказа.
  const move = (s, u, amount, kind, ref, title) => {
    u.balance = (u.balance || 0) + amount;
    (s.btx || (s.btx = [])).push({ userId: u.id, amount, balanceAfter: u.balance, kind, ref, title: title || null, note: null, at: new Date().toISOString() });
  };
  let catalog = null;
  const getCatalog = async () => catalog || (catalog = await (await fetch('catalog.json?v=1796403932')).json());

  async function mock(method, path, body) {
    const s = load();
    const me = s.users.find(u => u.id === s.me);
    const key = method + ' ' + path.split('?')[0]
      .replace(/^orders\/[^/]+\/pay$/, 'orders/:id/pay')
      .replace(/^orders\/[^/]+\/sync$/, 'orders/:id/sync')
      .replace(/^orders\/[^/]+\/review$/, 'orders/:id/review')
      .replace(/^admin\/orders\/[^/]+\/status$/, 'admin/orders/:id/status')
      .replace(/^me\/sessions\/[^/]+\/end$/, 'me/sessions/:id/end')
      .replace(/^admin\/users\/[^/]+\/sessions\/end$/, 'admin/users/:id/sessions/end')
      .replace(/^admin\/reviews\/[^/]+$/, 'admin/reviews/:id')
      .replace(/^balance\/topups\/[^/]+\/sync$/, 'balance/topups/:id/sync')
      .replace(/^auth\/(google|discord|steam|telegram)\/demo$/, 'auth/:provider/demo');
    const qs = new URLSearchParams(path.split('?')[1] || '');
    switch (key) {
      case 'GET config': return { paymentMode: 'demo', fulfillmentMode: 'auto_demo', supportBot: 'vaigame_bot', topup: { min: 100, max: 50000 },
        ref: { pct: 5, discPct: 5, discMax: 200, holdDays: 7, gamesOff: ['steam'], gamesOffNames: ['Steam'] } };
      // «Пригласи друга» в демо: ссылка и пустая статистика; переводы и вывод — только на настоящем сайте.
      case 'GET ref/offer': return { offer: null };
      case 'GET ref': {
        if (!me) fail('Войдите в аккаунт.');
        const code = 'DEMO' + String(me.id).slice(-4);
        return { on: true, code, link: `${location.origin}/?ref=${code}`, shortLink: `${location.origin}/r/${code}`, pct: 5, friendPct: 5, friendMax: 200,
          holdDays: 7, gamesOff: ['Steam'], balance: 0, hold: 0, earned: 0, paidOut: 0, stats: { clicks: 0, friends: 0, buyers: 0 },
          friends: [], holdList: [], history: [], invitedBy: null, blogger: false };
      }
      case 'POST ref/transfer': case 'POST ref/withdraw': fail('В демоверсии перевод и вывод денег недоступны.');
      case 'GET balance': {
        if (!me) fail('Войдите в аккаунт.');
        return { balance: me.balance || 0, history: (s.btx || []).filter(t => t.userId === me.id).reverse().slice(0, 30) };
      }
      case 'POST balance/topup': {
        if (!me) fail('Войдите в аккаунт.');
        const amount = Math.round(Number(body.amount));
        if (!(amount >= 100 && amount <= 50000)) fail('Пополнить можно на сумму от 100 до 50 000 ₽.');
        const t = { id: 'TU-' + Math.random().toString(16).slice(2, 10).toUpperCase(), amount, fee: 0, total: amount, status: 'paid', createdAt: new Date().toISOString() };
        (s.topups || (s.topups = [])).push({ ...t, userId: me.id });
        move(s, me, amount, 'topup', t.id); save(s); return { topup: t, balance: me.balance };
      }
      case 'POST balance/topups/:id/sync': {
        const t = (s.topups || []).find(x => x.id === path.split('/')[2] && me && x.userId === me.id) || fail('Пополнение не найдено.');
        return { topup: t, balance: me.balance || 0 };
      }
      case 'GET auth/providers': return { google: true, discord: true, steam: true, telegram: true };
      case 'POST auth/:provider/demo': {
        // Имитация быстрого входа: настоящий вход заработает на сервере с ключами провайдеров.
        const prov = path.split('/')[1];
        const names = { google: 'Игрок Google', discord: 'Игрок Discord', steam: 'Steam-игрок', telegram: 'Игрок Telegram' };
        let u = s.users.find(x => x.provider === prov);
        if (!u) { u = { id: Date.now(), email: prov === 'google' ? 'player@gmail.com' : null, name: names[prov], provider: prov, createdAt: new Date().toISOString() }; s.users.push(u); }
        s.me = u.id; save(s); return { user: pub(u) };
      }
      case 'GET admin/stats': {
        // Демо: та же статистика за период по заказам из этого браузера (без прибыли — поставщиков в демо нет).
        const ok = o => ['paid', 'processing', 'done'].includes(tick(o, s).status);
        const D = 864e5, now = new Date(), t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const mon = k => new Date(now.getFullYear(), now.getMonth() + k, 1).getTime();
        const kind = qs.get('period') || '7d';
        const day = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null; };
        let [from, to] = kind === 'today' ? [t0, t0 + D] : kind === 'yesterday' ? [t0 - D, t0] : kind === '30d' ? [t0 - 29 * D, t0 + D]
          : kind === 'month' ? [mon(0), mon(1)] : kind === 'prevmonth' ? [mon(-1), mon(0)] : kind === 'custom' ? [day(qs.get('from')), day(qs.get('to')) + D]
          : kind === 'all' ? [Math.min(t0, ...s.orders.map(o => new Date(o.createdAt).setHours(0, 0, 0, 0))), t0 + D] : [t0 - 6 * D, t0 + D];
        if (!(from < to)) fail('Укажите даты периода.');
        const end = Math.min(to, Date.now()), len = to - from;
        const cmp = kind === 'all' ? null : kind === 'month' || kind === 'prevmonth' ? [kind === 'month' ? mon(-1) : mon(-2), kind === 'month' ? mon(-1) + (end - from) : from] : [from - len, end - len];
        const at = o => new Date(o.createdAt).getTime();
        const kpi = (a, b) => {
          const inP = s.orders.filter(o => at(o) >= a && at(o) < b), paid = inP.filter(ok);
          const revenue = paid.reduce((x, o) => x + o.amount, 0);
          const first = {}; s.orders.filter(ok).forEach(o => { first[o.userId] = Math.min(first[o.userId] ?? Infinity, at(o)); });
          return { revenue, orders: paid.length, avg: paid.length ? Math.round(revenue / paid.length) : 0, fees: 0, profit: 0, nCost: 0, revCost: 0,
            buyers: new Set(paid.map(o => o.userId)).size, newBuyers: Object.values(first).filter(v => v >= a && v < b).length,
            regs: s.users.filter(u => u.createdAt && +new Date(u.createdAt) >= a && +new Date(u.createdAt) < b).length, created: inP.length, topups: 0, topupsN: 0 };
        };
        const loc = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
        const unit = len <= D ? 'hour' : len <= 92 * D ? 'day' : 'month';
        const keyOf = ms => unit === 'hour' ? loc(ms).slice(0, 13).replace('T', ' ') : loc(ms).slice(0, unit === 'day' ? 10 : 7);
        const keys = [];
        if (unit === 'month') for (let i = 0, f = new Date(from), ms; (ms = new Date(f.getFullYear(), f.getMonth() + i, 1).getTime()) < to; i++) keys.push(keyOf(ms));
        else for (let ms = from; ms < to; ms = unit === 'hour' ? ms + 36e5 : new Date(new Date(ms).getFullYear(), new Date(ms).getMonth(), new Date(ms).getDate() + 1).getTime()) keys.push(keyOf(ms));
        const paid = s.orders.filter(o => ok(o) && at(o) >= from && at(o) < to);
        const group = (f, extra = () => ({})) => Object.values(paid.reduce((m, o) => { const k = f(o); const g = m[k] || (m[k] = { ...extra(o), n: 0, revenue: 0, nCost: 0, revCost: 0, profit: 0 }); g.n++; g.revenue += o.amount; return m; }, {})).sort((a, b) => b.revenue - a.revenue);
        const ser = {}; paid.forEach(o => { const k = keyOf(at(o)); const x = ser[k] || (ser[k] = { revenue: 0, orders: 0 }); x.revenue += o.amount; x.orders++; });
        const stAll = {}; s.orders.filter(o => at(o) >= from && at(o) < to).forEach(o => { const st = tick(o, s).status; const x = stAll[st] || (stAll[st] = { status: st, n: 0, s: 0 }); x.n++; x.s += o.amount; });
        return {
          period: { kind, unit, from: loc(from), to: loc(to), now: loc(Date.now()), nowKey: keyOf(Date.now()), cmpFrom: cmp ? loc(cmp[0]) : null, cmpTo: cmp ? loc(cmp[1]) : null },
          cur: kpi(from, to), prev: cmp ? kpi(cmp[0], cmp[1]) : null,
          ...(qs.get('detail') ? { detail: {
            series: keys.map(k => ({ k, revenue: ser[k]?.revenue || 0, orders: ser[k]?.orders || 0, profit: 0, nCost: 0 })),
            games: group(o => o.gameId, o => ({ gameId: o.gameId, buyers: 0 })),
            products: group(o => o.gameId + '/' + (o.packageId || ''), o => ({ gameId: o.gameId, packageId: o.packageId || null, title: o.title })).slice(0, 15),
            pay: group(o => o.payMethod || '', o => ({ method: o.payMethod || '', fees: 0 })),
            fulfil: group(() => 'manual', () => ({ kind: 'manual', supplier: '', supplierName: null, cost: 0 })),
            statuses: Object.values(stAll), discounts: { promo: 0, promoN: 0, friend: 0, friendN: 0, rewards: 0, rewardsN: 0 },
          } } : {}),
          users: s.users.length, bannedUsers: 0, pendingFulfill: s.orders.filter(o => ['paid', 'processing'].includes(tick(o, s).status)).length,
          gameRequests: (s.gameRequests || []).length, unrepliedReviews: (s.reviews || []).filter(r => !r.hidden && !r.reply).length,
          balances: s.users.reduce((a, u) => a + (u.balance || 0), 0), refWithdrawals: 0,
        };
      }
      case 'GET admin/orders': {
        const st = qs.get('status') || '', q = (qs.get('q') || '').toLowerCase();
        return { orders: s.orders.map(o => tick(o, s)).filter(o => !st || o.status === st).map(o => {
          const u = s.users.find(x => x.id === o.userId) || {};
          return { ...o, userId: u.id, userName: u.name, userEmail: u.email || null };
        }).filter(o => !q || [o.id, o.account, o.title, o.userName, o.userEmail].join(' ').toLowerCase().includes(q)).reverse() };
      }
      case 'POST admin/orders/:id/status': {
        const o = s.orders.find(x => x.id === path.split('/')[2]) || fail('Заказ не найден.');
        o.status = body.status; o.paidAt = 0;
        // Отмена заказа, оплаченного с баланса, возвращает деньги на баланс (один раз).
        const owner = s.users.find(u => u.id === o.userId);
        let refunded = 0;
        if (o.payMethod === 'BALANCE' && ['canceled', 'refunded'].includes(o.status) && owner && !(s.btx || []).some(t => t.kind === 'refund' && t.ref === o.id)) { move(s, owner, o.amount, 'refund', o.id, o.title); refunded = o.amount; }
        save(s); return { ok: true, refunded };
      }
      case 'GET admin/users': {
        const q = (qs.get('q') || '').toLowerCase();
        return { users: s.users.filter(u => !q || [u.name, u.email].join(' ').toLowerCase().includes(q)).map(u => {
          const mine = s.orders.filter(o => o.userId === u.id);
          return { ...pub(u), createdAt: u.createdAt || null, providers: u.provider ? [u.provider] : [], orders: mine.length,
            spent: mine.filter(o => ['paid', 'processing', 'done'].includes(o.status)).reduce((a, o) => a + o.amount, 0) };
        }).reverse() };
      }
      case 'GET me': return { user: pub(me) };
      // Демо: один сеанс — этот браузер; админка открыта без кода из приложения.
      case 'GET me/sessions': {
        if (!me) fail('Войдите в аккаунт.');
        const now = new Date().toISOString();
        return { sessions: [{ id: 'demo', current: true, device: 'Этот браузер', ip: null, via: null, createdAt: now, seenAt: now }] };
      }
      case 'POST me/sessions/end-others': return { ok: true, ended: 0 };
      case 'POST me/sessions/:id/end': fail('Это текущий сеанс — чтобы завершить его, нажмите «Выйти».');
      case 'GET admin/2fa': return { enabled: true, active: true, backupLeft: 8, hours: 12 };
      case 'POST admin/2fa/lock': return { ok: true };
      case 'POST admin/users/:id/sessions/end': return { ok: true, ended: 0 };
      case 'POST auth/enter': {
        const email = String(body.email || '').trim().toLowerCase(), password = String(body.password || '');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Нужна почта, например name@mail.ru. Ник или телефон не подойдут.', 'EMAIL');
        const pw = await hash(password);
        let u = s.users.find(x => x.email === email);
        if (u && u.pw !== pw) fail('Неверный пароль. Аккаунт с этой почтой уже есть.', 'PASSWORD');
        if (!u && password.length < 8) fail('Придумайте пароль от 8 символов.', 'PASSWORD');
        if (!u && !body.create) fail('Аккаунта с этой почтой ещё нет.', 'NO_ACCOUNT');
        const isNew = !u;
        if (isNew) s.users.push(u = { id: Date.now(), email, name: 'Игрок ' + (1000 + Math.floor(Math.random() * 9000)), pw, createdAt: new Date().toISOString() });
        s.me = u.id; save(s); return { user: { ...pub(u), isNew } };
      }
      case 'POST auth/logout': s.me = null; save(s); return { ok: true };
      case 'GET orders': {
        if (!me) fail('Войдите в аккаунт.');
        const revs = new Map((s.reviews || []).map(r => [r.orderId, r]));
        return { orders: s.orders.filter(o => o.userId === me.id).map(o => {
          const t = tick(o, s), r = revs.get(t.id);
          return { ...t, review: r ? { rating: r.rating, text: r.text, hidden: !!r.hidden, anonymous: !!r.anonymous, reply: r.reply || null } : null };
        }).reverse() };
      }
      case 'POST orders': {
        if (!me) fail('Войдите в аккаунт.');
        const cat = await getCatalog();
        const g = cat.games.find(x => x.id === body.gameId) || fail('Такой игры нет в каталоге.');
        let account = String(body.account || '').trim();
        if (account.length < 2) fail(`Заполните поле «${g.field.label}».`);
        const shown = [account];
        for (const f of g.extra || []) {
          const v = String(body.extra?.[f.key] ?? '').trim();
          if (!v) fail(`Заполните поле «${f.label}».`);
          shown.push(f.options ? (f.options.find(([k]) => k === v) || fail(`Выберите «${f.label}» из списка.`))[1] : `${f.label} ${v}`);
        }
        account = shown.join(' · ');
        let title, amount;
        if (g.custom) {
          const sum = Math.round(Number(body.amount));
          if (!(sum >= g.custom.min && sum <= g.custom.max)) fail(`Сумма от ${g.custom.min} до ${g.custom.max} ₽.`);
          title = `${g.name}: пополнение на ${sum.toLocaleString('ru-RU')} ₽`;
          amount = Math.round(sum * (1 + (Number(g.custom.fee) || 0) / 100));
        } else {
          const p = g.packages.find(x => x.id === body.packageId) || fail('Выберите пакет.');
          title = `${g.name}: ${p.title}`; amount = p.price;
        }
        const dup = body.reqKey && s.orders.find(x => x.userId === me.id && x.reqKey === body.reqKey);
        if (dup) return { order: dup, balance: me.balance || 0 };
        const fromBalance = body.payMethod === 'BALANCE';
        if (fromBalance && (me.balance || 0) < amount) fail(`Для оплаты с баланса не хватает ${(amount - (me.balance || 0)).toLocaleString('ru-RU')} ₽. Пополните баланс или выберите другой способ оплаты.`);
        const o = { id: 'VG-' + Math.random().toString(16).slice(2, 10).toUpperCase(), userId: me.id, gameId: g.id, title, account, amount, status: 'pending', createdAt: new Date().toISOString(), reqKey: body.reqKey || null, payMethod: fromBalance ? 'BALANCE' : null };
        if (fromBalance) { move(s, me, -amount, 'order', o.id, title); o.status = 'processing'; o.paidAt = Date.now(); }
        s.orders.push(o); save(s); return { order: o, balance: me.balance || 0 };
      }
      case 'POST orders/:id/pay': {
        const id = path.split('/')[1];
        const o = s.orders.find(x => x.id === id && me && x.userId === me.id) || fail('Заказ не найден.');
        o.status = 'processing'; o.paidAt = Date.now(); save(s); return { order: o };
      }
      case 'POST orders/:id/sync': {
        const id = path.split('/')[1];
        const o = s.orders.find(x => x.id === id && me && x.userId === me.id) || fail('Заказ не найден.');
        return { order: tick(o, s) };
      }
      case 'POST game-requests': {
        if (!me) fail('Войдите в аккаунт.');
        const clean = String(body.query || '').replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim();
        if (clean.length < 2 || clean.length > 80) fail('Укажите название игры или сервиса (от 2 до 80 символов).');
        s.gameRequests = s.gameRequests || [];
        const dayAgo = Date.now() - 864e5;
        const recent = s.gameRequests.filter(r => r.userId === me.id && new Date(r.createdAt).getTime() >= dayAgo).length;
        if (recent >= 3) fail('Вы уже отправили 3 запроса за сегодня. Попробуйте завтра');
        const item = { id: Date.now(), userId: me.id, query: clean, normalizedQuery: clean.toLowerCase(), createdAt: new Date().toISOString() };
        s.gameRequests.push(item); save(s);
        return { ok: true, id: item.id, query: clean, remaining: Math.max(0, 2 - recent) };
      }
      case 'GET admin/game-requests': {
        const q = (qs.get('q') || '').toLowerCase();
        const list = (s.gameRequests || []).map(r => {
          const u = s.users.find(x => x.id === r.userId) || {};
          return { ...r, userName: u.name, userEmail: u.email || null };
        }).reverse();
        const grp = {};
        list.forEach(r => {
          const g = grp[r.normalizedQuery] || (grp[r.normalizedQuery] = { normalizedQuery: r.normalizedQuery, displayQuery: r.query, count: 0, users: new Set(), lastAt: r.createdAt });
          g.count++; g.users.add(r.userId);
          if (r.createdAt > g.lastAt) g.lastAt = r.createdAt;
        });
        const top = Object.values(grp).map(g => ({ normalizedQuery: g.normalizedQuery, displayQuery: g.displayQuery, count: g.count, uniqueUsers: g.users.size, lastAt: g.lastAt }))
          .filter(r => !q || r.normalizedQuery.includes(q))
          .sort((a, b) => b.count - a.count);
        const items = list.filter(r => !q || [r.query, r.userName, r.userEmail].join(' ').toLowerCase().includes(q));
        return { top, items };
      }
      case 'POST admin/game-requests/delete': {
        s.gameRequests = (s.gameRequests || []).filter(r => body.id ? r.id !== Number(body.id) : r.normalizedQuery !== String(body.normalizedQuery || '').toLowerCase());
        save(s); return { ok: true };
      }
      case 'GET reviews': {
        const game = qs.get('game') || '', cat = qs.get('cat') || '';
        const limit = Math.min(30, Math.max(1, Number(qs.get('limit')) || 12));
        const offset = Math.max(0, Number(qs.get('offset')) || 0);
        const catData = cat ? await getCatalog() : null;
        const catIds = catData ? new Set(catData.games.filter(g => g.cat === cat).map(g => g.id)) : null;
        const all = (s.reviews || []).filter(r => !r.hidden && (!game || r.gameId === game) && (!catIds || catIds.has(r.gameId))).slice().reverse();
        const dist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
        all.forEach(r => (dist[r.rating] = (dist[r.rating] || 0) + 1));
        const avg = all.length ? Math.round(all.reduce((a, r) => a + r.rating, 0) / all.length * 10) / 10 : null;
        // Анонимный отзыв наружу уходит без имени, почты и фото автора — как на сервере.
        const pubRv = r => (r.anonymous ? { ...r, userName: 'Анонимный покупатель', userEmail: null, userId: null, avatar: null } : r);
        return { total: all.length, avg, dist, reviews: all.slice(offset, offset + limit).map(pubRv) };
      }
      case 'POST orders/:id/review': {
        if (!me) fail('Войдите в аккаунт.');
        const id = path.split('/')[1];
        const o = s.orders.find(x => x.id === id && x.userId === me.id) || fail('Заказ не найден.');
        const rating = Math.round(Number(body.rating));
        if (!(rating >= 1 && rating <= 5)) fail('Поставьте оценку от 1 до 5 звёзд.');
        const text = String(body.text || '').trim().slice(0, 1000);
        s.reviews = s.reviews || [];
        const ex = s.reviews.find(r => r.orderId === o.id);
        const anon = typeof body.anonymous === 'boolean' ? body.anonymous : null;
        if (ex) { ex.rating = rating; ex.text = text; ex.edited = true; if (anon !== null) ex.anonymous = anon; }
        else s.reviews.push({ id: Date.now(), orderId: o.id, userId: me.id, userName: me.name, userEmail: me.email || null, gameId: o.gameId, title: o.title, rating, text, anonymous: !!anon, hidden: false, createdAt: new Date().toISOString(), edited: false, reply: null, replyBy: null });
        save(s); return { review: { rating, text, anonymous: !!(ex ? ex.anonymous : anon) } };
      }
      case 'GET admin/reviews': {
        const q = (qs.get('q') || '').toLowerCase(), filter = qs.get('filter') || '';
        const list = (s.reviews || []).slice().reverse().filter(r => {
          if (filter === 'unreplied' && (r.hidden || r.reply)) return false;
          if (filter === 'replied' && !r.reply) return false;
          if (filter === 'hidden' && !r.hidden) return false;
          return !q || [r.text, r.reply?.text || '', r.userName, r.userEmail || '', r.orderId, r.gameId, r.title || ''].join(' ').toLowerCase().includes(q);
        });
        return { reviews: list };
      }
      case 'POST admin/reviews/:id': {
        const id = Number(path.split('/')[2]);
        s.reviews = s.reviews || [];
        const idx = s.reviews.findIndex(r => r.id === id);
        if (idx < 0) fail('Отзыв не найден.');
        if (body.delete) { s.reviews.splice(idx, 1); save(s); return { ok: true }; }
        const r = s.reviews[idx];
        if (typeof body.hidden === 'boolean') r.hidden = body.hidden;
        if ('reply' in body) {
          const clean = body.reply === null ? '' : String(body.reply).trim();
          if (clean.length > 1000) fail('Ответ не должен быть длиннее 1000 символов.');
          r.reply = clean ? { text: clean, at: new Date().toISOString() } : null;
          r.replyBy = clean ? (me?.name || 'Модератор') : null;
        }
        save(s); return { ok: true, reply: r.reply, replyBy: r.replyBy };
      }
    }
    fail('Нет такого метода.');
  }
  // В демо выдача «происходит» через 4 секунды после оплаты.
  function tick(o, s) {
    if (o.status === 'processing' && Date.now() - o.paidAt > 4000) { o.status = 'done'; save(s); }
    return o;
  }

  async function call(method, path, body, signal) {
    return (await detect()) ? mock(method, path, body) : real(method, path, body, signal);
  }
  return {
    isDemo: detect,
    quoteCart: b => call('POST', 'cart/quote', b),
    checkoutCart: b => call('POST', 'cart/checkout', b),
    config: () => booted('config', () => call('GET', 'config')),
    catalog: () => booted('catalog', async () => (await detect()) ? getCatalog() : real('GET', 'catalog')),
    checkPromo: (code, amount, gameId) => call('POST', 'promo/check', { code, amount, gameId }),
    // «Пригласи друга»: скидка, которая ждёт покупателя; кабинет пригласившего; перевод на баланс сайта; вывод (блогеры).
    refOffer: () => call('GET', 'ref/offer'),
    ref: () => call('GET', 'ref'),
    refTransfer: b => call('POST', 'ref/transfer', b),
    refWithdraw: b => call('POST', 'ref/withdraw', b),
    refCancelWithdrawal: id => call('POST', `ref/withdrawals/${encodeURIComponent(id)}/cancel`, {}),
    me: () => booted('me', () => call('GET', 'me')),
    // pay — окно входа открыто из заказа или корзины: метка в адресе видна в логах сервера.
    enter: (b, pay) => call('POST', 'auth/enter' + (pay ? '?pay=1' : ''), b),
    forgot: (email, pay) => call('POST', 'auth/forgot' + (pay ? '?pay=1' : ''), { email }),
    newPassword: (b, pay) => call('POST', 'auth/reset' + (pay ? '?pay=1' : ''), b),
    logout: () => call('POST', 'auth/logout', {}),
    support: {
      inbox: () => real('GET','support'),
      read: (order,before) => real('GET','support?'+new URLSearchParams({order,...(before?{before}:{})})),
      send: data => real('POST','support',data),
      seen: data => real('POST','support/read',data),
      upload: data => real('POST','support/uploads',data),
      chunk: (order,key,offset,blob) => real('POST','support/uploads/'+encodeURIComponent(key)+'?'+new URLSearchParams({order,offset}),blob),
    },
    orders: () => call('GET', 'orders'),
    winter: () => call('GET', 'winter'),
    winterSummary: () => call('GET', 'winter/summary'),
    winterAction: b => call('POST', 'winter', b),
    releaseBonus: id => call('POST', `orders/${encodeURIComponent(id)}/release-bonus`, {}),
    createOrder: b => call('POST', 'orders', b),
    balance: () => call('GET', 'balance'),
    topup: b => call('POST', 'balance/topup', b),
    syncTopup: id => call('POST', `balance/topups/${encodeURIComponent(id)}/sync`, {}),
    requestGame: query => call('POST', 'game-requests', { query }),
    sessions: () => call('GET', 'me/sessions'),
    endSession: id => call('POST', `me/sessions/${encodeURIComponent(id)}/end`, {}),
    endOtherSessions: () => call('POST', 'me/sessions/end-others', {}),
    pay: id => call('POST', `orders/${encodeURIComponent(id)}/pay`, {}),
    adjustment: (id, body) => call('POST', `orders/${encodeURIComponent(id)}/adjustment`, body),
    syncOrder: id => call('POST', `orders/${encodeURIComponent(id)}/sync`, {}),
    revealCode: id => call('POST', `orders/${encodeURIComponent(id)}/reveal`, { confirm: true }),
    // Активация на сайте (Roblox Plus, Fortnite): шаг активации заказа и действия покупателя (вход, код, подтверждение).
    orderAct: id => call('GET', `orders/${encodeURIComponent(id)}/act`),
    actStep: (id, b) => call('POST', `orders/${encodeURIComponent(id)}/act`, b),
    reviews: (params = {}) => call('GET', `reviews?${new URLSearchParams(params)}`),
    reviewOrder: (id, rating, text, anonymous) => call('POST', `orders/${encodeURIComponent(id)}/review`, { rating, text, anonymous: !!anonymous }),
    providers: () => booted('providers', () => call('GET', 'auth/providers')),
    // Быстрый вход: на сервере — переход к Google/Discord/Steam/Telegram, в демо — имитация.
    oauth: async provider => {
      if (await detect()) return mock('POST', `auth/${provider}/demo`, {});
      location.href = `api/auth/${provider}/start`;
      return new Promise(() => {});
    },
    telegram: data => call('POST', 'auth/telegram', data),
    // Telegram через бота: личная ссылка (link — привязка к профилю) и вопрос, подтвердил ли человек. step видно в логах.
    telegramBot: (link, phone, pay, signal) => call('POST', `auth/telegram/bot${pay ? '?pay=1' : ''}`, { link, phone }, signal),
    telegramCheck: (start, step, signal, agree) => call('POST', `auth/telegram/bot/check?go=${step}`, { start, agree }, signal),
    // Профиль: аватарка, имя, привязка дополнительных способов входа.
    stockTarget: (game, pkg) => call('GET', 'stock/target?' + new URLSearchParams({game, pkg})),
    stockList: () => call('GET', 'stock'),
    watchStock: (game, pkg) => call('POST', 'stock', { game, pkg }),
    unwatchStock: id => call('POST', 'stock/' + id + '/cancel'),
    profile: () => call('GET', 'me/profile'),
    setAvatar: image => call('POST', 'me/avatar', { image }),
    setName: name => call('POST', 'me/name', { name }),
    analyticsOff: () => call('POST', 'analytics/off', {}),
    linkStart: provider => {
      try { if (provider === 'telegram') localStorage.setItem('vaigame-tg-link', '1'); } catch (e) {}
      location.href = `api/auth/${provider}/start?link=1`;
      return new Promise(() => {});
    },
    linkTelegram: data => call('POST', 'me/identities/telegram', data),
    unlink: provider => call('POST', `me/identities/${encodeURIComponent(provider)}/unlink`, {}),
    admin: {
      winter: () => call('GET', 'admin/winter'),
      winterChange: b => call('POST', 'admin/winter', b),
      stats: q => call('GET', `admin/stats${q ? '?' + new URLSearchParams(q) : ''}`),
      support: q => call('GET', `admin/support?${new URLSearchParams(q)}`),
      supportHistory: (id, before) => call('GET', `admin/support/${id}${before ? '?before=' + before : ''}`),
      supportAction: (id, data) => call('POST', `admin/support/${id}`, data),
      async supportUpload(id, file, progress) {
        const path = `admin/support/${id}/uploads`;
        const {token,chunk} = await call('POST',path,{name:file.name,size:file.size});
        if (!token || !(chunk > 0)) throw new Error('Не удалось начать загрузку.');
        for (let at=0; at<file.size; at+=chunk) {
          const part = file.slice(at, at+chunk);
          const data = await call('POST',`${path}/${token}?offset=${at}`,part);
          if (data.received !== at+part.size) throw new Error('Файл загрузился не полностью.');
          progress(data.received);
        }
        return token;
      },
      orders: (status, q) => call('GET', `admin/orders?${new URLSearchParams({ status: status || '', q: q || '' })}`),
      createOrder: b => call('POST', 'admin/orders', b),
      setStatus: (id, status, force) => call('POST', `admin/orders/${encodeURIComponent(id)}/status`, force ? { status, force: true } : { status }),
      setCode: (id, code) => call('POST', `admin/orders/${encodeURIComponent(id)}/code`, { code }),
      reviews: (q, filter) => call('GET', `admin/reviews?${new URLSearchParams({ q: q || '', filter: filter || '' })}`),
      updateReview: (id, b) => call('POST', `admin/reviews/${encodeURIComponent(id)}`, b),
      users: (q, filter) => call('GET', `admin/users?${new URLSearchParams({ q: q || '', filter: filter || '' })}`),
      userDetail: id => call('GET', `admin/users/${encodeURIComponent(id)}`),
      updateUser: (id, b) => call('POST', `admin/users/${encodeURIComponent(id)}`, b),
      userBalance: (id, b) => call('POST', `admin/users/${encodeURIComponent(id)}/balance`, b),
      userRef: (id, b) => call('POST', `admin/users/${encodeURIComponent(id)}/ref`, b),
      ref: () => call('GET', 'admin/ref'),
      refLoss: pct => call('GET', `admin/ref/loss?${new URLSearchParams({ pct })}`),
      refSettings: b => call('POST', 'admin/ref/settings', b),
      refWithdrawal: (id, b) => call('POST', `admin/ref/withdrawals/${encodeURIComponent(id)}`, b),
      endUserSessions: id => call('POST', `admin/users/${encodeURIComponent(id)}/sessions/end`, {}),
      // Вход в админку по коду из приложения-аутентификатора.
      tfa: () => call('GET', 'admin/2fa'),
      tfaSetup: () => call('POST', 'admin/2fa/setup', {}),
      tfaResume: () => call('POST', 'admin/2fa/resume', {}),
      tfaEnable: (code,remember) => call('POST', 'admin/2fa/enable', { code,remember }),
      tfaVerify: (code,remember) => call('POST', 'admin/2fa/verify', { code,remember }),
      tfaBackup: code => call('POST', 'admin/2fa/backup', { code }),
      tfaLock: () => call('POST', 'admin/2fa/lock', {}),
      stock: () => call('GET', 'admin/stock'),
      retire: (game, retired) => call('POST', 'admin/stock/' + encodeURIComponent(game), { retired }),
      catalog: () => call('GET', 'admin/catalog'),
      updateGame: (gameId, b) => call('POST', `admin/catalog/${encodeURIComponent(gameId)}`, b),
      createGame: b => call('POST', 'admin/games', b),
      saveGame: (id, b) => call('POST', `admin/games/${encodeURIComponent(id)}`, b),
      deleteGame: id => call('POST', `admin/games/${encodeURIComponent(id)}`, { delete: true }),
      promos: () => call('GET', 'admin/promos'),
      savePromo: b => call('POST', 'admin/promos', b),
      broadcastCount: () => call('GET', 'admin/broadcast/count'),
      broadcast: text => call('POST', 'admin/broadcast', { text }),
      gameRequests: q => call('GET', `admin/game-requests?${new URLSearchParams({ q: q || '' })}`),
      deleteGameRequest: b => call('POST', 'admin/game-requests/delete', b),
      logs: () => call('GET', 'admin/log'),
      suppliers: refresh => call('GET', `admin/suppliers${refresh ? '?refresh=1' : ''}`),
      prices: lot => call('GET', 'admin/suppliers/prices?lot=' + encodeURIComponent(lot)),
      health: refresh => call('GET', `admin/health${refresh ? '?refresh=1' : ''}`),
      healthMute: (key, days) => call('POST', 'admin/health/mute', { key, days }),
      crm: q => call('GET', `admin/crm?${new URLSearchParams(q)}`),
      crmMoney: q => call('GET', `admin/crm/money?${new URLSearchParams(q)}`),
      crmUnpaid: q => call('GET', `admin/crm/unpaid?${new URLSearchParams(q)}`),
      crmRows: (of, q) => call('GET', `admin/crm/rows/${of}?${new URLSearchParams(q)}`),
      crmQueue: () => call('GET', 'admin/crm/queue'),
      crmSuppliers: q => call('GET', `admin/crm/suppliers?${new URLSearchParams(q)}`),
      crmPage: (id, q) => call('GET', `admin/crm/pages/${encodeURIComponent(id)}?${new URLSearchParams(q)}`),
      crmFocus: (key, days) => call('POST', 'admin/crm/focus', { key, days }),
      crmClients: q => call('GET', `admin/crm/clients?${new URLSearchParams(q)}`),
      crmClient: id => call('GET', `admin/crm/clients/${encodeURIComponent(id)}`),
      crmUpdate: (id, b) => call('POST', `admin/crm/clients/${id}`, b),
      crmNote: (id, b) => call('POST', `admin/crm/clients/${id}/notes`, b),
      crmNoteDelete: id => call('POST', `admin/crm/notes/${id}/delete`, {}),
      crmMessage: (id, b) => call('POST', `admin/crm/clients/${id}/message`, b),
      crmTasks: () => call('GET', 'admin/crm/tasks'),
      crmTask: id => call('GET', `admin/crm/tasks/${encodeURIComponent(id)}`),
      crmTake: (key, slice) => call('POST', 'admin/crm/tasks', { ...slice, case: key }),
      crmAddTask: b => call('POST', 'admin/crm/tasks', b),
      crmAct: (id, b) => call('POST', `admin/crm/tasks/${id}`, b),
      supplierSettings: b => call('POST', 'admin/suppliers/settings', b),
      supplierAuto: b => call('POST', 'admin/suppliers/auto', b),
      supplierMarkup: b => call('POST', 'admin/suppliers/markup', b),
      supplierPick: b => call('POST', 'admin/suppliers/pick', b),
      orderSupplier: (id, action, supplier) => call('POST', `admin/orders/${encodeURIComponent(id)}/supplier`, { action, supplier: supplier || null }),
      supplierHistory: id => call('GET', `admin/orders/${encodeURIComponent(id)}/supplier-history`),
      adjustment: (id, body) => call('POST', `admin/orders/${encodeURIComponent(id)}/adjustment`, body),
      orderAct: (id, action, force) => call('POST', `admin/orders/${encodeURIComponent(id)}/act`, force ? { action, force: true } : { action }),
    },
  };
})();
