// Клиент API. Если сервера нет (например, на GitHub Pages), включается демо-режим:
// аккаунты и заказы хранятся в localStorage этого браузера, оплата тестовая.
window.API = (function () {
  let demo = null;

  async function detect() {
    if (demo !== null) return demo;
    try {
      const r = await fetch('api/health', { cache: 'no-store' });
      const j = r.ok ? await r.json() : null;
      demo = !(j && j.ok);
    } catch (e) { demo = true; }
    return demo;
  }

  async function real(method, path, body) {
    const r = await fetch('api/' + path, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json', 'X-Gemgrad': '1' } : { 'X-Gemgrad': '1' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Что-то пошло не так. Попробуйте ещё раз.');
    return data;
  }

  // ───── Демо-хранилище ─────
  const KEY = 'gemgrad-demo';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { users: [], orders: [], me: null }; } catch (e) { return { users: [], orders: [], me: null }; } };
  const save = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
  const fail = m => { throw new Error(m); };
  const hash = async t => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('gemgrad:' + t)))).map(b => b.toString(16).padStart(2, '0')).join('');
  const pub = u => u && { id: u.id, email: u.email, name: u.name };
  let catalog = null;
  const getCatalog = async () => catalog || (catalog = await (await fetch('catalog.json')).json());

  async function mock(method, path, body) {
    const s = load();
    const me = s.users.find(u => u.id === s.me);
    const key = method + ' ' + path.replace(/^orders\/[^/]+\/pay$/, 'orders/:id/pay');
    switch (key) {
      case 'GET me': return { user: pub(me) };
      case 'POST auth/register': {
        const email = String(body.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Проверьте email.');
        if (!String(body.name || '').trim()) fail('Укажите имя или ник.');
        if (String(body.password || '').length < 8) fail('Пароль должен быть не короче 8 символов.');
        if (!body.consent) fail('Нужно согласие с условиями и политикой конфиденциальности.');
        if (s.users.some(u => u.email === email)) fail('Этот email уже зарегистрирован. Войдите.');
        const u = { id: Date.now(), email, name: body.name.trim().slice(0, 40), pw: await hash(body.password) };
        s.users.push(u); s.me = u.id; save(s); return { user: pub(u) };
      }
      case 'POST auth/login': {
        const pw = await hash(String(body.password || ''));
        const u = s.users.find(x => x.email === String(body.email || '').trim().toLowerCase() && x.pw === pw);
        if (!u) fail('Неверный email или пароль.');
        s.me = u.id; save(s); return { user: pub(u) };
      }
      case 'POST auth/logout': s.me = null; save(s); return { ok: true };
      case 'GET orders':
        if (!me) fail('Войдите в аккаунт.');
        return { orders: s.orders.filter(o => o.userId === me.id).map(o => tick(o, s)).reverse() };
      case 'POST orders': {
        if (!me) fail('Войдите в аккаунт.');
        const cat = await getCatalog();
        const g = cat.games.find(x => x.id === body.gameId) || fail('Такой игры нет в каталоге.');
        const account = String(body.account || '').trim();
        if (account.length < 2) fail(`Заполните поле «${g.field.label}».`);
        let title, amount;
        if (g.custom) {
          const sum = Math.round(Number(body.amount));
          if (!(sum >= g.custom.min && sum <= g.custom.max)) fail(`Сумма от ${g.custom.min} до ${g.custom.max} ₽.`);
          title = `${g.name}: пополнение на ${sum.toLocaleString('ru-RU')} ₽`; amount = sum;
        } else {
          const p = g.packages.find(x => x.id === body.packageId) || fail('Выберите пакет.');
          title = `${g.name}: ${p.title}`; amount = p.price;
        }
        const o = { id: 'IM-' + Math.random().toString(16).slice(2, 10).toUpperCase(), userId: me.id, gameId: g.id, title, account, amount, status: 'pending', createdAt: new Date().toISOString() };
        s.orders.push(o); save(s); return { order: o };
      }
      case 'POST orders/:id/pay': {
        const id = path.split('/')[1];
        const o = s.orders.find(x => x.id === id && me && x.userId === me.id) || fail('Заказ не найден.');
        o.status = 'processing'; o.paidAt = Date.now(); save(s); return { order: o };
      }
    }
    fail('Нет такого метода.');
  }
  // В демо выдача «происходит» через 4 секунды после оплаты.
  function tick(o, s) {
    if (o.status === 'processing' && Date.now() - o.paidAt > 4000) { o.status = 'done'; save(s); }
    return o;
  }

  async function call(method, path, body) {
    return (await detect()) ? mock(method, path, body) : real(method, path, body);
  }
  return {
    isDemo: detect,
    me: () => call('GET', 'me'),
    login: b => call('POST', 'auth/login', b),
    register: b => call('POST', 'auth/register', b),
    logout: () => call('POST', 'auth/logout', {}),
    orders: () => call('GET', 'orders'),
    createOrder: b => call('POST', 'orders', b),
    pay: id => call('POST', `orders/${encodeURIComponent(id)}/pay`, {}),
  };
})();
