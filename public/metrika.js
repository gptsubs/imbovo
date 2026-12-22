// Яндекс Метрика и «откуда пришёл покупатель». Подключается раньше app.js: запоминает метки рекламной ссылки и сайт,
// с которого перешли, до того как app.js уберёт ?ref из адреса.
// Метрика работает у всех, кроме выбравших «Только обязательные» cookie. Номер счётчика подставляет сервер (data-ym);
// без него (тестовые копии) Метрика не загружается, а источник перехода запоминается как обычно.
(() => {
  // Возврат из входа через Telegram: данные входа приходят в адресе (#tgAuthResult=…). Забираем их раньше всего и убираем
  // из адреса — ни счётчик, ни Вебвизор их не увидят. app.js возьмёт их из window.__vgTgAuth.
  if (/^#tgAuthResult=/.test(location.hash)) {
    window.__vgTgAuth = location.hash;
    history.replaceState(null, '', location.pathname + location.search + '#/');
  }
  const me = document.currentScript, ID = (me && me.dataset.ym) || '';
  const off = () => { try { return (JSON.parse(localStorage.getItem('vaigame-cookies')) || {}).level === 'necessary'; } catch (e) { return false; } };
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  const setCookie = (n, v, days) => { document.cookie = `${n}=${encodeURIComponent(v)}; Path=/; Max-Age=${days * 86400}; SameSite=Lax${secure}`; };
  const delCookie = n => {
    const host = location.hostname, top = host.split('.').slice(-2).join('.');
    for (const d of ['', `; Domain=${host}`, `; Domain=.${top}`]) document.cookie = `${n}=; Path=/; Max-Age=0${d}`;
  };
  // Все cookie Метрики (_ym*), какие видит страница, и наша vg_src.
  const delYmCookies = () => {
    const names = document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(n => /^_ym/.test(n));
    for (const n of new Set(['vg_src', '_ym_uid', '_ym_d', '_ym_isad', '_ym_visorc', ...names])) delCookie(n);
  };

  // Откуда пришли: метки рекламной ссылки (utm_*, yclid Директа), сайт, с которого перешли, ссылка приглашения.
  // Прямой заход, возврат с платёжной страницы и вход через соцсеть источник не меняют («последний значимый переход»).
  // Смотрим один раз — по адресу, с которым открыли страницу: потом app.js меняет адрес (#/auth-ok → нужная страница).
  const SERVICE = /(^|\.)(cispay\.[a-z]+|yookassa\.ru|yoomoney\.ru|nspk\.ru|oauth\.telegram\.org|accounts\.google\.[a-z.]+|oauth\.yandex\.[a-z]+|passport\.yandex\.[a-z]+)$/i;
  let captured = false;
  function capture() {
    if (captured) return;
    captured = true;
    if (/^#(tgAuthResult=|\/(auth-ok|auth-error|account\?))|[?&]topup=/.test(location.hash)) return;
    const qs = new URLSearchParams(location.search), s = {};
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) { const v = qs.get(k); if (v) s[k] = v.slice(0, 80); }
    const yclid = qs.get('yclid');
    if (/^\d{5,30}$/.test(yclid || '')) s.yclid = yclid;
    if (qs.has('ref')) s.inv = 1;
    try {
      const r = document.referrer ? new URL(document.referrer) : null;
      if (r && r.hostname !== location.hostname && !SERVICE.test(r.hostname)) s.ref = (r.origin + r.pathname).slice(0, 150);
    } catch (e) {}
    if (!Object.keys(s).length) return;
    s.land = (location.pathname + location.hash).slice(0, 100);
    s.at = new Date().toISOString();
    let v = JSON.stringify(s);
    if (encodeURIComponent(v).length > 1500) { delete s.utm_term; delete s.utm_content; v = JSON.stringify(s); }
    setCookie('vg_src', v, 90);
  }

  let running = false;
  const steps = new Set();
  function load() {
    if (!ID || off() || running) return;
    running = true;
    if (!window.ym) {
      window.ym = function () { (window.ym.a = window.ym.a || []).push(arguments); };
      window.ym.l = Date.now();
      const k = document.createElement('script');
      k.async = true;
      k.src = 'https://mc.yandex.ru/metrika/tag.js';
      document.head.appendChild(k);
    }
    window.dataLayer = window.dataLayer || [];
    // trackHash нужен для кабинета, корзины и других экранов с #. Страницы игр открываются по прямым адресам.
    window.ym(ID, 'init', { webvisor: true, clickmap: true, trackLinks: true, accurateTrackBounce: true, trackHash: true, ecommerce: 'dataLayer', url: location.href, referrer: document.referrer });
  }

  // «Только обязательные»: останавливаем счётчик (destruct — так Яндекс советует для SPA), запрещаем его до перезагрузки
  // и стираем cookie Метрики и источник перехода. Снова «Принять все» — счётчик запустится заново, без перезагрузки.
  function disable() {
    if (ID) window['disableYaCounter' + ID] = true;
    if (ID && running && window.ym) { try { window.ym(ID, 'destruct'); } catch (e) {} }
    running = false; captured = false;
    delYmCookies();
    try { for (const k of Object.keys(localStorage)) if (/^_ym/.test(k)) localStorage.removeItem(k); } catch (e) {}
  }

  window.VGTrack = {
    consent(level) {
      if (level === 'necessary') return disable();
      if (ID) window['disableYaCounter' + ID] = false;
      capture();
      load();
    },
    // Работает ли Метрика сейчас (для покупок в «электронной коммерции»: без неё ничего не запоминаем).
    on: () => !!ID && running && !off(),
    // Цель Метрики: order_create — оформил заказ, signup — регистрация. Оплаты отправляет сервер (офлайн-конверсии).
    goal(name, params) { if (ID && running && window.ym && !off()) window.ym(ID, 'reachGoal', name, params || {}); },
    // Шаг покупки для отчёта «Параметры визитов»: lot — выбрал товар, pay — нажал «Перейти к оплате», login — открылось окно входа,
    // bank — ушёл на страницу оплаты. Только название шага, по разу за загрузку страницы.
    step(name) { if (ID && running && window.ym && !off() && !steps.has(name)) { steps.add(name); window.ym(ID, 'params', { step: name }); } },
    // Электронная коммерция: detail — смотрит товар, add — оформил заказ, purchase — оплатил.
    ecom(data) { if (ID && running && !off()) (window.dataLayer = window.dataLayer || []).push({ ecommerce: { currencyCode: 'RUB', ...data } }); },
  };
  // Выбор в другой вкладке действует и здесь.
  window.addEventListener('storage', e => {
    if (e.key !== 'vaigame-cookies') return;
    try { const lv = (JSON.parse(e.newValue) || {}).level; if (lv) window.VGTrack.consent(lv); } catch (x) {}
  });
  if (!off()) { capture(); load(); }

  // На странице документов (legal.html) — тот же выбор, что в баннере магазина.
  const box = document.getElementById('cookieChoice');
  if (box) {
    const show = () => { document.getElementById('cookieNow').textContent = off() ? 'аналитика отключена' : 'аналитика включена'; };
    box.hidden = false; show();
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-consent]'); if (!b) return;
      const level = b.dataset.consent;
      try { localStorage.setItem('vaigame-cookies', JSON.stringify({ level, at: new Date().toISOString() })); } catch (x) {}
      window.VGTrack.consent(level);
      // Как в магазине: ещё не отправленные оплаты этого покупателя в Метрику не уйдут.
      if (level === 'necessary') fetch('/api/analytics/off', { method: 'POST', headers: { 'X-Vaigame': '1', 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
      show();
    });
  }
})();
