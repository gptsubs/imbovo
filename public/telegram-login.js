'use strict';
// Вход и привязка Telegram через бота: окно с шагами, личная ссылка и ожидание ответа.
// Ссылка живёт только в этой вкладке. В историю сайта, localStorage и аналитику она не попадает.
window.createTelegramLogin = function ({ API, leave, signedIn, linked }) {
  const $ = s => document.querySelector(s);
  const box = $('#tgModal'), go = $('#tgGo'), app = $('#tgApp'), state = $('#tgState'), retry = $('#tgRetry');
  const who = $('#tgWho'), yes = $('#tgYes'), no = $('#tgNo');
  const fast = $('#authTg'); // кнопка «Telegram» в окне входа: на телефоне сразу ведёт в бота
  const KEY = 'vaigame-tg', MIN = 60e3, phone = matchMedia('(pointer: coarse)').matches;
  // Ссылка, ответа по которой ждём. step: 0 — готова, 1 — человек ушёл в Telegram, 2 — запустил бота.
  // who — чей Telegram ответил боту: спрашиваем, его ли он. shut — окно закрыли, само больше не открывается.
  let cur = null;
  let mode = false;   // true — привязка к профилю, false — вход
  let pay = false, asking = null, flight = null, timer = 0, again = 0, lost = 0, qr = null;

  const store = it => { try { if (it) sessionStorage.setItem(KEY, JSON.stringify(it)); else sessionStorage.removeItem(KEY); } catch (e) {} };
  function stop() {
    flight?.abort();
    cur = asking = flight = null;
    clearTimeout(timer);
    fast.removeAttribute('href');
    store(null);
  }
  function close() { stop(); box.hidden = true; }
  // Зависший запрос через 15 секунд обрываем, чтобы у человека появилась кнопка «Попробовать ещё раз».
  // Ответ, который оборвался на полуслове, API возвращает пустым. Это тоже потерянная связь, а не отказ.
  async function limited(own, job) {
    const late = setTimeout(() => own.abort(), 15e3);
    try {
      const r = await job(own.signal);
      if (!r.state && !r.start && !r.user) throw Error('Нет связи с сайтом. Проверьте интернет и попробуйте ещё раз.');
      return r;
    } finally { clearTimeout(late); }
  }
  // Свежую ссылку второй раз не просим, открытую в боте не меняем: её ещё могут подтвердить.
  const usable = link => cur?.link === link && (cur.step > 0 || cur.until - Date.now() > 2 * MIN);
  // Ответ { user } — уже вошли в другой вкладке.
  function get(link) {
    if (usable(link)) return Promise.resolve(cur);
    if (asking?.link !== link) {
      const want = asking = { link };
      want.job = (async () => {
        try {
          const r = await limited(new AbortController(), signal => API.telegramBot(link, phone, !link && pay, signal));
          if (r.user) return r;
          const it = { ...r, link, step: 0, since: Date.now(), until: Date.now() + r.left };
          if (asking === want) cur = it;
          return it;
        } finally { if (asking === want) asking = null; }
      })();
    }
    return asking.job;
  }

  // ───────── Окно ─────────
  const say = text => { state.textContent = text; state.hidden = !text; };
  const wait = it => say(it.step < 2 ? 'Ждём, когда вы откроете бота…' : 'Бот открыт. Осталось подтвердить, что это вы.');
  // Часть окна: steps — шаги со ссылкой, who — вопрос «Это ваш Telegram?», без неё — только сообщение.
  function show(part) {
    $('#tgBody').hidden = $('#tgMore').hidden = part !== 'steps';
    who.hidden = part !== 'who';
    $('#tgTitle').textContent = part === 'who' ? 'Это ваш Telegram?' : mode ? 'Привязать Telegram' : 'Вход через Telegram';
    $('#tgSub').hidden = part === 'who';
    $('#tgOther').hidden = mode || part === 'who';
    $('#tgNote').hidden = mode;
    retry.hidden = true;
    state.classList.remove('bad');
  }
  function fail(text) {
    show();
    say(text);
    state.classList.add('bad');
    retry.hidden = false;
  }
  async function drawQr(it) {
    try {
      await (qr ??= new Promise((ok, no) => {
        const s = document.createElement('script');
        s.src = '/vendor/qrcode-1.4.4.js?v=1';
        s.onload = ok; s.onerror = no;
        document.head.append(s);
      }));
      if (cur !== it) return;
      const q = window.qrcode(0, 'M');
      q.addData(it.url); q.make();
      $('#tgQr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
      $('#tgQr').hidden = false;
    } catch (e) { qr = null; } // без кода остаётся кнопка
  }
  function draw(it) {
    if (it.who) {
      show('who'); say('');
      $('#tgName').textContent = it.who.name || 'Без имени';
      $('#tgNick').textContent = it.who.nick ? '@' + it.who.nick : '';
      $('#tgWhy').textContent = it.link ? 'С ним можно будет входить в ваш профиль.' : 'С ним вы войдёте на сайт.';
      yes.textContent = it.link ? 'Да, привязать' : 'Да, войти';
      return;
    }
    $('#tgSteps').innerHTML = (phone ? [
      'Откройте бота и нажмите «Старт».',
      'Подтвердите, что это вы.',
      it.link ? 'Вернитесь сюда и нажмите «Да, привязать».' : 'Вернитесь сюда, вход выполнится сам.',
    ] : [
      'Наведите камеру телефона на код или нажмите кнопку ниже.',
      'В боте нажмите «Старт» и подтвердите, что это вы.',
      `Вернитесь сюда и нажмите «Да, ${it.link ? 'привязать' : 'войти'}».`,
    ]).map(s => `<li><span>${s}</span></li>`).join('');
    go.href = it.url; app.href = it.app;
    show('steps');
    wait(it);
    if (!phone) drawQr(it);
  }
  async function open(link) {
    mode = link; again = 0;
    if (cur?.shut) { cur.shut = false; if (cur.step) store(cur); }
    $('#tgSub').textContent = link ? 'Чтобы входить на сайт в одно нажатие и участвовать в акциях.' : 'Без почты и пароля. Если аккаунта ещё нет, он создастся сам.';
    $('#authModal').hidden = true;
    box.hidden = false;
    await load();
    if (!box.hidden) (!who.hidden ? who : retry.hidden ? go : retry).focus({ preventScroll: true });
  }
  async function load() {
    const link = mode;
    if (!usable(link)) {
      show();
      $('#tgQr').hidden = true;
      say('Готовим ссылку…');
    }
    try {
      const it = await get(link);
      if (it.user) return finish(it);
      if (box.hidden || mode !== link) return;
      // Эту ссылку уже открывали: сначала узнаём, что ответил бот.
      if (it.step && !it.who) { show(); say('Проверяем ответ бота…'); } else draw(it);
      poll(it.step > 0);
    } catch (e) { if (mode === link) fail(e.message || 'Не удалось связаться с сайтом.'); }
  }
  function finish(r) {
    close();
    if (r.user) signedIn(r.user); else linked(r.event);
  }

  // ───────── Ожидание ответа ─────────
  // Каждый ответ «вход подтверждён» завершает сеанс из прошлого ответа. Поэтому прежний запрос отменяем,
  // зависший — тоже. Вернёт undefined, если его сменил новый, и null, если связи нет.
  async function check(it, agree) {
    flight?.abort();
    const own = flight = new AbortController();
    let r = null;
    try { r = await limited(own, signal => API.telegramCheck(it.start, it.step, signal, agree)); }
    catch (e) { if (e.status === 401) r = { state: 'no', text: e.message }; } // пока привязывали Telegram, сеанс на сайте закончился
    return own === flight ? r : undefined;
  }
  function poll(now) {
    clearTimeout(timer);
    if (cur) timer = setTimeout(ask, now ? 0 : Date.now() - cur.since < 3 * MIN ? 2000 : 5000);
  }
  async function ask() {
    const it = cur;
    // Вкладка скрыта или окно закрыли, не открыв бота: спросим, когда человек вернётся.
    if (!it || it.who || document.hidden || (box.hidden && !it.step)) return;
    const r = await check(it);
    if (it !== cur || r === undefined) return;
    lost = r ? 0 : lost + 1;
    if (r?.state === 'ask') { asks(it, r); return open(it.link); }
    if (r && r.state !== 'wait') return answered(r);
    if (r?.open && it.step < 2) { it.step = 2; store(it); }
    if (!box.hidden) {
      if ($('#tgBody').hidden) draw(it);
      lost > 2 ? say('Нет связи с сайтом. Пробуем ещё раз…') : wait(it);
    }
    poll();
  }
  function answered(r) {
    if (r.state === 'ok') return finish(r);
    stop();
    if (box.hidden) return;
    if (r.state === 'no') return fail(r.text);
    ++again > 3 || !who.hidden ? fail('Ссылка действует 15 минут, это время вышло.') : load();
  }
  // Ссылку или код мог увидеть посторонний и подтвердить своим Telegram, поэтому без «Да» на сайте ничего не происходит.
  function asks(it, { name, nick }) {
    if (!it.who) it.shut = false; // об этом вопросе человек ещё не знает
    it.who = { name, nick }; it.step = 3;
    store(it);
  }
  async function decide(agree) {
    const it = cur;
    if (!it) return load();
    yes.disabled = no.disabled = true;
    const r = await check(it, agree);
    yes.disabled = no.disabled = false;
    if (it !== cur || r === undefined) return;
    if (r) answered(r); else say('Нет связи с сайтом. Попробуйте ещё раз.');
  }
  yes.onclick = () => decide(true);
  no.onclick = () => decide(false);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(true); });

  // Уходим в Telegram. Телефон может выгрузить вкладку, поэтому помним в ней, чего ждём.
  function gone() {
    if (!cur) return;
    cur.step ||= 1;
    cur.shut = false;
    store(cur);
    leave(cur.link);
    poll();
  }
  go.onclick = app.onclick = gone;
  retry.onclick = () => { again = 0; load(); };
  $('#tgOther').onclick = () => { box.hidden = true; $('#authModal').hidden = false; };
  fast.onclick = e => {
    if (phone && fast.hasAttribute('href') && cur && !cur.link && cur.until > Date.now() + MIN) {
      gone();
      setTimeout(() => open(false)); // окно с шагами встретит человека, когда он вернётся
    } else {
      e.preventDefault();
      open(false);
    }
  };
  fast.onkeydown = e => { if (e.key === ' ' || (e.key === 'Enter' && !fast.hasAttribute('href'))) { e.preventDefault(); fast.click(); } };

  return {
    open, close,
    // Окно входа открыли на телефоне: ссылка должна быть готова до нажатия, иначе браузер не пустит в приложение.
    prepare(buying) {
      pay = buying;
      if (phone && !fast.hidden) get(false).then(r => { if (!r.user) fast.href = r.url; }).catch(() => {});
    },
    // Окно закрыл сам человек. Ответа бота ждём дальше, но без окна.
    dismissed() {
      if (!cur) return;
      cur.shut = true;
      if (cur.step) store(cur);
    },
    // Страница загрузилась заново, пока человек был в Telegram: ждём ответ дальше. Вернёт true, если показали окно.
    resume(signed) {
      let it = null;
      try { it = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) {}
      if (!it?.start || it.link !== signed || it.until + 15 * MIN < Date.now()) { store(null); return false; }
      cur = it;
      if (it.shut) poll(true); else open(it.link);
      return !it.shut;
    },
  };
};
