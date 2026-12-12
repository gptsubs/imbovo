// Яндекс Метрика и «откуда пришёл покупатель». Подключается раньше app.js: запоминает метки рекламной ссылки и сайт,
// с которого перешли, до того как app.js уберёт ?ref из адреса.
// Метрика работает у всех, кроме выбравших «Только обязательные» cookie. Номер счётчика подставляет сервер (data-ym);
// без него (тестовые копии) Метрика не загружается, а источник перехода запоминается как обычно.
(() => {
  const me = document.currentScript, ID = (me && me.dataset.ym) || '';
  const off = () => { try { return (JSON.parse(localStorage.getItem('vaigame-cookies')) || {}).level === 'necessary'; } catch (e) { return false; } };
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  const setCookie = (n, v, days) => { document.cookie = `${n}=${encodeURIComponent(v)}; Path=/; Max-Age=${days * 86400}; SameSite=Lax${secure}`; };
  const delCookie = n => {
    const host = location.hostname, top = host.split('.').slice(-2).join('.');
    for (const d of ['', `; Domain=${host}`, `; Domain=.${top}`]) document.cookie = `${n}=; Path=/; Max-Age=0${d}`;
  };

  // Откуда пришли: метки рекламной ссылки (utm_*, yclid Директа), сайт, с которого перешли, ссылка приглашения.
  // Прямой заход, возврат с платёжной страницы и вход через соцсеть источник не меняют («последний значимый переход»).
  // Смотрим один раз — по адресу, с которым открыли страницу: потом app.js меняет адрес (#/auth-ok → нужная страница).
  const SERVICE = /(^|\.)(cispay\.[a-z]+|yookassa\.ru|yoomoney\.ru|nspk\.ru|oauth\.telegram\.org|accounts\.google\.[a-z.]+|oauth\.yandex\.[a-z]+|passport\.yandex\.[a-z]+)$/i;
  let captured = false;
  function capture() {
    if (captured) return;
    captured = true;
    if (/^#\/(auth-ok|auth-error|account\?)|[?&]topup=/.test(location.hash)) return;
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

  function load() {
    if (!ID || off() || window.ym) return;
    window.ym = function () { (window.ym.a = window.ym.a || []).push(arguments); };
    window.ym.l = Date.now();
    const k = document.createElement('script');
    k.async = true;
    k.src = 'https://mc.yandex.ru/metrika/tag.js';
    document.head.appendChild(k);
    window.dataLayer = window.dataLayer || [];
    // trackHash: страницы игр и кабинета — это #/game/…, #/account; без него Метрика видела бы одну главную.
    window.ym(ID, 'init', { webvisor: true, clickmap: true, trackLinks: true, accurateTrackBounce: true, trackHash: true, ecommerce: 'dataLayer', url: location.href, referrer: document.referrer });
  }

  // «Только обязательные»: Метрику выключаем сразу (до перезагрузки она больше ничего не отправит) и стираем её cookie.
  function disable() {
    if (ID) window['disableYaCounter' + ID] = true;
    for (const n of ['vg_src', '_ym_uid', '_ym_d', '_ym_isad', '_ym_visorc', '_ym_hostIndex', '_ym_wasSynced', '_ym_debug', '_ym_fa']) delCookie(n);
    try { for (const k of Object.keys(localStorage)) if (/^_ym/.test(k)) localStorage.removeItem(k); } catch (e) {}
  }

  window.VGTrack = {
    consent(level) {
      if (level === 'necessary') return disable();
      if (ID) window['disableYaCounter' + ID] = false;
      capture();
      load();
    },
    // Цель Метрики: order_create — оформил заказ, signup — регистрация. Оплаты отправляет сервер (офлайн-конверсии).
    goal(name, params) { if (ID && window.ym && !off()) window.ym(ID, 'reachGoal', name, params || {}); },
    // Электронная коммерция: detail — смотрит товар, add — оформил заказ, purchase — оплатил.
    ecom(data) { if (ID && window.ym && !off()) (window.dataLayer = window.dataLayer || []).push({ ecommerce: { currencyCode: 'RUB', ...data } }); },
  };
  if (!off()) { capture(); load(); }
})();
